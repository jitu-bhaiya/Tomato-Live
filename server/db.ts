import fs from 'node:fs';
import path from 'node:path';
import type {
  Coupon,
  DeliveryEvent,
  DeliveryOffer,
  DispatchJob,
  MenuItem,
  Order,
  PaymentRecord,
  PublicUser,
  Restaurant,
  Review,
  RiderProfile,
  User,
  WebhookEventRecord,
} from '../shared/types';
import { hashPassword } from './auth';
import { riderGeoIndex } from './geo';

const DATA_DIR = path.resolve(process.cwd(), 'data');
const STATE_FILE = path.join(DATA_DIR, 'tomato-live-state.json');

export interface DatabaseState {
  users: User[];
  restaurants: Restaurant[];
  menuItems: MenuItem[];
  riders: RiderProfile[];
  orders: Order[];
  offers: DeliveryOffer[];
  events: DeliveryEvent[];
  payments: PaymentRecord[];
  webhookEvents: WebhookEventRecord[];
  coupons: Coupon[];
  reviews: Review[];
  dispatchJobs: DispatchJob[];
  idempotencyKeys: Record<string, string>; // key -> orderId
  orderAssignments: Record<string, { orderId: string; riderId: string; offerId: string; assignedAt: string }>;
}

const DEMO_PASSWORD = process.env.DEMO_SEED_PASSWORD || 'TomatoDemo2026!';

