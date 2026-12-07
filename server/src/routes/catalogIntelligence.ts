import type { NextFunction, Request, Response } from 'express';
import { Router } from 'express';
import { rateLimit } from 'express-rate-limit';
import { z } from 'zod';
import { env } from '../config/env.js';
import { requirePermission, requireStaff } from '../middleware/auth.js';
import { Category } from '../models/Category.js';
import {
  CatalogReviewQueue,
  FoodAlias,
  FoodCategory,
  FoodIdentifier,
  FoodRevision,
  FoodTranslation,
  MasterIngredient,
  PackagedProduct,
  RestaurantCatalogMapping,
  verificationStatuses
} from '../models/MasterCatalog.js';
import { MasterMenuItem } from '../models/MasterMenuItem.js';
import { MenuItem } from '../models/MenuItem.js';
import { PlatformAdminAudit } from '../models/PlatformAdminAudit.js';
import { lookupBarcodeAcrossProviders } from '../services/barcodeProviders.js';
import { buildMenuCsv, getCsvImportTemplate, parseMenuCsvImport } from '../utils/csvCatalog.js';
import { AppError } from '../utils/errors.js';
import {
  generateIngredientId,
  generateMesaFoodId,
  isIngredientId,
  isMesaFoodId,
  validateGtin
} from '../utils/foodIdentity.js';
import { compareFoodNames, normalizeFoodName } from '../utils/foodNormalization.js';
import { tenantFilter } from '../utils/tenant.js';
import { objectIdSchema, sanitizePlainText } from '../utils/validation.js';

export const catalogIntelRouter = Router();

const lookupRateLimit = rateLimit({
  windowMs: 60 * 1000,
  limit: env.NODE_ENV === 'test' ? 500 : 60,
  standardHeaders: true,
  legacyHeaders: false,
  handler: (_req, res) =>
    res.status(429).json({ error: { code: 'RATE_LIMITED', message: 'Too many catalog lookup requests. Please wait a moment.' } })
});

function requireCatalogAdmin(req: Request, _res: Response, next: NextFunction): void {
  if (req.session?.platformAdmin === true) {
    return next();
  }
  next(new AppError(403, 'MASTER_ADMIN_REQUIRED', 'Platform catalog administrator authorization is required for global master catalog changes.'));
}

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

// ============================================================================
// 1. MASTER CATALOG SEARCH ENGINE (Staff & Admin)
// ============================================================================
catalogIntelRouter.get('/search', requireStaff, lookupRateLimit, async (req, res) => {
  const startedAt = performance.now();
  const q = typeof req.query.q === 'string' ? req.query.q.trim().slice(0, 100) : '';
  const lang = typeof req.query.lang === 'string' && ['en', 'hi', 'mr'].includes(req.query.lang) ? req.query.lang : 'en';
  const recordType = typeof req.query.recordType === 'string' ? req.query.recordType.trim().toUpperCase() : '';
  const category = typeof req.query.category === 'string' ? req.query.category.trim() : '';
  const dietary = typeof req.query.dietary === 'string' ? req.query.dietary.trim().toUpperCase() : '';
  const verificationStatus = typeof req.query.verificationStatus === 'string' ? req.query.verificationStatus.trim().toUpperCase() : '';
  const page = Math.max(1, Number(req.query.page) || 1);
  const limit = Math.min(50, Math.max(1, Number(req.query.limit) || 24));
  const skip = (page - 1) * limit;

  const filter: Record<string, unknown> = { active: true, mergedIntoId: null };
  if (recordType === 'PREPARED_DISH') {
    filter.$and = [
      ...(Array.isArray(filter.$and) ? filter.$and : []),
      { $or: [{ recordType: 'PREPARED_DISH' }, { recordType: { $exists: false }, isPackagedGood: false }, { recordType: null, isPackagedGood: false }] }
    ];
  } else if (recordType === 'PACKAGED_PRODUCT') {
    filter.$and = [
      ...(Array.isArray(filter.$and) ? filter.$and : []),
      { $or: [{ recordType: 'PACKAGED_PRODUCT' }, { recordType: { $exists: false }, isPackagedGood: true }, { recordType: null, isPackagedGood: true }] }
    ];
  }
  if (category && category !== 'ALL') {
    filter.defaultCategoryName = category;
  }
  if (dietary === 'VEG' || dietary === 'NON_VEG' || dietary === 'EGG') {
    filter.dietary = dietary;
  }
  if (verificationStatuses.includes(verificationStatus as typeof verificationStatuses[number])) {
    filter.verificationStatus = verificationStatus;
  }

  let matchedIdsByAliasOrTranslation: string[] = [];
  if (q) {
    const normQ = normalizeFoodName(q);
    const regex = new RegExp(escapeRegex(q), 'i');
    const normPrefixRegex = normQ ? new RegExp(`^${escapeRegex(normQ)}`, 'i') : regex;

    const [aliasHits, translationHits, restaurantMenuHits] = await Promise.all([
      FoodAlias.find({
        targetType: 'MasterFood',
        $or: [{ alias: regex }, ...(normQ ? [{ normalizedAlias: normPrefixRegex }] : [])]
      }).limit(50).select('targetId').lean(),
      FoodTranslation.find({
        targetType: 'MasterFood',
        name: regex
      }).limit(50).select('targetId').lean(),
      MenuItem.find(tenantFilter(req.staff!.restaurantId, { name: regex, masterItemId: { $ne: null } }))
        .limit(50)
        .select('masterItemId')
        .lean()
    ]);

    matchedIdsByAliasOrTranslation = Array.from(new Set([
      ...aliasHits.map((a) => String(a.targetId)),
      ...translationHits.map((t) => String(t.targetId)),
      ...restaurantMenuHits.map((m) => String(m.masterItemId))
    ]));

    const gtinCheck = validateGtin(q);
    filter.$or = [
      { name: regex },
      ...(normQ ? [{ normalizedName: new RegExp(escapeRegex(normQ), 'i') }] : []),
      { aliases: regex },
      { ean: regex },
      { mesaFoodId: regex },
      { defaultCategoryName: regex },
      { 'translations.hi.name': regex },
      { 'translations.mr.name': regex },
      ...(gtinCheck.valid ? [{ ean: gtinCheck.normalized }, { ean: gtinCheck.gtin14 }] : []),
      ...(matchedIdsByAliasOrTranslation.length ? [{ _id: { $in: matchedIdsByAliasOrTranslation } }] : [])
    ];
  }

  const [candidates, totalCount, restaurantMenus] = await Promise.all([
    MasterMenuItem.find(filter)
      .sort({ popularityScore: -1, _id: 1 })
      .skip(skip)
      .limit(limit)
      .select('mesaFoodId recordType ean name normalizedName aliases description translations defaultCategoryName subCategory dietary servingLabel nutrition suggestedPricePaise cuisineTags isPackagedGood verificationStatus revision popularityScore imageUrl')
      .lean(),
    MasterMenuItem.countDocuments(filter),
    MenuItem.find(tenantFilter(req.staff!.restaurantId)).select('_id masterItemId ean name').lean()
  ]);

  const linkedMap = new Map<string, string>();
  for (const m of restaurantMenus) {
    if (m.masterItemId) linkedMap.set(String(m.masterItemId), String(m._id));
  }

  const qUpper = q.toUpperCase();
  const qNorm = normalizeFoodName(q);
  const ranked = candidates
    .map((item) => {
      let rank = 0;
      if (q) {
        if (item.mesaFoodId?.toUpperCase() === qUpper || item.ean?.toUpperCase() === qUpper) rank += 1000;
        else if (item.normalizedName && item.normalizedName === qNorm) rank += 500;
        else if (item.name.toLowerCase().startsWith(q.toLowerCase())) rank += 250;
        else if (matchedIdsByAliasOrTranslation.includes(String(item._id))) rank += 150;
        else rank += 50;
      }
      const localized = lang !== 'en' ? item.translations?.[lang as 'hi' | 'mr'] : undefined;
      return {
        ...item,
        displayName: localized?.name || item.name,
        displayDescription: localized?.description || item.description,
        translationMissing: lang !== 'en' && !localized?.name,
        linkedMenuItemId: linkedMap.get(String(item._id)) || null,
        _rank: rank
      };
    })
    .sort((a, b) => b._rank - a._rank || (b.popularityScore ?? 0) - (a.popularityScore ?? 0) || String(a._id).localeCompare(String(b._id)));

  res.set('Server-Timing', `catalog_search;dur=${(performance.now() - startedAt).toFixed(1)}`);
  res.json({
    items: ranked.map(({ _rank, ...rest }) => rest),
    pagination: { page, limit, totalCount, totalPages: Math.max(1, Math.ceil(totalCount / limit)) }
  });
});

