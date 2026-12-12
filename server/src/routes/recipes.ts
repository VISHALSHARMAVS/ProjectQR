import { Restaurant } from '../models/Restaurant.js';
import { dishAvailability } from '../services/menuAvailability.js';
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
import { withInventoryWrite } from '../utils/inventoryWrite.js';
import { stockStatus, reorderSuggestion, recipeCapacity } from '../utils/inventoryIntelligence.js';
import { computeRecipeMetrics, convertToBaseQty, resolveBaseUnit } from '../utils/recipeEngine.js';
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

const purchaseSettings = {
  lowStockThresholdQty: z.number().min(0).max(1_000_000),
  leadTimeDays: z.number().int().min(0).max(365).optional(),
  safetyStockQty: z.number().min(0).max(1_000_000).optional(),
  purchasePackQty: z.number().min(0).max(1_000_000).multipleOf(0.01).optional()
};

const createIngredientSchema = z.object({
  name: z.string().trim().min(2).max(120),
  masterIngredientId: objectIdSchema.nullable().optional(),
  baseUnit: z.enum(['g', 'ml', 'pcs']).default('g'),
  currentStockQty: z.number().min(0).max(10_000_000).default(0),
  ...purchaseSettings,
  lowStockThresholdQty: purchaseSettings.lowStockThresholdQty.default(0),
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
      isLowStock: stockStatus(ing.currentStockQty ?? 0, ing.lowStockThresholdQty ?? 0) !== 'HEALTHY'
    }))
  });
});

recipesRouter.post('/ingredients', requirePermission('canEditMenu'), async (req, res) => {
  const parsed = createIngredientSchema.safeParse(req.body);
  if (!parsed.success) throw new AppError(400, 'INVALID_INPUT', parsed.error.issues[0]?.message ?? 'Invalid ingredient details.');

  if (parsed.data.baseUnit === 'pcs' && !Number.isInteger(parsed.data.purchasePackQty ?? 0)) {
    throw new AppError(400, 'INVALID_INPUT', 'A pack must contain whole pieces.');
  }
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
    leadTimeDays: parsed.data.leadTimeDays,
    safetyStockQty: parsed.data.safetyStockQty,
    purchasePackQty: parsed.data.purchasePackQty,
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

  const restaurantId = req.staff!.restaurantId;
  const data = parsed.data;
  const result = await withInventoryWrite(String(restaurantId), async session => {
    const existing = await RestaurantIngredient.findOne(tenantFilter(restaurantId, { _id: req.params.id, active: true })).session(session).lean();
    if (!existing) throw new AppError(404, 'NOT_FOUND', 'Ingredient not found.');
    if (data.unit && resolveBaseUnit(data.unit) !== existing.baseUnit) throw new AppError(400, 'INVALID_UNIT', 'The unit must match this ingredient.');
    const rawDelta = data.unit ? convertToBaseQty(data.quantity, data.unit) : data.quantity;
    const deltaBaseQty = data.type === 'WASTAGE' ? -Math.abs(rawDelta) : data.type === 'PURCHASE' ? Math.abs(rawDelta) : rawDelta;
    if (!Number.isFinite(deltaBaseQty) || Math.abs(deltaBaseQty) > 10_000_000) throw new AppError(400, 'INVALID_QUANTITY', 'Quantity is too large.');
    const updateOp: Record<string, unknown> = { $inc: { currentStockQty: deltaBaseQty } };
    if (data.type === 'PURCHASE' && data.unitCostPaise !== undefined) {
      const positiveStock = Math.max(0, existing.currentStockQty);
      const purchaseCost = data.unitCostPaise;
      updateOp.$set = { costPerBaseUnitPaise: (positiveStock * existing.costPerBaseUnitPaise + deltaBaseQty * purchaseCost) / (positiveStock + deltaBaseQty) };
    }
    const updated = await RestaurantIngredient.findOneAndUpdate(
      tenantFilter(restaurantId, { _id: existing._id, active: true }), updateOp, { returnDocument: 'after', ...(session ? { session } : {}) }
    ).lean();
    if (!updated) throw new AppError(404, 'NOT_FOUND', 'Ingredient not found.');
    const [entry] = await IngredientStockLedger.create([{
      restaurantId, restaurantIngredientId: updated._id, type: data.type, deltaBaseQty,
      balanceAfterQty: updated.currentStockQty, unitCostPaise: data.unitCostPaise ?? updated.costPerBaseUnitPaise ?? 0,
      note: sanitizePlainText(data.note), actorId: req.staff!.id
    }], session ? { session } : {});
    return { ingredient: updated, ledgerEntry: entry };
  });
  res.json(result);
});

