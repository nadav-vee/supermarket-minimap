// Writes the training examples: shopping lines generated from the market map, labelled word by word.
// Which products turn up, and which shop is named next to them, follow what each shop in the map sells.
// Usage: node scripts/model/make_data.mjs <output folder> [examples]
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { MAX_FEATURES, wordFeatures } from '../../src/model/features.ts';
import { normalize } from '../../src/utils/parseList.ts';

const [out, count = '160000'] = process.argv.slice(2);
const N = Number(count);
export const MAX_WORDS = 14;
const read = (path) => readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8');
const rows = (path) => read(path).split('\n').filter((l) => l && !l.startsWith('#'));
const market = JSON.parse(read('data/markets/machane-yehuda.json'));

let state = 7;
const random = () => {
  state = (state + 0x6d2b79f5) | 0;
  let t = Math.imul(state ^ (state >>> 15), 1 | state);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};
const chance = (p) => random() < p;
const pick = (list) => list[Math.floor(random() * list.length)];
const words = (text) => normalize(text).split(' ').filter(Boolean);
const list = (text) => text.split(',').map((t) => t.trim());

// --- What the market sells ---
const extra = new Map(rows('data/model/phrases.txt').map((l) => l.split('|')));
const products = market.products.map((p) => ({ id: p.id, base: [p.name, ...p.aliases].map(words), more: list(extra.get(p.id) ?? '').filter(Boolean).map(words) }));
const productIndex = new Map(products.map((p, i) => [p.id, i]));
const notSold = rows('data/model/not_sold.txt').flatMap(list).map(words);
const NOT_SOLD = products.length;
// More shops selling something: it is asked for more often. Everything keeps a fair share.
const sellers = products.map((p) => market.stalls.filter((s) => s.offers.some((o) => o.productId === p.id)).length);
const lottery = products.flatMap((_, i) => Array(3 + Math.min(4, sellers[i])).fill(i));

// --- What shoppers call the shops ---
const GENERIC = new Set(list('מאפיית,אטליז,תבליני,תבלינים,דגים,פיצוחי,פיצוחים,ממתקי,הממתקים,של,מעדני,מעדניית,קפה,משקאות,מרכז,החמוצים,חמוצים,הבסטה,פירות,הפירות,והירקות,גבינות,ממלכת,האחים,אחים,כלבו,כלי,בית,מוצרי,עישון,חנות,המפעל,פרחי,עוגיות,מינימרקט,סופר,ביצים,בר,מיצים,איש,האתרוגים,מצעים,אופנת,מספרת,עיצוב,תכשיטים,1,2,30').map(normalize));
const productWords = new Set(products.flatMap((p) => [...p.base, ...p.more]).filter((w) => w.length === 1).map((w) => w[0]));
const shortNames = new Map();
const stalls = market.stalls.map((s, i) => {
  const full = words(s.name);
  const short = full.filter((w) => !GENERIC.has(w));
  const key = short.join(' ');
  if (short.length > 0 && short.length < full.length && !productWords.has(key)) shortNames.set(key, [...(shortNames.get(key) ?? []), i]);
  return { full, key, short, sells: s.offers.map((o) => productIndex.get(o.productId)) };
});
const stallNames = stalls.map((s, i) => (shortNames.get(s.key)?.length === 1 ? [s.full, s.short] : [s.full]));