// ============================================================================
// 2. CANONICAL FOOD DETAILS & REVISIONS (Staff & Admin)
// ============================================================================
catalogIntelRouter.get('/foods/:id', requireStaff, async (req, res) => {
  const idParam = String(req.params.id).trim();
  let food = null;
  if (objectIdSchema.safeParse(idParam).success) {
    food = await MasterMenuItem.findById(idParam).lean();
  } else if (isMesaFoodId(idParam)) {
    food = await MasterMenuItem.findOne({ mesaFoodId: idParam.toUpperCase() }).lean();
  }
  if (!food) throw new AppError(404, 'NOT_FOUND', 'Master food record not found.');

  // Follow deprecated/merged redirect if applicable
  let redirectedFrom: string | null = null;
  if (food.mergedIntoId) {
    const target = await MasterMenuItem.findById(food.mergedIntoId).lean();
    if (target) {
      redirectedFrom = food.mesaFoodId || String(food._id);
      food = target;
    }
  }

  const [aliases, translations, identifiers, ingredients, mapping, revisions] = await Promise.all([
    FoodAlias.find({ targetType: 'MasterFood', targetId: food._id }).lean(),
    FoodTranslation.find({ targetType: 'MasterFood', targetId: food._id }).lean(),
    FoodIdentifier.find({ targetType: 'MasterFood', targetId: food._id }).lean(),
    food.ingredientIds?.length
      ? MasterIngredient.find({ _id: { $in: food.ingredientIds }, active: true }).select('ingredientId name category dietary').lean()
      : Promise.resolve([]),
    RestaurantCatalogMapping.findOne({ restaurantId: req.staff!.restaurantId, masterFoodId: food._id }).lean(),
    FoodRevision.find({ targetType: 'MasterFood', targetId: food._id }).sort({ revision: -1 }).limit(15).lean()
  ]);

  res.json({
    food,
    redirectedFrom,
    aliases,
    translations,
    identifiers,
    ingredients,
    restaurantMapping: mapping,
    revisions
  });
});

catalogIntelRouter.get('/foods/:id/revisions', requireStaff, async (req, res) => {
  if (!objectIdSchema.safeParse(req.params.id).success) throw new AppError(400, 'INVALID_ID', 'Invalid food ID.');
  const revisions = await FoodRevision.find({ targetType: 'MasterFood', targetId: req.params.id })
    .sort({ revision: -1 })
    .limit(50)
    .lean();
  res.json({ revisions });
});

