export interface MasterNutritionDefault {
  servingLabel: string;
  caloriesKcal: number;
  proteinG: number;
  carbsG: number;
  fatG: number;
  fiberG: number;
}

export const ADDON_NUTRITION_DEFAULTS: Record<string, Omit<MasterNutritionDefault, 'servingLabel'>> = {
  'extra ghee': { caloriesKcal: 90, proteinG: 0, carbsG: 0, fatG: 10.0, fiberG: 0 },
  'amul butter': { caloriesKcal: 72, proteinG: 0.1, carbsG: 0, fatG: 8.1, fiberG: 0 },
  'cheese': { caloriesKcal: 95, proteinG: 6.0, carbsG: 1.0, fatG: 7.5, fiberG: 0 },
  'amul cheese': { caloriesKcal: 95, proteinG: 6.0, carbsG: 1.0, fatG: 7.5, fiberG: 0 },
  'extra mozzarella': { caloriesKcal: 110, proteinG: 7.5, carbsG: 1.2, fatG: 8.5, fiberG: 0 },
  'cheese dip': { caloriesKcal: 110, proteinG: 2.0, carbsG: 3.5, fatG: 9.8, fiberG: 0 },
  'extra pav pair': { caloriesKcal: 180, proteinG: 5.0, carbsG: 34.0, fatG: 2.2, fiberG: 1.4 },
  'curd bowl': { caloriesKcal: 65, proteinG: 3.5, carbsG: 4.8, fatG: 3.5, fiberG: 0 },
  'vanilla ice cream scoop': { caloriesKcal: 135, proteinG: 2.2, carbsG: 16.0, fatG: 7.0, fiberG: 0 },
  'hazelnut syrup': { caloriesKcal: 60, proteinG: 0, carbsG: 15.0, fatG: 0, fiberG: 0 }
};

/**
 * Standardized nutrition reference values:
 * - Countable / packaged items: per item / unit (e.g. "2 pcs", "1 pc", "300 ml", "1 L")
 * - Non-quantitative dishes (curries, rice, noodles, soups, misal): per "100g"
 */
