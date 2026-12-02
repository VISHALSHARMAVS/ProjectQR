import { Router } from 'express';
import { z } from 'zod';
import { Category } from '../models/Category.js';
import { MasterMenuItem } from '../models/MasterMenuItem.js';
import { MenuItem } from '../models/MenuItem.js';
import { requirePermission, requireStaff } from '../middleware/auth.js';
import { AppError } from '../utils/errors.js';
import { tenantFilter } from '../utils/tenant.js';
import { objectIdSchema, sanitizePlainText } from '../utils/validation.js';
import { recordMasterImports } from '../utils/masterCatalogLearner.js';
import { scaleNutritionByServing } from '../utils/nutritionScale.js';

export const masterMenuRouter = Router();
masterMenuRouter.use(requireStaff);

const eanParamSchema = z.string().trim().toUpperCase().regex(/^[A-Z0-9-]{1,32}$/, 'Invalid Dish Identification Number.');

masterMenuRouter.get('/', async (req, res) => {
  const q = typeof req.query.q === 'string' ? req.query.q.trim() : '';
  const cuisineTag = typeof req.query.cuisineTag === 'string' ? req.query.cuisineTag.trim().toLowerCase() : '';
  const category = typeof req.query.category === 'string' ? req.query.category.trim() : '';
  const dietary = typeof req.query.dietary === 'string' ? req.query.dietary.trim().toUpperCase() : '';
  const packagedOnly = req.query.isPackagedGood === 'true';

  const filter: Record<string, unknown> = { active: true };
  if (cuisineTag && cuisineTag !== 'all') {
    filter.cuisineTags = cuisineTag;
  }
  if (category && category !== 'ALL') {
    filter.defaultCategoryName = category;
  }
  if (dietary === 'VEG' || dietary === 'NON_VEG' || dietary === 'EGG') {
    filter.dietary = dietary;
  }
  if (packagedOnly) {
    filter.isPackagedGood = true;
  }
  if (q) {
    const escaped = q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const regex = new RegExp(escaped, 'i');
    filter.$or = [
      { name: regex },
      { ean: regex },
      { defaultCategoryName: regex },
      { 'translations.hi.name': regex },
      { 'translations.mr.name': regex }
    ];
  }

  const [masterItems, existingMenuItems, allActiveMasterMeta] = await Promise.all([
    MasterMenuItem.find(filter).sort({ popularityScore: -1, defaultCategoryName: 1, name: 1 }).limit(300).lean(),
    MenuItem.find(tenantFilter(req.staff!.restaurantId)).select('masterItemId ean').lean(),
    MasterMenuItem.find({ active: true }).select('defaultCategoryName cuisineTags').lean()
  ]);

  const importedMasterIds = new Set(existingMenuItems.map((i) => (i.masterItemId ? String(i.masterItemId) : '')).filter(Boolean));
  const importedEans = new Set(existingMenuItems.map((i) => (i.ean ? i.ean.toUpperCase() : '')).filter(Boolean));

  const categories = Array.from(new Set(allActiveMasterMeta.map((m) => m.defaultCategoryName))).sort();
  const cuisineTags = Array.from(new Set(allActiveMasterMeta.flatMap((m) => m.cuisineTags || []))).sort();

  res.json({
    items: masterItems.map((item) => ({
      ...item,
      alreadyInMenu: importedMasterIds.has(String(item._id)) || importedEans.has(item.ean.toUpperCase())
    })),
    categories,
    cuisineTags
  });
});

masterMenuRouter.get('/ean/:ean', async (req, res) => {
  const parsed = eanParamSchema.safeParse(req.params.ean);
  if (!parsed.success) throw new AppError(400, 'INVALID_EAN', 'Enter a valid Dish Identification Number (1–32 alphanumeric characters).');
  const code = parsed.data;

  const existingItem = await MenuItem.findOne(tenantFilter(req.staff!.restaurantId, { ean: code })).lean();
  if (existingItem) {
    return res.json({ source: 'restaurant', menuItem: existingItem, masterItem: null });
  }

  const masterItem = await MasterMenuItem.findOne({ ean: code, active: true }).lean();
  if (!masterItem) {
    throw new AppError(404, 'EAN_NOT_FOUND', `No item found with Dish Identification Number "${code}".`);
  }

  return res.json({ source: 'master', menuItem: null, masterItem });
});

const importMasterSchema = z.object({
  items: z.array(z.object({
    masterItemId: objectIdSchema,
    pricePaise: z.number().int().min(0).max(100000000).optional(),
    description: z.string().trim().max(500).optional(),
    servingLabel: z.string().trim().max(40).optional(),
    categoryId: objectIdSchema.optional()
  })).min(1).max(200)
});