// ============================================================================
// 3. BARCODE VALIDATION, LOOKUP & MISSING PRODUCT SUBMISSION
// ============================================================================
catalogIntelRouter.get('/barcode/:code', requireStaff, lookupRateLimit, async (req, res) => {
  const rawCode = String(req.params.code || '').trim();
  const validation = validateGtin(rawCode);
  if (!validation.valid) {
    throw new AppError(400, 'INVALID_BARCODE', validation.reason || 'Invalid GTIN/EAN/UPC barcode.');
  }

  // Check restaurant's own menu first
  const restaurantItem = await MenuItem.findOne({
    restaurantId: req.staff!.restaurantId,
    $or: [{ ean: validation.normalized }, { ean: validation.gtin14 }]
  }).lean();

  if (restaurantItem) {
    return res.json({
      validation,
      source: 'restaurant',
      menuItem: restaurantItem,
      lookup: null
    });
  }

  const { result } = await lookupBarcodeAcrossProviders(rawCode, { allowExternal: req.query.external !== 'false' });
  return res.json({
    validation,
    source: result ? result.source : 'not_found',
    menuItem: null,
    lookup: result
  });
});

const submitBarcodeSchema = z.object({
  barcode: z.string().trim().min(8).max(20),
  name: z.string().trim().min(2).max(160),
  brand: z.string().trim().max(120).optional().default(''),
  netQuantity: z.string().trim().max(60).optional().default(''),
  categoryName: z.string().trim().max(80).optional().default('Packaged Beverages & Snacks'),
  dietary: z.enum(['VEG', 'NON_VEG', 'EGG']).default('VEG')
}).strict();

catalogIntelRouter.post('/barcode/submit', requireStaff, requirePermission('canEditMenu'), async (req, res) => {
  const parsed = submitBarcodeSchema.safeParse(req.body);
  if (!parsed.success) throw new AppError(400, 'INVALID_INPUT', parsed.error.issues[0]?.message ?? 'Invalid product details.');

  const validation = validateGtin(parsed.data.barcode);
  if (!validation.valid || !validation.format) {
    throw new AppError(400, 'INVALID_BARCODE', validation.reason || 'Invalid GTIN barcode.');
  }

  const existing = await PackagedProduct.findOne({ gtin14: validation.gtin14 }).lean();
  if (existing) {
    throw new AppError(409, 'DUPLICATE_BARCODE', `Barcode ${validation.normalized} is already registered for "${existing.name}".`);
  }

  const submission = await CatalogReviewQueue.create({
    submissionType: 'PACKAGED_PRODUCT',
    submittedByRestaurantId: req.staff!.restaurantId,
    submittedByUserId: req.staff!.id,
    targetType: 'PackagedProduct',
    payload: {
      gtin14: validation.gtin14,
      rawBarcode: validation.normalized,
      barcodeFormat: validation.format,
      name: sanitizePlainText(parsed.data.name),
      brand: sanitizePlainText(parsed.data.brand),
      netQuantity: sanitizePlainText(parsed.data.netQuantity),
      categoryName: sanitizePlainText(parsed.data.categoryName),
      dietary: parsed.data.dietary
    },
    status: 'PENDING'
  });

  res.status(201).json({
    submission: {
      id: String(submission._id),
      status: submission.status,
      gtin14: validation.gtin14,
      barcodeFormat: validation.format
    }
  });
});

// ============================================================================
// 4. INGREDIENTS & RESTAURANT CORRECTION SUBMISSIONS
// ============================================================================
catalogIntelRouter.get('/ingredients', requireStaff, async (req, res) => {
  const q = typeof req.query.q === 'string' ? req.query.q.trim().slice(0, 80) : '';
  const filter: Record<string, unknown> = { active: true };
  if (q) {
    if (isIngredientId(q)) {
      filter.ingredientId = q.toUpperCase();
    } else {
      const regex = new RegExp(escapeRegex(q), 'i');
      filter.$or = [{ name: regex }, { normalizedName: new RegExp(escapeRegex(normalizeFoodName(q)), 'i') }, { aliases: regex }];
    }
  }
  const ingredients = await MasterIngredient.find(filter).sort({ name: 1 }).limit(100).lean();
  res.json({ ingredients });
});

const submissionSchema = z.object({
  submissionType: z.enum(['NEW_FOOD', 'CORRECTION', 'TRANSLATION']),
  targetId: objectIdSchema.optional().nullable(),
  payload: z.object({
    name: z.string().trim().min(2).max(120).optional(),
    description: z.string().trim().max(500).optional(),
    categoryName: z.string().trim().max(80).optional(),
    dietary: z.enum(['VEG', 'NON_VEG', 'EGG']).optional(),
    language: z.string().trim().max(12).optional(),
    localizedName: z.string().trim().max(140).optional(),
    note: z.string().trim().max(300).optional()
  }).strict()
}).strict();

catalogIntelRouter.post('/submissions', requireStaff, requirePermission('canEditMenu'), async (req, res) => {
  const parsed = submissionSchema.safeParse(req.body);
  if (!parsed.success) throw new AppError(400, 'INVALID_INPUT', parsed.error.issues[0]?.message ?? 'Invalid submission.');

  let candidateTargetId: string | null = null;
  let similarityScore: number | null = null;
  if (parsed.data.submissionType === 'NEW_FOOD' && parsed.data.payload.name) {
    const existing = await MasterMenuItem.find({ active: true }).select('_id name aliases').limit(500).lean();
    for (const item of existing) {
      const cmp = compareFoodNames(parsed.data.payload.name, item.name, item.aliases || []);
      if (cmp.kind !== 'DISTINCT' && (similarityScore === null || cmp.similarityScore > similarityScore)) {
        similarityScore = cmp.similarityScore;
        candidateTargetId = String(item._id);
      }
    }
  }

  const created = await CatalogReviewQueue.create({
    submissionType: parsed.data.submissionType,
    submittedByRestaurantId: req.staff!.restaurantId,
    submittedByUserId: req.staff!.id,
    targetType: 'MasterFood',
    targetId: parsed.data.targetId || null,
    candidateTargetId,
    similarityScore,
    payload: parsed.data.payload,
    status: 'PENDING'
  });

  res.status(201).json({
    submission: {
      id: String(created._id),
      status: created.status,
      candidateTargetId,
      similarityScore
    }
  });
});

