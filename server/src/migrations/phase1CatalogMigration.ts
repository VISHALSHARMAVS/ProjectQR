import { fileURLToPath } from 'node:url';
import { connectDatabase } from '../config/database.js';
import {
  FoodCategory,
  FoodIdentifier,
  FoodRevision,
  FoodSource,
  FoodTranslation,
  RestaurantCatalogMapping
} from '../models/MasterCatalog.js';
import { MasterMenuItem } from '../models/MasterMenuItem.js';
import { MenuItem } from '../models/MenuItem.js';
import { generateMesaFoodId, validateGtin } from '../utils/foodIdentity.js';
import { normalizeFoodName } from '../utils/foodNormalization.js';

export interface Phase1MigrationReport {
  mode: 'dry-run' | 'execute' | 'rollback';
  masterItemsScanned: number;
  masterItemsUpdated: number;
  categoriesCreated: number;
  identifiersUpserted: number;
  translationsUpserted: number;
  mappingsUpserted: number;
  conflicts: { masterId: string; name: string; reason: string }[];
}

export async function runPhase1CatalogMigration(
  mode: 'dry-run' | 'execute' | 'rollback' = 'dry-run'
): Promise<Phase1MigrationReport> {
  const report: Phase1MigrationReport = {
    mode,
    masterItemsScanned: 0,
    masterItemsUpdated: 0,
    categoriesCreated: 0,
    identifiersUpserted: 0,
    translationsUpserted: 0,
    mappingsUpserted: 0,
    conflicts: []
  };

  if (mode === 'rollback') {
    await Promise.all([
      FoodIdentifier.deleteMany({}),
      FoodTranslation.deleteMany({}),
      RestaurantCatalogMapping.deleteMany({}),
      FoodRevision.deleteMany({ actorType: 'MIGRATION' })
    ]);
    return report;
  }

  if (mode === 'execute') {
    await FoodSource.updateOne(
      { name: 'mesa_curated' },
      {
        $setOnInsert: {
          name: 'mesa_curated',
          adapterType: 'LOCAL',
          license: 'Proprietary Mesa Curated',
          commercialUseAllowed: true,
          attributionRequired: false,
          active: true
        }
      },
      { upsert: true }
    );
  }

  const masterItems = await MasterMenuItem.find({}).lean();
  report.masterItemsScanned = masterItems.length;

  const seenNormalized = new Map<string, string>();
  const categorySlugs = new Set<string>();

  for (const item of masterItems) {
    const normalizedName = normalizeFoodName(item.name);
    const existingDup = seenNormalized.get(normalizedName);
    if (existingDup && existingDup !== String(item._id)) {
      report.conflicts.push({
        masterId: String(item._id),
        name: item.name,
        reason: `Normalized name "${normalizedName}" collides with ${existingDup}`
      });
    } else if (normalizedName) {
      seenNormalized.set(normalizedName, String(item._id));
    }

    const mesaFoodId = item.mesaFoodId || generateMesaFoodId();
    const recordType = item.isPackagedGood ? 'PACKAGED_PRODUCT' : 'PREPARED_DISH';
    const needsUpdate = !item.mesaFoodId || !item.normalizedName || !item.recordType;

    if (needsUpdate) {
      report.masterItemsUpdated++;
      if (mode === 'execute') {
        await MasterMenuItem.updateOne(
          { _id: item._id },
          {
            $set: {
              mesaFoodId,
              normalizedName,
              recordType,
              verificationStatus: item.verificationStatus || 'VERIFIED',
              revision: item.revision || 1
            }
          }
        );
      }
    }

    const catName = (item.defaultCategoryName || 'General').trim();
    const catSlug = catName.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'general';
    if (!categorySlugs.has(catSlug)) {
      categorySlugs.add(catSlug);
      report.categoriesCreated++;
      if (mode === 'execute') {
        await FoodCategory.updateOne(
          { slug: catSlug },
          { $setOnInsert: { slug: catSlug, name: catName, active: true } },
          { upsert: true }
        );
      }
    }

    // Register Mesa Food ID + legacy DIN / GTIN identifier
    report.identifiersUpserted++;
    if (mode === 'execute') {
      await FoodIdentifier.updateOne(
        { namespace: 'MESA_FOOD', value: mesaFoodId },
        {
          $setOnInsert: {
            namespace: 'MESA_FOOD',
            value: mesaFoodId,
            targetType: 'MasterFood',
            targetId: item._id,
            isPrimary: true,
            status: 'ACTIVE'
          }
        },
        { upsert: true }
      );
      const gtinCheck = validateGtin(item.ean || '');
      const ns = gtinCheck.valid ? 'GTIN' : 'LEGACY_DIN';
      await FoodIdentifier.updateOne(
        { namespace: ns, value: (item.ean || mesaFoodId).toUpperCase() },
        {
          $setOnInsert: {
            namespace: ns,
            value: (item.ean || mesaFoodId).toUpperCase(),
            gtin14: gtinCheck.valid ? gtinCheck.gtin14 : '',
            targetType: 'MasterFood',
            targetId: item._id,
            isPrimary: false,
            status: 'ACTIVE'
          }
        },
        { upsert: true }
      );
    }

    // Backfill translations (hi, mr)
    for (const lang of ['hi', 'mr'] as const) {
      const tr = item.translations?.[lang];
      if (tr?.name) {
        report.translationsUpserted++;
        if (mode === 'execute') {
          await FoodTranslation.updateOne(
            { targetType: 'MasterFood', targetId: item._id, language: lang },
            {
              $setOnInsert: {
                targetType: 'MasterFood',
                targetId: item._id,
                language: lang,
                name: tr.name,
                description: tr.description || '',
                verificationStatus: 'VERIFIED',
                provenance: { sourceName: 'mesa_curated' }
              }
            },
            { upsert: true }
          );
        }
      }
    }
  }

  // Backfill RestaurantCatalogMapping for linked MenuItems
  const linkedMenus = await MenuItem.find({ masterItemId: { $ne: null } })
    .select('_id restaurantId masterItemId')
    .lean();
  for (const menu of linkedMenus) {
    report.mappingsUpserted++;
    if (mode === 'execute') {
      await RestaurantCatalogMapping.updateOne(
        { restaurantId: menu.restaurantId, menuItemId: menu._id },
        {
          $setOnInsert: {
            restaurantId: menu.restaurantId,
            menuItemId: menu._id,
            masterFoodId: menu.masterItemId,
            adoptedRevision: 1,
            overriddenFields: [],
            status: 'ACTIVE'
          }
        },
        { upsert: true }
      );
      await MenuItem.updateOne(
        { _id: menu._id },
        { $set: { catalogLinkStatus: 'LINKED' } }
      );
    }
  }

  return report;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const arg = process.argv[2];
  const mode = arg === '--execute' ? 'execute' : arg === '--rollback' ? 'rollback' : 'dry-run';
  connectDatabase()
    .then(() => runPhase1CatalogMigration(mode))
    .then((rep) => {
      console.log(JSON.stringify(rep, null, 2));
      process.exit(0);
    })
    .catch((err) => {
      console.error(err);
      process.exit(1);
    });
}
