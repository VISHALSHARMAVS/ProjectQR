import { connectDatabase } from './config/database.js';
import { MasterMenuItem } from './models/MasterMenuItem.js';
import { STARTER_MASTER_CATALOG } from './data/masterCatalogData.js';
import { MASTER_NUTRITION_DEFAULTS } from './data/masterNutritionDefaults.js';

export async function seedMasterCatalog(): Promise<{ upserted: number; modified: number; total: number }> {
  const operations = STARTER_MASTER_CATALOG.map((item) => {
    const code = item.ean.toUpperCase();
    const nut = MASTER_NUTRITION_DEFAULTS[code];
    return {
      updateOne: {
        filter: { ean: code },
        update: {
          $set: {
            ean: code,
            name: item.name,
            description: item.description,
            defaultCategoryName: item.defaultCategoryName,
            dietary: item.dietary,
            servingLabel: nut?.servingLabel ?? '',
            nutrition: nut ? {
              caloriesKcal: nut.caloriesKcal,
              proteinG: nut.proteinG,
              carbsG: nut.carbsG,
              fatG: nut.fatG,
              fiberG: nut.fiberG
            } : { caloriesKcal: null, proteinG: null, carbsG: null, fatG: null, fiberG: null },
            suggestedPricePaise: item.suggestedPricePaise,
          preparationMinutes: item.preparationMinutes ?? null,
          cuisineTags: item.cuisineTags,
          isPackagedGood: item.isPackagedGood,
          jainAvailable: Boolean(item.jainAvailable),
          defaultVariants: item.defaultVariants ?? [],
          defaultAddons: item.defaultAddons ?? [],
          translations: {
            hi: { name: item.translations?.hi?.name ?? '', description: item.translations?.hi?.description ?? '' },
            mr: { name: item.translations?.mr?.name ?? '', description: item.translations?.mr?.description ?? '' }
          },
            active: true
          }
        },
        upsert: true
      }
    };
  });

  const result = await MasterMenuItem.bulkWrite(operations, { ordered: false });
  return {
    upserted: result.upsertedCount ?? 0,
    modified: result.modifiedCount ?? 0,
    total: STARTER_MASTER_CATALOG.length
  };
}

export async function ensureStarterMasterCatalog(): Promise<void> {
  const existingCount = await MasterMenuItem.countDocuments();
  const hasLegacyPrefix = existingCount > 0 && Boolean(await MasterMenuItem.exists({ ean: /^MS\d+/ }));
  const missingNutrition = existingCount > 0 && Boolean(await MasterMenuItem.exists({ 'nutrition.caloriesKcal': null }));
  if (existingCount > 0 && !hasLegacyPrefix && !missingNutrition) return;
  if (hasLegacyPrefix) {
    await MasterMenuItem.deleteMany({ ean: /^MS\d+/ });
  }
  const stats = await seedMasterCatalog();
  console.info(`Seeded starter Master Menu Catalog (${stats.total} items).`);
}

// Run directly via `npm run seed:master`
const isDirectExecution = process.argv[1]?.endsWith('seedMasterCatalog.ts') || process.argv[1]?.endsWith('seedMasterCatalog.js');
if (isDirectExecution) {
  await connectDatabase();
  const stats = await seedMasterCatalog();
  console.info(`Master catalog seeded: ${stats.total} items (${stats.upserted} inserted, ${stats.modified} updated).`);
  process.exit(0);
}