// ============================================================================
// 5. RESTAURANT MENU-TO-MASTER LINKING, UNLINKING & CONTROLLED REVISION ADOPTION
// ============================================================================
const linkSchema = z.object({
  masterFoodId: objectIdSchema,
  overriddenFields: z.array(z.string().trim().max(40)).max(20).optional()
}).strict();

catalogIntelRouter.post('/menu/:menuItemId/link', requireStaff, requirePermission('canEditMenu'), async (req, res) => {
  if (!objectIdSchema.safeParse(req.params.menuItemId).success) throw new AppError(400, 'INVALID_ID', 'Invalid menu item ID.');
  const parsed = linkSchema.safeParse(req.body);
  if (!parsed.success) throw new AppError(400, 'INVALID_INPUT', parsed.error.issues[0]?.message ?? 'Select a master food record.');

  const [menuItem, masterFood] = await Promise.all([
    MenuItem.findOne(tenantFilter(req.staff!.restaurantId, { _id: req.params.menuItemId })),
    MasterMenuItem.findOne({ _id: parsed.data.masterFoodId, active: true }).lean()
  ]);
  if (!menuItem) throw new AppError(404, 'NOT_FOUND', 'Menu item not found.');
  if (!masterFood) throw new AppError(404, 'MASTER_NOT_FOUND', 'Master catalog record not found.');

  const overridden = parsed.data.overriddenFields ?? ['name', 'pricePaise', 'variants', 'addons'];
  await MenuItem.updateOne(
    tenantFilter(req.staff!.restaurantId, { _id: menuItem._id }),
    {
      $set: {
        masterItemId: masterFood._id,
        ean: menuItem.ean || masterFood.ean,
        masterRevisionAdopted: masterFood.revision ?? 1,
        overriddenFields: overridden,
        catalogLinkStatus: 'LINKED'
      }
    }
  );

  const mapping = await RestaurantCatalogMapping.findOneAndUpdate(
    { restaurantId: req.staff!.restaurantId, menuItemId: menuItem._id },
    {
      $set: {
        masterFoodId: masterFood._id,
        adoptedRevision: masterFood.revision ?? 1,
        overriddenFields: overridden,
        status: 'ACTIVE',
        lastSyncedAt: new Date()
      }
    },
    { upsert: true, returnDocument: 'after' }
  ).lean();

  res.json({ mapping, masterRevision: masterFood.revision ?? 1 });
});

catalogIntelRouter.delete('/menu/:menuItemId/link', requireStaff, requirePermission('canEditMenu'), async (req, res) => {
  if (!objectIdSchema.safeParse(req.params.menuItemId).success) throw new AppError(400, 'INVALID_ID', 'Invalid menu item ID.');
  const menuItem = await MenuItem.findOneAndUpdate(
    tenantFilter(req.staff!.restaurantId, { _id: req.params.menuItemId }),
    { $set: { masterItemId: null, catalogLinkStatus: 'UNLINKED', masterRevisionAdopted: null } },
    { returnDocument: 'after' }
  );
  if (!menuItem) throw new AppError(404, 'NOT_FOUND', 'Menu item not found.');

  await RestaurantCatalogMapping.updateOne(
    { restaurantId: req.staff!.restaurantId, menuItemId: menuItem._id },
    { $set: { masterFoodId: null, status: 'UNLINKED', lastSyncedAt: new Date() } }
  );
  res.json({ unlinked: true, menuItemId: String(menuItem._id) });
});

const adoptSchema = z.object({
  fields: z.array(z.enum(['description', 'translations', 'nutrition', 'servingLabel', 'dietary', 'imageUrl'])).min(1)
}).strict();

catalogIntelRouter.post('/menu/:menuItemId/adopt-revision', requireStaff, requirePermission('canEditMenu'), async (req, res) => {
  if (!objectIdSchema.safeParse(req.params.menuItemId).success) throw new AppError(400, 'INVALID_ID', 'Invalid menu item ID.');
  const parsed = adoptSchema.safeParse(req.body);
  if (!parsed.success) throw new AppError(400, 'INVALID_INPUT', 'Select at least one metadata field to adopt.');

  const menuItem = await MenuItem.findOne(tenantFilter(req.staff!.restaurantId, { _id: req.params.menuItemId })).lean();
  if (!menuItem || !menuItem.masterItemId) throw new AppError(404, 'NOT_LINKED', 'Menu item is not linked to a master record.');

  const master = await MasterMenuItem.findById(menuItem.masterItemId).lean();
  if (!master) throw new AppError(404, 'MASTER_NOT_FOUND', 'Linked master record not found.');

  const updates: Record<string, unknown> = { masterRevisionAdopted: master.revision ?? 1 };
  for (const field of parsed.data.fields) {
    if (field === 'description') updates.description = master.description;
    if (field === 'translations' && master.translations) updates.translations = master.translations;
    if (field === 'nutrition' && master.nutrition) updates.nutrition = master.nutrition;
    if (field === 'servingLabel') updates.servingLabel = master.servingLabel || '';
    if (field === 'dietary') updates.dietary = master.dietary;
    if (field === 'imageUrl' && master.imageUrl) updates.imageUrl = master.imageUrl;
  }

  const updated = await MenuItem.findOneAndUpdate(
    tenantFilter(req.staff!.restaurantId, { _id: menuItem._id }),
    { $set: updates },
    { returnDocument: 'after' }
  ).lean();

  await RestaurantCatalogMapping.updateOne(
    { restaurantId: req.staff!.restaurantId, menuItemId: menuItem._id },
    { $set: { adoptedRevision: master.revision ?? 1, lastSyncedAt: new Date() } }
  );

  res.json({ menuItem: updated, adoptedRevision: master.revision ?? 1 });
});

