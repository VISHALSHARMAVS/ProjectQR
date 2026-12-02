export interface MasterSeedItem {
  ean: string;
  name: string;
  description: string;
  defaultCategoryName: string;
  dietary: 'VEG' | 'NON_VEG' | 'EGG';
  suggestedPricePaise: number;
  preparationMinutes: number | null;
  cuisineTags: string[];
  isPackagedGood: boolean;
  jainAvailable?: boolean;
  defaultVariants?: { name: string; pricePaise: number }[];
  defaultAddons?: { name: string; pricePaise: number }[];
  translations?: {
    hi?: { name?: string; description?: string };
    mr?: { name?: string; description?: string };
  };
}

/**
 * Igatpuri-optimized Master Menu Catalog analyzed from 12 local restaurants,
 * resorts, pure-veg/Jain hotels, and NH3 highway dhabas:
 * - Breakfast / Nashta
 * - Soups & Munchies (monsoon & evening rush)
 * - Tandoor & Kebabs
 * - Thalis & Meals
 * - Maharashtrian & Dhaba Specials
 * - North Indian Main Course
 * - Breads & Parathas
 * - Rice & Biryani
 * - Chinese Mains
 * - Tea, Coffee & Shakes
 * - Beverages & Water (Real retail EAN-13 codes)
 * - Sweets & Desserts
 */
