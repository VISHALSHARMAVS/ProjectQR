import { Router } from 'express';
import { z } from 'zod';
import { requirePermission, requireStaff } from '../middleware/auth.js';
import { MasterMenuItem } from '../models/MasterMenuItem.js';
import { MenuItem } from '../models/MenuItem.js';
import {
  IngredientStockLedger,
  Recipe,
  RestaurantIngredient,
  ingredientUnits,
  type RestaurantIngredientDoc
} from '../models/RecipeAndInventory.js';
import { AppError } from '../utils/errors.js';
import { normalizeFoodName } from '../utils/foodNormalization.js';
import { computeRecipeMetrics, convertToBaseQty } from '../utils/recipeEngine.js';
import { tenantFilter } from '../utils/tenant.js';
import { objectIdSchema, sanitizePlainText } from '../utils/validation.js';

export const recipesRouter = Router();
recipesRouter.use(requireStaff);

const nutritionInputSchema = z.object({
  caloriesKcal: z.number().min(0).max(5000).nullable().optional(),
  proteinG: z.number().min(0).max(500).nullable().optional(),
  carbsG: z.number().min(0).max(500).nullable().optional(),
  fatG: z.number().min(0).max(500).nullable().optional(),
  fiberG: z.number().min(0).max(500).nullable().optional()
}).strict();

const createIngredientSchema = z.object({
  name: z.string().trim().min(2).max(120),
  masterIngredientId: objectIdSchema.nullable().optional(),
  baseUnit: z.enum(['g', 'ml', 'pcs']).default('g'),
  currentStockQty: z.number().min(0).max(10_000_000).default(0),
  lowStockThresholdQty: z.number().min(0).max(1_000_000).default(0),
  costPerBaseUnitPaise: z.number().min(0).max(1_000_000).default(0),
  nutritionPer100: nutritionInputSchema.optional()
}).strict();

recipesRouter.get('/ingredients', async (req, res) => {
  const ingredients = await RestaurantIngredient.find(tenantFilter(req.staff!.restaurantId, { active: true }))
    .sort({ name: 1 })
    .limit(500)
    .lean();
  res.json({
    ingredients: ingredients.map((ing) => ({
      ...ing,
      isLowStock: (ing.lowStockThresholdQty ?? 0) > 0 && (ing.currentStockQty ?? 0) <= (ing.lowStockThresholdQty ?? 0)
    }))
  });
});

recipesRouter.post('/ingredients', requirePermission('canEditMenu'), async (req, res) => {
  const parsed = createIngredientSchema.safeParse(req.body);
  if (!parsed.success) throw new AppError(400, 'INVALID_INPUT', parsed.error.issues[0]?.message ?? 'Invalid ingredient details.');

  const cleanName = sanitizePlainText(parsed.data.name);
  const normalizedName = normalizeFoodName(cleanName);
  const existing = await RestaurantIngredient.findOne(tenantFilter(req.staff!.restaurantId, { normalizedName })).lean();
  if (existing) throw new AppError(409, 'DUPLICATE_INGREDIENT', `Ingredient "${existing.name}" already exists.`);

  const created = await RestaurantIngredient.create({
    restaurantId: req.staff!.restaurantId,
    masterIngredientId: parsed.data.masterIngredientId || null,
    name: cleanName,
    normalizedName,
    baseUnit: parsed.data.baseUnit,
    currentStockQty: parsed.data.currentStockQty,
    lowStockThresholdQty: parsed.data.lowStockThresholdQty,
    costPerBaseUnitPaise: parsed.data.costPerBaseUnitPaise,
    nutritionPer100: parsed.data.nutritionPer100 ?? {}
  });

  if (parsed.data.currentStockQty > 0) {
    await IngredientStockLedger.create({
      restaurantId: req.staff!.restaurantId,
      restaurantIngredientId: created._id,
      type: 'PURCHASE',
      deltaBaseQty: parsed.data.currentStockQty,
      balanceAfterQty: parsed.data.currentStockQty,
      unitCostPaise: parsed.data.costPerBaseUnitPaise,
      note: 'Opening stock',
      actorId: req.staff!.id
    });
  }

  res.status(201).json({ ingredient: created });
});

const stockMovementSchema = z.object({
  type: z.enum(['PURCHASE', 'WASTAGE', 'ADJUSTMENT']),
  quantity: z.number().refine((n) => Number.isFinite(n) && n !== 0, 'Quantity must be non-zero.'),
  unit: z.enum(ingredientUnits).optional(),
  unitCostPaise: z.number().min(0).max(1_000_000).optional(),
  note: z.string().trim().max(250).default('')
}).strict();

