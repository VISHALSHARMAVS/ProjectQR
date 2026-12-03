import { Router } from 'express';
import multer from 'multer';
import { z } from 'zod';
import { Category } from '../models/Category.js';
import { MenuItem } from '../models/MenuItem.js';
import { requirePermission, requireRoles, requireStaff } from '../middleware/auth.js';
import { getOrderSocket } from './orders.js';
import { saveMenuImage } from '../services/imageStorage.js';
import { AppError } from '../utils/errors.js';
import { objectIdSchema, sanitizePlainText } from '../utils/validation.js';
import { tenantFilter } from '../utils/tenant.js';
import { recordMasterPriceFeedback } from '../utils/masterCatalogLearner.js';

const translationEntrySchema = z.object({
  name: z.string().trim().max(120).transform((value) => sanitizePlainText(value)).default(''),
  description: z.string().trim().max(500).transform((value) => sanitizePlainText(value)).default('')
}).default({ name: '', description: '' });

const translationsSchema = z.object({
  hi: translationEntrySchema,
  mr: translationEntrySchema
}).optional();

export const categoryRouter = Router();
const categoryInput = z.object({ name: z.string().trim().min(1).max(80), description: z.string().trim().max(300).default(''), displayOrder: z.number().int().min(0).max(10000).default(0), active: z.boolean().default(true), translations: translationsSchema });
const categoryPatch = categoryInput.partial();

categoryRouter.use(requireStaff, requireRoles('owner', 'manager', 'staff', 'cashier', 'waiter'));
categoryRouter.get('/', async (req, res) => {
  const categories = await Category.find(tenantFilter(req.staff!.restaurantId)).sort({ displayOrder: 1, name: 1 }).lean();
  res.json({ categories });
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
  if (!parsed.success || Object.keys(parsed.data ?? {}).length === 0) throw new AppError(400, 'INVALID_INPUT', 'Provide at least one valid category field.');
  const category = await Category.findOneAndUpdate(tenantFilter(req.staff!.restaurantId, { _id: req.params.id }), parsed.data, { returnDocument: 'after', runValidators: true });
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
const menuPatch = menuInput.partial();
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
  if (!parsed.success || Object.keys(parsed.data ?? {}).length === 0) throw new AppError(400, 'INVALID_INPUT', 'Provide at least one valid menu item field.');
  const existingItem = await MenuItem.findOne(tenantFilter(req.staff!.restaurantId, { _id: req.params.id }));
  if (!existingItem) throw new AppError(404, 'NOT_FOUND', 'Menu item not found.');
  if (parsed.data.ean !== undefined && existingItem.ean && parsed.data.ean !== existingItem.ean) {
    throw new AppError(409, 'EAN_IMMUTABLE', 'Dish Identification Number cannot be changed once assigned to a dish.');
  }
  if (parsed.data.categoryId) {
    const category = await Category.findOne(tenantFilter(req.staff!.restaurantId, { _id: parsed.data.categoryId }));
    if (!category) throw new AppError(400, 'INVALID_CATEGORY', 'Choose a category belonging to this restaurant.');
  }
  const updateData = { ...parsed.data };
  if (updateData.dailyStock === 0) {
    updateData.available = false;
  } else if (typeof updateData.dailyStock === 'number' && updateData.dailyStock > 0 && updateData.available === undefined) {
    updateData.available = true;
  }
  const item = await MenuItem.findOneAndUpdate(tenantFilter(req.staff!.restaurantId, { _id: req.params.id }), updateData, { returnDocument: 'after', runValidators: true });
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