function createSeedState(): DatabaseState {
  const now = Date.now();
  const iso = (offsetMin = 0) => new Date(now + offsetMin * 60000).toISOString();
  const passwordHash = hashPassword(DEMO_PASSWORD);

  const users: User[] = [
    {
      id: 'usr_customer_1',
      name: 'Aarav Mehta',
      email: 'customer@tomatolive.io',
      phone: '+91 98290 11223',
      role: 'CUSTOMER',
      passwordHash,
      emailVerified: true,
      createdAt: iso(-12000),
    },
    {
      id: 'usr_customer_2',
      name: 'Priya Rathore',
      email: 'priya@tomatolive.io',
      phone: '+91 98290 22334',
      role: 'CUSTOMER',
      passwordHash,
      emailVerified: true,
      createdAt: iso(-9000),
    },
    {
      id: 'usr_rest_1',
      name: 'Chef Vikram Singh',
      email: 'restaurant@tomatolive.io',
      phone: '+91 98291 33445',
      role: 'RESTAURANT',
      passwordHash,
      emailVerified: true,
      createdAt: iso(-18000),
    },
    {
      id: 'usr_rest_2',
      name: 'Marco Bellini',
      email: 'marco@fornobellini.io',
      phone: '+91 98291 44556',
      role: 'RESTAURANT',
      passwordHash,
      emailVerified: true,
      createdAt: iso(-16000),
    },
    {
      id: 'usr_rider_1',
      name: 'Rohan Sharma',
      email: 'rider@tomatolive.io',
      phone: '+91 98292 55667',
      role: 'RIDER',
      passwordHash,
      emailVerified: true,
      createdAt: iso(-15000),
    },
    {
      id: 'usr_rider_2',
      name: 'Kabir Verma',
      email: 'kabir@tomatolive.io',
      phone: '+91 98292 66778',
      role: 'RIDER',
      passwordHash,
      emailVerified: true,
      createdAt: iso(-14000),
    },
    {
      id: 'usr_rider_3',
      name: 'Neha Joshi',
      email: 'neha@tomatolive.io',
      phone: '+91 98292 77889',
      role: 'RIDER',
      passwordHash,
      emailVerified: true,
      createdAt: iso(-13000),
    },
    {
      id: 'usr_rider_4',
      name: 'Arjun Patel',
      email: 'arjun@tomatolive.io',
      phone: '+91 98292 88990',
      role: 'RIDER',
      passwordHash,
      emailVerified: true,
      createdAt: iso(-12000),
    },
    {
      id: 'usr_admin_1',
      name: 'Ananya Kapoor',
      email: 'admin@tomatolive.io',
      phone: '+91 98293 00001',
      role: 'ADMIN',
      passwordHash,
      emailVerified: true,
      createdAt: iso(-25000),
    },
  ];

  // Centered around Jodhpur (26.2389, 73.0243) matching the platform evaluation coordinate center
  const restaurants: Restaurant[] = [
    {
      id: 'rest_spice_route',
      ownerUserId: 'usr_rest_1',
      name: 'Spice Route Kitchen',
      slug: 'spice-route-kitchen',
      cuisine: ['North Indian', 'Tandoor', 'Biryani'],
      description: 'Slow-simmered gravies, charred clay-oven naan, and fragrant saffron biryanis crafted fresh for every order.',
      rating: 4.8,
      reviewCount: 1248,
      avgPrepMinutes: 18,
      deliveryRadiusKm: 8,
      priceLevel: 2,
      isOpen: true,
      address: '14 Sardarpura Road, Jodhpur',
      location: { lat: 26.2442, lng: 73.0168 },
      imageUrl: '/src/assets/images/dish_indian_thali_1798138214784.jpg',
      openingHours: '11:00 AM – 11:30 PM',
      createdAt: iso(-18000),
    },
    {
      id: 'rest_forno_bellini',
      ownerUserId: 'usr_rest_2',
      name: 'Forno Bellini',
      slug: 'forno-bellini',
      cuisine: ['Italian', 'Pizza', 'Pasta'],
      description: '72-hour fermented Neapolitan dough baked at 485°C with San Marzano tomatoes and creamy fior di latte.',
      rating: 4.9,
      reviewCount: 892,
      avgPrepMinutes: 15,
      deliveryRadiusKm: 7,
      priceLevel: 3,
      isOpen: true,
      address: '42 Ratanada Circle, Jodhpur',
      location: { lat: 26.2314, lng: 73.0298 },
      imageUrl: '/src/assets/images/dish_margherita_pizza_1798138218892.jpg',
      openingHours: '12:00 PM – 11:00 PM',
      createdAt: iso(-16000),
    },
    {
      id: 'rest_kuro_ramen',
      ownerUserId: 'usr_rest_1',
      name: 'Kuro Ramen House',
      slug: 'kuro-ramen-house',
      cuisine: ['Japanese', 'Ramen', 'Asian'],
      description: '18-hour simmered bone broths, hand-pulled wheat noodles, torched chashu, and crispy gyoza.',
      rating: 4.7,
      reviewCount: 643,
      avgPrepMinutes: 20,
      deliveryRadiusKm: 6,
      priceLevel: 2,
      isOpen: true,
      address: '8 Shastri Nagar Sector C, Jodhpur',
      location: { lat: 26.2356, lng: 73.0124 },
      imageUrl: '/src/assets/images/dish_ramen_bowl_1798138217281.jpg',
      openingHours: '12:30 PM – 10:30 PM',
      createdAt: iso(-14000),
    },
    {
      id: 'rest_hearth_burger',
      ownerUserId: 'usr_rest_2',
      name: 'Hearth & Smash Co.',
      slug: 'hearth-smash-co',
      cuisine: ['Burgers', 'American', 'Fast Casual'],
      description: 'Lacy-edged dry-aged smash burgers stacked on warm potato brioche with herb-dusted shoestring fries.',
      rating: 4.6,
      reviewCount: 1105,
      avgPrepMinutes: 12,
      deliveryRadiusKm: 7,
      priceLevel: 1,
      isOpen: true,
      address: '27 Residency Road, Jodhpur',
      location: { lat: 26.2489, lng: 73.0315 },
      imageUrl: '/src/assets/images/dish_artisan_burger_1798138218956.jpg',
      openingHours: '11:30 AM – 1:00 AM',
      createdAt: iso(-12000),
    },
    {
      id: 'rest_sora_sushi',
      ownerUserId: 'usr_rest_1',
      name: 'Sora Sushi Bar',
      slug: 'sora-sushi-bar',
      cuisine: ['Sushi', 'Japanese', 'Healthy'],
      description: 'Precision-cut nigiri, chilled hand rolls, and crisp avocado maki prepared to order with seasoned Koshihikari rice.',
      rating: 4.8,
      reviewCount: 419,
      avgPrepMinutes: 16,
      deliveryRadiusKm: 6,
      priceLevel: 3,
      isOpen: true,
      address: '3 Paota Main Road, Jodhpur',
      location: { lat: 26.2282, lng: 73.0211 },
      imageUrl: '/src/assets/images/dish_sushi_platter_1798138217729.jpg',
      openingHours: '1:00 PM – 11:00 PM',
      createdAt: iso(-10000),
    },
  ];

  const menuItems: MenuItem[] = [
    // Spice Route Kitchen
    {
      id: 'item_butter_chicken',
      restaurantId: 'rest_spice_route',
      category: 'Signature Curries',
      name: 'Smoked Butter Chicken Masala',
      description: 'Charcoal-grilled chicken simmered in velvety tomato cashew gravy with fenugreek butter.',
      price: 380,
      imageUrl: '/src/assets/images/dish_indian_thali_1798138214784.jpg',
      isVeg: false,
      isAvailable: true,
      isTrending: true,
      customizations: [
        {
          name: 'Spice Level',
          options: [
            { label: 'Mild', extraPrice: 0 },
            { label: 'Medium', extraPrice: 0 },
            { label: 'Fiery', extraPrice: 0 },
          ],
        },
        {
          name: 'Add Bread',
          options: [
            { label: 'No extra bread', extraPrice: 0 },
            { label: 'Garlic Butter Naan', extraPrice: 70 },
            { label: '2x Tandoori Roti', extraPrice: 80 },
          ],
        },
      ],
    },
    {
      id: 'item_paneer_makhani',
      restaurantId: 'rest_spice_route',
      category: 'Signature Curries',
      name: 'Royal Paneer Makhani Bowl',
      description: 'Soft house-pressed cottage cheese folded into slow-cooked heirloom tomato butter sauce with saffron rice.',
      price: 320,
      imageUrl: '/src/assets/images/dish_indian_thali_1798138214784.jpg',
      isVeg: true,
      isAvailable: true,
      isTrending: true,
    },
    {
      id: 'item_garlic_naan',
      restaurantId: 'rest_spice_route',
      category: 'Clay Oven Breads',
      name: 'Blistered Garlic Naan (Set of 2)',
      description: 'Leavened tandoor flatbread brushed with roasted garlic ghee and fresh coriander.',
      price: 130,
      imageUrl: '/src/assets/images/dish_indian_thali_1798138214784.jpg',
      isVeg: true,
      isAvailable: true,
      isTrending: false,
    },
    {
      id: 'item_hyderabadi_biryani',
      restaurantId: 'rest_spice_route',
      category: 'Rice & Biryani',
      name: 'Saffron Dum Biryani',
      description: 'Long-grain basmati steamed under pastry crust with caramelized onions, mint, and raita.',
      price: 360,
      imageUrl: '/src/assets/images/dish_indian_thali_1798138214784.jpg',
      isVeg: false,
      isAvailable: true,
      isTrending: false,
    },

    // Forno Bellini
    {
      id: 'item_margherita',
      restaurantId: 'rest_forno_bellini',
      category: 'Wood-Fired Pizzas',
      name: 'Margherita DOP',
      description: 'Crushed San Marzano tomatoes, fior di latte mozzarella, sweet basil, and cold-pressed olive oil.',
      price: 450,
      imageUrl: '/src/assets/images/dish_margherita_pizza_1798138218892.jpg',
      isVeg: true,
      isAvailable: true,
      isTrending: true,
      customizations: [
        {
          name: 'Size',
          options: [
            { label: '10" Classic', extraPrice: 0 },
            { label: '13" Large', extraPrice: 180 },
          ],
        },
        {
          name: 'Extra Topping',
          options: [
            { label: 'None', extraPrice: 0 },
            { label: 'Buffalo Mozzarella', extraPrice: 90 },
            { label: 'Roasted Garlic & Chili', extraPrice: 60 },
          ],
        },
      ],
    },
    {
      id: 'item_diavola',
      restaurantId: 'rest_forno_bellini',
      category: 'Wood-Fired Pizzas',
      name: 'Calabrian Diavola',
      description: 'Spicy honey drizzle, smoky mozzarella, blistered cherry tomatoes, and fresh oregano.',
      price: 540,
      imageUrl: '/src/assets/images/dish_margherita_pizza_1798138218892.jpg',
      isVeg: false,
      isAvailable: true,
      isTrending: false,
    },
    {
      id: 'item_truffle_gnocchi',
      restaurantId: 'rest_forno_bellini',
      category: 'Fresh Pasta',
      name: 'Black Truffle Butter Gnocchi',
      description: 'Pillow-soft potato dumplings tossed with aged Parmigiano and cracked black pepper.',
      price: 490,
      imageUrl: '/src/assets/images/dish_margherita_pizza_1798138218892.jpg',
      isVeg: true,
      isAvailable: true,
      isTrending: false,
    },

    // Kuro Ramen House
    {
      id: 'item_tonkotsu',
      restaurantId: 'rest_kuro_ramen',
      category: 'Ramen Bowls',
      name: 'Signature Tonkotsu Ramen',
      description: '18-hour amber broth, seared chashu, jammy soy egg, crisp nori, scallions, and toasted sesame.',
      price: 440,
      imageUrl: '/src/assets/images/dish_ramen_bowl_1798138217281.jpg',
      isVeg: false,
      isAvailable: true,
      isTrending: true,
      customizations: [
        {
          name: 'Noodle Texture',
          options: [
            { label: 'Standard', extraPrice: 0 },
            { label: 'Firm (Katame)', extraPrice: 0 },
          ],
        },
        {
          name: 'Add-ons',
          options: [
            { label: 'None', extraPrice: 0 },
            { label: 'Extra Ajitama Egg', extraPrice: 55 },
            { label: 'Chili Crisp Oil', extraPrice: 40 },
          ],
        },
      ],
    },
    {
      id: 'item_spicy_miso',
      restaurantId: 'rest_kuro_ramen',
      category: 'Ramen Bowls',
      name: 'Roasted Miso Veg Ramen',
      description: 'Fermented red miso tare, charred sweet corn, shiitake mushrooms, and fragrant scallion oil.',
      price: 390,
      imageUrl: '/src/assets/images/dish_ramen_bowl_1798138217281.jpg',
      isVeg: true,
      isAvailable: true,
      isTrending: false,
    },

    // Hearth & Smash Co.
    {
      id: 'item_double_smash',
      restaurantId: 'rest_hearth_burger',
      category: 'Smash Burgers',
      name: 'Double Cheddar Smash & Fries',
      description: 'Two seared patties, melted aged cheddar, vine tomato, crisp lettuce, and smoky house sauce on brioche.',
      price: 340,
      imageUrl: '/src/assets/images/dish_artisan_burger_1798138218956.jpg',
      isVeg: false,
      isAvailable: true,
      isTrending: true,
    },
    {
      id: 'item_crispy_mushroom',
      restaurantId: 'rest_hearth_burger',
      category: 'Smash Burgers',
      name: 'Crispy Portobello Melt',
      description: 'Golden herb-crusted mushroom patty, garlic aioli, pickled shallots, and aged cheddar.',
      price: 295,
      imageUrl: '/src/assets/images/dish_artisan_burger_1798138218956.jpg',
      isVeg: true,
      isAvailable: true,
      isTrending: false,
    },
    {
      id: 'item_herb_fries',
      restaurantId: 'rest_hearth_burger',
      category: 'Sides',
      name: 'Sea Salt & Rosemary Fries',
      description: 'Crisp double-fried shoestring potatoes tossed in flaky salt and chopped parsley.',
      price: 155,
      imageUrl: '/src/assets/images/dish_artisan_burger_1798138218956.jpg',
      isVeg: true,
      isAvailable: true,
      isTrending: false,
    },

    // Sora Sushi Bar
    {
      id: 'item_nigiri_platter',
      restaurantId: 'rest_sora_sushi',
      category: 'Chef Platters',
      name: 'Omakase Salmon & Tuna Platter',
      description: 'Five salmon nigiri, five seared tuna nigiri, and eight crisp avocado cucumber maki rolls.',
      price: 680,
      imageUrl: '/src/assets/images/dish_sushi_platter_1798138217729.jpg',
      isVeg: false,
      isAvailable: true,
      isTrending: true,
    },
    {
      id: 'item_avocado_maki',
      restaurantId: 'rest_sora_sushi',
      category: 'Maki Rolls',
      name: 'Avocado Cucumber Maki (8 pcs)',
      description: 'Chilled ripe avocado and crisp cucumber rolled cleanly in roasted nori and seasoned rice.',
      price: 310,
      imageUrl: '/src/assets/images/dish_sushi_platter_1798138217729.jpg',
      isVeg: true,
      isAvailable: true,
      isTrending: false,
    },
  ];

  const riders: RiderProfile[] = [
    {
      id: 'rider_rohan',
      userId: 'usr_rider_1',
      name: 'Rohan Sharma',
      phone: '+91 98292 55667',
      vehicleType: 'EV',
      vehicleNumber: 'RJ-19-EV-4021',
      availability: 'BUSY',
      capacity: 2,
      activeOrderIds: ['ord_live_101'],
      location: { lat: 26.2411, lng: 73.0218 },
      heading: 122,
      rating: 4.9,
      completedDeliveries: 418,
      acceptedOffers: 405,
      totalOffers: 422,
      earningsToday: 640,
      earningsWeek: 4280,
      lastLocationAt: iso(-1),
    },
    {
      id: 'rider_kabir',
      userId: 'usr_rider_2',
      name: 'Kabir Verma',
      phone: '+91 98292 66778',
      vehicleType: 'BIKE',
      vehicleNumber: 'RJ-19-BK-8812',
      availability: 'ONLINE',
      capacity: 2,
      activeOrderIds: [],
      location: { lat: 26.2355, lng: 73.0274 },
      heading: 38,
      rating: 4.8,
      completedDeliveries: 292,
      acceptedOffers: 279,
      totalOffers: 295,
      earningsToday: 420,
      earningsWeek: 3110,
      lastLocationAt: iso(-1),
    },
    {
      id: 'rider_neha',
      userId: 'usr_rider_3',
      name: 'Neha Joshi',
      phone: '+91 98292 77889',
      vehicleType: 'SCOOTER',
      vehicleNumber: 'RJ-19-SC-2190',
      availability: 'ONLINE',
      capacity: 2,
      activeOrderIds: [],
      location: { lat: 26.2462, lng: 73.0241 },
      heading: 210,
      rating: 4.95,
      completedDeliveries: 534,
      acceptedOffers: 528,
      totalOffers: 540,
      earningsToday: 785,
      earningsWeek: 5490,
      lastLocationAt: iso(-1),
    },
    {
      id: 'rider_arjun',
      userId: 'usr_rider_4',
      name: 'Arjun Patel',
      phone: '+91 98292 88990',
      vehicleType: 'EV',
      vehicleNumber: 'RJ-19-EV-9044',
      availability: 'OFFLINE',
      capacity: 2,
      activeOrderIds: [],
      location: { lat: 26.2298, lng: 73.0352 },
      heading: 0,
      rating: 4.7,
      completedDeliveries: 164,
      acceptedOffers: 150,
      totalOffers: 171,
      earningsToday: 190,
      earningsWeek: 1890,
      lastLocationAt: iso(-45),
    },
  ];

  const orders: Order[] = [
    {
      id: 'ord_live_101',
      customerId: 'usr_customer_1',
      customerName: 'Aarav Mehta',
      restaurantId: 'rest_spice_route',
      restaurantName: 'Spice Route Kitchen',
      items: [
        {
          menuItemId: 'item_butter_chicken',
          name: 'Smoked Butter Chicken Masala',
          quantity: 1,
          unitPrice: 380,
          selectedOptions: ['Medium', 'Garlic Butter Naan'],
          lineTotal: 450,
        },
        {
          menuItemId: 'item_garlic_naan',
          name: 'Blistered Garlic Naan (Set of 2)',
          quantity: 1,
          unitPrice: 130,
          lineTotal: 130,
        },
      ],
      subtotal: 580,
      tax: 29,
      deliveryFee: 0,
      discount: 50,
      couponCode: 'TOMATO50',
      total: 559,
      status: 'PICKED_UP',
      paymentStatus: 'PAID',
      paymentMethod: 'UPI',
      deliveryAddress: '21 Shastri Nagar, Near Central Park, Jodhpur',
      deliveryLocation: { lat: 26.2389, lng: 73.0285 },
      specialInstructions: 'Leave at the reception desk and ring bell once.',
      assignedRiderId: 'rider_rohan',
      assignedRiderName: 'Rohan Sharma',
      prepTimeMinutes: 18,
      delayReason: 'NONE',
      delayNote: 'Order is progressing on schedule.',
      placedAt: iso(-22),
      acceptedAt: iso(-20),
      readyAt: iso(-8),
      pickedUpAt: iso(-5),
      updatedAt: iso(-1),
    },
    {
      id: 'ord_live_102',
      customerId: 'usr_customer_2',
      customerName: 'Priya Rathore',
      restaurantId: 'rest_forno_bellini',
      restaurantName: 'Forno Bellini',
      items: [
        {
          menuItemId: 'item_margherita',
          name: 'Margherita DOP',
          quantity: 1,
          unitPrice: 450,
          lineTotal: 450,
        },
      ],
      subtotal: 450,
      tax: 23,
      deliveryFee: 35,
      discount: 0,
      total: 508,
      status: 'ACCEPTED',
      paymentStatus: 'PAID',
      paymentMethod: 'CARD',
      deliveryAddress: '11 Ratanada Palace Road, Jodhpur',
      deliveryLocation: { lat: 26.2335, lng: 73.0361 },
      prepTimeMinutes: 15,
      delayReason: 'NONE',
      delayNote: 'Wood-fired oven baking in progress.',
      placedAt: iso(-10),
      acceptedAt: iso(-8),
      updatedAt: iso(-8),
    },
    {
      id: 'ord_hist_100',
      customerId: 'usr_customer_1',
      customerName: 'Aarav Mehta',
      restaurantId: 'rest_kuro_ramen',
      restaurantName: 'Kuro Ramen House',
      items: [
        {
          menuItemId: 'item_tonkotsu',
          name: 'Signature Tonkotsu Ramen',
          quantity: 1,
          unitPrice: 440,
          lineTotal: 440,
        },
      ],
      subtotal: 440,
      tax: 22,
      deliveryFee: 35,
      discount: 0,
      total: 497,
      status: 'DELIVERED',
      paymentStatus: 'PAID',
      paymentMethod: 'CARD',
      deliveryAddress: '21 Shastri Nagar, Near Central Park, Jodhpur',
      deliveryLocation: { lat: 26.2389, lng: 73.0285 },
      assignedRiderId: 'rider_neha',
      assignedRiderName: 'Neha Joshi',
      prepTimeMinutes: 20,
      delayReason: 'NONE',
      delayNote: 'Delivered on time.',
      placedAt: iso(-180),
      acceptedAt: iso(-178),
      readyAt: iso(-159),
      pickedUpAt: iso(-155),
      deliveredAt: iso(-142),
      updatedAt: iso(-142),
    },
    {
      id: 'ord_hist_099',
      customerId: 'usr_customer_1',
      customerName: 'Aarav Mehta',
      restaurantId: 'rest_hearth_burger',
      restaurantName: 'Hearth & Smash Co.',
      items: [
        {
          menuItemId: 'item_double_smash',
          name: 'Double Cheddar Smash & Fries',
          quantity: 2,
          unitPrice: 340,
          lineTotal: 680,
        },
      ],
      subtotal: 680,
      tax: 34,
      deliveryFee: 0,
      discount: 50,
      couponCode: 'TOMATO50',
      total: 664,
      status: 'DELIVERED',
      paymentStatus: 'PAID',
      paymentMethod: 'UPI',
      deliveryAddress: '21 Shastri Nagar, Near Central Park, Jodhpur',
      deliveryLocation: { lat: 26.2389, lng: 73.0285 },
      assignedRiderId: 'rider_kabir',
      assignedRiderName: 'Kabir Verma',
      prepTimeMinutes: 12,
      delayReason: 'TRAFFIC',
      delayNote: 'Minor traffic near Residency junction added 4 minutes.',
      placedAt: iso(-1500),
      acceptedAt: iso(-1498),
      readyAt: iso(-1486),
      pickedUpAt: iso(-1483),
      deliveredAt: iso(-1465),
      updatedAt: iso(-1465),
    },
    {
      id: 'ord_hist_098',
      customerId: 'usr_customer_2',
      customerName: 'Priya Rathore',
      restaurantId: 'rest_sora_sushi',
      restaurantName: 'Sora Sushi Bar',
      items: [
        {
          menuItemId: 'item_nigiri_platter',
          name: 'Omakase Salmon & Tuna Platter',
          quantity: 1,
          unitPrice: 680,
          lineTotal: 680,
        },
      ],
      subtotal: 680,
      tax: 34,
      deliveryFee: 0,
      discount: 0,
      total: 714,
      status: 'DELIVERED',
      paymentStatus: 'PAID',
      paymentMethod: 'WALLET',
      deliveryAddress: '11 Ratanada Palace Road, Jodhpur',
      deliveryLocation: { lat: 26.2335, lng: 73.0361 },
      assignedRiderId: 'rider_rohan',
      assignedRiderName: 'Rohan Sharma',
      prepTimeMinutes: 16,
      delayReason: 'NONE',
      delayNote: 'Delivered chilled on time.',
      placedAt: iso(-2900),
      acceptedAt: iso(-2898),
      readyAt: iso(-2882),
      pickedUpAt: iso(-2878),
      deliveredAt: iso(-2860),
      updatedAt: iso(-2860),
    },
  ];

  const events: DeliveryEvent[] = [
    {
      id: 'evt_1',
      orderId: 'ord_live_101',
      type: 'order.status.updated',
      message: 'Order placed and awaiting kitchen confirmation.',
      actorRole: 'CUSTOMER',
      createdAt: iso(-22),
    },
    {
      id: 'evt_2',
      orderId: 'ord_live_101',
      type: 'order.status.updated',
      message: 'Payment verified. Spice Route Kitchen accepted the order.',
      actorRole: 'RESTAURANT',
      createdAt: iso(-20),
    },
    {
      id: 'evt_3',
      orderId: 'ord_live_101',
      type: 'order.status.updated',
      message: 'Order marked READY. Intelligent dispatch job queued.',
      actorRole: 'RESTAURANT',
      createdAt: iso(-8),
    },
    {
      id: 'evt_4',
      orderId: 'ord_live_101',
      type: 'delivery.offer.accepted',
      message: 'Rider Rohan Sharma accepted delivery offer.',
      actorRole: 'RIDER',
      createdAt: iso(-7),
    },
    {
      id: 'evt_5',
      orderId: 'ord_live_101',
      type: 'order.status.updated',
      message: 'Order picked up from Spice Route Kitchen. En route to customer.',
      actorRole: 'RIDER',
      createdAt: iso(-5),
    },
    {
      id: 'evt_6',
      orderId: 'ord_live_102',
      type: 'order.status.updated',
      message: 'Payment verified. Forno Bellini started preparing Margherita DOP.',
      actorRole: 'RESTAURANT',
      createdAt: iso(-8),
    },
  ];

  const payments: PaymentRecord[] = orders.map((order) => ({
    id: `pay_${order.id}`,
    orderId: order.id,
    amount: order.total,
    currency: 'INR',
    method: order.paymentMethod,
    status: order.paymentStatus,
    providerRef: `mock_tx_${order.id}`,
    createdAt: order.placedAt,
    updatedAt: order.updatedAt,
  }));

  const coupons: Coupon[] = [
    {
      code: 'TOMATO50',
      description: 'Flat ₹50 off on orders above ₹299',
      discountType: 'FLAT',
      discountValue: 50,
      minOrder: 299,
      maxDiscount: 50,
      active: true,
      usageCount: 342,
    },
    {
      code: 'FIRST20',
      description: '20% off your order up to ₹150',
      discountType: 'PERCENT',
      discountValue: 20,
      minOrder: 250,
      maxDiscount: 150,
      active: true,
      usageCount: 129,
    },
    {
      code: 'FEAST100',
      description: 'Flat ₹100 off on orders above ₹699',
      discountType: 'FLAT',
      discountValue: 100,
      minOrder: 699,
      maxDiscount: 100,
      active: true,
      usageCount: 84,
    },
  ];

  const reviews: Review[] = [
    {
      id: 'rev_1',
      restaurantId: 'rest_spice_route',
      customerName: 'Aarav Mehta',
      rating: 5,
      comment: 'Butter chicken arrived steaming hot in 22 minutes and the naan stayed crisp.',
      createdAt: iso(-4200),
    },
    {
      id: 'rev_2',
      restaurantId: 'rest_forno_bellini',
      customerName: 'Priya Rathore',
      rating: 5,
      comment: 'Best charred Neapolitan crust in town. Live tracking was accurate down to the minute.',
      createdAt: iso(-2100),
    },
    {
      id: 'rev_3',
      restaurantId: 'rest_kuro_ramen',
      customerName: 'Ritu Verma',
      rating: 5,
      comment: 'Broth packed separately so noodles stayed firm. Outstanding attention to detail.',
      createdAt: iso(-1200),
    },
  ];

  return {
    users,
    restaurants,
    menuItems,
    riders,
    orders,
    offers: [],
    events,
    payments,
    webhookEvents: [],
    coupons,
    reviews,
    dispatchJobs: [
      {
        orderId: 'ord_live_101',
        status: 'ASSIGNED',
        attempts: 1,
        excludedRiderIds: [],
        createdAt: iso(-8),
        updatedAt: iso(-7),
      },
    ],
    idempotencyKeys: {},
    orderAssignments: {
      ord_live_101: {
        orderId: 'ord_live_101',
        riderId: 'rider_rohan',
        offerId: 'off_seed_101',
        assignedAt: iso(-7),
      },
    },
  };
}

