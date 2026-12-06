import { Router } from 'express';
import multer from 'multer';
import { z } from 'zod';
import { Category } from '../models/Category.js';
import { MenuItem } from '../models/MenuItem.js';
import { Order } from '../models/Order.js';
import { requirePermission, requireRoles, requireStaff } from '../middleware/auth.js';
import { getOrderSocket } from './orders.js';
import { saveMenuImage } from '../services/imageStorage.js';
import { AppError } from '../utils/errors.js';
import { objectIdSchema, sanitizePlainText } from '../utils/validation.js';
import { tenantFilter } from '../utils/tenant.js';
import { recordMasterPriceFeedback } from '../utils/masterCatalogLearner.js';

const translationFields = {
  name: z.string().trim().max(120).transform((value) => sanitizePlainText(value)),
  description: z.string().trim().max(500).transform((value) => sanitizePlainText(value))
};
const translationEntrySchema = z.object({
  name: translationFields.name.default(''),
  description: translationFields.description.default('')
}).default({ name: '', description: '' });

const translationsSchema = z.object({
  hi: translationEntrySchema,
  mr: translationEntrySchema
}).optional();
const translationEntryPatch = z.strictObject(translationFields).partial();
const translationsPatch = z.strictObject({ hi: translationEntryPatch, mr: translationEntryPatch }).partial();

export const categoryRouter = Router();
const categoryInput = z.object({ name: z.string().trim().min(1).max(80), description: z.string().trim().max(300).default(''), displayOrder: z.number().int().min(0).max(10000).default(0), active: z.boolean().default(true), translations: translationsSchema });
const categoryPatch = z.strictObject({
  name: categoryInput.shape.name,
  description: categoryInput.shape.description.removeDefault(),
  displayOrder: categoryInput.shape.displayOrder.removeDefault(),
  active: categoryInput.shape.active.removeDefault(),
  translations: translationsPatch
}).partial();

// The validated object fields are translations and nutrition. Update just their
// supplied leaves, while explicit arrays replace the option lists.
function catalogPatchFields(fields: Record<string, unknown>, parent = ''): Record<string, unknown> {
  const updates: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(fields)) {
    if (value === undefined) continue;
    const field = parent ? `${parent}.${key}` : key;
    if (value !== null && typeof value === 'object' && !Array.isArray(value)) {
      Object.assign(updates, catalogPatchFields(value as Record<string, unknown>, field));
    } else {
      updates[field] = value;
    }
  }
  return updates;
}

const CATEGORY_MODIFIERS = new Set(['chinese', 'indian', 'south', 'north', 'tandoor', 'continental', 'italian', 'thai', 'hot', 'cold', 'soft', 'veg', 'non']);
const CATEGORY_SYNONYMS: Record<string, string> = {
  nashta: 'breakfast',
  appetizers: 'starters',
  starter: 'starters',
  drinks: 'beverages',
  beverage: 'beverages',
  sweets: 'desserts',
  dessert: 'desserts',
  deserts: 'desserts',
  bread: 'breads',
  roti: 'breads',
  rotis: 'breads',
  parathas: 'breads',
  paratha: 'breads'
};

function categoryTokens(name: string): { core: Set<string>; modifiers: Set<string>; clean: string } {
  const words = name
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter(Boolean);
  const core = new Set<string>();
  const modifiers = new Set<string>();
  for (const w of words) {
    if (CATEGORY_MODIFIERS.has(w)) {
      modifiers.add(w);
    } else {
      core.add(CATEGORY_SYNONYMS[w] ?? w);
    }
  }
  return { core, modifiers, clean: words.join(' ') };
}

function areCategoriesSimilar(nameA: string, nameB: string): boolean {
  const a = categoryTokens(nameA);
  const b = categoryTokens(nameB);
  if (!a.clean || !b.clean) return false;
  if (a.clean === b.clean) return true;
  if (a.modifiers.size !== b.modifiers.size) return false;
  for (const m of a.modifiers) {
    if (!b.modifiers.has(m)) return false;
  }
  if (a.core.size === 0 || b.core.size === 0) return false;
  let shared = 0;
  for (const t of a.core) {
    if (b.core.has(t)) shared += 1;
  }
  return shared > 0 && shared === Math.min(a.core.size, b.core.size);
}