const reconcileSchema = z.object({
  countedQty: z.number().min(0).max(10_000_000),
  expectedQty: z.number(),
  note: z.string().trim().min(3).max(250)
}).strict();
recipesRouter.post('/ingredients/:id/reconcile', requirePermission('canManageStock'), async (req,res) => {
  if (!objectIdSchema.safeParse(req.params.id).success) throw new AppError(400,'INVALID_ID','Invalid ingredient ID.');
  const parsed = reconcileSchema.safeParse(req.body);
  if (!parsed.success) throw new AppError(400,'INVALID_INPUT','Enter a physical count and a reconciliation reason.');
  const data = parsed.data;
  const restaurantId = req.staff!.restaurantId;
  const result = await withInventoryWrite(String(restaurantId),async session => {
    const current = await RestaurantIngredient.findOne(tenantFilter(restaurantId,{_id:req.params.id,active:true})).session(session).lean();
    if (!current) throw new AppError(404,'NOT_FOUND','Ingredient not found.');
    if (current.currentStockQty !== data.expectedQty) throw new AppError(409,'STOCK_CHANGED','Stock changed since the count was opened. Refresh and count again.');
    const delta = data.countedQty - data.expectedQty;
    if (delta === 0) return {ingredient:current,ledgerEntry:null};
    const updated = await RestaurantIngredient.findOneAndUpdate(tenantFilter(restaurantId,{_id:current._id,active:true,currentStockQty:data.expectedQty}),{$set:{currentStockQty:data.countedQty}},{returnDocument:'after',...(session?{session}:{})}).lean();
    if (!updated) throw new AppError(409,'STOCK_CHANGED','Stock changed. Refresh and count again.');
    const [entry] = await IngredientStockLedger.create([{restaurantId,restaurantIngredientId:updated._id,type:'ADJUSTMENT',deltaBaseQty:delta,balanceAfterQty:data.countedQty,unitCostPaise:updated.costPerBaseUnitPaise,note:sanitizePlainText(data.note),actorId:req.staff!.id}],session?{session}:{});
    return {ingredient:updated,ledgerEntry:entry};
  });
  res.json(result);
});

recipesRouter.patch('/ingredients/:id/threshold',requirePermission('canManageStock'),async(req,res)=>{
  if (!objectIdSchema.safeParse(req.params.id).success) throw new AppError(400,'INVALID_ID','Invalid ingredient ID.');
  const parsed = z.object(purchaseSettings).strict().safeParse(req.body);
  if (!parsed.success) throw new AppError(400,'INVALID_INPUT','Invalid purchase settings.');
  if (!Number.isInteger(parsed.data.purchasePackQty ?? 0)) {
    const pieceItem = await RestaurantIngredient.exists(tenantFilter(req.staff!.restaurantId, {
      _id: req.params.id, active: true, baseUnit: 'pcs'
    }));
    if (pieceItem) throw new AppError(400, 'INVALID_INPUT', 'A pack must contain whole pieces.');
  }
  const ingredient=await RestaurantIngredient.findOneAndUpdate(tenantFilter(req.staff!.restaurantId,{_id:req.params.id,active:true}),{$set:parsed.data},{returnDocument:'after'}).lean();
  if(!ingredient) throw new AppError(404,'NOT_FOUND','Ingredient not found.');
  res.json({ingredient});
});

