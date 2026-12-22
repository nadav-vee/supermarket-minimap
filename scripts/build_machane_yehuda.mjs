// Builds data/markets/machane-yehuda.json from the source tables in data/source.
// Streets and buildings: OpenStreetMap. Shops, streets and trades: machne.co.il.
// Prices, and stall positions without an OSM anchor, are estimates and are marked as such.
import { readFileSync, writeFileSync } from 'node:fs';

const read = (name) => readFileSync(new URL(`../data/source/${name}`, import.meta.url), 'utf8');
const rows = (name) =>
  read(name).split('\n').filter((l) => l.trim() && !l.startsWith('#')).map((l) => l.split('|').map((c) => c.trim()));
const osm = JSON.parse(read('osm.json'));
const round = (n, d = 2) => Math.round(n * 10 ** d) / 10 ** d;

/** Stable pseudo-random number in [0, 1), so rebuilding never reshuffles the data. */
function hash(text) {
  let h = 2166136261;
  for (const c of text) h = Math.imul(h ^ c.codePointAt(0), 16777619);
  h = Math.imul(h ^ (h >>> 15), 2246822507);
  return ((h ^ (h >>> 13)) >>> 0) / 2 ** 32;
}

const STREETS = {
  yehuda: { name: 'רחוב מחנה יהודה', width: 6, crowd: 1.3 },
  etz: { name: 'רחוב עץ החיים', width: 5, crowd: 1.5, covered: true },
  tapuach: { name: 'רחוב התפוח', width: 3 },
  banai: { name: 'רחוב אליהו בנאי', width: 3 },
  afarsek: { name: 'רחוב האפרסק', width: 3 },
  shazif: { name: 'רחוב השזיף', width: 3 },
  shaked: { name: 'רחוב השקד', width: 3 },
  tut: { name: 'רחוב התות', width: 3 },
  egoz: { name: 'רחוב האגוז', width: 3.4 },
  haruv: { name: 'רחוב החרוב', width: 3 },
  eshkol: { name: 'רחוב האשכול', width: 3 },
  georgian: { name: 'השוק הגרוזיני', width: 3 },
  georgianEast: { name: 'השוק הגרוזיני', width: 3 },
  agripas: { name: 'רחוב אגריפס', width: 6 },
  yafo: { name: 'רחוב יפו', width: 8 },
};
osm.ways.egoz.push([115, 222.1], [114, 225.6]); // the steps up to Agripas, a separate way in OSM
const streets = Object.entries(STREETS).map(([id, s]) => ({
  id, ...s, points: osm.ways[id].map(([x, y]) => ({ x, y })),
}));

const products = rows('products.txt').map(
  ([id, name, category, emoji, unit, defaultAmount, , each, aliases]) => ({
    id, name, aliases: aliases ? aliases.split(',') : [], category, emoji, unit,
    defaultAmount: Number(defaultAmount),
    ...(each && (unit === 'kg' ? { gramsEach: Number(each) } : { packSize: Number(each) })),
  }),
);
const basePrice = new Map(rows('products.txt').map((r) => [r[0], { price: Number(r[6]), unit: r[4] }]));

// ---------------------------------------------------------------------------
// Fitting stalls along the streets
// ---------------------------------------------------------------------------

const rad = (deg) => (deg * Math.PI) / 180;
const rect = (cx, cy, angle, halfLength, halfWidth) =>
  [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([a, b]) => ({
    x: cx + Math.cos(angle) * a * halfLength - Math.sin(angle) * b * halfWidth,
    y: cy + Math.sin(angle) * a * halfLength + Math.cos(angle) * b * halfWidth,
  }));
/** Separating-axis test for two convex quads. */
function overlaps(a, b) {
  for (const poly of [a, b]) {
    for (let i = 0; i < poly.length; i++) {
      const p = poly[i];
      const q = poly[(i + 1) % poly.length];
      const nx = p.y - q.y;
      const ny = q.x - p.x;
      const span = (s) => s.map((v) => v.x * nx + v.y * ny);
      const sa = span(a);
      const sb = span(b);
      if (Math.max(...sa) <= Math.min(...sb) + 1e-6 || Math.max(...sb) <= Math.min(...sa) + 1e-6) return false;
    }
  }
  return true;
}
const segmentsOf = (street) => street.points.slice(1).map((b, i) => {
  const a = street.points[i];
  return { a, b, length: Math.hypot(b.x - a.x, b.y - a.y), angle: Math.atan2(b.y - a.y, b.x - a.x) };
});
const roads = streets.flatMap((street) =>
  segmentsOf(street).map((s) =>
    rect((s.a.x + s.b.x) / 2, (s.a.y + s.b.y) / 2, s.angle, s.length / 2, street.width / 2)));
