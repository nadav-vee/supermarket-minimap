// Writes the two sample stores in data/stores/. Run with: npm run generate:stores
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const OUT_DIR = join(dirname(fileURLToPath(import.meta.url)), '..', 'data', 'stores');

const slug = (text) => text.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

const emojiImage = (emoji) =>
  'data:image/svg+xml,' +
  encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><text x="32" y="34" font-size="48" text-anchor="middle" dominant-baseline="central">${emoji}</text></svg>`,
  );

class StoreBuilder {
  constructor(metadata) {
    this.metadata = { ...metadata, entranceNodeId: '', checkoutNodeIds: [] };
    this.nodes = new Map();
    this.edges = [];
    this.shelves = [];
    this.products = new Map();
  }

  node(id, type, x, y, extra = {}) {
    this.nodes.set(id, { id, type, x, y, ...extra });
    if (type === 'entrance') this.metadata.entranceNodeId = id;
    if (type === 'checkout') this.metadata.checkoutNodeIds.push(id);
    return id;
  }

  /** Connects consecutive nodes. weight = distance x congestion, rounded up so it never drops below the distance. */
  path(ids, congestion = 1) {
    for (let i = 1; i < ids.length; i++) {
      const a = this.nodes.get(ids[i - 1]);
      const b = this.nodes.get(ids[i]);
      const weight = Math.ceil(Math.hypot(a.x - b.x, a.y - b.y) * congestion * 1000) / 1000;
      this.edges.push({ from: a.id, to: b.id, weight });
    }
  }

  shelf(label, x, y, width, height, category = label) {
    this.shelves.push({ id: `shelf-${this.shelves.length + 1}`, label, category, x, y, width, height });
  }

  /** Spreads "Name|emoji|price" entries over the nodes, on one side of the aisle. */
  stock(category, side, nodeIds, entries) {
    entries.forEach((entry, i) => {
      const [name, emoji, price] = entry.split('|');
      this.products.set(slug(name), {
        id: slug(name),
        name,
        category,
        price: Number(price),
        imageUrl: emojiImage(emoji),
        nodeId: nodeIds[i % nodeIds.length],
        side,
      });
    });
  }

  alternate(name, nodeId, side) {
    const product = this.products.get(slug(name));
    (product.alternateLocations ??= []).push({ nodeId, side });
  }

  substitutes(...names) {
    for (const name of names) {
      this.products.get(slug(name)).substituteIds = names.filter((n) => n !== name).map(slug);
    }
  }

  write() {
    const store = {
      schemaVersion: 1,
      metadata: this.metadata,
      graph: { nodes: [...this.nodes.values()], edges: this.edges },
      shelves: this.shelves,
      products: [...this.products.values()],
    };
    mkdirSync(OUT_DIR, { recursive: true });
    writeFileSync(join(OUT_DIR, `${this.metadata.id}.json`), JSON.stringify(store, null, 2) + '\n');
    console.log(`${this.metadata.id}: ${this.nodes.size} nodes, ${this.products.size} products`);
  }
}

/** Small urban shop: five vertical aisles between two cross-corridors. */
function cityExpress() {
  const b = new StoreBuilder({
    id: 'city-express-market',
    name: 'City Express Market',
    floorplanDimensions: { width: 23, height: 17 },
    currency: 'ILS',
    metersPerUnit: 1,
    upBearing: 0,
  });
  const TOP = 2.2;
  const FRONT = 13.6;
  const rows = [4.5, 6.7, 8.9, 11.1];
  const aisleX = [2.5, 7, 11.5, 16, 20.5];
  const aisles = aisleX.map((x, i) => {
    const n = i + 1;
    const aisle = `Aisle ${n}`;
    b.node(`a${n}-front`, 'aisle_intersection', x, FRONT, { aisle, anchor: `A${n}-FRONT` });
    const stops = rows
      .toReversed()
      .map((y, k) => b.node(`a${n}-${k + 1}`, 'shelf_front', x, y, { aisle, heading: 270 }));
    b.node(`a${n}-back`, 'shelf_front', x, TOP, { aisle: 'Back wall', heading: 0, anchor: `A${n}-BACK` });
    b.path([`a${n}-front`, ...stops, `a${n}-back`], n === 3 ? 1.4 : 1);
    return stops;
  });
  b.path(aisles.map((_, i) => `a${i + 1}-back`));
  b.path(aisles.map((_, i) => `a${i + 1}-front`), 1.15);

  b.node('entrance', 'entrance', 2.5, 16.2);
  b.path(['entrance', 'a1-front']);
  [13.75, 16.75].forEach((x, i) => {
    b.node(`lane-${i + 1}`, 'aisle_intersection', x, FRONT);
    b.node(`checkout-${i + 1}`, 'checkout', x, 15.9, { aisle: `Checkout ${i + 1}` });
    b.path([`lane-${i + 1}`, `checkout-${i + 1}`], 1.2);
  });
  b.path(['a3-front', 'lane-1', 'a4-front', 'lane-2', 'a5-front'], 1.15);
  b.edges = b.edges.filter((e) => !['a3-front>a4-front', 'a4-front>a5-front'].includes(`${e.from}>${e.to}`));

  b.shelf('Bakery', 1.2, 0, 10, 1);
  b.shelf('Deli', 11.8, 0, 10, 1);
  b.shelf('Produce', 0, 3.4, 1.1, 8.8);
  b.shelf('Frozen', 21.9, 3.4, 1.1, 8.8);
  const gondolas = [
    ['Dairy', 'Drinks'],
    ['Breakfast', 'Pantry'],
    ['World foods', 'Snacks'],
    ['Household', 'Toiletries'],
  ];
  gondolas.forEach(([left, right], i) => {
    const middle = (aisleX[i] + aisleX[i + 1]) / 2;
    b.shelf(left, middle - 0.85, 3.4, 0.85, 8.8);
    b.shelf(right, middle, 3.4, 0.85, 8.8);
  });
  for (const x of [12.2, 15.2, 18.2]) b.shelf('Till', x - 0.4, 14.8, 0.9, 2, 'Checkout');

  b.stock('Produce', 'left', aisles[0], ['Tomatoes|🍅|7.9', 'Cucumbers|🥒|6.9', 'Bananas|🍌|8.5', 'Lemons|🍋|9.9', 'Avocado|🥑|14.9', 'Red peppers|🫑|11.9']);
  b.stock('Dairy', 'right', aisles[0], ['Milk 3%|🥛|7.1', 'Oat drink|🥛|12.9', 'Yellow cheese|🧀|19.9', 'Butter|🧈|8.9', 'Eggs, dozen|🥚|13.9']);
  b.stock('Drinks', 'left', aisles[1], ['Orange juice|🧃|13.9', 'Sparkling water|💧|5.9', 'Cola|🥤|8.9', 'Red wine|🍷|44.9']);
  b.stock('Breakfast', 'right', aisles[1], ['Granola|🥣|21.9', 'Honey|🍯|24.9', 'Ground coffee|☕|29.9', 'Black tea|🍵|15.9']);
  b.stock('Pantry', 'left', aisles[2], ['Basmati rice|🍚|12.9', 'Spaghetti|🍝|6.5', 'Olive oil|🫒|39.9', 'Chickpeas|🫘|5.9']);
  b.stock('World foods', 'right', aisles[2], ['Soy sauce|🍶|14.9', 'Corn tortillas|🌮|16.9', 'Curry paste|🍛|18.9', 'Ramen noodles|🍜|7.9']);
  b.stock('Snacks', 'left', aisles[3], ['Dark chocolate|🍫|9.9', 'Popcorn|🍿|6.9', 'Pretzels|🥨|7.9', 'Salted peanuts|🥜|11.9']);
  b.stock('Household', 'right', aisles[3], ['Dish soap|🧴|10.9', 'Kitchen sponges|🧽|8.9', 'Paper towels|🧻|22.9', 'Bin bags|🗑️|12.9']);
  b.stock('Toiletries', 'left', aisles[4], ['Toothpaste|🪥|13.9', 'Hand soap|🧼|9.9', 'Shampoo|🧴|19.9']);
  b.stock('Frozen', 'right', aisles[4], ['Vanilla ice cream|🍨|24.9', 'Frozen pizza|🍕|27.9', 'Frozen berries|🫐|26.9', 'Fish fingers|🐟|31.9']);
  b.stock('Bakery', 'left', ['a1-back', 'a2-back'], ['Challah|🍞|9.9', 'Croissants|🥐|14.9', 'Pita, 10 pack|🫓|8.9', 'Bagels|🥯|12.9']);
  b.stock('Deli', 'left', ['a4-back', 'a5-back'], ['Hummus|🥣|11.9', 'Olives|🫒|15.9', 'Smoked salmon|🍣|34.9']);

  b.alternate('Sparkling water', 'a5-1', 'left');
  b.alternate('Dark chocolate', 'a2-1', 'right');
  b.substitutes('Milk 3%', 'Oat drink');
  b.substitutes('Challah', 'Pita, 10 pack', 'Bagels');
  b.substitutes('Basmati rice', 'Spaghetti', 'Ramen noodles');
  b.substitutes('Ground coffee', 'Black tea');
  b.substitutes('Popcorn', 'Pretzels', 'Salted peanuts');
  b.write();
}

/** Big-box store: horizontal aisles split by a central spine, plus a produce hall of islands. */
function megaSupermarket() {
  const b = new StoreBuilder({
    id: 'mega-supermarket',
    name: 'Mega Supermarket',
    floorplanDimensions: { width: 60, height: 40 },
    currency: 'ILS',
    metersPerUnit: 1,
    upBearing: 90,
  });
  const WALL = 3;
  const SPINE = 21;
  const HALL = 39.5;
  const FRONT = 34;
  const aisleY = [4, 9, 14, 19, 24, 29];
  const east = [];
  const west = [];
  const spines = { wall: [], spine: [], hall: [] };
  aisleY.forEach((y, i) => {
    const n = i + 1;
    const aisle = `Aisle ${n}`;
    const corner = (key, x, extra) => {
      const id = b.node(`a${n}-${key}`, 'aisle_intersection', x, y, { aisle, ...extra });
      spines[key].push(id);
      return id;
    };
    const stops = (key, xs) =>
      xs.map((x, k) => b.node(`a${n}-${key}${k + 1}`, 'shelf_front', x, y, { aisle, heading: 180 }));
    const eastStops = stops('e', [35, 32, 29, 26]);
    const westStops = stops('w', [17, 14, 11, 8]);
    b.path([
      corner('hall', HALL, { anchor: `A${n}-HALL` }),
      ...eastStops,
      corner('spine', SPINE, { anchor: `A${n}-MID` }),
      ...westStops,
      corner('wall', WALL),
    ]);
    east.push(eastStops);
    west.push(westStops);
  });

  const front = [
    b.node('front-wall', 'aisle_intersection', WALL, FRONT),
    b.node('front-spine', 'aisle_intersection', SPINE, FRONT, { anchor: 'FRONT-MID' }),
    b.node('front-hall', 'aisle_intersection', HALL, FRONT, { anchor: 'FRONT-HALL' }),
  ];
  const wallStops = [11.5, 16.5, 21.5].map((y, i) =>
    b.node(`fridge-${i + 1}`, 'shelf_front', WALL, y, { aisle: 'Fridge wall', heading: 270 }),
  );
  b.path([
    'a1-wall', 'a2-wall', wallStops[0], 'a3-wall', wallStops[1], 'a4-wall', wallStops[2], 'a5-wall', 'a6-wall', front[0],
  ]);
  b.path([...spines.spine, front[1]], 1.3);
  b.path([...spines.hall, front[2]], 1.1);

  // Checkouts hang off the front corridor, on the far side from the entrance.
  const lanes = [6, 10, 14, 18].map((x, i) => {
    b.node(`lane-${i + 1}`, 'aisle_intersection', x, FRONT);
    b.node(`checkout-${i + 1}`, 'checkout', x, 37.5, { aisle: `Checkout ${i + 1}` });
    b.path([`lane-${i + 1}`, `checkout-${i + 1}`], 1.2);
    return `lane-${i + 1}`;
  });
  b.path([front[0], ...lanes, front[1], front[2]], 1.2);

  // Produce hall: two columns of islands, walkable all the way round.
  const hallRows = [10, 17.5, 25];
  const produce = [];
  hallRows.forEach((y, r) => {
    const row = ['l', 'm', 'r'].map((c, k) =>
      b.node(`hall-${r + 1}${c}`, 'aisle_intersection', [42, 49.5, 57][k], y, { aisle: 'Produce hall' }),
    );
    const stops = [45.75, 53.25].map((x, k) =>
      b.node(`produce-${r + 1}${k + 1}`, 'shelf_front', x, y, { aisle: 'Produce hall', heading: 180 }),
    );
    b.path([row[2], stops[1], row[1], stops[0], row[0]], 1.25);
    produce.push(stops);
  });
  for (const c of ['l', 'm', 'r']) b.path(hallRows.map((_, r) => `hall-${r + 1}${c}`), 1.25);
  b.path(['a2-hall', 'hall-1l']);
  b.path(['a4-hall', 'hall-2l']);
  b.path(['a5-hall', 'hall-3l']);
  b.node('plaza', 'aisle_intersection', 49.5, 33, { aisle: 'Entrance plaza', anchor: 'PLAZA' });
  b.path(['hall-3m', 'plaza', front[2]]);
  b.path(['hall-3r', 'plaza']);
  b.node('entrance', 'entrance', 56, 38.8);
  b.path(['entrance', 'plaza']);

  // Fixtures
  b.shelf('Butcher', 5.5, 0, 14, 2.2);
  b.shelf('Fish counter', 23, 0, 14.5, 2.2);
  b.shelf('Bakery', 41, 0, 17, 2.2);
  b.shelf('Dairy', 0, 6, 1.6, 21);
  const pairs = [
    [['Pasta & rice', 'Tins & sauces'], ['Oils & spices', 'World foods']],
    [['Breakfast', 'Coffee & tea'], ['Baking', 'Sweets']],
    [['Snacks', 'Soft drinks'], ['Water & juice', 'Wine & beer']],
    [['Frozen meals', 'Ice cream'], ['Frozen veg', 'Party']],
    [['Laundry', 'Cleaning'], ['Paper goods', 'Kitchenware']],
  ];
  // Each gondola sits between aisle n and n+1: its top face serves n, its bottom face n+1.
  pairs.forEach(([westPair, eastPair], i) => {
    const y = aisleY[i] + 1.4;
    b.shelf(westPair[0], 5.5, y, 13, 1.1);
    b.shelf(westPair[1], 5.5, y + 1.1, 13, 1.1);
    b.shelf(eastPair[0], 23.5, y, 13.5, 1.1);
    b.shelf(eastPair[1], 23.5, y + 1.1, 13.5, 1.1);
  });
  b.shelf('Baby', 5.5, 30.4, 13, 1.1);
  b.shelf('Toiletries', 23.5, 30.4, 13.5, 1.1);
  const islands = [
    ['Fruit', 'Citrus & exotic'],
    ['Vegetables', 'Salad'],
    ['Herbs & flowers', 'Nuts & dried fruit'],
  ];
  hallRows.forEach((y, r) => {
    b.shelf(islands[r][0], 43.4, y - 4.8, 4.7, 3.4);
    b.shelf(islands[r][1], 50.9, y - 4.8, 4.7, 3.4);
  });
  for (const x of [4, 8, 12, 16, 20]) b.shelf('Till', x - 0.6, 36, 1.2, 3, 'Checkout');

  const [w1, w2, w3, w4, w5, w6] = west;
  const [e1, e2, e3, e4, e5, e6] = east;
  // Aisles run right-to-left (heading 180), so the right-hand shelf is the one above.
  b.stock('Butcher', 'right', w1, ['Chicken breast|🍗|39.9', 'Minced beef|🥩|54.9', 'Merguez sausages|🌭|42.9']);
  b.stock('Fish counter', 'right', e1, ['Salmon fillet|🐟|89.9', 'Prawns|🦐|64.9', 'Sea bream|🐠|59.9']);
  b.stock('Pasta & rice', 'left', w1, ['Penne|🍝|6.9', 'Jasmine rice|🍚|14.9', 'Couscous|🥣|8.9', 'Red lentils|🫘|9.9']);
  b.stock('Tins & sauces', 'right', w2, ['Chopped tomatoes|🥫|5.9', 'Tuna in oil|🐟|18.9', 'Ketchup|🍅|12.9', 'Sweetcorn|🌽|6.9']);
  b.stock('Oils & spices', 'left', e1, ['Extra virgin olive oil|🫒|46.9', 'Sea salt|🧂|7.9', 'Smoked paprika|🌶️|11.9']);
  b.stock('World foods', 'right', e2, ['Coconut milk|🥥|9.9', 'Rice noodles|🍜|11.9', 'Taco kit|🌮|24.9']);
  b.stock('Breakfast', 'left', w2, ['Corn flakes|🥣|17.9', 'Peanut butter|🥜|21.9', 'Pancake mix|🥞|15.9']);
  b.stock('Coffee & tea', 'right', w3, ['Espresso beans|☕|44.9', 'Green tea|🍵|16.9', 'Instant coffee|☕|27.9']);
  b.stock('Baking', 'left', e2, ['Plain flour|🌾|5.9', 'Brown sugar|🍚|10.9', 'Birthday candles|🕯️|7.9']);
  b.stock('Sweets', 'right', e3, ['Milk chocolate|🍫|8.9', 'Lollipops|🍭|12.9', 'Butter cookies|🍪|13.9']);
  b.stock('Snacks', 'left', w3, ['Bamba|🥜|5.9', 'Potato crisps|🍟|9.9', 'Microwave popcorn|🍿|11.9']);
  b.stock('Soft drinks', 'right', w4, ['Lemonade|🍋|9.9', 'Cola, 6 pack|🥤|29.9', 'Iced tea|🧋|10.9']);
  b.stock('Water & juice', 'left', e3, ['Mineral water, 6 pack|💧|13.9', 'Apple juice|🧃|11.9', 'Grape juice|🍇|14.9']);
  b.stock('Wine & beer', 'right', e4, ['Dry red wine|🍷|49.9', 'Lager, 6 pack|🍺|39.9', 'Prosecco|🍾|54.9']);
  b.stock('Frozen meals', 'left', w4, ['Margherita pizza|🍕|29.9', 'Vegetable dumplings|🥟|26.9', 'Schnitzel|🍗|37.9']);
  b.stock('Ice cream', 'right', w5, ['Chocolate ice cream|🍨|27.9', 'Fruit ice lollies|🍧|19.9']);
  b.stock('Frozen veg', 'left', e4, ['Frozen peas|🫛|12.9', 'Frozen broccoli|🥦|15.9', 'Oven chips|🍟|18.9']);
  b.stock('Party', 'right', e5, ['Balloons|🎈|14.9', 'Paper cups|🥤|9.9']);
  b.stock('Laundry', 'left', w5, ['Laundry liquid|🧺|34.9', 'Fabric softener|🧴|18.9']);
  b.stock('Cleaning', 'right', w6, ['Floor cleaner|🧹|16.9', 'Scouring sponges|🧽|7.9', 'Rubber gloves|🧤|9.9']);
  b.stock('Paper goods', 'left', e5, ['Toilet paper, 32 rolls|🧻|42.9', 'Baking paper|📜|11.9']);
  b.stock('Kitchenware', 'right', e6, ['Frying pan|🍳|89.9', 'Food containers|🥡|29.9']);
  b.stock('Baby', 'left', w6, ['Nappies, size 3|👶|49.9', 'Baby wipes|🧻|14.9', 'Baby formula|🍼|69.9']);
  b.stock('Toiletries', 'left', e6, ['Whitening toothpaste|🪥|15.9', 'Body wash|🧼|17.9', 'Deodorant|🧴|21.9']);
  b.stock('Dairy', 'left', wallStops, ['Fresh milk|🥛|7.1', 'Greek yoghurt|🥣|6.9', 'Feta|🧀|22.9', 'Free-range eggs|🥚|16.9', 'Soy milk|🥛|13.9', 'Salted butter|🧈|9.9']);
  b.stock('Fruit', 'right', [produce[0][0]], ['Apples|🍎|10.9', 'Strawberries|🍓|19.9', 'Watermelon|🍉|24.9']);
  b.stock('Citrus & exotic', 'right', [produce[0][1]], ['Oranges|🍊|7.9', 'Pineapple|🍍|22.9', 'Mango|🥭|17.9']);
  b.stock('Vegetables', 'right', [produce[1][0]], ['Potatoes|🥔|6.9', 'Carrots|🥕|5.9', 'Onions|🧅|4.9', 'Aubergine|🍆|8.9']);
  b.stock('Salad', 'right', [produce[1][1]], ['Lettuce|🥬|7.9', 'Cherry tomatoes|🍅|12.9']);
  b.stock('Herbs & flowers', 'right', [produce[2][0]], ['Fresh basil|🌿|6.9', 'Sunflowers|🌻|29.9']);
  b.stock('Nuts & dried fruit', 'right', [produce[2][1]], ['Mixed nuts|🥜|32.9', 'Medjool dates|🌴|36.9']);
  // The bakery counter is served from the top of the produce hall.
  b.node('bakery-1', 'shelf_front', 49.5, 3.7, { aisle: 'Bakery', heading: 0 });
  b.path(['a1-hall', 'bakery-1', 'hall-1m']);
  b.stock('Bakery', 'left', ['bakery-1'], ['Sourdough loaf|🍞|24.9', 'Baguette|🥖|9.9', 'Rugelach|🥐|27.9']);

  b.alternate('Mineral water, 6 pack', 'a6-e1', 'left');
  b.alternate('Bamba', 'a6-w1', 'left');
  b.substitutes('Fresh milk', 'Soy milk');
  b.substitutes('Penne', 'Couscous', 'Jasmine rice');
  b.substitutes('Sourdough loaf', 'Baguette');
  b.substitutes('Salmon fillet', 'Sea bream');
  b.substitutes('Espresso beans', 'Instant coffee');
  b.substitutes('Milk chocolate', 'Butter cookies');
  b.write();
}

cityExpress();
megaSupermarket();