recipesRouter.post('/ingredients/:id/stock', requirePermission('canManageStock'), async (req, res) => {
  if (!objectIdSchema.safeParse(req.params.id).success) throw new AppError(400, 'INVALID_ID', 'Invalid ingredient ID.');
  const parsed = stockMovementSchema.safeParse(req.body);
  if (!parsed.success) throw new AppError(400, 'INVALID_INPUT', parsed.error.issues[0]?.message ?? 'Invalid stock movement.');

  const existing = await RestaurantIngredient.findOne(tenantFilter(req.staff!.restaurantId, { _id: req.params.id, active: true })).lean();
  if (!existing) throw new AppError(404, 'NOT_FOUND', 'Ingredient not found.');

  const rawDelta = parsed.data.unit ? convertToBaseQty(parsed.data.quantity, parsed.data.unit) : parsed.data.quantity;
  const deltaBaseQty = parsed.data.type === 'WASTAGE' ? -Math.abs(rawDelta) : parsed.data.type === 'PURCHASE' ? Math.abs(rawDelta) : rawDelta;

  const updateOp: Record<string, unknown> = { $inc: { currentStockQty: deltaBaseQty } };
  if (parsed.data.type === 'PURCHASE' && parsed.data.unitCostPaise !== undefined) {
    updateOp.$set = { costPerBaseUnitPaise: parsed.data.unitCostPaise };
  }

  const updated = await RestaurantIngredient.findOneAndUpdate(
    tenantFilter(req.staff!.restaurantId, { _id: existing._id }),
    updateOp,
    { returnDocument: 'after' }
  ).lean();
  if (!updated) throw new AppError(404, 'NOT_FOUND', 'Ingredient not found.');

  const entry = await IngredientStockLedger.create({
    restaurantId: req.staff!.restaurantId,
    restaurantIngredientId: updated._id,
    type: parsed.data.type,
    deltaBaseQty,
    balanceAfterQty: updated.currentStockQty,
    unitCostPaise: parsed.data.unitCostPaise ?? updated.costPerBaseUnitPaise ?? 0,
    note: sanitizePlainText(parsed.data.note),
    actorId: req.staff!.id
  });

  res.json({ ingredient: updated, ledgerEntry: entry });
});

recipesRouter.get('/ledger', async (req, res) => {
  const entries = await IngredientStockLedger.find(tenantFilter(req.staff!.restaurantId))
    .sort({ createdAt: -1 })
    .limit(100)
    .lean();
  const ingIds = Array.from(new Set(entries.map((e) => String(e.restaurantIngredientId))));
  const ings = ingIds.length
    ? await RestaurantIngredient.find({ _id: { $in: ingIds } }).select('name baseUnit').lean()
    : [];
  const ingMap = new Map(ings.map((i) => [String(i._id), i]));
  res.json({
    entries: entries.map((e) => ({
      ...e,
      ingredientName: ingMap.get(String(e.restaurantIngredientId))?.name || 'Ingredient',
      baseUnit: ingMap.get(String(e.restaurantIngredientId))?.baseUnit || 'g'
    }))
  });
});

recipesRouter.get('/menu/:menuItemId', async (req, res) => {
  if (!objectIdSchema.safeParse(req.params.menuItemId).success) throw new AppError(400, 'INVALID_ID', 'Invalid menu item ID.');
  const [menuItem, recipe] = await Promise.all([
    MenuItem.findOne(tenantFilter(req.staff!.restaurantId, { _id: req.params.menuItemId })).select('name pricePaise nutrition masterItemId').lean(),
    Recipe.findOne(tenantFilter(req.staff!.restaurantId, { menuItemId: req.params.menuItemId })).lean()
  ]);
  if (!menuItem) throw new AppError(404, 'NOT_FOUND', 'Menu item not found.');
  const master = menuItem.masterItemId
    ? await MasterMenuItem.findById(menuItem.masterItemId).select('defaultRecipe').lean()
    : null;
  const masterStarterRecipe = master?.defaultRecipe?.ingredients?.length ? master.defaultRecipe : null;
  res.json({ menuItem, recipe, masterStarterRecipe });
});

