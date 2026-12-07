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

export function computeStarterRecipeNutrition(template: StarterRecipeTemplate) {
  const safeYield = Math.max(0.1, template.yieldServings || 1);
  let cal = 0;
  let pro = 0;
  let carb = 0;
  let fat = 0;
  let fib = 0;

  for (const ing of template.ingredients) {
    const baseQty = ing.unit === 'kg' || ing.unit === 'l' ? ing.quantity * 1000 : ing.quantity;
    const factor = ing.baseUnit === 'pcs' ? baseQty : baseQty / 100;
    cal += ing.nutritionPer100.caloriesKcal * factor;
    pro += ing.nutritionPer100.proteinG * factor;
    carb += ing.nutritionPer100.carbsG * factor;
    fat += ing.nutritionPer100.fatG * factor;
    fib += ing.nutritionPer100.fiberG * factor;
  }

  const round1 = (n: number) => Math.round((n / safeYield) * 10) / 10;
  return {
    caloriesKcal: round1(cal),
    proteinG: round1(pro),
    carbsG: round1(carb),
    fatG: round1(fat),
    fiberG: round1(fib)
  };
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
  spices: { ingredientName: 'Spice Blend & Herbs', baseUnit: 'g' as const, suggestedCostPerBaseUnitPaise: 40, nutritionPer100: { caloriesKcal: 250, proteinG: 8, carbsG: 45, fatG: 6, fiberG: 15 } },
  sabudana: { ingredientName: 'Sago Pearls (Sabudana)', baseUnit: 'g' as const, suggestedCostPerBaseUnitPaise: 11, nutritionPer100: { caloriesKcal: 358, proteinG: 0.2, carbsG: 88.7, fatG: 0.2, fiberG: 0.9 } },
  peanuts: { ingredientName: 'Roasted Peanuts', baseUnit: 'g' as const, suggestedCostPerBaseUnitPaise: 18, nutritionPer100: { caloriesKcal: 567, proteinG: 25.8, carbsG: 16.1, fatG: 49.2, fiberG: 8.5 } },
  besan: { ingredientName: 'Gram Flour (Besan)', baseUnit: 'g' as const, suggestedCostPerBaseUnitPaise: 12, nutritionPer100: { caloriesKcal: 387, proteinG: 22.4, carbsG: 57.8, fatG: 6.7, fiberG: 10.8 } },
  jowarFlour: { ingredientName: 'Jowar / Multigrain Flour', baseUnit: 'g' as const, suggestedCostPerBaseUnitPaise: 8, nutritionPer100: { caloriesKcal: 349, proteinG: 10.4, carbsG: 72.6, fatG: 1.9, fiberG: 9.7 } },
  wheatFlour: { ingredientName: 'Whole Wheat Flour (Atta)', baseUnit: 'g' as const, suggestedCostPerBaseUnitPaise: 6, nutritionPer100: { caloriesKcal: 340, proteinG: 12.1, carbsG: 71.2, fatG: 1.7, fiberG: 10.7 } },
  maida: { ingredientName: 'Refined Flour (Maida)', baseUnit: 'g' as const, suggestedCostPerBaseUnitPaise: 5, nutritionPer100: { caloriesKcal: 364, proteinG: 10.3, carbsG: 76.3, fatG: 1, fiberG: 2.7 } },
  basmatiRice: { ingredientName: 'Basmati Rice (Raw)', baseUnit: 'g' as const, suggestedCostPerBaseUnitPaise: 13, nutritionPer100: { caloriesKcal: 356, proteinG: 7.5, carbsG: 78.2, fatG: 0.6, fiberG: 1.3 } },
  idliBatter: { ingredientName: 'Idli Batter', baseUnit: 'ml' as const, suggestedCostPerBaseUnitPaise: 8, nutritionPer100: { caloriesKcal: 155, proteinG: 4.8, carbsG: 31, fatG: 1.2, fiberG: 1.4 } },
  coconut: { ingredientName: 'Fresh Grated Coconut', baseUnit: 'g' as const, suggestedCostPerBaseUnitPaise: 14, nutritionPer100: { caloriesKcal: 354, proteinG: 3.3, carbsG: 15.2, fatG: 33.5, fiberG: 9 } },
  mixedVeg: { ingredientName: 'Mixed Vegetables', baseUnit: 'g' as const, suggestedCostPerBaseUnitPaise: 7, nutritionPer100: { caloriesKcal: 42, proteinG: 2.1, carbsG: 8.5, fatG: 0.3, fiberG: 3.1 } },
  spinach: { ingredientName: 'Spinach & Fresh Greens', baseUnit: 'g' as const, suggestedCostPerBaseUnitPaise: 8, nutritionPer100: { caloriesKcal: 23, proteinG: 2.9, carbsG: 3.6, fatG: 0.4, fiberG: 2.2 } },
  noodles: { ingredientName: 'Hakka Noodles (Dry)', baseUnit: 'g' as const, suggestedCostPerBaseUnitPaise: 10, nutritionPer100: { caloriesKcal: 371, proteinG: 12, carbsG: 75, fatG: 1.8, fiberG: 3.2 } },
  cornstarch: { ingredientName: 'Cornstarch', baseUnit: 'g' as const, suggestedCostPerBaseUnitPaise: 12, nutritionPer100: { caloriesKcal: 381, proteinG: 0.3, carbsG: 91.3, fatG: 0.1, fiberG: 0.9 } },
  soySauce: { ingredientName: 'Soy & Chilli Sauce', baseUnit: 'ml' as const, suggestedCostPerBaseUnitPaise: 18, nutritionPer100: { caloriesKcal: 60, proteinG: 5.5, carbsG: 8.5, fatG: 0.2, fiberG: 0.4 } },
  breadSlice: { ingredientName: 'Sandwich Bread Slice', baseUnit: 'pcs' as const, suggestedCostPerBaseUnitPaise: 250, nutritionPer100: { caloriesKcal: 75, proteinG: 2.5, carbsG: 14, fatG: 1, fiberG: 0.8 } },
  cheese: { ingredientName: 'Processed / Mozzarella Cheese', baseUnit: 'g' as const, suggestedCostPerBaseUnitPaise: 48, nutritionPer100: { caloriesKcal: 300, proteinG: 21, carbsG: 2.2, fatG: 23, fiberG: 0 } },
  curd: { ingredientName: 'Fresh Curd (Dahi)', baseUnit: 'g' as const, suggestedCostPerBaseUnitPaise: 9, nutritionPer100: { caloriesKcal: 61, proteinG: 3.5, carbsG: 4.7, fatG: 3.3, fiberG: 0 } },
  egg: { ingredientName: 'Whole Egg', baseUnit: 'pcs' as const, suggestedCostPerBaseUnitPaise: 700, nutritionPer100: { caloriesKcal: 72, proteinG: 6.3, carbsG: 0.4, fatG: 4.8, fiberG: 0 } },
  milk: { ingredientName: 'Full Cream Milk', baseUnit: 'ml' as const, suggestedCostPerBaseUnitPaise: 7, nutritionPer100: { caloriesKcal: 62, proteinG: 3.2, carbsG: 4.8, fatG: 3.5, fiberG: 0 } },
  sugar: { ingredientName: 'Sugar', baseUnit: 'g' as const, suggestedCostPerBaseUnitPaise: 5, nutritionPer100: { caloriesKcal: 387, proteinG: 0, carbsG: 100, fatG: 0, fiberG: 0 } },
  teaCoffee: { ingredientName: 'Tea / Coffee Decoction', baseUnit: 'g' as const, suggestedCostPerBaseUnitPaise: 85, nutritionPer100: { caloriesKcal: 2, proteinG: 0.1, carbsG: 0.3, fatG: 0, fiberG: 0 } },
  khoya: { ingredientName: 'Khoya (Mawa)', baseUnit: 'g' as const, suggestedCostPerBaseUnitPaise: 38, nutritionPer100: { caloriesKcal: 421, proteinG: 14.6, carbsG: 20.5, fatG: 31.2, fiberG: 0 } },
  darkChocolate: { ingredientName: 'Dark Chocolate & Cocoa', baseUnit: 'g' as const, suggestedCostPerBaseUnitPaise: 65, nutritionPer100: { caloriesKcal: 546, proteinG: 4.9, carbsG: 61, fatG: 31, fiberG: 7 } },
  iceCream: { ingredientName: 'Vanilla Ice Cream', baseUnit: 'g' as const, suggestedCostPerBaseUnitPaise: 30, nutritionPer100: { caloriesKcal: 207, proteinG: 3.5, carbsG: 24, fatG: 11, fiberG: 0.7 } },
  sev: { ingredientName: 'Crispy Sev (Farsan)', baseUnit: 'g' as const, suggestedCostPerBaseUnitPaise: 22, nutritionPer100: { caloriesKcal: 520, proteinG: 12, carbsG: 48, fatG: 31, fiberG: 5 } }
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
  '3': {
    yieldServings: 1,
    instructions: 'Soak sabudana until fluffy, toss with crushed roasted peanuts, diced boiled potato, green chilli, cumin, and ghee/oil.',
    ingredients: [
      { ...ING.sabudana, quantity: 90, unit: 'g', wastagePercent: 0 },
      { ...ING.peanuts, quantity: 25, unit: 'g', wastagePercent: 0 },
      { ...ING.potato, quantity: 50, unit: 'g', wastagePercent: 10 },
      { ...ING.oil, quantity: 10, unit: 'ml', wastagePercent: 0 },
      { ...ING.spices, quantity: 5, unit: 'g', wastagePercent: 0 }
    ]
  },
  '4': {
    yieldServings: 1,
    instructions: 'Temper mashed potatoes with mustard, curry leaves, garlic, and turmeric; dip in spiced besan batter and deep-fry crisp.',
    ingredients: [
      { ...ING.potato, quantity: 140, unit: 'g', wastagePercent: 12 },
      { ...ING.besan, quantity: 45, unit: 'g', wastagePercent: 0 },
      { ...ING.oil, quantity: 20, unit: 'ml', wastagePercent: 0 },
      { ...ING.spices, quantity: 8, unit: 'g', wastagePercent: 0 }
    ]
  },
  '5': {
    yieldServings: 1,
    instructions: 'Knead multigrain bhajani flour with onion, coriander, and spices; pat onto hot tawa and roast with butter/oil until crisp.',
    ingredients: [
      { ...ING.jowarFlour, quantity: 100, unit: 'g', wastagePercent: 0 },
      { ...ING.onion, quantity: 40, unit: 'g', wastagePercent: 10 },
      { ...ING.butter, quantity: 12, unit: 'g', wastagePercent: 0 },
      { ...ING.oil, quantity: 8, unit: 'ml', wastagePercent: 0 },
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
  '7': {
    yieldServings: 1,
    instructions: 'Steam fermented idli batter in greased moulds for 10 mins; serve hot with coconut chutney and toor dal sambar.',
    ingredients: [
      { ...ING.idliBatter, quantity: 140, unit: 'ml', wastagePercent: 5 },
      { ...ING.coconut, quantity: 25, unit: 'g', wastagePercent: 5 },
      { ...ING.toorDal, quantity: 25, unit: 'g', wastagePercent: 0 },
      { ...ING.spices, quantity: 6, unit: 'g', wastagePercent: 0 }
    ]
  },
  '8': {
    yieldServings: 1,
    instructions: 'Whip soaked black urad dal batter with pepper, curry leaves, and ginger; shape rings and fry golden; serve with sambar & chutney.',
    ingredients: [
      { ...ING.uradDal, quantity: 75, unit: 'g', wastagePercent: 0 },
      { ...ING.oil, quantity: 22, unit: 'ml', wastagePercent: 0 },
      { ...ING.coconut, quantity: 20, unit: 'g', wastagePercent: 5 },
      { ...ING.toorDal, quantity: 20, unit: 'g', wastagePercent: 0 },
      { ...ING.spices, quantity: 6, unit: 'g', wastagePercent: 0 }
    ]
  },
  '9': {
    yieldServings: 1,
    instructions: 'Simmer finely chopped vegetables with garlic, ginger, soy sauce, and cornstarch slurry; top with crispy fried noodles.',
    ingredients: [
      { ...ING.mixedVeg, quantity: 100, unit: 'g', wastagePercent: 10 },
      { ...ING.noodles, quantity: 25, unit: 'g', wastagePercent: 0 },
      { ...ING.cornstarch, quantity: 10, unit: 'g', wastagePercent: 0 },
      { ...ING.soySauce, quantity: 15, unit: 'ml', wastagePercent: 0 },
      { ...ING.oil, quantity: 8, unit: 'ml', wastagePercent: 0 }
    ]
  },
  '10': {
    yieldServings: 1,
    instructions: 'Slow-simmer ripe tomatoes with butter and black pepper, blend smooth, finish with fresh cream and toasted croutons.',
    ingredients: [
      { ...ING.tomato, quantity: 200, unit: 'g', wastagePercent: 5 },
      { ...ING.butter, quantity: 12, unit: 'g', wastagePercent: 0 },
      { ...ING.cream, quantity: 20, unit: 'ml', wastagePercent: 0 },
      { ...ING.breadSlice, quantity: 0.5, unit: 'pcs', wastagePercent: 0 },
      { ...ING.spices, quantity: 5, unit: 'g', wastagePercent: 0 }
    ]
  },
  '11': {
    yieldServings: 1,
    instructions: 'Crisp-fry cornstarch-coated paneer cubes; wok-toss on high flame with onion, capsicum, garlic, and soy-chilli sauce.',
    ingredients: [
      { ...ING.paneer, quantity: 150, unit: 'g', wastagePercent: 5 },
      { ...ING.mixedVeg, quantity: 70, unit: 'g', wastagePercent: 10 },
      { ...ING.cornstarch, quantity: 15, unit: 'g', wastagePercent: 0 },
      { ...ING.soySauce, quantity: 20, unit: 'ml', wastagePercent: 0 },
      { ...ING.oil, quantity: 20, unit: 'ml', wastagePercent: 0 }
    ]
  },
  '12': {
    yieldServings: 1,
    instructions: 'Bind minced cabbage & veggies with maida and cornstarch into balls, fry crisp, and toss in garlic-soy Manchurian glaze.',
    ingredients: [
      { ...ING.mixedVeg, quantity: 140, unit: 'g', wastagePercent: 10 },
      { ...ING.maida, quantity: 30, unit: 'g', wastagePercent: 0 },
      { ...ING.cornstarch, quantity: 15, unit: 'g', wastagePercent: 0 },
      { ...ING.soySauce, quantity: 20, unit: 'ml', wastagePercent: 0 },
      { ...ING.oil, quantity: 20, unit: 'ml', wastagePercent: 0 }
    ]
  },
  '13': {
    yieldServings: 1,
    instructions: 'Layer spiced potato, tomato, onion, green chutney, and grated cheese between buttered bread slices and grill golden.',
    ingredients: [
      { ...ING.breadSlice, quantity: 3, unit: 'pcs', wastagePercent: 0 },
      { ...ING.cheese, quantity: 40, unit: 'g', wastagePercent: 0 },
      { ...ING.butter, quantity: 18, unit: 'g', wastagePercent: 0 },
      { ...ING.potato, quantity: 60, unit: 'g', wastagePercent: 10 },
      { ...ING.tomato, quantity: 40, unit: 'g', wastagePercent: 5 },
      { ...ING.spices, quantity: 8, unit: 'g', wastagePercent: 0 }
    ]
  },
  '14': {
    yieldServings: 1,
    instructions: 'Double-fry julienned potatoes until golden crisp; toss immediately in peri-peri spice blend.',
    ingredients: [
      { ...ING.potato, quantity: 180, unit: 'g', wastagePercent: 12 },
      { ...ING.oil, quantity: 22, unit: 'ml', wastagePercent: 0 },
      { ...ING.spices, quantity: 8, unit: 'g', wastagePercent: 0 }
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
  '17': {
    yieldServings: 1,
    instructions: 'Blend blanched spinach, green peas, boiled potato, and paneer with spices; shape patties and shallow-fry golden.',
    ingredients: [
      { ...ING.spinach, quantity: 90, unit: 'g', wastagePercent: 10 },
      { ...ING.potato, quantity: 90, unit: 'g', wastagePercent: 10 },
      { ...ING.paneer, quantity: 40, unit: 'g', wastagePercent: 5 },
      { ...ING.oil, quantity: 15, unit: 'ml', wastagePercent: 0 },
      { ...ING.spices, quantity: 8, unit: 'g', wastagePercent: 0 }
    ]
  },
  '18': {
    yieldServings: 1,
    instructions: 'Marinate boneless chicken chunks in spiced yogurt, ginger-garlic, and oil; skewer and char-roast in tandoor.',
    ingredients: [
      { ...ING.chicken, quantity: 200, unit: 'g', wastagePercent: 8 },
      { ...ING.curd, quantity: 40, unit: 'g', wastagePercent: 0 },
      { ...ING.oil, quantity: 12, unit: 'ml', wastagePercent: 0 },
      { ...ING.onion, quantity: 30, unit: 'g', wastagePercent: 10 },
      { ...ING.spices, quantity: 12, unit: 'g', wastagePercent: 0 }
    ]
  },
  '19': {
    yieldServings: 1,
    instructions: 'Score chicken cuts, marinate in hung curd and Kashmiri chilli tandoori masala, roast in clay oven and baste with butter.',
    ingredients: [
      { ...ING.chicken, quantity: 260, unit: 'g', wastagePercent: 12 },
      { ...ING.curd, quantity: 50, unit: 'g', wastagePercent: 0 },
      { ...ING.butter, quantity: 12, unit: 'g', wastagePercent: 0 },
      { ...ING.oil, quantity: 10, unit: 'ml', wastagePercent: 0 },
      { ...ING.spices, quantity: 14, unit: 'g', wastagePercent: 0 }
    ]
  },
  '20': {
    yieldServings: 1,
    instructions: 'Plate paneer sabzi, seasonal veg, dal tadka, jeera rice, 2 chapatis, curd, and gulab jamun for a balanced veg thali.',
    ingredients: [
      { ...ING.paneer, quantity: 80, unit: 'g', wastagePercent: 5 },
      { ...ING.toorDal, quantity: 45, unit: 'g', wastagePercent: 0 },
      { ...ING.wheatFlour, quantity: 70, unit: 'g', wastagePercent: 0 },
      { ...ING.basmatiRice, quantity: 60, unit: 'g', wastagePercent: 0 },
      { ...ING.curd, quantity: 50, unit: 'g', wastagePercent: 0 },
      { ...ING.butter, quantity: 15, unit: 'g', wastagePercent: 0 },
      { ...ING.mixedVeg, quantity: 80, unit: 'g', wastagePercent: 10 },
      { ...ING.spices, quantity: 10, unit: 'g', wastagePercent: 0 }
    ]
  },
  '21': {
    yieldServings: 1,
    instructions: 'Serve traditional pithla, bharli vangi, thecha, 2 jowar bhakris, Indrayani rice, solkadhi, and sweet.',
    ingredients: [
      { ...ING.besan, quantity: 55, unit: 'g', wastagePercent: 0 },
      { ...ING.jowarFlour, quantity: 100, unit: 'g', wastagePercent: 0 },
      { ...ING.basmatiRice, quantity: 65, unit: 'g', wastagePercent: 0 },
      { ...ING.mixedVeg, quantity: 100, unit: 'g', wastagePercent: 10 },
      { ...ING.coconut, quantity: 25, unit: 'g', wastagePercent: 5 },
      { ...ING.oil, quantity: 18, unit: 'ml', wastagePercent: 0 },
      { ...ING.spices, quantity: 12, unit: 'g', wastagePercent: 0 }
    ]
  },
  '22': {
    yieldServings: 1,
    instructions: 'Assemble sweet-tangy Gujarati dal, 2 veg curries, farsan, 3 phulkas, steamed rice, buttermilk, and sweet.',
    ingredients: [
      { ...ING.toorDal, quantity: 50, unit: 'g', wastagePercent: 0 },
      { ...ING.wheatFlour, quantity: 75, unit: 'g', wastagePercent: 0 },
      { ...ING.basmatiRice, quantity: 55, unit: 'g', wastagePercent: 0 },
      { ...ING.mixedVeg, quantity: 110, unit: 'g', wastagePercent: 10 },
      { ...ING.sev, quantity: 25, unit: 'g', wastagePercent: 0 },
      { ...ING.curd, quantity: 60, unit: 'g', wastagePercent: 0 },
      { ...ING.butter, quantity: 12, unit: 'g', wastagePercent: 0 },
      { ...ING.sugar, quantity: 12, unit: 'g', wastagePercent: 0 }
    ]
  },
  '23': {
    yieldServings: 1,
    instructions: 'Whisk besan into tempered onion-garlic-chilli water until thick and glossy; serve hot with 2 hand-patted jowar bhakris.',
    ingredients: [
      { ...ING.besan, quantity: 65, unit: 'g', wastagePercent: 0 },
      { ...ING.jowarFlour, quantity: 110, unit: 'g', wastagePercent: 0 },
      { ...ING.onion, quantity: 50, unit: 'g', wastagePercent: 10 },
      { ...ING.oil, quantity: 15, unit: 'ml', wastagePercent: 0 },
      { ...ING.spices, quantity: 10, unit: 'g', wastagePercent: 0 }
    ]
  },
  '24': {
    yieldServings: 1,
    instructions: 'Simmer spicy onion-tomato-coconut dhaba gravy with goda masala; fold in thick crispy sev right before serving.',
    ingredients: [
      { ...ING.sev, quantity: 65, unit: 'g', wastagePercent: 0 },
      { ...ING.tomato, quantity: 80, unit: 'g', wastagePercent: 5 },
      { ...ING.onion, quantity: 70, unit: 'g', wastagePercent: 10 },
      { ...ING.oil, quantity: 18, unit: 'ml', wastagePercent: 0 },
      { ...ING.spices, quantity: 10, unit: 'g', wastagePercent: 0 }
    ]
  },
  '25': {
    yieldServings: 1,
    instructions: 'Saute fresh fenugreek leaves with roasted garlic, then simmer in creamy roasted peanut-besan gravy.',
    ingredients: [
      { ...ING.spinach, quantity: 120, unit: 'g', wastagePercent: 12 },
      { ...ING.peanuts, quantity: 25, unit: 'g', wastagePercent: 0 },
      { ...ING.besan, quantity: 20, unit: 'g', wastagePercent: 0 },
      { ...ING.onion, quantity: 50, unit: 'g', wastagePercent: 10 },
      { ...ING.oil, quantity: 18, unit: 'ml', wastagePercent: 0 },
      { ...ING.spices, quantity: 10, unit: 'g', wastagePercent: 0 }
    ]
  },
  '26': {
    yieldServings: 1,
    instructions: 'Steam spiced fresh coriander & besan dough into a loaf, slice into squares, and crisp-fry until golden.',
    ingredients: [
      { ...ING.spinach, quantity: 80, unit: 'g', wastagePercent: 10 },
      { ...ING.besan, quantity: 75, unit: 'g', wastagePercent: 0 },
      { ...ING.peanuts, quantity: 15, unit: 'g', wastagePercent: 0 },
      { ...ING.oil, quantity: 18, unit: 'ml', wastagePercent: 0 },
      { ...ING.spices, quantity: 8, unit: 'g', wastagePercent: 0 }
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
  '29': {
    yieldServings: 1,
    instructions: 'Simmer mixed seasonal vegetables in fiery roasted-coconut, red chilli, and Kolhapuri masala gravy.',
    ingredients: [
      { ...ING.mixedVeg, quantity: 160, unit: 'g', wastagePercent: 10 },
      { ...ING.tomato, quantity: 80, unit: 'g', wastagePercent: 5 },
      { ...ING.onion, quantity: 60, unit: 'g', wastagePercent: 10 },
      { ...ING.coconut, quantity: 20, unit: 'g', wastagePercent: 5 },
      { ...ING.oil, quantity: 18, unit: 'ml', wastagePercent: 0 },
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
  },
  '33': {
    yieldServings: 1,
    instructions: 'Score boiled eggs and simmer in spiced onion-tomato dhaba gravy until oil separates.',
    ingredients: [
      { ...ING.egg, quantity: 2, unit: 'pcs', wastagePercent: 0 },
      { ...ING.onion, quantity: 70, unit: 'g', wastagePercent: 10 },
      { ...ING.tomato, quantity: 80, unit: 'g', wastagePercent: 5 },
      { ...ING.oil, quantity: 16, unit: 'ml', wastagePercent: 0 },
      { ...ING.spices, quantity: 10, unit: 'g', wastagePercent: 0 }
    ]
  },
  '34': {
    yieldServings: 1,
    instructions: 'Roll whole wheat dough disc, slap onto hot tandoor wall until blistered and crisp; brush lightly with butter.',
    ingredients: [
      { ...ING.wheatFlour, quantity: 60, unit: 'g', wastagePercent: 0 },
      { ...ING.butter, quantity: 4, unit: 'g', wastagePercent: 0 }
    ]
  },
  '35': {
    yieldServings: 1,
    instructions: 'Stretch leavened yogurt-maida dough into teardrop, bake in tandoor until puffed and charred, and brush generously with butter.',
    ingredients: [
      { ...ING.maida, quantity: 75, unit: 'g', wastagePercent: 0 },
      { ...ING.curd, quantity: 15, unit: 'g', wastagePercent: 0 },
      { ...ING.butter, quantity: 12, unit: 'g', wastagePercent: 0 }
    ]
  },
  '36': {
    yieldServings: 1,
    instructions: 'Top stretched naan dough with minced garlic and coriander, tandoor-bake until crisp, and brush with melted butter.',
    ingredients: [
      { ...ING.maida, quantity: 75, unit: 'g', wastagePercent: 0 },
      { ...ING.curd, quantity: 15, unit: 'g', wastagePercent: 0 },
      { ...ING.butter, quantity: 12, unit: 'g', wastagePercent: 0 },
      { ...ING.spices, quantity: 6, unit: 'g', wastagePercent: 0 }
    ]
  },
  '37': {
    yieldServings: 1,
    instructions: 'Stuff spiced mashed potato filling inside whole wheat dough, roll flat, roast on tawa with butter until golden.',
    ingredients: [
      { ...ING.wheatFlour, quantity: 80, unit: 'g', wastagePercent: 0 },
      { ...ING.potato, quantity: 90, unit: 'g', wastagePercent: 10 },
      { ...ING.butter, quantity: 16, unit: 'g', wastagePercent: 0 },
      { ...ING.onion, quantity: 20, unit: 'g', wastagePercent: 10 },
      { ...ING.spices, quantity: 6, unit: 'g', wastagePercent: 0 }
    ]
  },
  '38': {
    yieldServings: 1,
    instructions: 'Temper cumin seeds in butter/ghee and toss gently with fluffy steamed aged basmati rice.',
    ingredients: [
      { ...ING.basmatiRice, quantity: 100, unit: 'g', wastagePercent: 0 },
      { ...ING.butter, quantity: 10, unit: 'g', wastagePercent: 0 },
      { ...ING.spices, quantity: 4, unit: 'g', wastagePercent: 0 }
    ]
  },
  '39': {
    yieldServings: 1,
    instructions: 'Layer parboiled basmati rice over yogurt-spiced mixed vegetables and fried onions; seal and slow-steam on dum.',
    ingredients: [
      { ...ING.basmatiRice, quantity: 110, unit: 'g', wastagePercent: 0 },
      { ...ING.mixedVeg, quantity: 120, unit: 'g', wastagePercent: 10 },
      { ...ING.curd, quantity: 40, unit: 'g', wastagePercent: 0 },
      { ...ING.onion, quantity: 50, unit: 'g', wastagePercent: 10 },
      { ...ING.oil, quantity: 15, unit: 'ml', wastagePercent: 0 },
      { ...ING.spices, quantity: 12, unit: 'g', wastagePercent: 0 }
    ]
  },
  '40': {
    yieldServings: 1,
    instructions: 'Marinate chicken in yogurt, saffron, and biryani masala; layer with long-grain basmati rice and birista, then slow-cook on dum.',
    ingredients: [
      { ...ING.basmatiRice, quantity: 120, unit: 'g', wastagePercent: 0 },
      { ...ING.chicken, quantity: 180, unit: 'g', wastagePercent: 8 },
      { ...ING.curd, quantity: 45, unit: 'g', wastagePercent: 0 },
      { ...ING.onion, quantity: 50, unit: 'g', wastagePercent: 10 },
      { ...ING.butter, quantity: 15, unit: 'g', wastagePercent: 0 },
      { ...ING.spices, quantity: 14, unit: 'g', wastagePercent: 0 }
    ]
  },
  '41': {
    yieldServings: 1,
    instructions: 'Boil hakka noodles al dente and wok-toss over high flame with julienned veggies, garlic, soy sauce, and white pepper.',
    ingredients: [
      { ...ING.noodles, quantity: 110, unit: 'g', wastagePercent: 0 },
      { ...ING.mixedVeg, quantity: 90, unit: 'g', wastagePercent: 10 },
      { ...ING.soySauce, quantity: 15, unit: 'ml', wastagePercent: 0 },
      { ...ING.oil, quantity: 16, unit: 'ml', wastagePercent: 0 }
    ]
  },
  '42': {
    yieldServings: 1,
    instructions: 'Scramble egg in hot wok, toss diced chicken, mixed veggies, and day-old basmati rice with soy sauce and spring onions.',
    ingredients: [
      { ...ING.basmatiRice, quantity: 110, unit: 'g', wastagePercent: 0 },
      { ...ING.chicken, quantity: 90, unit: 'g', wastagePercent: 5 },
      { ...ING.egg, quantity: 1, unit: 'pcs', wastagePercent: 0 },
      { ...ING.mixedVeg, quantity: 50, unit: 'g', wastagePercent: 10 },
      { ...ING.soySauce, quantity: 15, unit: 'ml', wastagePercent: 0 },
      { ...ING.oil, quantity: 15, unit: 'ml', wastagePercent: 0 }
    ]
  },
  '43': {
    yieldServings: 1,
    instructions: 'Simmer crushed ginger, cardamom, and Assam tea leaves in water; add full-cream milk and sugar and boil until aromatic.',
    ingredients: [
      { ...ING.milk, quantity: 120, unit: 'ml', wastagePercent: 0 },
      { ...ING.sugar, quantity: 12, unit: 'g', wastagePercent: 0 },
      { ...ING.teaCoffee, quantity: 5, unit: 'g', wastagePercent: 0 }
    ]
  },
  '44': {
    yieldServings: 1,
    instructions: 'Brew strong brass-filter coffee decoction; froth with boiling full-cream milk and sugar.',
    ingredients: [
      { ...ING.milk, quantity: 130, unit: 'ml', wastagePercent: 0 },
      { ...ING.sugar, quantity: 10, unit: 'g', wastagePercent: 0 },
      { ...ING.teaCoffee, quantity: 10, unit: 'g', wastagePercent: 0 }
    ]
  },
  '45': {
    yieldServings: 1,
    instructions: 'Blend chilled milk, coffee decoction, sugar, and vanilla ice cream until frothy; serve with chocolate drizzle.',
    ingredients: [
      { ...ING.milk, quantity: 200, unit: 'ml', wastagePercent: 0 },
      { ...ING.iceCream, quantity: 40, unit: 'g', wastagePercent: 0 },
      { ...ING.sugar, quantity: 16, unit: 'g', wastagePercent: 0 },
      { ...ING.teaCoffee, quantity: 8, unit: 'g', wastagePercent: 0 }
    ]
  },
  '46': {
    yieldServings: 1,
    instructions: 'Knead khoya and maida into smooth balls, slow-fry golden in oil/ghee, and soak warm in cardamom sugar syrup.',
    ingredients: [
      { ...ING.khoya, quantity: 45, unit: 'g', wastagePercent: 0 },
      { ...ING.maida, quantity: 12, unit: 'g', wastagePercent: 0 },
      { ...ING.sugar, quantity: 35, unit: 'g', wastagePercent: 0 },
      { ...ING.oil, quantity: 12, unit: 'ml', wastagePercent: 0 }
    ]
  },
  '47': {
    yieldServings: 1,
    instructions: 'Bake fudgy dark chocolate brownie, place on hot cast-iron sizzler plate, top with vanilla ice cream and warm chocolate sauce.',
    ingredients: [
      { ...ING.darkChocolate, quantity: 40, unit: 'g', wastagePercent: 0 },
      { ...ING.butter, quantity: 20, unit: 'g', wastagePercent: 0 },
      { ...ING.maida, quantity: 25, unit: 'g', wastagePercent: 0 },
      { ...ING.sugar, quantity: 28, unit: 'g', wastagePercent: 0 },
      { ...ING.iceCream, quantity: 65, unit: 'g', wastagePercent: 0 }
    ]
  }
};