// ============================================================================
// 6. BULK CSV EXPORT & IMPORT (with formula injection protection & dry-run)
// ============================================================================
catalogIntelRouter.get('/import-template.csv', requireStaff, (_req, res) => {
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', 'attachment; filename="mesa-menu-import-template.csv"');
  res.send(getCsvImportTemplate());
});

catalogIntelRouter.get('/export.csv', requireStaff, async (req, res) => {
  const restaurantId = req.staff!.restaurantId;
  const [items, categories, masters] = await Promise.all([
    MenuItem.find(tenantFilter(restaurantId)).sort({ displayOrder: 1, name: 1 }).limit(1000).lean(),
    Category.find(tenantFilter(restaurantId)).select('_id name').lean(),
    MasterMenuItem.find({ active: true }).select('_id mesaFoodId').lean()
  ]);
  const catMap = new Map(categories.map((c) => [String(c._id), c.name]));
  const masterMap = new Map(masters.map((m) => [String(m._id), m.mesaFoodId || '']));

  const csv = buildMenuCsv(items.map((item) => ({
    menuItemId: String(item._id),
    name: item.name,
    category: catMap.get(String(item.categoryId)) || 'General',
    priceRupees: (item.pricePaise / 100).toFixed(2),
    dietary: item.dietary || 'VEG',
    servingLabel: item.servingLabel || '',
    eanOrDin: item.ean || '',
    mesaFoodId: item.masterItemId ? (masterMap.get(String(item.masterItemId)) || '') : '',
    catalogLinkStatus: item.catalogLinkStatus || (item.masterItemId ? 'LINKED' : 'CUSTOM'),
    available: item.available ? 'true' : 'false'
  })));

  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', 'attachment; filename="mesa-menu-export.csv"');
  res.send(csv);
});

const csvImportSchema = z.object({
  csvText: z.string().min(1).max(300_000),
  dryRun: z.boolean().default(true),
  overwriteExistingPrices: z.boolean().default(false)
}).strict();

catalogIntelRouter.post('/import.csv', requireStaff, requirePermission('canEditMenu'), async (req, res) => {
  const parsed = csvImportSchema.safeParse(req.body);
  if (!parsed.success) throw new AppError(400, 'INVALID_INPUT', parsed.error.issues[0]?.message ?? 'Provide valid CSV text.');

  const report = parseMenuCsvImport(parsed.data.csvText, 300);
  const restaurantId = req.staff!.restaurantId;
  const [existingMenus, existingCategories, masterItems] = await Promise.all([
    MenuItem.find(tenantFilter(restaurantId)).select('_id name ean masterItemId').lean(),
    Category.find(tenantFilter(restaurantId)).lean(),
    MasterMenuItem.find({ active: true }).select('_id ean name normalizedName').lean()
  ]);

  const existingByName = new Map(existingMenus.map((m) => [normalizeFoodName(m.name), m]));
  const masterByEan = new Map(masterItems.map((m) => [m.ean.toUpperCase(), m]));
  const masterByNorm = new Map(masterItems.map((m) => [m.normalizedName || normalizeFoodName(m.name), m]));
  const catByName = new Map(existingCategories.map((c) => [c.name.trim().toLowerCase(), c]));

  let createdCount = 0;
  let updatedCount = 0;
  let skippedDuplicates = 0;
  const previewRows: { rowNumber: number; name: string; action: 'create' | 'update' | 'skip'; matchedMasterId: string | null }[] = [];

  for (const row of report.validRows) {
    const normName = normalizeFoodName(row.name);
    const existingMenu = existingByName.get(normName);
    const matchedMaster = (row.eanOrDin ? masterByEan.get(row.eanOrDin) : undefined) || masterByNorm.get(normName);

    if (existingMenu) {
      if (parsed.data.overwriteExistingPrices) {
        previewRows.push({ rowNumber: row.rowNumber, name: row.name, action: 'update', matchedMasterId: matchedMaster ? String(matchedMaster._id) : null });
        if (!parsed.data.dryRun) {
          await MenuItem.updateOne(
            tenantFilter(restaurantId, { _id: existingMenu._id }),
            {
              $set: {
                pricePaise: row.pricePaise,
                ...(matchedMaster && !existingMenu.masterItemId
                  ? { masterItemId: matchedMaster._id, catalogLinkStatus: 'LINKED' }
                  : {})
              }
            }
          );
        }
        updatedCount++;
      } else {
        previewRows.push({ rowNumber: row.rowNumber, name: row.name, action: 'skip', matchedMasterId: matchedMaster ? String(matchedMaster._id) : null });
        skippedDuplicates++;
      }
      continue;
    }

    previewRows.push({ rowNumber: row.rowNumber, name: row.name, action: 'create', matchedMasterId: matchedMaster ? String(matchedMaster._id) : null });
    if (!parsed.data.dryRun) {
      const catKey = row.category.trim().toLowerCase();
      let cat = catByName.get(catKey);
      if (!cat) {
        const createdCat = await Category.create({ restaurantId, name: row.category, displayOrder: catByName.size });
        cat = createdCat.toObject() as unknown as typeof existingCategories[number];
        catByName.set(catKey, cat);
      }
      const createdMenu = await MenuItem.create({
        restaurantId,
        categoryId: cat._id,
        masterItemId: matchedMaster?._id || null,
        ean: row.eanOrDin || matchedMaster?.ean || '',
        name: row.name,
        description: row.description,
        pricePaise: row.pricePaise,
        dietary: row.dietary,
        servingLabel: row.servingLabel,
        catalogLinkStatus: matchedMaster ? 'LINKED' : 'CUSTOM'
      });
      existingByName.set(normName, { _id: createdMenu._id, name: createdMenu.name, ean: createdMenu.ean, masterItemId: createdMenu.masterItemId } as typeof existingMenus[number]);
    }
    createdCount++;
  }

  res.json({
    dryRun: parsed.data.dryRun,
    summary: {
      totalValidRows: report.validRows.length,
      errorCount: report.errors.length,
      createdCount,
      updatedCount,
      skippedDuplicates,
      formulaNeutralizedCount: report.formulaNeutralizedCount
    },
    errors: report.errors,
    previewRows
  });
});

