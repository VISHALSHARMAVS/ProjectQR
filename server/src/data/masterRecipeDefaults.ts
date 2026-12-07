export interface StarterRecipeIngredient {
  ingredientName: string;
  baseUnit: 'g' | 'ml' | 'pcs';
  quantity: number;
  unit: 'g' | 'kg' | 'ml' | 'l' | 'pcs';
  wastagePercent: number;
  suggestedCostPerBaseUnitPaise: number;
  nutritionPer100: {
    caloriesKcal: number;
    proteinG: number;
    carbsG: number;
    fatG: number;
    fiberG: number;
  };
}

export interface StarterRecipeTemplate {
  yieldServings: number;
  instructions: string;
  ingredients: StarterRecipeIngredient[];
}

const ING = {
  paneer: { ingredientName: 'Paneer', baseUnit: 'g' as const, suggestedCostPerBaseUnitPaise: 42, nutritionPer100: { caloriesKcal: 265, proteinG: 18, carbsG: 1.2, fatG: 20.8, fiberG: 0 } },
  tomato: { ingredientName: 'Tomato', baseUnit: 'g' as const, suggestedCostPerBaseUnitPaise: 5, nutritionPer100: { caloriesKcal: 18, proteinG: 0.9, carbsG: 3.9, fatG: 0.2, fiberG: 1.2 } },
  onion: { ingredientName: 'Onion', baseUnit: 'g' as const, suggestedCostPerBaseUnitPaise: 4, nutritionPer100: { caloriesKcal: 40, proteinG: 1.1, carbsG: 9.3, fatG: 0.1, fiberG: 1.7 } },
  butter: { ingredientName: 'Butter', baseUnit: 'g' as const, suggestedCostPerBaseUnitPaise: 55, nutritionPer100: { caloriesKcal: 717, proteinG: 0.9, carbsG: 0.1, fatG: 81, fiberG: 0 } },
  cream: { ingredientName: 'Fresh Cream', baseUnit: 'ml' as const, suggestedCostPerBaseUnitPaise: 25, nutritionPer100: { caloriesKcal: 195, proteinG: 2.1, carbsG: 3.7, fatG: 19, fiberG: 0 } },
  oil: { ingredientName: 'Cooking Oil', baseUnit: 'ml' as const, suggestedCostPerBaseUnitPaise: 16, nutritionPer100: { caloriesKcal: 884, proteinG: 0, carbsG: 0, fatG: 100, fiberG: 0 } },
  cashew: { ingredientName: 'Cashew Nuts', baseUnit: 'g' as const, suggestedCostPerBaseUnitPaise: 90, nutritionPer100: { caloriesKcal: 553, proteinG: 18.2, carbsG: 30.2, fatG: 43.8, fiberG: 3.3 } },
  toorDal: { ingredientName: 'Toor Dal', baseUnit: 'g' as const, suggestedCostPerBaseUnitPaise: 15, nutritionPer100: { caloriesKcal: 343, proteinG: 22.3, carbsG: 62.8, fatG: 1.5, fiberG: 15 } },
  uradDal: { ingredientName: 'Black Urad Dal', baseUnit: 'g' as const, suggestedCostPerBaseUnitPaise: 16, nutritionPer100: { caloriesKcal: 341, proteinG: 24, carbsG: 59, fatG: 1.4, fiberG: 18 } },
  chicken: { ingredientName: 'Boneless Chicken', baseUnit: 'g' as const, suggestedCostPerBaseUnitPaise: 34, nutritionPer100: { caloriesKcal: 165, proteinG: 31, carbsG: 0, fatG: 3.6, fiberG: 0 } },
  potato: { ingredientName: 'Potato', baseUnit: 'g' as const, suggestedCostPerBaseUnitPaise: 4, nutritionPer100: { caloriesKcal: 77, proteinG: 2, carbsG: 17, fatG: 0.1, fiberG: 2.2 } },
  poha: { ingredientName: 'Flattened Rice (Poha)', baseUnit: 'g' as const, suggestedCostPerBaseUnitPaise: 7, nutritionPer100: { caloriesKcal: 350, proteinG: 6.6, carbsG: 77, fatG: 1.2, fiberG: 2.4 } },
  dosaBatter: { ingredientName: 'Dosa Batter', baseUnit: 'ml' as const, suggestedCostPerBaseUnitPaise: 8, nutritionPer100: { caloriesKcal: 168, proteinG: 4.5, carbsG: 32, fatG: 2, fiberG: 1.5 } },
  pav: { ingredientName: 'Ladi Pav', baseUnit: 'pcs' as const, suggestedCostPerBaseUnitPaise: 400, nutritionPer100: { caloriesKcal: 145, proteinG: 4.5, carbsG: 28, fatG: 1.5, fiberG: 1.2 } },
  sprouts: { ingredientName: 'Moth Bean Sprouts (Matki)', baseUnit: 'g' as const, suggestedCostPerBaseUnitPaise: 10, nutritionPer100: { caloriesKcal: 120, proteinG: 8.5, carbsG: 21, fatG: 0.6, fiberG: 5 } },
  spices: { ingredientName: 'Spice Blend & Herbs', baseUnit: 'g' as const, suggestedCostPerBaseUnitPaise: 40, nutritionPer100: { caloriesKcal: 250, proteinG: 8, carbsG: 45, fatG: 6, fiberG: 15 } }
};