// --- How people write ---
const NUMBER_WORDS = list('שני,שתי,שלוש,שלושה,ארבע,ארבעה,חמש,חמישה,שש,עשר,עשרה,אחד,אחת,זוג,תריסר');
const UNITS = list('קילו,ק"ג,גרם,גר\',חבילה,חבילות,חבילת,צרור,צרורות,קופסה,קופסת,קופסאות,בקבוק,בקבוקי,בקבוקים,שקית,צנצנת,יחידות,יח\',ראש,כיכר,מארז,סלסילה,סלסלת,קרטון,קרטונים,תבנית,שישיית,גביע,ליטר');
const OPENERS = list('צריך,צריכה,צריכים,לקנות,לקחת,לא לשכוח,אל תשכח,תביא,תביאי,תביא לי,תקנה,תקני,בבקשה,להביא,גם,עוד,רוצה,חסר לנו,נגמר לנו,אם יש,אולי');
const GOOD = list('טרי,טריים,טריות,טרייה,יפה,יפים,יפות,גדול,גדולה,גדולים,גדולות,קטן,קטנה,קטנים,קטנות,בשל,בשלים,בשלות,טוב,טובים,טובה,איכותי,זול,במבצע,ארוז,אורגני,מתוק,מתוקים,חריף,פרוס,פרוסה,קלוי,טחון,טבעי,רך,קשה,קפוא,יבש,עבה,דק,נקי,מנוקה,לא מלוח,לא חריף,בלי מלח,בלי סוכר,בלי עצמות,בלי גרעינים,חצי בשל,כהה,בהיר,אדום,ירוק,צהוב,לבן,שחור');
const PURPOSE = list('לסלט,לשבת,למרק,לתנור,לבישול,לילדים,לארוחת ערב,לחג,לעוגה,לתבשיל,לאורחים,לסנדוויצ\'ים,למנגל,לקידוש,לבית,לאמא,לטיגון,לצלייה,לאפייה,לקפה,למילוי,לסבתא,לשבוע,כמו תמיד,כמו פעם שעברה,מה שיש,הכי טוב שיש,הכי זול');
const ORIGIN = list('מהמפעל,מהמקרר,מהשוק,מהארץ,מיובא,של פעם,של הבית,של סבא,בסגנון ביתי,בטעם של פעם,במשקל,בשקית,בקופסה,בצנצנת,עם מלח,עם שמן,עם קליפה,ללא קליפה,ללא תוספות,בתפזורת');
// Made-up words. Shoppers always use words no list has, and where such a word stands says what it does.
const LETTERS = [...'אבגדהוזחטיכלמנסעפצקרשתיולמרהנ'];
const madeUp = () => {
  const root = Array.from({ length: 3 + Math.floor(random() * 3) }, () => pick(LETTERS)).join('');
  return normalize(root + pick(['', '', '', 'ים', 'ות', 'ית', 'י', 'ה', 'ת']));
};
// Any product word can also describe another product: "חלבה פיסטוק", "עוגיות שוקולד".
const describe = () => {
  const r = random();
  if (r < 0.4) return pick(GOOD);
  if (r < 0.55) return pick(ORIGIN);
  if (r < 0.8) return madeUp();
  if (r < 0.88) return `${pick(['עם', 'בטעם', 'בלי', 'של'])} ${pick(products[pick(lottery)].base).join(' ')}`;
  return `${pick(['עם', 'בטעם', 'בלי', 'מ', 'ב', 'של', 'ל'])} ${madeUp()}`;
};
const purpose = () => (chance(0.6) ? pick(PURPOSE) : `ל${chance(0.6) ? madeUp() : pick(pick(products[pick(lottery)].base))}`);
const amount = () => {
  const r = random();
  if (r < 0.22) return pick(list('קילו,חצי קילו,רבע קילו,קילו וחצי,2 קילו,שני קילו,3 קילו,קילו וחצי,שלושת רבעי קילו'));
  if (r < 0.36) return `${pick([50, 100, 150, 200, 250, 300, 400, 500, 750])} ${pick(['גרם', "גר'"])}`;
  if (r < 0.56) return String(1 + Math.floor(random() * 12));
  if (r < 0.68) return pick(NUMBER_WORDS);
  if (r < 0.84) return `${chance(0.5) ? `${1 + Math.floor(random() * 6)} ` : ''}${pick(UNITS)}`;
  return pick(list('קצת,כמה,הרבה,מעט,טיפה,איזה'));
};

const NEAR = { א: 'הע', ה: 'אח', ח: 'כה', כ: 'חק', ק: 'כ', ט: 'ת', ת: 'ט', ש: 'ס', ס: 'ש', ע: 'א', ו: 'ןי', י: 'וח', ב: 'ו', ר: 'ד', ד: 'ר', ג: 'כ', ל: 'כ', נ: 'מ', מ: 'נ', פ: 'צ', צ: 'ץפ', ז: 'ס' };
function misspell(word) {
  if (word.length < 4) return word;
  const i = Math.floor(random() * word.length);
  const r = random();
  if (r < 0.25) return word.slice(0, i) + word.slice(i + 1);
  if (r < 0.45) return word.slice(0, i) + word[i] + word.slice(i);
  if (r < 0.6 && i + 1 < word.length) return word.slice(0, i) + word[i + 1] + word[i] + word.slice(i + 2);
  if (r < 0.7) return word.slice(0, i) + pick(['י', 'ו']) + word.slice(i);
  return word.slice(0, i) + (NEAR[word[i]] ? pick([...NEAR[word[i]]]) : word[i]) + word.slice(i + 1);
}