// ============================================================================
// 7. MASTER CATALOG ADMINISTRATION (Strictly Platform Admin Only)
// ============================================================================
const adminCreateFoodSchema = z.object({
  recordType: z.enum(['PREPARED_DISH', 'PACKAGED_PRODUCT']).default('PREPARED_DISH'),
  ean: z.string().trim().min(1).max(32),
  name: z.string().trim().min(2).max(120),
  aliases: z.array(z.string().trim().min(1).max(120)).max(30).default([]),
  description: z.string().trim().max(500).default(''),
  defaultCategoryName: z.string().trim().min(2).max(80),
  subCategory: z.string().trim().max(80).default(''),
  dietary: z.enum(['VEG', 'NON_VEG', 'EGG']).default('VEG'),
  servingLabel: z.string().trim().max(40).default(''),
  suggestedPricePaise: z.number().int().min(0).max(100_000_000).default(0),
  cuisineTags: z.array(z.string().trim().max(40)).max(15).default([]),
  verificationStatus: z.enum(verificationStatuses).default('VERIFIED')
}).strict();

catalogIntelRouter.post('/admin/foods', requireCatalogAdmin, async (req, res) => {
  const parsed = adminCreateFoodSchema.safeParse(req.body);
  if (!parsed.success) throw new AppError(400, 'INVALID_INPUT', parsed.error.issues[0]?.message ?? 'Invalid master food input.');

  if (parsed.data.recordType === 'PACKAGED_PRODUCT') {
    const gtin = validateGtin(parsed.data.ean);
    if (!gtin.valid) throw new AppError(400, 'INVALID_BARCODE', gtin.reason || 'Invalid packaged product GTIN.');
  }

  const mesaFoodId = generateMesaFoodId();
  const normalizedName = normalizeFoodName(parsed.data.name);
  const created = await MasterMenuItem.create({
    mesaFoodId,
    recordType: parsed.data.recordType,
    ean: parsed.data.ean.toUpperCase(),
    name: parsed.data.name,
    normalizedName,
    aliases: parsed.data.aliases,
    description: parsed.data.description,
    defaultCategoryName: parsed.data.defaultCategoryName,
    subCategory: parsed.data.subCategory,
    dietary: parsed.data.dietary,
    servingLabel: parsed.data.servingLabel,
    suggestedPricePaise: parsed.data.suggestedPricePaise,
    cuisineTags: parsed.data.cuisineTags,
    isPackagedGood: parsed.data.recordType === 'PACKAGED_PRODUCT',
    verificationStatus: parsed.data.verificationStatus,
    revision: 1,
    active: true
  });

  await Promise.all([
    FoodIdentifier.create({
      namespace: 'MESA_FOOD',
      value: mesaFoodId,
      targetType: 'MasterFood',
      targetId: created._id,
      isPrimary: true,
      status: 'ACTIVE'
    }),
    FoodRevision.create({
      targetType: 'MasterFood',
      targetId: created._id,
      revision: 1,
      action: 'CREATE',
      actorType: 'PLATFORM_ADMIN',
      actorId: 'platform_admin',
      after: created.toObject(),
      reason: 'Created via Master Catalog Admin API'
    }),
    PlatformAdminAudit.create({
      actor: 'platform_admin',
      action: 'master_catalog.food_created',
      targetType: 'master_menu_item',
      targetId: String(created._id),
      reason: `Created ${mesaFoodId} (${created.name})`
    })
  ]);

  res.status(201).json({ food: created });
});

const adminUpdateFoodSchema = adminCreateFoodSchema.partial().extend({
  expectedRevision: z.number().int().min(1),
  reason: z.string().trim().max(300).default('Master metadata update')
}).strict();

catalogIntelRouter.patch('/admin/foods/:id', requireCatalogAdmin, async (req, res) => {
  if (!objectIdSchema.safeParse(req.params.id).success) throw new AppError(400, 'INVALID_ID', 'Invalid master food ID.');
  const parsed = adminUpdateFoodSchema.safeParse(req.body);
  if (!parsed.success) throw new AppError(400, 'INVALID_INPUT', parsed.error.issues[0]?.message ?? 'Invalid update.');

  const { expectedRevision, reason, ...fields } = parsed.data;
  const before = await MasterMenuItem.findById(req.params.id).lean();
  if (!before) throw new AppError(404, 'NOT_FOUND', 'Master food not found.');

  const updateSet: Record<string, unknown> = { ...fields };
  if (fields.name) updateSet.normalizedName = normalizeFoodName(fields.name);

  const updated = await MasterMenuItem.findOneAndUpdate(
    { _id: before._id, $or: [{ revision: expectedRevision }, ...(expectedRevision === 1 ? [{ revision: { $exists: false } }] : [])] },
    { $set: updateSet, $inc: { revision: 1 } },
    { returnDocument: 'after' }
  ).lean();

  if (!updated) {
    throw new AppError(409, 'REVISION_CONFLICT', 'Master food record was modified by another admin. Reload and try again.');
  }

  await FoodRevision.create({
    targetType: 'MasterFood',
    targetId: updated._id,
    revision: updated.revision ?? expectedRevision + 1,
    action: 'UPDATE',
    actorType: 'PLATFORM_ADMIN',
    before,
    after: updated,
    reason
  });

  res.json({ food: updated });
});