categoryRouter.use(requireStaff, requireRoles('owner', 'manager', 'staff', 'cashier', 'waiter'));
categoryRouter.get('/', async (req, res) => {
  const restaurantId = req.staff!.restaurantId;
  const [categories, menuItems, recentOrders] = await Promise.all([
    Category.find(tenantFilter(restaurantId)).sort({ displayOrder: 1, name: 1 }).lean(),
    MenuItem.find(tenantFilter(restaurantId)).select('_id categoryId').lean(),
    Order.find({ restaurantId, status: { $ne: 'REJECTED' } })
      .sort({ createdAt: -1 })
      .limit(1000)
      .select('items.menuItemId items.quantity items.subtotalPaise')
      .lean()
  ]);

  const itemToCategory = new Map<string, string>();
  const dishCounts = new Map<string, number>();
  for (const item of menuItems) {
    const catId = String(item.categoryId);
    itemToCategory.set(String(item._id), catId);
    dishCounts.set(catId, (dishCounts.get(catId) ?? 0) + 1);
  }

  const orderStats = new Map<string, { orderCount: number; revenuePaise: number }>();
  for (const order of recentOrders) {
    for (const line of order.items ?? []) {
      const catId = itemToCategory.get(String(line.menuItemId));
      if (!catId) continue;
      const cur = orderStats.get(catId) ?? { orderCount: 0, revenuePaise: 0 };
      cur.orderCount += line.quantity ?? 1;
      cur.revenuePaise += line.subtotalPaise ?? 0;
      orderStats.set(catId, cur);
    }
  }

  const byCategoryId: Record<string, { dishCount: number; orderCount: number; revenuePaise: number }> = {};
  for (const cat of categories) {
    const id = String(cat._id);
    const stats = orderStats.get(id);
    byCategoryId[id] = {
      dishCount: dishCounts.get(id) ?? 0,
      orderCount: stats?.orderCount ?? 0,
      revenuePaise: stats?.revenuePaise ?? 0
    };
  }

  const duplicateSuggestions: Array<{
    sourceId: string;
    sourceName: string;
    sourceDishCount: number;
    targetId: string;
    targetName: string;
    targetDishCount: number;
  }> = [];

  for (let i = 0; i < categories.length; i += 1) {
    for (let j = i + 1; j < categories.length; j += 1) {
      const a = categories[i]!;
      const b = categories[j]!;
      if (!areCategoriesSimilar(a.name, b.name)) continue;
      const countA = dishCounts.get(String(a._id)) ?? 0;
      const countB = dishCounts.get(String(b._id)) ?? 0;
      const [source, sourceCount, target, targetCount] = countA <= countB
        ? [a, countA, b, countB]
        : [b, countB, a, countA];
      duplicateSuggestions.push({
        sourceId: String(source._id),
        sourceName: source.name,
        sourceDishCount: sourceCount,
        targetId: String(target._id),
        targetName: target.name,
        targetDishCount: targetCount
      });
    }
  }

  res.json({ categories, insights: { byCategoryId }, duplicateSuggestions });
});