// Tags: 0 other, 1 first word of an item, 2 rest of an item, 3 shop name.
function example() {
  const line = [];
  const add = (text, tag = 0, what = -1) => (Array.isArray(text) ? text : words(text)).forEach((w, i) => line.push([w, tag === 1 && i > 0 ? 2 : tag, what]));
  const stall = chance(0.2) ? Math.floor(random() * stalls.length) : -1;
  const sells = stall >= 0 ? stalls[stall].sells : [];
  const items = pick([1, 1, 1, 1, 1, 2, 2, 2, 3, 3, 4]);
  const shop = () => {
    const name = [...pick(stallNames[stall])];
    if (chance(0.5)) name[0] = pick(['מ', 'מה', 'ב']) + name[0];
    else add(pick(list('אצל,מהדוכן של,מהחנות של,אצל,מ,מתוך,של')));
    add(name, 3, stall);
  };
  const shopFirst = stall >= 0 && chance(0.35);
  if (chance(0.15)) add(pick(OPENERS));
  if (shopFirst) shop();
  const after = chance(0.3);
  for (let i = 0; i < items; i++) {
    const isUnknown = chance(0.13);
    const id = isUnknown ? NOT_SOLD : sells.length && chance(0.8) ? pick(sells) : pick(lottery);
    let phrase = isUnknown ? (chance(0.2) ? [madeUp()] : pick(notSold)) : pick(chance(0.6) || !products[id].more.length ? products[id].base : products[id].more);
    phrase = phrase.map((w) => (chance(0.13) ? misspell(w) : w));
    const how = chance(0.55) ? words(amount()) : [];
    const joiner = i > 0 && chance(0.75) ? (i > 0 && chance(0.12) ? 'וגם' : 'ו') : '';
    if (joiner === 'וגם') add(joiner);
    if (!after && how.length) {
      if (joiner === 'ו' && !/^\d/.test(how[0])) how[0] = `ו${how[0]}`;
      add(how);
    } else if (joiner === 'ו') phrase = [`ו${phrase[0]}`, ...phrase.slice(1)];
    else if (chance(0.03)) phrase = [`ה${phrase[0]}`, ...phrase.slice(1)];
    add(phrase, 1, id);
    if (chance(0.32)) add(describe());
    if (chance(0.08)) add(describe());
    if (after && how.length) add(how);
    if (chance(0.16)) add(purpose());
  }
  if (stall >= 0 && !shopFirst) shop();
  return line.slice(0, MAX_WORDS);
}

const x = new Uint16Array(N * MAX_WORDS * MAX_FEATURES);
const tags = new Int16Array(N * MAX_WORDS).fill(-1);
const what = new Int16Array(N * MAX_WORDS).fill(-1);
const seen = new Map();
for (let n = 0; n < N; n++) {
  for (const [w, [word, tag, target]] of example().entries()) {
    if (!seen.has(word)) seen.set(word, wordFeatures(word));
    x.set(seen.get(word), (n * MAX_WORDS + w) * MAX_FEATURES);
    tags[n * MAX_WORDS + w] = tag;
    what[n * MAX_WORDS + w] = target;
  }
}
mkdirSync(out, { recursive: true });
writeFileSync(`${out}/x.bin`, x);
writeFileSync(`${out}/tags.bin`, tags);
writeFileSync(`${out}/what.bin`, what);
writeFileSync(`${out}/meta.json`, JSON.stringify({ words: MAX_WORDS, features: MAX_FEATURES, products: products.map((p) => p.id), stalls: market.stalls.map((s) => ({ id: s.id, name: s.name })) }));
// For the test report: phrases the model was shown as they are.
writeFileSync(`${out}/phrases.json`, JSON.stringify([...products.flatMap((p) => [...p.base, ...p.more]), ...notSold].map((w) => w.join(' '))));
console.log(`${N} lines, ${seen.size} different words, ${products.length} products, ${stalls.length} shops`);