catalogIntelRouter.post('/admin/foods/:id/restore/:revision', requireCatalogAdmin, async (req, res) => {
  if (!objectIdSchema.safeParse(req.params.id).success) throw new AppError(400, 'INVALID_ID', 'Invalid master food ID.');
  const targetRevisionNum = Number(req.params.revision);
  if (!Number.isInteger(targetRevisionNum) || targetRevisionNum < 1) throw new AppError(400, 'INVALID_REVISION', 'Invalid revision number.');

  const [current, revDoc] = await Promise.all([
    MasterMenuItem.findById(req.params.id).lean(),
    FoodRevision.findOne({ targetType: 'MasterFood', targetId: req.params.id, revision: targetRevisionNum }).lean()
  ]);
  if (!current || !revDoc) throw new AppError(404, 'NOT_FOUND', 'Food or revision snapshot not found.');

  const snap = revDoc.after as Record<string, unknown>;
  const updated = await MasterMenuItem.findOneAndUpdate(
    { _id: current._id, revision: current.revision ?? 1 },
    {
      $set: {
        name: snap.name,
        normalizedName: normalizeFoodName(String(snap.name || current.name)),
        description: snap.description ?? '',
        defaultCategoryName: snap.defaultCategoryName ?? current.defaultCategoryName,
        dietary: snap.dietary ?? current.dietary,
        aliases: snap.aliases ?? []
      },
      $inc: { revision: 1 }
    },
    { returnDocument: 'after' }
  ).lean();

  if (!updated) throw new AppError(409, 'REVISION_CONFLICT', 'Concurrent edit prevented restore.');

  await FoodRevision.create({
    targetType: 'MasterFood',
    targetId: updated._id,
    revision: updated.revision ?? 2,
    action: 'RESTORE',
    actorType: 'PLATFORM_ADMIN',
    before: current,
    after: updated,
    reason: `Restored metadata from revision ${targetRevisionNum}`
  });

  res.json({ food: updated });
});

catalogIntelRouter.post('/admin/foods/merge', requireCatalogAdmin, async (req, res) => {
  const parsed = z.object({
    sourceId: objectIdSchema,
    targetId: objectIdSchema,
    reason: z.string().trim().max(300).default('Duplicate canonical merge')
  }).strict().safeParse(req.body);
  if (!parsed.success || parsed.data.sourceId === parsed.data.targetId) {
    throw new AppError(400, 'INVALID_INPUT', 'Provide two distinct master food IDs to merge.');
  }

  const [source, target] = await Promise.all([
    MasterMenuItem.findById(parsed.data.sourceId).lean(),
    MasterMenuItem.findById(parsed.data.targetId).lean()
  ]);
  if (!source || !target) throw new AppError(404, 'NOT_FOUND', 'Source or target master food not found.');

  const updatedSource = await MasterMenuItem.findByIdAndUpdate(
    source._id,
    {
      $set: { active: false, verificationStatus: 'DEPRECATED', mergedIntoId: target._id },
      $inc: { revision: 1 }
    },
    { returnDocument: 'after' }
  ).lean();

  await Promise.all([
    FoodAlias.updateOne(
      { targetType: 'MasterFood', targetId: target._id, normalizedAlias: normalizeFoodName(source.name) },
      { $setOnInsert: { alias: source.name, verificationStatus: 'VERIFIED' } },
      { upsert: true }
    ),
    source.mesaFoodId
      ? FoodIdentifier.updateOne(
          { namespace: 'MESA_FOOD', value: source.mesaFoodId },
          { $set: { status: 'REDIRECT', targetId: target._id } }
        )
      : Promise.resolve(),
    FoodRevision.create({
      targetType: 'MasterFood',
      targetId: source._id,
      revision: updatedSource?.revision ?? 2,
      action: 'MERGE',
      actorType: 'PLATFORM_ADMIN',
      before: source,
      after: updatedSource,
      reason: `${parsed.data.reason} -> merged into ${target.mesaFoodId || String(target._id)}`
    })
  ]);

  res.json({ merged: true, sourceId: String(source._id), targetId: String(target._id) });
});

catalogIntelRouter.post('/admin/ingredients', requireCatalogAdmin, async (req, res) => {
  const parsed = z.object({
    name: z.string().trim().min(2).max(120),
    category: z.string().trim().max(80).default('General'),
    dietary: z.enum(['VEG', 'NON_VEG', 'EGG']).default('VEG'),
    aliases: z.array(z.string().trim().max(120)).max(20).default([])
  }).strict().safeParse(req.body);
  if (!parsed.success) throw new AppError(400, 'INVALID_INPUT', 'Invalid ingredient payload.');

  const ingredientId = generateIngredientId();
  const created = await MasterIngredient.create({
    ingredientId,
    name: parsed.data.name,
    normalizedName: normalizeFoodName(parsed.data.name),
    category: parsed.data.category,
    dietary: parsed.data.dietary,
    aliases: parsed.data.aliases,
    verificationStatus: 'VERIFIED'
  });
  await FoodIdentifier.create({
    namespace: 'INGREDIENT',
    value: ingredientId,
    targetType: 'MasterIngredient',
    targetId: created._id,
    isPrimary: true,
    status: 'ACTIVE'
  });
  res.status(201).json({ ingredient: created });
});