recipesRouter.get('/inventory-intelligence',async(req,res)=>{
  const restaurantId=req.staff!.restaurantId;
  const [restaurant, ingredients, recipes, menu, usage] = await Promise.all([
    Restaurant.findById(restaurantId).select('inventoryMode').lean(),
    RestaurantIngredient.find(tenantFilter(restaurantId,{active:true})).sort({name:1}).lean(),
    Recipe.find(tenantFilter(restaurantId)).lean(),
    MenuItem.find(tenantFilter(restaurantId)).select('_id name pricePaise available dailyStock').lean(),
    IngredientStockLedger.aggregate<{_id:import('mongoose').Types.ObjectId;used:number}>([
      {$match:{restaurantId,createdAt:{$gte:new Date(Date.now()-30*86400000)},type:{$in:['ORDER_CONSUMPTION','ORDER_ROLLBACK']}}},
      {$group:{_id:'$restaurantIngredientId',used:{$sum:{$multiply:['$deltaBaseQty',-1]}}}}
    ])
  ]);
  const usageMap=new Map(usage.map(x=>[String(x._id),x.used]));
  const inventory=new Map(ingredients.map(x=>[String(x._id),x]));
  const recipeMap=new Map(recipes.map(x=>[String(x.menuItemId),x]));
  const rows=ingredients.map(x=>({
    id:String(x._id),name:x.name,baseUnit:x.baseUnit,currentStockQty:x.currentStockQty,
    lowStockThresholdQty:x.lowStockThresholdQty,costPerBaseUnitPaise:x.costPerBaseUnitPaise,
    status:stockStatus(x.currentStockQty,x.lowStockThresholdQty),
    stockValuePaise:Math.round(Math.max(0,x.currentStockQty)*x.costPerBaseUnitPaise),
    ...reorderSuggestion(x.currentStockQty,x.lowStockThresholdQty,usageMap.get(String(x._id))??0,x.baseUnit,x)
  }));
  const dishes=menu.map(m=>{
    const recipe=recipeMap.get(String(m._id));
    const capacity=recipe?recipeCapacity(recipe.ingredients,recipe.yieldServings,inventory):{possibleServings:null,limitingIngredients:[]};
    return { menuItemId: String(m._id), name: m.name, ...dishAvailability(m, capacity, restaurant?.inventoryMode) };
  });
  res.set('Cache-Control','no-store');
  res.json({ingredients:rows,dishes,summary:{
    ingredients:rows.length,shortages:rows.filter(x=>x.status==='SHORTAGE').length,
    outOfStock:rows.filter(x=>x.status==='OUT').length,lowStock:rows.filter(x=>x.status==='LOW').length,
    stockValuePaise:rows.reduce((n,x)=>n+x.stockValuePaise,0),reorderItems:rows.filter(x=>x.reorderQty>0).length,
    atRiskDishes:dishes.filter(x => x.manualAvailable && x.possibleServings === 0).length
  }});
});

recipesRouter.get('/ledger', async (req, res) => {
  const entries = await IngredientStockLedger.find(tenantFilter(req.staff!.restaurantId))
    .sort({ createdAt: -1 })
    .limit(100)
    .lean();
  const ingIds = Array.from(new Set(entries.map((e) => String(e.restaurantIngredientId))));
  const ings = ingIds.length
    ? await RestaurantIngredient.find({ _id: { $in: ingIds }, restaurantId: req.staff!.restaurantId }).select('name baseUnit').lean()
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
    if (resolveBaseUnit(sIng.unit) !== localIng.baseUnit) throw new AppError(400, 'INVALID_UNIT', 'Starter recipe unit does not match ingredient ' + localIng.name);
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
    if (resolveBaseUnit(line.unit) !== ing.baseUnit) throw new AppError(400, 'INVALID_UNIT', 'Recipe unit must match ingredient ' + ing.name);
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
    RestaurantIngredient.find({
      restaurantId,
      active: true,
      $or: [{ currentStockQty: { $lte: 0 } }, { lowStockThresholdQty: { $gt: 0 }, $expr: { $lte: ['$currentStockQty', '$lowStockThresholdQty'] } }]
    }).select('name baseUnit currentStockQty lowStockThresholdQty').lean()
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