categoryRouter.post('/auto-optimize', requirePermission('canEditMenu'), async (req, res) => {
  const restaurantId = req.staff!.restaurantId;
  const [categories, menuItems, recentOrders] = await Promise.all([
    Category.find(tenantFilter(restaurantId)).sort({ displayOrder: 1, name: 1 }).lean(),
    MenuItem.find(tenantFilter(restaurantId)).select('_id categoryId').lean(),
    Order.find({ restaurantId, status: { $ne: 'REJECTED' } })
      .sort({ createdAt: -1 })
      .limit(1000)
      .select('items.menuItemId items.quantity')
      .lean()
  ]);

  const itemToCategory = new Map<string, string>();
  const dishCounts = new Map<string, number>();
  for (const item of menuItems) {
    const catId = String(item.categoryId);
    itemToCategory.set(String(item._id), catId);
    dishCounts.set(catId, (dishCounts.get(catId) ?? 0) + 1);
  }

  const orderCounts = new Map<string, number>();
  for (const order of recentOrders) {
    for (const line of order.items ?? []) {
      const catId = itemToCategory.get(String(line.menuItemId));
      if (!catId) continue;
      orderCounts.set(catId, (orderCounts.get(catId) ?? 0) + (line.quantity ?? 1));
    }
  }

  const sorted = [...categories].sort((a, b) => {
    const aId = String(a._id);
    const bId = String(b._id);
    const aDishes = dishCounts.get(aId) ?? 0;
    const bDishes = dishCounts.get(bId) ?? 0;
    const aHasDishes = a.active && aDishes > 0 ? 1 : 0;
    const bHasDishes = b.active && bDishes > 0 ? 1 : 0;
    if (aHasDishes !== bHasDishes) return bHasDishes - aHasDishes;

    const aOrders = orderCounts.get(aId) ?? 0;
    const bOrders = orderCounts.get(bId) ?? 0;
    if (aOrders !== bOrders) return bOrders - aOrders;
    if (aDishes !== bDishes) return bDishes - aDishes;
    return (a.displayOrder ?? 0) - (b.displayOrder ?? 0);
  });

  if (sorted.length > 0) {
    await Category.bulkWrite(
      sorted.map((cat, index) => ({
        updateOne: {
          filter: tenantFilter(restaurantId, { _id: cat._id }),
          update: { $set: { displayOrder: index } }
        }
      }))
    );
  }

  res.json({ optimizedCount: sorted.length });
});

categoryRouter.post('/cleanup-empty', requirePermission('canEditMenu'), async (req, res) => {
  const restaurantId = req.staff!.restaurantId;
  const [categories, menuItems] = await Promise.all([
    Category.find(tenantFilter(restaurantId)).select('_id').lean(),
    MenuItem.find(tenantFilter(restaurantId)).select('categoryId').lean()
  ]);
  const nonEmptyIds = new Set(menuItems.map((item) => String(item.categoryId)));
  const emptyIds = categories.filter((c) => !nonEmptyIds.has(String(c._id))).map((c) => c._id);
  if (emptyIds.length === 0) {
    return res.json({ deletedCount: 0 });
  }
  const result = await Category.deleteMany(tenantFilter(restaurantId, { _id: { $in: emptyIds } }));
  res.json({ deletedCount: result.deletedCount ?? emptyIds.length });
});

categoryRouter.post('/:sourceId/merge', requirePermission('canEditMenu'), async (req, res) => {
  if (!objectIdSchema.safeParse(req.params.sourceId).success) {
    throw new AppError(400, 'INVALID_ID', 'Invalid source category identifier.');
  }
  const parsed = z.object({ targetId: objectIdSchema }).safeParse(req.body);
  if (!parsed.success) throw new AppError(400, 'INVALID_INPUT', 'Select a valid target category.');
  if (parsed.data.targetId === req.params.sourceId) {
    throw new AppError(400, 'INVALID_INPUT', 'Choose a different target category to merge into.');
  }

  const restaurantId = req.staff!.restaurantId;
  const [source, target] = await Promise.all([
    Category.findOne(tenantFilter(restaurantId, { _id: req.params.sourceId })),
    Category.findOne(tenantFilter(restaurantId, { _id: parsed.data.targetId }))
  ]);
  if (!source || !target) throw new AppError(404, 'NOT_FOUND', 'Category not found.');

  const moved = await MenuItem.updateMany(
    tenantFilter(restaurantId, { categoryId: source._id }),
    { $set: { categoryId: target._id } }
  );
  await Category.deleteOne(tenantFilter(restaurantId, { _id: source._id }));

  res.json({
    movedItemsCount: moved.modifiedCount ?? 0,
    targetId: String(target._id),
    deletedSourceId: String(source._id)
  });
});
categoryRouter.post('/', requirePermission('canEditMenu'), async (req, res) => {
  const parsed = categoryInput.safeParse(req.body);
  if (!parsed.success) throw new AppError(400, 'INVALID_INPUT', parsed.error.issues[0]?.message ?? 'Invalid category.');
  const category = await Category.create({ ...parsed.data, restaurantId: req.staff!.restaurantId });
  res.status(201).json({ category });
});
categoryRouter.patch('/:id', requirePermission('canEditMenu'), async (req, res) => {
  if (!objectIdSchema.safeParse(req.params.id).success) throw new AppError(400, 'INVALID_ID', 'Invalid category identifier.');
  const parsed = categoryPatch.safeParse(req.body);
  const fields = parsed.success ? catalogPatchFields(parsed.data) : {};
  if (Object.keys(fields).length === 0) throw new AppError(400, 'INVALID_INPUT', 'Provide at least one valid category field.');
  const category = await Category.findOneAndUpdate(tenantFilter(req.staff!.restaurantId, { _id: req.params.id }), { $set: fields }, { returnDocument: 'after', runValidators: true });
  if (!category) throw new AppError(404, 'NOT_FOUND', 'Category not found.');
  res.json({ category });
});
categoryRouter.delete('/:id', requirePermission('canEditMenu'), async (req, res) => {
  if (!objectIdSchema.safeParse(req.params.id).success) throw new AppError(400, 'INVALID_ID', 'Invalid category identifier.');
  const category = await Category.findOne(tenantFilter(req.staff!.restaurantId, { _id: req.params.id }));
  if (!category) throw new AppError(404, 'NOT_FOUND', 'Category not found.');
  if (await MenuItem.exists(tenantFilter(req.staff!.restaurantId, { categoryId: category._id }))) throw new AppError(409, 'CATEGORY_HAS_ITEMS', 'Move or delete this category’s menu items before deleting it.');
  await category.deleteOne();
  res.status(204).end();
});