catalogIntelRouter.post('/admin/translations', requireCatalogAdmin, async (req, res) => {
  const parsed = z.object({
    targetType: z.enum(['MasterFood', 'MasterIngredient', 'PackagedProduct']).default('MasterFood'),
    targetId: objectIdSchema,
    language: z.string().trim().min(2).max(12).toLowerCase(),
    name: z.string().trim().min(1).max(140),
    description: z.string().trim().max(500).default(''),
    verificationStatus: z.enum(['VERIFIED', 'PROVISIONAL', 'AUTO_TRANSLATED']).default('VERIFIED')
  }).strict().safeParse(req.body);
  if (!parsed.success) throw new AppError(400, 'INVALID_INPUT', 'Invalid translation payload.');

  const doc = await FoodTranslation.findOneAndUpdate(
    { targetType: parsed.data.targetType, targetId: parsed.data.targetId, language: parsed.data.language },
    {
      $set: {
        name: parsed.data.name,
        description: parsed.data.description,
        verificationStatus: parsed.data.verificationStatus,
        reviewedAt: parsed.data.verificationStatus === 'VERIFIED' ? new Date() : null,
        reviewedBy: parsed.data.verificationStatus === 'VERIFIED' ? 'platform_admin' : ''
      }
    },
    { upsert: true, returnDocument: 'after' }
  ).lean();

  if (parsed.data.targetType === 'MasterFood' && (parsed.data.language === 'hi' || parsed.data.language === 'mr')) {
    await MasterMenuItem.updateOne(
      { _id: parsed.data.targetId },
      { $set: { [`translations.${parsed.data.language}`]: { name: parsed.data.name, description: parsed.data.description } } }
    );
  }

  res.status(201).json({ translation: doc });
});

catalogIntelRouter.get('/admin/duplicates', requireCatalogAdmin, async (_req, res) => {
  const foods = await MasterMenuItem.find({ active: true, mergedIntoId: null })
    .select('_id mesaFoodId name aliases defaultCategoryName')
    .limit(300)
    .lean();
  const candidates: { aId: string; aName: string; bId: string; bName: string; similarityScore: number; reason: string }[] = [];
  for (let i = 0; i < foods.length; i++) {
    for (let j = i + 1; j < foods.length; j++) {
      const cmp = compareFoodNames(foods[i]!.name, foods[j]!.name, foods[j]!.aliases || []);
      if (cmp.kind !== 'DISTINCT') {
        candidates.push({
          aId: String(foods[i]!._id),
          aName: foods[i]!.name,
          bId: String(foods[j]!._id),
          bName: foods[j]!.name,
          similarityScore: cmp.similarityScore,
          reason: cmp.reason
        });
      }
    }
  }
  res.json({ candidates: candidates.sort((a, b) => b.similarityScore - a.similarityScore).slice(0, 100) });
});

catalogIntelRouter.get('/admin/review-queue', requireCatalogAdmin, async (req, res) => {
  const status: 'PENDING' | 'APPROVED' | 'REJECTED' =
    req.query.status === 'APPROVED' || req.query.status === 'REJECTED' ? req.query.status : 'PENDING';
  const items = await CatalogReviewQueue.find({ status }).sort({ createdAt: 1 }).limit(100).lean();
  res.json({ items });
});

catalogIntelRouter.post('/admin/review-queue/:id/decision', requireCatalogAdmin, async (req, res) => {
  if (!objectIdSchema.safeParse(req.params.id).success) throw new AppError(400, 'INVALID_ID', 'Invalid queue item ID.');
  const parsed = z.object({
    decision: z.enum(['APPROVED', 'REJECTED']),
    note: z.string().trim().max(400).default('')
  }).strict().safeParse(req.body);
  if (!parsed.success) throw new AppError(400, 'INVALID_INPUT', 'Choose APPROVED or REJECTED.');

  const queueItem = await CatalogReviewQueue.findOneAndUpdate(
    { _id: req.params.id, status: 'PENDING' },
    { $set: { status: parsed.data.decision, reviewNote: parsed.data.note, reviewerId: 'platform_admin', reviewedAt: new Date() } },
    { returnDocument: 'after' }
  ).lean();
  if (!queueItem) throw new AppError(404, 'NOT_FOUND', 'Pending review item not found.');

  if (parsed.data.decision === 'APPROVED' && queueItem.submissionType === 'PACKAGED_PRODUCT') {
    const p = queueItem.payload as Record<string, string>;
    await PackagedProduct.updateOne(
      { gtin14: p.gtin14 },
      {
        $setOnInsert: {
          gtin14: p.gtin14,
          rawBarcode: p.rawBarcode,
          barcodeFormat: p.barcodeFormat,
          barcodeValid: true,
          identityVerified: true,
          name: p.name,
          brand: p.brand || '',
          netQuantity: p.netQuantity || '',
          categoryName: p.categoryName || 'Packaged Beverages & Snacks',
          dietary: p.dietary || 'VEG',
          verificationStatus: 'VERIFIED',
          provenance: { sourceName: 'restaurant_submission', reviewerId: 'platform_admin', reviewedAt: new Date() }
        }
      },
      { upsert: true }
    );
  }

  res.json({ item: queueItem });
});

catalogIntelRouter.get('/admin/categories', requireCatalogAdmin, async (_req, res) => {
  const categories = await FoodCategory.find({ active: true }).sort({ displayOrder: 1, name: 1 }).lean();
  res.json({ categories });
});