const placed = [];

function slotAt(street, t, side, width, depth) {
  let left = t;
  for (const s of segmentsOf(street)) {
    if (left > s.length) { left -= s.length; continue; }
    const out = s.angle + (side * Math.PI) / 2; // from the street towards the stall
    const x = s.a.x + Math.cos(s.angle) * left + (Math.cos(out) * street.width) / 2;
    const y = s.a.y + Math.sin(s.angle) * left + (Math.sin(out) * street.width) / 2;
    const facing = ((((out * 180) / Math.PI + 180) % 360) + 360) % 360;
    // Shrunk a little: neighbours may touch, and streets bend slightly.
    const quad = rect(x + (Math.cos(out) * depth) / 2, y + (Math.sin(out) * depth) / 2, out, depth / 2 - 0.15, width / 2 - 0.05);
    return { x, y, facing, quad };
  }
  return null;
}
const isFree = (slot) =>
  slot && slot.quad.every((p) => p.x > 1 && p.y > 1) &&
  !roads.some((r) => overlaps(r, slot.quad)) && !placed.some((p) => overlaps(p, slot.quad));

function place(street, idealT, preferredSide, width, depth) {
  const total = segmentsOf(street).reduce((sum, s) => sum + s.length, 0);
  for (let offset = 0; offset < total; offset += 0.25) {
    for (const side of [preferredSide, -preferredSide]) {
      for (const t of [idealT + offset, idealT - offset]) {
        if (t < 0 || t > total) continue;
        const slot = slotAt(street, t, side, width, depth);
        if (isFree(slot)) { placed.push(slot.quad); return slot; }
      }
    }
  }
  throw new Error(`No room left in ${street.name}`);
}

/** Street position and side nearest to a known point. */
function anchorOn(street, x, y) {
  let best = { gap: Infinity };
  let start = 0;
  for (const s of segmentsOf(street)) {
    const ux = Math.cos(s.angle);
    const uy = Math.sin(s.angle);
    const along = Math.min(s.length, Math.max(0, (x - s.a.x) * ux + (y - s.a.y) * uy));
    const gap = Math.hypot(x - s.a.x - ux * along, y - s.a.y - uy * along);
    if (gap < best.gap) best = { gap, t: start + along, side: ux * (y - s.a.y) - uy * (x - s.a.x) >= 0 ? 1 : -1 };
    start += s.length;
  }
  return best;
}

// ---------------------------------------------------------------------------
// Offers
// ---------------------------------------------------------------------------

const COUNTER = new Set(['בשר ועוף', 'דגים', 'גבינות', 'משקאות מיוחדים']);
function placementFor(product, i, count, kind, depth, category) {
  if (COUNTER.has(product.category) || product.id === 'juice') {
    if (category !== 'סופרמרקט') return { type: 'counter' };
  }
  if (kind === 'stall' || (category !== 'סופרמרקט' && i < 2 && count > 3)) {
    const inFront = kind === 'stall' ? count : 2;
    return { type: 'crate', across: inFront === 1 ? 0 : round(-0.8 + (1.6 * i) / (inFront - 1)) };
  }
  const side = ['right', 'left', 'back'][i % 3];
  const span = side === 'back' ? 3 : depth - 2;
  return { type: 'shelf', side, along: round(0.9 + span * hash(`${product.id}:${count}`), 1), level: 1 + Math.floor(hash(product.id) * 4) };
}
function priceFor(stallId, productId) {
  const { price } = basePrice.get(productId);
  const varied = price * (0.88 + 0.24 * hash(`${stallId}/${productId}`));
  return varied >= 20 ? Math.round(varied) : Math.max(0.5, Math.round(varied * 2) / 2);
}