export const menuRouter = Router();
const imageUrlSchema = z.string().trim().max(2048).refine((value) => !value || value.startsWith('/uploads/') || /^https:\/\//i.test(value), 'Use an HTTPS image URL or an uploaded image');
const nutritionInputSchema = z.object({
  caloriesKcal: z.number().min(0).max(10000).nullable().default(null),
  proteinG: z.number().min(0).max(1000).nullable().default(null),
  carbsG: z.number().min(0).max(1000).nullable().default(null),
  fatG: z.number().min(0).max(1000).nullable().default(null),
  fiberG: z.number().min(0).max(1000).nullable().default(null)
}).optional();
const variantOptionInput = z.object({
  name: z.string().trim().min(1).max(60),
  pricePaise: z.number().int().min(0).max(100000000),
  nutrition: nutritionInputSchema
});
const addonOptionInput = z.object({
  name: z.string().trim().min(1).max(60),
  pricePaise: z.number().int().min(0).max(100000000),
  nutrition: nutritionInputSchema
});
const menuFields = {
  categoryId: objectIdSchema,
  name: z.string().trim().min(1).max(120),
  description: z.string().trim().max(500).default(''),
  pricePaise: z.number().int().min(0).max(100000000),
  roomServicePricePaise: z.number().int().min(0).max(100000000).nullable().default(null),
  variants: z.array(variantOptionInput).default([]),
  addons: z.array(addonOptionInput).default([]),
  ean: z.string().trim().toUpperCase().regex(/^[A-Z0-9-]*$/, 'Dish Identification Number can only contain letters, numbers, and hyphens.').max(32).default(''),
  imageUrl: imageUrlSchema.default(''),
  available: z.boolean().default(true),
  dailyStock: z.number().int().min(0).max(100000).nullable().default(null),
  dietary: z.enum(['VEG', 'NON_VEG', 'EGG']).default('VEG'),
  servingLabel: z.string().trim().max(40).default(''),
  nutrition: nutritionInputSchema,
  preparationMinutes: z.number().int().min(1).max(600).nullable().default(null),
  displayOrder: z.number().int().min(0).max(10000).default(0),
  isBestseller: z.boolean().default(false),
  isChefSpecial: z.boolean().default(false),
  translations: translationsSchema
};
const menuInput = z.object(menuFields);
const nutritionFields = nutritionInputSchema.unwrap().shape;
const nutritionPatch = z.strictObject({
  caloriesKcal: nutritionFields.caloriesKcal.removeDefault(),
  proteinG: nutritionFields.proteinG.removeDefault(),
  carbsG: nutritionFields.carbsG.removeDefault(),
  fatG: nutritionFields.fatG.removeDefault(),
  fiberG: nutritionFields.fiberG.removeDefault()
}).partial();
const optionPatch = z.strictObject({
  name: variantOptionInput.shape.name,
  pricePaise: variantOptionInput.shape.pricePaise,
  nutrition: nutritionPatch.optional()
});
const menuPatch = z.strictObject({
  ...menuFields,
  description: menuFields.description.removeDefault(),
  roomServicePricePaise: menuFields.roomServicePricePaise.removeDefault(),
  variants: z.array(optionPatch),
  addons: z.array(optionPatch),
  ean: menuFields.ean.removeDefault(),
  imageUrl: menuFields.imageUrl.removeDefault(),
  available: menuFields.available.removeDefault(),
  dailyStock: menuFields.dailyStock.removeDefault(),
  dietary: menuFields.dietary.removeDefault(),
  servingLabel: menuFields.servingLabel.removeDefault(),
  nutrition: nutritionPatch,
  preparationMinutes: menuFields.preparationMinutes.removeDefault(),
  displayOrder: menuFields.displayOrder.removeDefault(),
  isBestseller: menuFields.isBestseller.removeDefault(),
  isChefSpecial: menuFields.isChefSpecial.removeDefault(),
  translations: translationsPatch
}).partial();
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 5 * 1024 * 1024, files: 1 } });