class AsyncMutex {
  private chain: Promise<void> = Promise.resolve();

  async run<T>(fn: () => Promise<T> | T): Promise<T> {
    let release!: () => void;
    const next = new Promise<void>((resolve) => {
      release = resolve;
    });
    const prev = this.chain;
    this.chain = prev.then(() => next);
    await prev;
    try {
      return await fn();
    } finally {
      release();
    }
  }
}

export interface PostgresStateMirror {
  isConnected(): boolean;
  loadState(): Promise<DatabaseState | null>;
  enqueueSave(state: DatabaseState): Promise<void>;
  flush(): Promise<void>;
}

export class TomatoStore {
  state: DatabaseState;
  private readonly mutex = new AsyncMutex();
  private persistTimer: NodeJS.Timeout | null = null;
  private readonly persistEnabled: boolean;
  private postgres: PostgresStateMirror | null = null;

  constructor(options?: { persist?: boolean; freshSeed?: boolean }) {
    this.persistEnabled = options?.persist ?? true;
    if (!options?.freshSeed && this.persistEnabled && fs.existsSync(STATE_FILE)) {
      try {
        const raw = fs.readFileSync(STATE_FILE, 'utf8');
        this.state = JSON.parse(raw) as DatabaseState;
      } catch {
        this.state = createSeedState();
        this.persistNow();
      }
    } else {
      this.state = createSeedState();
      if (this.persistEnabled) this.persistNow();
    }
    this.rebuildGeoIndex();
  }