const byId = new Map(products.map((p) => [p.id, p]));
const byStreet = Map.groupBy(rows('stalls.txt'), (r) => r[0]);
const stalls = [];
for (const [streetId, list] of byStreet) {
  const street = streets.find((s) => s.id === streetId);
  const total = segmentsOf(street).reduce((sum, s) => sum + s.length, 0);
  const jobs = list.map((row, i) => {
    const anchor = row[8] ? anchorOn(street, ...row[8].split(',').map(Number)) : null;
    return { row, i, anchor, t: anchor?.t ?? ((i + 0.5) / list.length) * total, side: anchor?.side ?? (i % 2 ? 1 : -1) };
  });
  // Known positions first, so guesses make way for them.
  jobs.sort((a, b) => Number(!a.anchor) - Number(!b.anchor) || a.i - b.i);
  for (const { row, i, anchor, t, side } of jobs) {
    const [, name, kind, category, sign, goods, look, offered] = row;
    const main = streetId === 'yehuda' || streetId === 'etz';
    const width = main ? 4.4 : 3.6;
    const depth = kind === 'stall' ? 2.6 : main ? 5.5 : 3.8;
    const id = `${streetId}-${String(i + 1).padStart(2, '0')}`;
    const slot = place(street, t, side, width, depth);
    const [signColor, signTextColor] = sign.split(',');
    const ids = offered ? offered.split(',') : [];
    stalls.push({
      id, name, kind, category, streetId,
      x: round(slot.x), y: round(slot.y), facing: round(slot.facing, 1), width, depth,
      position: anchor ? 'osm' : 'estimate',
      look: { ...(look && { text: look }), signColor, signTextColor, goodsColors: goods.split(','), source: 'machne.co.il' },
      offers: ids.map((productId, k) => {
        const product = byId.get(productId);
        if (!product) throw new Error(`${name}: unknown product ${productId}`);
        return { productId, price: priceFor(id, productId), estimated: true, placement: placementFor(product, k, ids.length, kind, depth, category) };
      }),
    });
  }
}
stalls.sort((a, b) => a.id.localeCompare(b.id));

const market = {
  schemaVersion: 2,
  metadata: {
    id: 'machane-yehuda', name: 'שוק מחנה יהודה', city: 'ירושלים', width: 150, height: 246, upBearing: 0,
    geo: osm.origin,
    notes: [
      'כל המחירים הם הערכה ולא נבדקו בדוכנים.',
      'הרחוב של כל עסק ידוע, אבל רוב המיקומים לאורך הרחוב הם הערכה, וכך גם סידור המדפים.',
      'רשימת העסקים והמראה שלהם מבוססים על אתר השוק. רוב הצילומים שם מ-2011, וייתכן שחלק מהעסקים השתנו או נסגרו.',
    ],
    attribution: ['רחובות ובניינים: © תורמי OpenStreetMap', 'עסקים: machne.co.il'],
  },
  streets,
  entrances: [
    { id: 'agripas-yehuda', name: 'אגריפס, פינת מחנה יהודה', x: 65.1, y: 209.3 },
    { id: 'agripas-etz', name: 'אגריפס, פינת עץ החיים', x: 136.4, y: 230.8 },
    { id: 'yafo-yehuda', name: 'יפו, פינת מחנה יהודה (הרכבת הקלה)', x: 62.9, y: 14.6 },
    { id: 'yafo-etz', name: 'יפו, פינת עץ החיים', x: 105.4, y: 19 },
  ],
  stalls,
  products,
  buildings: osm.buildings,
};
const lines = JSON.stringify(market, null, 1).replace(/\n {3,}/g, ' ').replace(/\n {2}([\]}])/g, '$1');
writeFileSync(new URL('../data/markets/machane-yehuda.json', import.meta.url), `${lines}\n`);
console.log(`${stalls.length} stalls, ${stalls.filter((s) => s.offers.length).length} selling food or goods, ${products.length} products, ${stalls.reduce((n, s) => n + s.offers.length, 0)} offers`);
const sold = new Set(stalls.flatMap((s) => s.offers.map((o) => o.productId)));
console.log('never sold:', products.filter((p) => !sold.has(p.id)).map((p) => p.id).join(', ') || 'none');