recipesRouter.post('/menu/:menuItemId/adopt-starter', requirePermission('canEditMenu'), async (req, res) => {
  if (!objectIdSchema.safeParse(req.params.menuItemId).success) throw new AppError(400, 'INVALID_ID', 'Invalid menu item ID.');
  const restaurantId = req.staff!.restaurantId;
  const menuItem = await MenuItem.findOne(tenantFilter(restaurantId, { _id: req.params.menuItemId })).lean();
  if (!menuItem) throw new AppError(404, 'NOT_FOUND', 'Menu item not found.');
  if (!menuItem.masterItemId) {
    throw new AppError(400, 'NOT_LINKED', 'Link this dish to a Master Menu item first to adopt a starter recipe.');
  }
  const master = await MasterMenuItem.findById(menuItem.masterItemId).select('defaultRecipe name').lean();
  const starter = master?.defaultRecipe;
  if (!starter || !starter.ingredients?.length) {
    throw new AppError(404, 'STARTER_RECIPE_NOT_FOUND', 'No standard starter recipe is available for this Master dish yet.');
  }

  let createdIngredientsCount = 0;
  const ingMap = new Map<string, RestaurantIngredientDoc>();
  const normalizedLines: {
    restaurantIngredientId: import('mongoose').Types.ObjectId;
    name: string;
    quantity: number;
    unit: (typeof ingredientUnits)[number];
    baseQty: number;
    wastagePercent: number;
  }[] = [];

  for (const sIng of starter.ingredients) {
    const cleanName = sanitizePlainText(sIng.ingredientName);
    const norm = normalizeFoodName(cleanName);
    let localIng = await RestaurantIngredient.findOne(tenantFilter(restaurantId, { normalizedName: norm })).lean() as unknown as RestaurantIngredientDoc | null;
    if (!localIng) {
      const created = await RestaurantIngredient.create({
        restaurantId,
        name: cleanName,
        normalizedName: norm,
        baseUnit: sIng.baseUnit || 'g',
        currentStockQty: 0,
        lowStockThresholdQty: 0,
        costPerBaseUnitPaise: sIng.suggestedCostPerBaseUnitPaise || 0,
        nutritionPer100: sIng.nutritionPer100 ?? {}
      });
      localIng = created.toObject() as unknown as RestaurantIngredientDoc;
      createdIngredientsCount++;
    }
    ingMap.set(String(localIng._id), localIng);
    normalizedLines.push({
      restaurantIngredientId: localIng._id,
      name: localIng.name,
      quantity: sIng.quantity,
      unit: sIng.unit,
      baseQty: convertToBaseQty(sIng.quantity, sIng.unit),
      wastagePercent: sIng.wastagePercent ?? 0
    });
  }

  const metrics = computeRecipeMetrics(
    normalizedLines.map((l) => ({
      restaurantIngredientId: String(l.restaurantIngredientId),
      baseQty: l.baseQty,
      wastagePercent: l.wastagePercent
    })),
    ingMap,
    starter.yieldServings || 1
  );

  const existing = await Recipe.findOne(tenantFilter(restaurantId, { menuItemId: menuItem._id })).lean();
  const recipe = await Recipe.findOneAndUpdate(
    tenantFilter(restaurantId, { menuItemId: menuItem._id }),
    {
      $set: {
        yieldServings: starter.yieldServings || 1,
        instructions: sanitizePlainText(starter.instructions || ''),
        ingredients: normalizedLines,
        computedCostPaise: metrics.computedCostPaise,
        computedNutritionPerServing: metrics.computedNutritionPerServing,
        nutritionSource: 'STANDARD_ESTIMATE',
        updatedByUserId: req.staff!.id,
        version: (existing?.version ?? 0) + 1
      }
    },
    { upsert: true, returnDocument: 'after' }
  ).lean();

  const foodCostPercent = menuItem.pricePaise > 0
    ? Math.round((metrics.computedCostPaise / menuItem.pricePaise) * 1000) / 10
    : 0;

  res.json({
    recipe,
    createdIngredientsCount,
    costing: {
      sellingPricePaise: menuItem.pricePaise,
      computedCostPaise: metrics.computedCostPaise,
      grossMarginPaise: menuItem.pricePaise - metrics.computedCostPaise,
      foodCostPercent
    }
  });
});

const upsertRecipeSchema = z.object({
  yieldServings: z.number().min(0.1).max(100).default(1),
  instructions: z.string().trim().max(2000).default(''),
  syncNutritionToMenu: z.boolean().default(false),
  ingredients: z.array(z.object({
    restaurantIngredientId: objectIdSchema,
    quantity: z.number().positive().max(100000),
    unit: z.enum(ingredientUnits),
    wastagePercent: z.number().min(0).max(80).default(0)
  })).min(1).max(60)
}).strict();

recipesRouter.put('/menu/:menuItemId', requirePermission('canEditMenu'), upsertMenuRecipeHandler);
recipesRouter.patch('/menu/:menuItemId', requirePermission('canEditMenu'), upsertMenuRecipeHandler);