  async attachPostgres(adapter: PostgresStateMirror): Promise<'hydrated' | 'seeded' | 'skipped'> {
    if (!adapter.isConnected()) return 'skipped';
    this.postgres = adapter;
    const remoteState = await adapter.loadState();
    if (remoteState && Array.isArray(remoteState.users) && Array.isArray(remoteState.restaurants)) {
      this.state = remoteState;
      this.rebuildGeoIndex();
      return 'hydrated';
    }
    await adapter.enqueueSave(this.state);
    return 'seeded';
  }

  rebuildGeoIndex(): void {
    riderGeoIndex.clear();
    for (const rider of this.state.riders) {
      if (rider.availability !== 'OFFLINE') {
        riderGeoIndex.geoAdd(rider.id, rider.location);
      }
    }
  }

  /**
   * Serialized atomic transaction simulating PostgreSQL BEGIN / SELECT ... FOR UPDATE / COMMIT.
   */
  async withTransaction<T>(fn: (state: DatabaseState) => Promise<T> | T): Promise<T> {
    return this.mutex.run(async () => {
      const result = await fn(this.state);
      this.schedulePersist();
      return result;
    });
  }

  schedulePersist(): void {
    if (!this.persistEnabled && !this.postgres) return;
    if (this.persistTimer) return;
    this.persistTimer = setTimeout(() => {
      this.persistTimer = null;
      this.persistNow();
    }, 250);
  }