export const MASTER_NUTRITION_DEFAULTS: Record<string, MasterNutritionDefault> = {
  // Breakfast / Nashta
  '1': { servingLabel: '100g', caloriesKcal: 165, proteinG: 6.2, carbsG: 21.0, fatG: 6.5, fiberG: 3.8 }, // Puneri Misal Pav
  '2': { servingLabel: '100g', caloriesKcal: 130, proteinG: 2.8, carbsG: 22.0, fatG: 3.5, fiberG: 1.8 }, // Kanda Poha
  '3': { servingLabel: '100g', caloriesKcal: 210, proteinG: 3.5, carbsG: 34.0, fatG: 7.2, fiberG: 1.2 }, // Sabudana Khichdi
  '4': { servingLabel: '2 pcs', caloriesKcal: 290, proteinG: 6.0, carbsG: 36.0, fatG: 13.5, fiberG: 2.5 }, // Batata Wada
  '5': { servingLabel: '1 pc', caloriesKcal: 220, proteinG: 6.5, carbsG: 32.0, fatG: 7.0, fiberG: 4.2 }, // Thalipeeth
  '6': { servingLabel: '1 pc', caloriesKcal: 360, proteinG: 8.5, carbsG: 54.0, fatG: 12.0, fiberG: 3.5 }, // Masala Dosa
  '7': { servingLabel: '2 pcs', caloriesKcal: 160, proteinG: 5.0, carbsG: 30.0, fatG: 1.5, fiberG: 1.8 }, // Steamed Idli
  '8': { servingLabel: '2 pcs', caloriesKcal: 245, proteinG: 7.5, carbsG: 28.0, fatG: 11.5, fiberG: 2.6 }, // Medu Vada

  // Soups & Munchies
  '9': { servingLabel: '100g', caloriesKcal: 68, proteinG: 1.8, carbsG: 9.5, fatG: 2.4, fiberG: 1.0 }, // Veg Manchow Soup
  '10': { servingLabel: '100g', caloriesKcal: 54, proteinG: 1.2, carbsG: 7.5, fatG: 2.1, fiberG: 0.9 }, // Tomato Soup
  '11': { servingLabel: '100g', caloriesKcal: 195, proteinG: 9.2, carbsG: 12.0, fatG: 12.2, fiberG: 1.4 }, // Paneer Chilly Dry
  '12': { servingLabel: '100g', caloriesKcal: 170, proteinG: 3.5, carbsG: 21.0, fatG: 8.0, fiberG: 2.2 }, // Veg Manchurian Dry
  '13': { servingLabel: '1 pc', caloriesKcal: 380, proteinG: 12.0, carbsG: 42.0, fatG: 18.0, fiberG: 3.2 }, // Bombay Veg Cheese Grill Sandwich
  '14': { servingLabel: '100g', caloriesKcal: 275, proteinG: 3.4, carbsG: 35.0, fatG: 13.5, fiberG: 3.1 }, // Peri Peri French Fries
  '15': { servingLabel: '100g', caloriesKcal: 155, proteinG: 3.8, carbsG: 19.5, fatG: 6.8, fiberG: 2.8 }, // Pav Bhaji

  // Tandoor & Kebabs
  '16': { servingLabel: '100g', caloriesKcal: 215, proteinG: 12.5, carbsG: 6.0, fatG: 15.5, fiberG: 1.1 }, // Paneer Tikka
  '17': { servingLabel: '100g', caloriesKcal: 185, proteinG: 6.2, carbsG: 19.0, fatG: 9.2, fiberG: 3.5 }, // Hara Bhara Kabab
  '18': { servingLabel: '100g', caloriesKcal: 190, proteinG: 22.0, carbsG: 3.5, fatG: 9.5, fiberG: 0.5 }, // Chicken Tikka
  '19': { servingLabel: '100g', caloriesKcal: 205, proteinG: 21.0, carbsG: 3.0, fatG: 11.8, fiberG: 0.4 }, // Tandoori Chicken

  // Thalis & Meals
  '20': { servingLabel: '1 thali', caloriesKcal: 860, proteinG: 24.0, carbsG: 122.0, fatG: 28.0, fiberG: 12.0 }, // Special Veg Thali
  '21': { servingLabel: '1 thali', caloriesKcal: 820, proteinG: 22.0, carbsG: 118.0, fatG: 26.0, fiberG: 13.5 }, // Maharashtrian Gavran Thali
  '22': { servingLabel: '1 thali', caloriesKcal: 840, proteinG: 21.0, carbsG: 125.0, fatG: 27.0, fiberG: 11.5 }, // Gujarati Deluxe Thali

  // Maharashtrian & Dhaba Specials
  '23': { servingLabel: '100g', caloriesKcal: 145, proteinG: 5.5, carbsG: 20.0, fatG: 4.5, fiberG: 3.2 }, // Pithla Bhakri
  '24': { servingLabel: '100g', caloriesKcal: 185, proteinG: 5.0, carbsG: 14.0, fatG: 12.0, fiberG: 2.1 }, // Dhaba Sev Bhaji
  '25': { servingLabel: '100g', caloriesKcal: 160, proteinG: 5.2, carbsG: 9.5, fatG: 11.2, fiberG: 3.4 }, // Lasuni Methi
  '26': { servingLabel: '100g', caloriesKcal: 210, proteinG: 6.8, carbsG: 22.0, fatG: 10.5, fiberG: 3.0 }, // Kothimbir Vadi

  // North Indian Main Course
  '27': { servingLabel: '100g', caloriesKcal: 195, proteinG: 7.5, carbsG: 8.5, fatG: 14.5, fiberG: 1.2 }, // Paneer Butter Masala
  '28': { servingLabel: '100g', caloriesKcal: 180, proteinG: 8.0, carbsG: 7.8, fatG: 12.8, fiberG: 1.5 }, // Kadai Paneer
  '29': { servingLabel: '100g', caloriesKcal: 145, proteinG: 3.8, carbsG: 12.0, fatG: 9.2, fiberG: 3.1 }, // Veg Kolhapuri
  '30': { servingLabel: '100g', caloriesKcal: 125, proteinG: 5.8, carbsG: 14.5, fatG: 4.8, fiberG: 2.9 }, // Dal Tadka
  '31': { servingLabel: '100g', caloriesKcal: 175, proteinG: 6.4, carbsG: 15.0, fatG: 9.8, fiberG: 3.2 }, // Dal Makhani
  '32': { servingLabel: '100g', caloriesKcal: 205, proteinG: 14.5, carbsG: 6.5, fatG: 13.5, fiberG: 0.8 }, // Butter Chicken
  '33': { servingLabel: '100g', caloriesKcal: 155, proteinG: 9.8, carbsG: 6.2, fatG: 10.2, fiberG: 1.0 }, // Egg Curry

  // Breads & Parathas
  '34': { servingLabel: '1 pc', caloriesKcal: 115, proteinG: 3.6, carbsG: 22.0, fatG: 1.2, fiberG: 2.4 }, // Tandoori Roti
  '35': { servingLabel: '1 pc', caloriesKcal: 245, proteinG: 5.8, carbsG: 38.0, fatG: 7.8, fiberG: 1.6 }, // Butter Naan
  '36': { servingLabel: '1 pc', caloriesKcal: 260, proteinG: 6.0, carbsG: 40.0, fatG: 8.2, fiberG: 1.8 }, // Garlic Naan
  '37': { servingLabel: '1 pc', caloriesKcal: 295, proteinG: 6.8, carbsG: 42.0, fatG: 11.0, fiberG: 3.2 }, // Dhaba Aloo Paratha

  // Rice & Biryani
  '38': { servingLabel: '100g', caloriesKcal: 145, proteinG: 2.8, carbsG: 27.0, fatG: 2.9, fiberG: 0.6 }, // Jeera Rice
  '39': { servingLabel: '100g', caloriesKcal: 155, proteinG: 3.8, carbsG: 24.5, fatG: 4.5, fiberG: 1.8 }, // Veg Dum Biryani
  '40': { servingLabel: '100g', caloriesKcal: 185, proteinG: 10.5, carbsG: 21.0, fatG: 6.2, fiberG: 1.0 }, // Hyderabadi Chicken Dum Biryani

  // Chinese Mains
  '41': { servingLabel: '100g', caloriesKcal: 165, proteinG: 4.2, carbsG: 24.0, fatG: 5.8, fiberG: 2.0 }, // Veg Hakka Noodles
  '42': { servingLabel: '100g', caloriesKcal: 175, proteinG: 8.5, carbsG: 22.0, fatG: 5.9, fiberG: 1.2 }, // Chicken Fried Rice

  // Tea, Coffee & Shakes
  '43': { servingLabel: '1 cup (150 ml)', caloriesKcal: 95, proteinG: 2.8, carbsG: 13.5, fatG: 3.2, fiberG: 0 }, // Masala Chai
  '44': { servingLabel: '1 cup (150 ml)', caloriesKcal: 110, proteinG: 3.4, carbsG: 14.0, fatG: 4.2, fiberG: 0 }, // Filter Coffee
  '45': { servingLabel: '1 glass (300 ml)', caloriesKcal: 245, proteinG: 6.2, carbsG: 36.0, fatG: 8.5, fiberG: 0 }, // Classic Cold Coffee

  // Sweets & Desserts
  '46': { servingLabel: '2 pcs', caloriesKcal: 310, proteinG: 4.8, carbsG: 46.0, fatG: 12.2, fiberG: 0.4 }, // Gulab Jamun
  '47': { servingLabel: '1 pc', caloriesKcal: 430, proteinG: 6.5, carbsG: 52.0, fatG: 22.0, fiberG: 2.1 }, // Sizzling Brownie

  // Packaged Beverages (Real retail EAN-13s)
  '8906009070016': { servingLabel: '1 L', caloriesKcal: 0, proteinG: 0, carbsG: 0, fatG: 0, fiberG: 0 }, // Bisleri 1L
  '8901764012273': { servingLabel: '300 ml', caloriesKcal: 132, proteinG: 0, carbsG: 33.0, fatG: 0, fiberG: 0 }, // Coca-Cola 300ml
  '8901764042270': { servingLabel: '300 ml', caloriesKcal: 126, proteinG: 0, carbsG: 31.5, fatG: 0, fiberG: 0 }, // Thums Up 300ml
  '8901764032271': { servingLabel: '300 ml', caloriesKcal: 138, proteinG: 0, carbsG: 34.5, fatG: 0, fiberG: 0 }, // Sprite 300ml
  '9002490100070': { servingLabel: '250 ml', caloriesKcal: 115, proteinG: 0, carbsG: 28.0, fatG: 0, fiberG: 0 } // Red Bull 250ml
};