menuRouter.use(requireStaff);
menuRouter.get('/', async (req, res) => {
  const items = await MenuItem.find(tenantFilter(req.staff!.restaurantId)).sort({ displayOrder: 1, name: 1 }).lean();
  res.json({ items });
});
menuRouter.patch('/:id/availability', requirePermission('canManageStock'), async (req, res) => {
  if (!objectIdSchema.safeParse(req.params.id).success) throw new AppError(400, 'INVALID_ID', 'Invalid menu item identifier.');
  const parsed = z.object({ available: z.boolean() }).safeParse(req.body);
  if (!parsed.success) throw new AppError(400, 'INVALID_INPUT', 'Must provide boolean available state.');
  const existing = await MenuItem.findOne(tenantFilter(req.staff!.restaurantId, { _id: req.params.id }));
  if (!existing) throw new AppError(404, 'NOT_FOUND', 'Menu item not found.');
  existing.available = parsed.data.available;
  // If re-enabling an item whose daily stock reached 0, reset dailyStock to unlimited
  if (parsed.data.available && existing.dailyStock === 0) {
    existing.dailyStock = null;
  }
  await existing.save();
  const socket = getOrderSocket();
  socket?.to(`restaurant:${req.staff!.restaurantId}`).emit('menu:item_updated', {
    id: String(existing._id),
    available: existing.available,
    dailyStock: existing.dailyStock
  });
  res.json({ item: existing });
});
menuRouter.patch('/:id/stock', requirePermission('canManageStock'), async (req, res) => {
  if (!objectIdSchema.safeParse(req.params.id).success) throw new AppError(400, 'INVALID_ID', 'Invalid menu item identifier.');
  const parsed = z.object({
    dailyStock: z.number().int().min(0).max(100000).nullable()
  }).safeParse(req.body);
  if (!parsed.success) throw new AppError(400, 'INVALID_INPUT', 'Daily stock must be a whole number (0–100000) or null.');

  const updateFields: { dailyStock: number | null; available?: boolean } = {
    dailyStock: parsed.data.dailyStock
  };
  if (parsed.data.dailyStock === 0) {
    updateFields.available = false;
  } else if (parsed.data.dailyStock !== null && parsed.data.dailyStock > 0) {
    updateFields.available = true;
  }

  const item = await MenuItem.findOneAndUpdate(
    tenantFilter(req.staff!.restaurantId, { _id: req.params.id }),
    { $set: updateFields },
    { returnDocument: 'after', runValidators: true }
  );
  if (!item) throw new AppError(404, 'NOT_FOUND', 'Menu item not found.');

  const socket = getOrderSocket();
  socket?.to(`restaurant:${req.staff!.restaurantId}`).emit('menu:item_updated', {
    id: String(item._id),
    available: item.available,
    dailyStock: item.dailyStock
  });
  res.json({ item });
});
menuRouter.post('/', requirePermission('canEditMenu'), async (req, res) => {
  const parsed = menuInput.safeParse(req.body);
  if (!parsed.success) throw new AppError(400, 'INVALID_INPUT', parsed.error.issues[0]?.message ?? 'Invalid menu item.');
  const category = await Category.findOne(tenantFilter(req.staff!.restaurantId, { _id: parsed.data.categoryId }));
  if (!category) throw new AppError(400, 'INVALID_CATEGORY', 'Choose a category belonging to this restaurant.');
  const data = { ...parsed.data };
  if (data.dailyStock === 0) data.available = false;
  const item = await MenuItem.create({ ...data, restaurantId: req.staff!.restaurantId });
  res.status(201).json({ item });
});
menuRouter.patch('/:id', requirePermission('canEditMenu'), async (req, res) => {
  if (!objectIdSchema.safeParse(req.params.id).success) throw new AppError(400, 'INVALID_ID', 'Invalid menu item identifier.');
  const parsed = menuPatch.safeParse(req.body);
  if (!parsed.success) throw new AppError(400, 'INVALID_INPUT', parsed.error.issues[0]?.message ?? 'Provide at least one valid menu item field.');
  const updateData = catalogPatchFields(parsed.data);
  if (Object.keys(updateData).length === 0) throw new AppError(400, 'INVALID_INPUT', 'Provide at least one valid menu item field.');
  const existingItem = await MenuItem.findOne(tenantFilter(req.staff!.restaurantId, { _id: req.params.id }));
  if (!existingItem) throw new AppError(404, 'NOT_FOUND', 'Menu item not found.');
  if (parsed.data.ean !== undefined && existingItem.ean && parsed.data.ean !== existingItem.ean) {
    throw new AppError(409, 'EAN_IMMUTABLE', 'Dish Identification Number cannot be changed once assigned to a dish.');
  }
  if (parsed.data.categoryId) {
    const category = await Category.findOne(tenantFilter(req.staff!.restaurantId, { _id: parsed.data.categoryId }));
    if (!category) throw new AppError(400, 'INVALID_CATEGORY', 'Choose a category belonging to this restaurant.');
  }
  if (parsed.data.dailyStock === 0) {
    updateData.available = false;
  } else if (typeof parsed.data.dailyStock === 'number' && parsed.data.dailyStock > 0 && parsed.data.available === undefined) {
    updateData.available = true;
  }
  const item = await MenuItem.findOneAndUpdate(tenantFilter(req.staff!.restaurantId, { _id: req.params.id }), { $set: updateData }, { returnDocument: 'after', runValidators: true });
  if (!item) throw new AppError(404, 'NOT_FOUND', 'Menu item not found.');
  if (parsed.data.pricePaise !== undefined && item.masterItemId) {
    await recordMasterPriceFeedback(item.masterItemId, item.pricePaise);
  }
  res.json({ item });
});
menuRouter.delete('/:id', requirePermission('canEditMenu'), async (req, res) => {
  if (!objectIdSchema.safeParse(req.params.id).success) throw new AppError(400, 'INVALID_ID', 'Invalid menu item identifier.');
  const item = await MenuItem.findOneAndDelete(tenantFilter(req.staff!.restaurantId, { _id: req.params.id }));
  if (!item) throw new AppError(404, 'NOT_FOUND', 'Menu item not found.');
  res.status(204).end();
});
menuRouter.post('/:id/image', requirePermission('canEditMenu'), upload.single('image'), async (req, res) => {
  if (!objectIdSchema.safeParse(req.params.id).success) throw new AppError(400, 'INVALID_ID', 'Invalid menu item identifier.');
  if (!req.file) throw new AppError(400, 'IMAGE_REQUIRED', 'Choose an image file to upload.');
  const item = await MenuItem.findOne(tenantFilter(req.staff!.restaurantId, { _id: req.params.id }));
  if (!item) throw new AppError(404, 'NOT_FOUND', 'Menu item not found.');
  item.imageUrl = await saveMenuImage(req.file.buffer);
  await item.save();
  res.json({ item });
});