  persistNow(): void {
    if (this.postgres?.isConnected()) {
      void this.postgres.enqueueSave(this.state);
    }
    if (!this.persistEnabled) return;
    try {
      if (!fs.existsSync(DATA_DIR)) {
        fs.mkdirSync(DATA_DIR, { recursive: true });
      }
      const tmp = `${STATE_FILE}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(this.state, null, 2), 'utf8');
      fs.renameSync(tmp, STATE_FILE);
    } catch {
      // Ignore write failures in read-only sandboxes
    }
  }

  async flushExternal(): Promise<void> {
    if (this.persistTimer) {
      clearTimeout(this.persistTimer);
      this.persistTimer = null;
      this.persistNow();
    }
    if (this.postgres) {
      await this.postgres.flush();
    }
  }

  toPublicUser(user: User): PublicUser {
    const restaurant = this.state.restaurants.find((r) => r.ownerUserId === user.id);
    const rider = this.state.riders.find((r) => r.userId === user.id);
    return {
      id: user.id,
      name: user.name,
      email: user.email,
      phone: user.phone,
      role: user.role,
      emailVerified: user.emailVerified,
      restaurantId: restaurant?.id,
      riderId: rider?.id,
      createdAt: user.createdAt,
    };
  }
}

export const db = new TomatoStore({ persist: process.env.NODE_ENV !== 'test' });
export const DEMO_LOGIN_PASSWORD = DEMO_PASSWORD;