export const STARTER_MASTER_CATALOG: MasterSeedItem[] = [
  // ── Breakfast / Nashta ───────────────────────────────────────────────────────
  {
    ean: 'MS5001',
    name: 'Puneri Misal Pav',
    description: 'Spicy sprouted moth-bean curry topped with farsan, onion, and served with 2 pav.',
    defaultCategoryName: 'Breakfast / Nashta',
    dietary: 'VEG',
    suggestedPricePaise: 12000,
    preparationMinutes: 10,
    cuisineTags: ['igatpuri-popular', 'maharashtrian', 'breakfast'],
    isPackagedGood: false,
    defaultAddons: [{ name: 'Extra Pav Pair', pricePaise: 2500 }, { name: 'Curd Bowl', pricePaise: 3000 }],
    translations: { hi: { name: 'मिसल पाव' }, mr: { name: 'पुणेरी मिसळ पाव' } }
  },
  {
    ean: 'MS4005',
    name: 'Kanda Poha',
    description: 'Flattened rice tempered with mustard seeds, curry leaves, green chillies, and fresh coriander.',
    defaultCategoryName: 'Breakfast / Nashta',
    dietary: 'VEG',
    suggestedPricePaise: 6000,
    preparationMinutes: 6,
    cuisineTags: ['igatpuri-popular', 'maharashtrian', 'breakfast'],
    isPackagedGood: false,
    translations: { hi: { name: 'कांदा पोहा' }, mr: { name: 'कांदा पोहे' } }
  },
  {
    ean: 'MS4006',
    name: 'Sabudana Khichdi',
    description: 'Fasting-friendly tapioca pearls tossed with roasted peanuts, cumin, and ghee.',
    defaultCategoryName: 'Breakfast / Nashta',
    dietary: 'VEG',
    suggestedPricePaise: 9000,
    preparationMinutes: 8,
    cuisineTags: ['igatpuri-popular', 'maharashtrian', 'breakfast', 'jain-friendly'],
    isPackagedGood: false,
    jainAvailable: true,
    translations: { hi: { name: 'साबूदाना खिचड़ी' }, mr: { name: 'साबुदाणा खिचडी' } }
  },
  {
    ean: 'MS4007',
    name: 'Batata Wada (2 pcs)',
    description: 'Spiced mashed potato dumplings dipped in gram flour batter and fried golden, served with chutney.',
    defaultCategoryName: 'Breakfast / Nashta',
    dietary: 'VEG',
    suggestedPricePaise: 6500,
    preparationMinutes: 6,
    cuisineTags: ['igatpuri-popular', 'maharashtrian', 'breakfast'],
    isPackagedGood: false,
    translations: { hi: { name: 'बटाटा वड़ा' }, mr: { name: 'बटाटा वडा' } }
  },
  {
    ean: 'MS4008',
    name: 'Maharashtrian Thalipeeth',
    description: 'Multigrain spiced flatbread served with white butter and curd.',
    defaultCategoryName: 'Breakfast / Nashta',
    dietary: 'VEG',
    suggestedPricePaise: 11000,
    preparationMinutes: 10,
    cuisineTags: ['maharashtrian', 'breakfast'],
    isPackagedGood: false,
    translations: { hi: { name: 'थालीपीठ' }, mr: { name: 'थालीपीठ' } }
  },
  {
    ean: 'MS4001',
    name: 'Masala Dosa',
    description: 'Crispy fermented rice-lentil crepe stuffed with spiced potato masala, sambar & chutneys.',
    defaultCategoryName: 'Breakfast / Nashta',
    dietary: 'VEG',
    suggestedPricePaise: 11000,
    preparationMinutes: 10,
    cuisineTags: ['south-indian', 'breakfast', 'pure-veg'],
    isPackagedGood: false,
    jainAvailable: true,
    defaultAddons: [
      { name: 'Extra Ghee', pricePaise: 2000 },
      { name: 'Cheese', pricePaise: 3000 },
      { name: 'Jain (Raw Banana Masala)', pricePaise: 0 }
    ],
    translations: { hi: { name: 'मसाला डोसा' }, mr: { name: 'मसाला डोसा' } }
  },
  {
    ean: 'MS4002',
    name: 'Steamed Idli (2 pcs)',
    description: 'Fluffy steamed rice cakes served with hot sambar and fresh coconut chutney.',
    defaultCategoryName: 'Breakfast / Nashta',
    dietary: 'VEG',
    suggestedPricePaise: 7000,
    preparationMinutes: 6,
    cuisineTags: ['south-indian', 'breakfast', 'pure-veg', 'jain-friendly'],
    isPackagedGood: false,
    jainAvailable: true,
    translations: { hi: { name: 'इडली सांबर' }, mr: { name: 'इडली सांबार' } }
  },
  {
    ean: 'MS4003',
    name: 'Medu Vada (2 pcs)',
    description: 'Golden crisp lentil doughnuts served with sambar and coconut chutney.',
    defaultCategoryName: 'Breakfast / Nashta',
    dietary: 'VEG',
    suggestedPricePaise: 8500,
    preparationMinutes: 8,
    cuisineTags: ['south-indian', 'breakfast', 'pure-veg', 'jain-friendly'],
    isPackagedGood: false,
    jainAvailable: true,
    translations: { hi: { name: 'मेदू वड़ा' }, mr: { name: 'मेदू वडा' } }
  },

  // ── Soups & Munchies (Monsoon & Evening Rush) ──────────────────────────────
  {
    ean: 'MS6004',
    name: 'Veg Manchow Soup',
    description: 'Hot garlic-soy vegetable broth topped with crispy fried noodles.',
    defaultCategoryName: 'Soups & Munchies',
    dietary: 'VEG',
    suggestedPricePaise: 13000,
    preparationMinutes: 8,
    cuisineTags: ['igatpuri-popular', 'chinese', 'monsoon-special'],
    isPackagedGood: false,
    translations: { hi: { name: 'वेज मनचाऊ सूप' }, mr: { name: 'व्हेज मंचाऊ सूप' } }
  },
  {
    ean: 'MS6005',
    name: 'Cream of Tomato Soup',
    description: 'Velvety roasted tomato soup served with crispy bread croutons.',
    defaultCategoryName: 'Soups & Munchies',
    dietary: 'VEG',
    suggestedPricePaise: 12000,
    preparationMinutes: 8,
    cuisineTags: ['pure-veg', 'jain-friendly', 'monsoon-special'],
    isPackagedGood: false,
    jainAvailable: true,
    defaultAddons: [{ name: 'Jain (No Onion/Garlic)', pricePaise: 0 }],
    translations: { hi: { name: 'टमाटर सूप' }, mr: { name: 'टोमॅटो सूप' } }
  },
  {
    ean: 'MS6006',
    name: 'Paneer Chilly Dry',
    description: 'Crispy cottage cheese cubes tossed with capsicum, onions, and spicy soy-chilli glaze.',
    defaultCategoryName: 'Soups & Munchies',
    dietary: 'VEG',
    suggestedPricePaise: 24000,
    preparationMinutes: 14,
    cuisineTags: ['igatpuri-popular', 'chinese', 'pure-veg'],
    isPackagedGood: false,
    translations: { hi: { name: 'पनीर चिली' }, mr: { name: 'पनीर चिली' } }
  },
  {
    ean: 'MS6002',
    name: 'Veg Manchurian Dry',
    description: 'Crisp vegetable dumplings tossed in tangy garlic-soy-chilli sauce.',
    defaultCategoryName: 'Soups & Munchies',
    dietary: 'VEG',
    suggestedPricePaise: 19500,
    preparationMinutes: 14,
    cuisineTags: ['chinese', 'fast-food'],
    isPackagedGood: false,
    translations: { hi: { name: 'वेज मंचूरियन' }, mr: { name: 'व्हेज मंचुरियन' } }
  },
  {
    ean: 'MS8001',
    name: 'Bombay Veg Cheese Grill Sandwich',
    description: 'Triple-layer toasted sandwich stuffed with spiced veggies, green chutney, and melted cheese.',
    defaultCategoryName: 'Soups & Munchies',
    dietary: 'VEG',
    suggestedPricePaise: 14500,
    preparationMinutes: 10,
    cuisineTags: ['cafe', 'fast-food', 'jain-friendly'],
    isPackagedGood: false,
    jainAvailable: true,
    defaultAddons: [{ name: 'Jain (No Onion/Potato)', pricePaise: 0 }],
    translations: { hi: { name: 'वेज चीज़ ग्रिल सैंडविच' }, mr: { name: 'व्हेज चीज ग्रिल सँडविच' } }
  },
  {
    ean: 'MS8002',
    name: 'Peri Peri French Fries',
    description: 'Golden crispy potato fries dusted with tangy peri-peri spice.',
    defaultCategoryName: 'Soups & Munchies',
    dietary: 'VEG',
    suggestedPricePaise: 12000,
    preparationMinutes: 8,
    cuisineTags: ['cafe', 'fast-food'],
    isPackagedGood: false,
    defaultAddons: [{ name: 'Cheese Dip', pricePaise: 3000 }],
    translations: { hi: { name: 'पेरी पेरी फ्राइज़' }, mr: { name: 'पेरी पेरी फ्राईज' } }
  },
  {
    ean: 'MS10002',
    name: 'Pav Bhaji',
    description: 'Rich butter-mashed mixed vegetable bhaji served with 2 toasted butter pav and chopped onions.',
    defaultCategoryName: 'Soups & Munchies',
    dietary: 'VEG',
    suggestedPricePaise: 15000,
    preparationMinutes: 10,
    cuisineTags: ['igatpuri-popular', 'maharashtrian', 'fast-food'],
    isPackagedGood: false,
    jainAvailable: true,
    defaultAddons: [
      { name: 'Amul Cheese', pricePaise: 3000 },
      { name: 'Extra Pav Pair', pricePaise: 2500 },
      { name: 'Jain Pav Bhaji', pricePaise: 0 }
    ],
    translations: { hi: { name: 'पाव भाजी' }, mr: { name: 'पाव भाजी' } }
  },

  // ── Tandoor & Kebabs ─────────────────────────────────────────────────────────
  {
    ean: 'MS1001',
    name: 'Paneer Tikka',
    description: 'Charcoal-grilled cottage cheese marinated in spiced yogurt and bell peppers.',
    defaultCategoryName: 'Tandoor & Kebabs',
    dietary: 'VEG',
    suggestedPricePaise: 26000,
    preparationMinutes: 15,
    cuisineTags: ['igatpuri-popular', 'north-indian', 'tandoor', 'pure-veg'],
    isPackagedGood: false,
    jainAvailable: true,
    defaultAddons: [{ name: 'Jain (No Onion/Garlic)', pricePaise: 0 }],
    translations: { hi: { name: 'पनीर टिक्का' }, mr: { name: 'पनीर टिक्का' } }
  },
  {
    ean: 'MS1002',
    name: 'Hara Bhara Kabab',
    description: 'Crisp spinach, green pea, and potato patties served with mint chutney.',
    defaultCategoryName: 'Tandoor & Kebabs',
    dietary: 'VEG',
    suggestedPricePaise: 21000,
    preparationMinutes: 12,
    cuisineTags: ['north-indian', 'pure-veg'],
    isPackagedGood: false,
    translations: { hi: { name: 'हरा भरा कबाब' }, mr: { name: 'हरा भरा कबाब' } }
  },
  {
    ean: 'MS1003',
    name: 'Chicken Tikka',
    description: 'Boneless chicken chunks marinated in tandoori spices and roasted over charcoal.',
    defaultCategoryName: 'Tandoor & Kebabs',
    dietary: 'NON_VEG',
    suggestedPricePaise: 29000,
    preparationMinutes: 16,
    cuisineTags: ['north-indian', 'tandoor', 'dhaba'],
    isPackagedGood: false,
    translations: { hi: { name: 'चिकन टिक्का' }, mr: { name: 'चिकन टिक्का' } }
  },
  {
    ean: 'MS1004',
    name: 'Tandoori Chicken',
    description: 'Classic smoky bone-in chicken marinated overnight in yogurt and Kashmiri chilli.',
    defaultCategoryName: 'Tandoor & Kebabs',
    dietary: 'NON_VEG',
    suggestedPricePaise: 32000,
    preparationMinutes: 20,
    cuisineTags: ['north-indian', 'tandoor', 'dhaba'],
    isPackagedGood: false,
    defaultVariants: [
      { name: 'Half (4 pcs)', pricePaise: 32000 },
      { name: 'Full (8 pcs)', pricePaise: 58000 }
    ],
    translations: { hi: { name: 'तंदूरी चिकन' }, mr: { name: 'तंदूरी चिकन' } }
  },

  // ── Thalis & Meals ───────────────────────────────────────────────────────────
  {
    ean: 'MS5003',
    name: 'Special Veg Thali',
    description: 'Complete meal with 2 sabzi, dal, jeera rice, 3 chapatis, farsan, papad, buttermilk & sweet.',
    defaultCategoryName: 'Thalis & Meals',
    dietary: 'VEG',
    suggestedPricePaise: 24000,
    preparationMinutes: 12,
    cuisineTags: ['igatpuri-popular', 'thali', 'pure-veg', 'jain-friendly'],
    isPackagedGood: false,
    jainAvailable: true,
    defaultAddons: [{ name: 'Jain Thali', pricePaise: 0 }],
    translations: { hi: { name: 'स्पेशल वेज थाली' }, mr: { name: 'स्पेशल व्हेज थाळी' } }
  },
  {
    ean: 'MS5004',
    name: 'Maharashtrian Gavran Thali',
    description: 'Pithla, Bharli Vangi, Thecha, 2 Bhakri, Indrayani Rice, Solkadhi, Papad & Sweet.',
    defaultCategoryName: 'Thalis & Meals',
    dietary: 'VEG',
    suggestedPricePaise: 26000,
    preparationMinutes: 14,
    cuisineTags: ['igatpuri-popular', 'maharashtrian', 'thali'],
    isPackagedGood: false,
    translations: { hi: { name: 'महाराष्ट्रीयन थाली' }, mr: { name: 'महाराष्ट्रीयन गावरान थाळी' } }
  },
  {
    ean: 'MS5005',
    name: 'Gujarati Deluxe Thali',
    description: 'Farsan, 2 Kathiyawadi/Gujarati sabzi, Kadhi, Dal, Rotli, Khichdi, Chaas & Gulab Jamun.',
    defaultCategoryName: 'Thalis & Meals',
    dietary: 'VEG',
    suggestedPricePaise: 25000,
    preparationMinutes: 12,
    cuisineTags: ['thali', 'pure-veg', 'jain-friendly'],
    isPackagedGood: false,
    jainAvailable: true,
    translations: { hi: { name: 'गुजराती थाली' }, mr: { name: 'गुजराती थाळी' } }
  },

  // ── Maharashtrian & Dhaba Specials ───────────────────────────────────────────
  {
    ean: 'MS5006',
    name: 'Pithla Bhakri',
    description: 'Warm spiced gram-flour pithla served with 2 handmade jowar/bajra bhakris and green chilli thecha.',
    defaultCategoryName: 'Maharashtrian & Dhaba Specials',
    dietary: 'VEG',
    suggestedPricePaise: 15000,
    preparationMinutes: 12,
    cuisineTags: ['igatpuri-popular', 'maharashtrian', 'dhaba'],
    isPackagedGood: false,
    translations: { hi: { name: 'पिठला भाकरी' }, mr: { name: 'पिठलं भाकरी' } }
  },
  {
    ean: 'MS5007',
    name: 'Dhaba Sev Bhaji',
    description: 'Khandesh-style spicy black-masala curry topped with crisp thick ratlami sev.',
    defaultCategoryName: 'Maharashtrian & Dhaba Specials',
    dietary: 'VEG',
    suggestedPricePaise: 18500,
    preparationMinutes: 12,
    cuisineTags: ['igatpuri-popular', 'maharashtrian', 'dhaba'],
    isPackagedGood: false,
    translations: { hi: { name: 'सेव भाजी' }, mr: { name: 'शेव भाजी' } }
  },
  {
    ean: 'MS5008',
    name: 'Lasuni Methi',
    description: 'Fresh fenugreek leaves tempered with roasted garlic in a creamy spiced gravy.',
    defaultCategoryName: 'Maharashtrian & Dhaba Specials',
    dietary: 'VEG',
    suggestedPricePaise: 21000,
    preparationMinutes: 14,
    cuisineTags: ['maharashtrian', 'dhaba', 'north-indian'],
    isPackagedGood: false,
    translations: { hi: { name: 'लसुनी मेथी' }, mr: { name: 'लसुणी मेथी' } }
  },
  {
    ean: 'MS5002',
    name: 'Kothimbir Vadi',
    description: 'Crisp pan-fried coriander and gram flour squares served with green chutney.',
    defaultCategoryName: 'Maharashtrian & Dhaba Specials',
    dietary: 'VEG',
    suggestedPricePaise: 11000,
    preparationMinutes: 10,
    cuisineTags: ['maharashtrian'],
    isPackagedGood: false,
    translations: { hi: { name: 'कोथिंबीर वड़ी' }, mr: { name: 'कोथिंबीर वडी' } }
  },

  // ── North Indian Main Course ─────────────────────────────────────────────────
  {
    ean: 'MS1005',
    name: 'Paneer Butter Masala',
    description: 'Soft paneer cubes simmered in a rich tomato-cashew butter gravy.',
    defaultCategoryName: 'North Indian Main Course',
    dietary: 'VEG',
    suggestedPricePaise: 27000,
    preparationMinutes: 15,
    cuisineTags: ['igatpuri-popular', 'north-indian', 'pure-veg', 'jain-friendly'],
    isPackagedGood: false,
    jainAvailable: true,
    defaultAddons: [{ name: 'Jain (No Onion/Garlic)', pricePaise: 0 }],
    translations: { hi: { name: 'पनीर बटर मसाला' }, mr: { name: 'पनीर बटर मसाला' } }
  },
  {
    ean: 'MS1006',
    name: 'Kadai Paneer',
    description: 'Cottage cheese tossed with bell peppers, onions, and freshly ground kadai spices.',
    defaultCategoryName: 'North Indian Main Course',
    dietary: 'VEG',
    suggestedPricePaise: 26500,
    preparationMinutes: 15,
    cuisineTags: ['north-indian', 'pure-veg'],
    isPackagedGood: false,
    translations: { hi: { name: 'कड़ाही पनीर' }, mr: { name: 'कढई पनीर' } }
  },
  {
    ean: 'MS1011',
    name: 'Veg Kolhapuri',
    description: 'Mixed seasonal vegetables cooked in fiery roasted Kolhapuri coconut-chilli masala.',
    defaultCategoryName: 'North Indian Main Course',
    dietary: 'VEG',
    suggestedPricePaise: 22000,
    preparationMinutes: 14,
    cuisineTags: ['igatpuri-popular', 'north-indian', 'maharashtrian', 'dhaba'],
    isPackagedGood: false,
    translations: { hi: { name: 'वेज कोल्हापुरी' }, mr: { name: 'व्हेज कोल्हापुरी' } }
  },
  {
    ean: 'MS1007',
    name: 'Dal Tadka',
    description: 'Yellow lentils tempered with desi ghee, cumin, garlic, and red chillies.',
    defaultCategoryName: 'North Indian Main Course',
    dietary: 'VEG',
    suggestedPricePaise: 18000,
    preparationMinutes: 12,
    cuisineTags: ['igatpuri-popular', 'north-indian', 'dhaba', 'jain-friendly'],
    isPackagedGood: false,
    jainAvailable: true,
    defaultAddons: [{ name: 'Jain Tadka (Jeera & Ghee)', pricePaise: 0 }],
    translations: { hi: { name: 'दाल तड़का' }, mr: { name: 'डाळ तडका' } }
  },
  {
    ean: 'MS1008',
    name: 'Dal Makhani',
    description: 'Slow-cooked black lentils finished with cream and white butter.',
    defaultCategoryName: 'North Indian Main Course',
    dietary: 'VEG',
    suggestedPricePaise: 23000,
    preparationMinutes: 15,
    cuisineTags: ['north-indian', 'pure-veg'],
    isPackagedGood: false,
    translations: { hi: { name: 'दाल मखनी' }, mr: { name: 'डाळ मखनी' } }
  },
  {
    ean: 'MS1009',
    name: 'Butter Chicken',
    description: 'Tandoori chicken simmered in velvety makhani tomato gravy.',
    defaultCategoryName: 'North Indian Main Course',
    dietary: 'NON_VEG',
    suggestedPricePaise: 32000,
    preparationMinutes: 18,
    cuisineTags: ['north-indian', 'dhaba'],
    isPackagedGood: false,
    defaultVariants: [
      { name: 'Half', pricePaise: 32000 },
      { name: 'Full', pricePaise: 54000 }
    ],
    translations: { hi: { name: 'बटर चिकन' }, mr: { name: 'बटर चिकन' } }
  },
  {
    ean: 'MS1010',
    name: 'Egg Curry',
    description: 'Boiled eggs simmered in homestyle spiced onion-tomato gravy.',
    defaultCategoryName: 'North Indian Main Course',
    dietary: 'EGG',
    suggestedPricePaise: 19000,
    preparationMinutes: 14,
    cuisineTags: ['north-indian', 'dhaba'],
    isPackagedGood: false,
    translations: { hi: { name: 'अंडा करी' }, mr: { name: 'अंडा करी' } }
  },

  // ── Breads & Parathas ────────────────────────────────────────────────────────
  {
    ean: 'MS2001',
    name: 'Tandoori Roti',
    description: 'Whole wheat flatbread baked crisp in a clay tandoor.',
    defaultCategoryName: 'Breads & Parathas',
    dietary: 'VEG',
    suggestedPricePaise: 3000,
    preparationMinutes: 6,
    cuisineTags: ['igatpuri-popular', 'north-indian', 'tandoor', 'jain-friendly'],
    isPackagedGood: false,
    jainAvailable: true,
    defaultAddons: [{ name: 'Amul Butter', pricePaise: 1000 }],
    translations: { hi: { name: 'तंदूरी रोटी' }, mr: { name: 'तंदूरी रोटी' } }
  },
  {
    ean: 'MS2002',
    name: 'Butter Naan',
    description: 'Soft leavened tandoori naan brushed generously with butter.',
    defaultCategoryName: 'Breads & Parathas',
    dietary: 'VEG',
    suggestedPricePaise: 5500,
    preparationMinutes: 7,
    cuisineTags: ['igatpuri-popular', 'north-indian', 'tandoor', 'jain-friendly'],
    isPackagedGood: false,
    jainAvailable: true,
    translations: { hi: { name: 'बटर नान' }, mr: { name: 'बटर नान' } }
  },
  {
    ean: 'MS2003',
    name: 'Garlic Naan',
    description: 'Tandoori naan topped with roasted garlic and fresh coriander.',
    defaultCategoryName: 'Breads & Parathas',
    dietary: 'VEG',
    suggestedPricePaise: 7000,
    preparationMinutes: 8,
    cuisineTags: ['north-indian', 'tandoor'],
    isPackagedGood: false,
    translations: { hi: { name: 'गार्लिक नान' }, mr: { name: 'गार्लिक नान' } }
  },
  {
    ean: 'MS2004',
    name: 'Dhaba Aloo Paratha',
    description: 'Hearty tandoor-baked potato stuffed paratha served with butter, curd, and pickle.',
    defaultCategoryName: 'Breads & Parathas',
    dietary: 'VEG',
    suggestedPricePaise: 11000,
    preparationMinutes: 10,
    cuisineTags: ['dhaba', 'breakfast'],
    isPackagedGood: false,
    translations: { hi: { name: 'आलू पराठा' }, mr: { name: 'आलू पराठा' } }
  },

  // ── Rice & Biryani ───────────────────────────────────────────────────────────
  {
    ean: 'MS3003',
    name: 'Jeera Rice',
    description: 'Steamed basmati rice tempered with roasted cumin seeds and ghee.',
    defaultCategoryName: 'Rice & Biryani',
    dietary: 'VEG',
    suggestedPricePaise: 14000,
    preparationMinutes: 10,
    cuisineTags: ['igatpuri-popular', 'north-indian', 'pure-veg', 'jain-friendly'],
    isPackagedGood: false,
    jainAvailable: true,
    translations: { hi: { name: 'जीरा राइस' }, mr: { name: 'जिरा राईस' } }
  },
  {
    ean: 'MS3001',
    name: 'Veg Dum Biryani',
    description: 'Fragrant basmati rice layered with spiced seasonal vegetables and saffron, served with raita.',
    defaultCategoryName: 'Rice & Biryani',
    dietary: 'VEG',
    suggestedPricePaise: 24000,
    preparationMinutes: 15,
    cuisineTags: ['biryani', 'north-indian', 'pure-veg'],
    isPackagedGood: false,
    translations: { hi: { name: 'वेज दम बिरयानी' }, mr: { name: 'व्हेज दम बिर्याणी' } }
  },
  {
    ean: 'MS3002',
    name: 'Hyderabadi Chicken Dum Biryani',
    description: 'Long-grain basmati rice slow-cooked on dum with spiced chicken and caramelized onions.',
    defaultCategoryName: 'Rice & Biryani',
    dietary: 'NON_VEG',
    suggestedPricePaise: 29000,
    preparationMinutes: 18,
    cuisineTags: ['biryani', 'dhaba'],
    isPackagedGood: false,
    defaultVariants: [
      { name: 'Regular', pricePaise: 29000 },
      { name: 'Jumbo', pricePaise: 46000 }
    ],
    translations: { hi: { name: 'चिकन दम बिरयानी' }, mr: { name: 'चिकन दम बिर्याणी' } }
  },

  // ── Chinese Mains ────────────────────────────────────────────────────────────
  {
    ean: 'MS6001',
    name: 'Veg Hakka Noodles',
    description: 'Wok-tossed noodles with shredded cabbage, carrots, capsicum, and soy-garlic seasoning.',
    defaultCategoryName: 'Chinese Mains',
    dietary: 'VEG',
    suggestedPricePaise: 19000,
    preparationMinutes: 12,
    cuisineTags: ['chinese', 'fast-food'],
    isPackagedGood: false,
    translations: { hi: { name: 'वेज हक्का नूडल्स' }, mr: { name: 'व्हेज हक्का नूडल्स' } }
  },
  {
    ean: 'MS6003',
    name: 'Chicken Fried Rice',
    description: 'Fragrant wok-tossed rice with diced chicken, egg, spring onions, and pepper.',
    defaultCategoryName: 'Chinese Mains',
    dietary: 'NON_VEG',
    suggestedPricePaise: 23000,
    preparationMinutes: 14,
    cuisineTags: ['chinese', 'fast-food'],
    isPackagedGood: false,
    translations: { hi: { name: 'चिकन फ्राइड राइस' }, mr: { name: 'चिकन फ्राईड राईस' } }
  },

  // ── Tea, Coffee & Shakes ─────────────────────────────────────────────────────
  {
    ean: 'MS7003',
    name: 'Masala Chai',
    description: 'Freshly brewed Assam tea infused with crushed ginger, cardamom, and milk.',
    defaultCategoryName: 'Tea, Coffee & Shakes',
    dietary: 'VEG',
    suggestedPricePaise: 4000,
    preparationMinutes: 5,
    cuisineTags: ['igatpuri-popular', 'cafe', 'breakfast', 'monsoon-special', 'jain-friendly'],
    isPackagedGood: false,
    jainAvailable: true,
    translations: { hi: { name: 'मसाला चाय' }, mr: { name: 'मसाला चहा' } }
  },
  {
    ean: 'MS4004',
    name: 'South Indian Filter Coffee',
    description: 'Authentic South Indian degree coffee frothed with hot milk.',
    defaultCategoryName: 'Tea, Coffee & Shakes',
    dietary: 'VEG',
    suggestedPricePaise: 5000,
    preparationMinutes: 4,
    cuisineTags: ['south-indian', 'cafe', 'breakfast', 'jain-friendly'],
    isPackagedGood: false,
    jainAvailable: true,
    translations: { hi: { name: 'फ़िल्टर कॉफ़ी' }, mr: { name: 'फिल्टर कॉफी' } }
  },
  {
    ean: 'MS7002',
    name: 'Classic Cold Coffee',
    description: 'Chilled blended espresso with creamy milk, sugar, and ice cream.',
    defaultCategoryName: 'Tea, Coffee & Shakes',
    dietary: 'VEG',
    suggestedPricePaise: 16000,
    preparationMinutes: 6,
    cuisineTags: ['cafe', 'fast-food', 'jain-friendly'],
    isPackagedGood: false,
    jainAvailable: true,
    defaultAddons: [{ name: 'Vanilla Ice Cream Scoop', pricePaise: 4000 }],
    translations: { hi: { name: 'कोल्ड कॉफ़ी' }, mr: { name: 'कोल्ड कॉफी' } }
  },

  // ── Beverages & Water (Real retail EAN-13 codes) ─────────────────────────────
  {
    ean: '8906009070016',
    name: 'Bisleri Mineral Water (1 L)',
    description: 'Sealed 1 litre Bisleri packaged drinking water bottle.',
    defaultCategoryName: 'Beverages & Water',
    dietary: 'VEG',
    suggestedPricePaise: 2000,
    preparationMinutes: 1,
    cuisineTags: ['igatpuri-popular', 'packaged', 'beverages'],
    isPackagedGood: true,
    jainAvailable: true,
    translations: { hi: { name: 'बिसलेरी पानी (1 L)' }, mr: { name: 'बिसलेरी पाणी (1 L)' } }
  },
  {
    ean: '8901764012273',
    name: 'Coca-Cola Can (300 ml)',
    description: 'Chilled Coca-Cola classic 300 ml can.',
    defaultCategoryName: 'Beverages & Water',
    dietary: 'VEG',
    suggestedPricePaise: 4000,
    preparationMinutes: 2,
    cuisineTags: ['packaged', 'beverages', 'fast-food'],
    isPackagedGood: true,
    jainAvailable: true,
    translations: { hi: { name: 'कोका-कोला (300 ml)' }, mr: { name: 'कोका-कोला (300 ml)' } }
  },
  {
    ean: '8901764042270',
    name: 'Thums Up Can (300 ml)',
    description: 'Chilled Thums Up strong cola 300 ml can.',
    defaultCategoryName: 'Beverages & Water',
    dietary: 'VEG',
    suggestedPricePaise: 4000,
    preparationMinutes: 2,
    cuisineTags: ['packaged', 'beverages', 'fast-food'],
    isPackagedGood: true,
    jainAvailable: true,
    translations: { hi: { name: 'थम्स अप (300 ml)' }, mr: { name: 'थम्स अप (300 ml)' } }
  },
  {
    ean: '8901764032271',
    name: 'Sprite Can (300 ml)',
    description: 'Chilled lemon-lime Sprite 300 ml can.',
    defaultCategoryName: 'Beverages & Water',
    dietary: 'VEG',
    suggestedPricePaise: 4000,
    preparationMinutes: 2,
    cuisineTags: ['packaged', 'beverages', 'fast-food'],
    isPackagedGood: true,
    jainAvailable: true,
    translations: { hi: { name: 'स्प्राइट (300 ml)' }, mr: { name: 'स्प्राईट (300 ml)' } }
  },
  {
    ean: '9002490100070',
    name: 'Red Bull Energy Drink (250 ml)',
    description: 'Chilled Red Bull 250 ml energy drink can.',
    defaultCategoryName: 'Beverages & Water',
    dietary: 'VEG',
    suggestedPricePaise: 12500,
    preparationMinutes: 2,
    cuisineTags: ['packaged', 'beverages', 'cafe'],
    isPackagedGood: true,
    jainAvailable: true,
    translations: { hi: { name: 'रेड बुल (250 ml)' }, mr: { name: 'रेड बुल (250 ml)' } }
  },

  // ── Sweets & Desserts ────────────────────────────────────────────────────────
  {
    ean: 'MS11001',
    name: 'Gulab Jamun (2 pcs)',
    description: 'Warm melt-in-mouth khoya dumplings soaked in cardamom-rose sugar syrup.',
    defaultCategoryName: 'Sweets & Desserts',
    dietary: 'VEG',
    suggestedPricePaise: 9000,
    preparationMinutes: 5,
    cuisineTags: ['igatpuri-popular', 'desserts', 'pure-veg', 'jain-friendly'],
    isPackagedGood: false,
    jainAvailable: true,
    translations: { hi: { name: 'गुलाब जामुन' }, mr: { name: 'गुलाब जामून' } }
  },
  {
    ean: 'MS11002',
    name: 'Sizzling Chocolate Brownie with Ice Cream',
    description: 'Warm walnut brownie on a hot sizzler plate topped with vanilla ice cream and chocolate fudge.',
    defaultCategoryName: 'Sweets & Desserts',
    dietary: 'EGG',
    suggestedPricePaise: 19000,
    preparationMinutes: 8,
    cuisineTags: ['desserts', 'cafe'],
    isPackagedGood: false,
    translations: { hi: { name: 'सिज़लिंग ब्राउनी' }, mr: { name: 'सिझलिंग ब्राउनी' } }
  }
];