masterMenuRouter.post('/import', requirePermission('canEditMenu'), async (req, res) => {
  const parsed = importMasterSchema.safeParse(req.body);
  if (!parsed.success) {
    throw new AppError(400, 'INVALID_INPUT', parsed.error.issues[0]?.message ?? 'Select at least one master menu item to import.');
  }

  const restaurantId = req.staff!.restaurantId;
  const masterIds = parsed.data.items.map((i) => i.masterItemId);
  const [masterDocs, existingCategories, existingMenuItems] = await Promise.all([
    MasterMenuItem.find({ _id: { $in: masterIds }, active: true }).lean(),
    Category.find(tenantFilter(restaurantId)).lean(),
    MenuItem.find(tenantFilter(restaurantId)).select('masterItemId ean').lean()
  ]);

  const masterMap = new Map(masterDocs.map((doc) => [String(doc._id), doc]));
  const categoryById = new Map(existingCategories.map((c) => [String(c._id), c]));
  const categoryByName = new Map(existingCategories.map((c) => [c.name.trim().toLowerCase(), c]));
  const importedMasterIds = new Set(existingMenuItems.map((i) => (i.masterItemId ? String(i.masterItemId) : '')).filter(Boolean));
  const importedEans = new Set(existingMenuItems.map((i) => (i.ean ? i.ean.toUpperCase() : '')).filter(Boolean));

  let nextCategoryOrder = existingCategories.reduce((max, c) => Math.max(max, c.displayOrder ?? 0), 0);
  const createdCategories: typeof existingCategories = [];
  const toInsert: Record<string, unknown>[] = [];
  let skippedCount = 0;

  for (const entry of parsed.data.items) {
    const master = masterMap.get(entry.masterItemId);
    if (!master) {
      skippedCount++;
      continue;
    }

    const eanUpper = master.ean.toUpperCase();
    if (importedMasterIds.has(String(master._id)) || importedEans.has(eanUpper)) {
      skippedCount++;
      continue;
    }

    let targetCategoryId = entry.categoryId && categoryById.has(entry.categoryId) ? entry.categoryId : null;
    if (!targetCategoryId) {
      const catKey = master.defaultCategoryName.trim().toLowerCase();
      let existingCat = categoryByName.get(catKey);
      if (!existingCat) {
        nextCategoryOrder += 1;
        const created = await Category.create({
          restaurantId,
          name: master.defaultCategoryName.trim(),
          description: '',
          displayOrder: nextCategoryOrder,
          active: true
        });
        existingCat = created.toObject();
        categoryByName.set(catKey, existingCat);
        categoryById.set(String(existingCat._id), existingCat);
        createdCategories.push(existingCat);
      }
      targetCategoryId = String(existingCat._id);
    }

    importedMasterIds.add(String(master._id));
    importedEans.add(eanUpper);

    toInsert.push({
      restaurantId,
      categoryId: targetCategoryId,
      masterItemId: master._id,
      ean: eanUpper,
      name: master.name,
      description: entry.description !== undefined ? sanitizePlainText(entry.description) : master.description,
      translations: {
        hi: { name: master.translations?.hi?.name ?? '', description: master.translations?.hi?.description ?? '' },
        mr: { name: master.translations?.mr?.name ?? '', description: master.translations?.mr?.description ?? '' }
      },
      pricePaise: entry.pricePaise ?? master.suggestedPricePaise,
      variants: master.defaultVariants ?? [],
      addons: master.defaultAddons ?? [],
      imageUrl: master.imageUrl ?? '',
      available: true,
      dailyStock: null,
      dietary: master.dietary,
      servingLabel: entry.servingLabel !== undefined ? sanitizePlainText(entry.servingLabel) : (master.servingLabel ?? ''),
      nutrition: scaleNutritionByServing(
        master.servingLabel ?? '',
        entry.servingLabel !== undefined ? sanitizePlainText(entry.servingLabel) : (master.servingLabel ?? ''),
        master.nutrition
      ),
      preparationMinutes: master.preparationMinutes ?? null,
      displayOrder: 0,
      isBestseller: false,
      isChefSpecial: false
    });
  }

  const createdItems = toInsert.length > 0 ? await MenuItem.insertMany(toInsert) : [];

  if (createdItems.length > 0) {
    await recordMasterImports(
      createdItems.map((item) => ({
        masterItemId: String(item.masterItemId),
        pricePaise: Number(item.pricePaise)
      }))
    );
  }

  res.status(201).json({
    importedCount: createdItems.length,
    skippedCount,
    createdCategoriesCount: createdCategories.length,
    items: createdItems
  });
});