async function upsertMenuRecipeHandler(req: import('express').Request, res: import('express').Response) {
  if (!objectIdSchema.safeParse(req.params.menuItemId).success) throw new AppError(400, 'INVALID_ID', 'Invalid menu item ID.');
  const parsed = upsertRecipeSchema.safeParse(req.body);
  if (!parsed.success) throw new AppError(400, 'INVALID_INPUT', parsed.error.issues[0]?.message ?? 'Invalid recipe.');

  const menuItem = await MenuItem.findOne(tenantFilter(req.staff!.restaurantId, { _id: req.params.menuItemId })).lean();
  if (!menuItem) throw new AppError(404, 'NOT_FOUND', 'Menu item not found.');

  const ingIds = parsed.data.ingredients.map((i) => i.restaurantIngredientId);
  const ingDocs = await RestaurantIngredient.find(tenantFilter(req.staff!.restaurantId, { _id: { $in: ingIds }, active: true }))
    .lean() as unknown as RestaurantIngredientDoc[];
  const ingMap = new Map(ingDocs.map((d) => [String(d._id), d]));
  const missing = ingIds.filter((id) => !ingMap.has(id));
  if (missing.length) throw new AppError(400, 'INGREDIENT_NOT_FOUND', 'One or more selected ingredients do not belong to this restaurant.');

  const normalizedLines = parsed.data.ingredients.map((line) => {
    const ing = ingMap.get(line.restaurantIngredientId)!;
    return {
      restaurantIngredientId: ing._id,
      name: ing.name,
      quantity: line.quantity,
      unit: line.unit,
      baseQty: convertToBaseQty(line.quantity, line.unit),
      wastagePercent: line.wastagePercent
    };
  });

  const metrics = computeRecipeMetrics(
    normalizedLines.map((l) => ({
      restaurantIngredientId: String(l.restaurantIngredientId),
      baseQty: l.baseQty,
      wastagePercent: l.wastagePercent
    })),
    ingMap,
    parsed.data.yieldServings
  );

  const existing = await Recipe.findOne(tenantFilter(req.staff!.restaurantId, { menuItemId: menuItem._id })).lean();
  const recipe = await Recipe.findOneAndUpdate(
    tenantFilter(req.staff!.restaurantId, { menuItemId: menuItem._id }),
    {
      $set: {
        yieldServings: parsed.data.yieldServings,
        instructions: sanitizePlainText(parsed.data.instructions),
        ingredients: normalizedLines,
        computedCostPaise: metrics.computedCostPaise,
        computedNutritionPerServing: metrics.computedNutritionPerServing,
        nutritionSource: metrics.hasNutritionData ? 'RECIPE_CALCULATED' : 'MANUAL',
        updatedByUserId: req.staff!.id,
        version: (existing?.version ?? 0) + 1
      }
    },
    { upsert: true, returnDocument: 'after' }
  ).lean();

  if (parsed.data.syncNutritionToMenu && metrics.hasNutritionData) {
    await MenuItem.updateOne(
      tenantFilter(req.staff!.restaurantId, { _id: menuItem._id }),
      { $set: { nutrition: metrics.computedNutritionPerServing } }
    );
  }

  const foodCostPercent = menuItem.pricePaise > 0
    ? Math.round((metrics.computedCostPaise / menuItem.pricePaise) * 1000) / 10
    : 0;

  res.json({
    recipe,
    costing: {
      sellingPricePaise: menuItem.pricePaise,
      computedCostPaise: metrics.computedCostPaise,
      grossMarginPaise: menuItem.pricePaise - metrics.computedCostPaise,
      foodCostPercent
    }
  });
}

recipesRouter.get('/costing-summary', async (req, res) => {
  const restaurantId = req.staff!.restaurantId;
  const [menuItems, recipes, lowStockIngredients] = await Promise.all([
    MenuItem.find(tenantFilter(restaurantId)).select('_id name pricePaise').lean(),
    Recipe.find(tenantFilter(restaurantId)).lean(),
    RestaurantIngredient.find(tenantFilter(restaurantId, {
      active: true,
      lowStockThresholdQty: { $gt: 0 },
      $expr: { $lte: ['$currentStockQty', '$lowStockThresholdQty'] }
    })).select('name baseUnit currentStockQty lowStockThresholdQty').lean()
  ]);

  const recipeMap = new Map(recipes.map((r) => [String(r.menuItemId), r]));
  const dishes = menuItems.map((m) => {
    const r = recipeMap.get(String(m._id));
    const costPaise = r?.computedCostPaise ?? null;
    const foodCostPercent = costPaise !== null && m.pricePaise > 0
      ? Math.round((costPaise / m.pricePaise) * 1000) / 10
      : null;
    return {
      menuItemId: String(m._id),
      name: m.name,
      sellingPricePaise: m.pricePaise,
      computedCostPaise: costPaise,
      grossMarginPaise: costPaise !== null ? m.pricePaise - costPaise : null,
      foodCostPercent,
      hasRecipe: Boolean(r)
    };
  });

  res.json({ dishes, lowStockIngredients });
});