export const MASTER_RECIPE_DEFAULTS: Record<string, StarterRecipeTemplate> = {
  '1': {
    yieldServings: 1,
    instructions: 'Simmer sprouted matki in spicy kat gravy. Top with farsan, chopped onion, coriander, and serve with 2 toasted pav.',
    ingredients: [
      { ...ING.sprouts, quantity: 100, unit: 'g', wastagePercent: 5 },
      { ...ING.onion, quantity: 50, unit: 'g', wastagePercent: 10 },
      { ...ING.oil, quantity: 15, unit: 'ml', wastagePercent: 0 },
      { ...ING.pav, quantity: 2, unit: 'pcs', wastagePercent: 0 },
      { ...ING.spices, quantity: 12, unit: 'g', wastagePercent: 0 }
    ]
  },
  '2': {
    yieldServings: 1,
    instructions: 'Rinse poha, temper mustard seeds, curry leaves, green chilli, and onion in oil, toss gently with turmeric.',
    ingredients: [
      { ...ING.poha, quantity: 90, unit: 'g', wastagePercent: 0 },
      { ...ING.onion, quantity: 40, unit: 'g', wastagePercent: 10 },
      { ...ING.oil, quantity: 10, unit: 'ml', wastagePercent: 0 },
      { ...ING.spices, quantity: 6, unit: 'g', wastagePercent: 0 }
    ]
  },
  '6': {
    yieldServings: 1,
    instructions: 'Spread fermented dosa batter thin on hot tawa with oil/butter, fill with spiced potato masala, crisp and fold.',
    ingredients: [
      { ...ING.dosaBatter, quantity: 140, unit: 'ml', wastagePercent: 5 },
      { ...ING.potato, quantity: 110, unit: 'g', wastagePercent: 12 },
      { ...ING.onion, quantity: 30, unit: 'g', wastagePercent: 10 },
      { ...ING.oil, quantity: 12, unit: 'ml', wastagePercent: 0 }
    ]
  },
  '15': {
    yieldServings: 1,
    instructions: 'Mash boiled potatoes & mixed veggies with pav bhaji masala and butter; serve hot with 2 butter-toasted pav.',
    ingredients: [
      { ...ING.potato, quantity: 140, unit: 'g', wastagePercent: 12 },
      { ...ING.tomato, quantity: 80, unit: 'g', wastagePercent: 5 },
      { ...ING.onion, quantity: 50, unit: 'g', wastagePercent: 10 },
      { ...ING.butter, quantity: 25, unit: 'g', wastagePercent: 0 },
      { ...ING.pav, quantity: 2, unit: 'pcs', wastagePercent: 0 },
      { ...ING.spices, quantity: 12, unit: 'g', wastagePercent: 0 }
    ]
  },
  '16': {
    yieldServings: 1,
    instructions: 'Marinate paneer cubes in spiced yogurt & oil, skewer with onion, and char-grill in tandoor.',
    ingredients: [
      { ...ING.paneer, quantity: 180, unit: 'g', wastagePercent: 5 },
      { ...ING.onion, quantity: 40, unit: 'g', wastagePercent: 10 },
      { ...ING.oil, quantity: 15, unit: 'ml', wastagePercent: 0 },
      { ...ING.spices, quantity: 12, unit: 'g', wastagePercent: 0 }
    ]
  },
  '27': {
    yieldServings: 1,
    instructions: 'Simmer tomato-cashew puree in butter and spices until silky; fold in paneer cubes and finish with fresh cream.',
    ingredients: [
      { ...ING.paneer, quantity: 160, unit: 'g', wastagePercent: 5 },
      { ...ING.tomato, quantity: 140, unit: 'g', wastagePercent: 5 },
      { ...ING.butter, quantity: 25, unit: 'g', wastagePercent: 0 },
      { ...ING.cashew, quantity: 18, unit: 'g', wastagePercent: 0 },
      { ...ING.cream, quantity: 25, unit: 'ml', wastagePercent: 0 },
      { ...ING.spices, quantity: 10, unit: 'g', wastagePercent: 0 }
    ]
  },
  '28': {
    yieldServings: 1,
    instructions: 'Toss paneer & onion in freshly pounded kadai masala and thick tomato-onion gravy over high flame.',
    ingredients: [
      { ...ING.paneer, quantity: 160, unit: 'g', wastagePercent: 5 },
      { ...ING.tomato, quantity: 100, unit: 'g', wastagePercent: 5 },
      { ...ING.onion, quantity: 80, unit: 'g', wastagePercent: 10 },
      { ...ING.oil, quantity: 20, unit: 'ml', wastagePercent: 0 },
      { ...ING.spices, quantity: 12, unit: 'g', wastagePercent: 0 }
    ]
  },
  '30': {
    yieldServings: 1,
    instructions: 'Pressure-cook turmeric-spiced toor dal; finish with hot ghee/butter tadka of cumin, garlic, and red chilli.',
    ingredients: [
      { ...ING.toorDal, quantity: 80, unit: 'g', wastagePercent: 0 },
      { ...ING.tomato, quantity: 50, unit: 'g', wastagePercent: 5 },
      { ...ING.onion, quantity: 40, unit: 'g', wastagePercent: 10 },
      { ...ING.butter, quantity: 15, unit: 'g', wastagePercent: 0 },
      { ...ING.spices, quantity: 8, unit: 'g', wastagePercent: 0 }
    ]
  },
  '31': {
    yieldServings: 1,
    instructions: 'Slow-simmer black urad dal with tomato puree and butter for creamy texture; finish with cream and kasuri methi.',
    ingredients: [
      { ...ING.uradDal, quantity: 85, unit: 'g', wastagePercent: 0 },
      { ...ING.tomato, quantity: 80, unit: 'g', wastagePercent: 5 },
      { ...ING.butter, quantity: 25, unit: 'g', wastagePercent: 0 },
      { ...ING.cream, quantity: 25, unit: 'ml', wastagePercent: 0 },
      { ...ING.spices, quantity: 8, unit: 'g', wastagePercent: 0 }
    ]
  },
  '32': {
    yieldServings: 1,
    instructions: 'Roast tandoori chicken tikka; simmer in rich tomato-butter-cashew makhani gravy and finish with cream.',
    ingredients: [
      { ...ING.chicken, quantity: 180, unit: 'g', wastagePercent: 8 },
      { ...ING.tomato, quantity: 130, unit: 'g', wastagePercent: 5 },
      { ...ING.butter, quantity: 25, unit: 'g', wastagePercent: 0 },
      { ...ING.cashew, quantity: 15, unit: 'g', wastagePercent: 0 },
      { ...ING.cream, quantity: 25, unit: 'ml', wastagePercent: 0 },
      { ...ING.spices, quantity: 10, unit: 'g', wastagePercent: 0 }
    ]
  }
};
