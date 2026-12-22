import type { Product } from '../types/market';

export interface ListLine {
  id: string;
  /** What the shopper wrote. */
  raw: string;
  productId: string | null;
  /** In product units: kilograms, or pieces. */
  amount: number;
  /** Ids to offer when nothing matched. */
  suggestions: string[];
  /** The stall the shopper named next to it. */
  stallId?: string;
}

/** Something found in a line. `start` and `end` count words. */
export interface Match {
  /** Null: an item the market does not sell. */
  id: string | null;
  start: number;
  end: number;
}
export type Matcher = (words: readonly string[]) => { items: Match[]; stallId?: string };

export interface Quantity {
  value: number;
  unit: 'kg' | 'g' | 'piece' | 'pack';
}

const FINALS: Record<string, string> = { ך: 'כ', ם: 'מ', ן: 'נ', ף: 'פ', ץ: 'צ' };

/** Drops vowel points, quote marks and final-letter forms so spelling variants compare equal. */
export function normalize(text: string): string {
  return text
    .toLowerCase()
    .replace(/[\u0591-\u05c7]/g, '')
    .replace(/["'`´׳״’‘“”]/g, '')
    .replace(/[ךםןףץ]/g, (c) => FINALS[c]!)
    .replace(/½/g, ' 0.5 ')
    .replace(/¼/g, ' 0.25 ')
    .replace(/¾/g, ' 0.75 ')
    .replace(/\d+(\.\d+)?\s*%/g, ' ')
    .replace(/(\d),(\d)/g, '$1.$2')
    .replace(/(\d)([^\d./\s])/g, '$1 $2')
    .replace(/([^\d./\s])(\d)/g, '$1 $2')
    .replace(/[^\p{L}\p{N}./\s]/gu, ' ')
    .replace(/(?<!\d)[./]|[./](?!\d)/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

const table = <T,>(entries: [T, string][]): Map<string, T> =>
  new Map(entries.flatMap(([value, words]) => words.split(' ').map((w) => [normalize(w), value] as const)));

const NUMBERS = table<number>([
  [1, 'אחד אחת'], [2, 'שני שתי שניים שתיים שנים שתים זוג'], [3, 'שלוש שלושה'], [4, 'ארבע ארבעה'],
  [5, 'חמש חמישה חמשה'], [6, 'שש שישה ששה'], [7, 'שבע שבעה'], [8, 'שמונה'], [9, 'תשע תשעה'],
  [10, 'עשר עשרה'], [12, 'תריסר'], [0.5, 'חצי מחצית'], [0.25, 'רבע'],
]);
const UNITS = table<Quantity['unit']>([
  ['kg', 'קילו קג קילוגרם קילוגרמים קילוים kg kilo'],
  ['g', 'גרם גר ג גרמים g gr'],
  ['piece', 'יחידה יחידות יח ראש ראשי ראשים כיכר כיכרות קלח קלחים פרוסות x'],
  ['pack', 'חבילה חבילות חבילת צרור צרורות קופסה קופסא קופסאות קופסת בקבוק בקבוקים בקבוקי תבנית תבניות קרטון קרטונים שקית שקיות שקיק צנצנת צנצנות סלסילה סלסילות סלסלת מארז מארזים גביע גביעים גביעי ליטר זר'],
]);

/** Reads "קילו וחצי", "2.5 קג", "חצי קילו", "1/2", "200 גרם". Null when there is no quantity. */
export function readQuantity(tokens: readonly string[]): Quantity | null {
  let value: number | null = null;
  let unit: Quantity['unit'] | null = null;
  for (const [i, token] of tokens.entries()) {
    const fraction = /^(\d+)\/(\d+)$/.exec(token);
    const bare = NUMBERS.get(token);
    // "וחצי" adds to what came before, and starts a new amount otherwise.
    const added = token.startsWith('ו') ? NUMBERS.get(token.slice(1)) : undefined;
    if (token === normalize('רבעי') && value === 3) value = 0.75;
    else if (token === normalize('שלושת') && tokens[i + 1] === normalize('רבעי')) value = 3;
    else if (fraction && Number(fraction[2]) > 0) value = (value ?? 0) + Number(fraction[1]) / Number(fraction[2]);
    else if (/^\d+(\.\d+)?$/.test(token)) value = value === null ? Number(token) : value;
    else if (bare !== undefined) value ??= bare;
    else if (added !== undefined) value = (value ?? (unit ? 1 : 0)) + added;
    else unit ??= UNITS.get(token) ?? (token.startsWith('ו') ? UNITS.get(token.slice(1)) ?? null : null);
  }
  if (value === null && unit === null) return null;
  return { value: value !== null && value > 0 ? value : 1, unit: unit ?? 'piece' };
}

/** Converts what was asked for into the unit the product is sold in. */
export function toAmount(product: Product, quantity: Quantity | null): number {
  if (!quantity) return product.defaultAmount;
  const { value, unit } = quantity;
  if (product.unit === 'kg') {
    if (unit === 'kg') return value;
    if (unit === 'g' || (unit === 'piece' && value >= 50)) return value / 1000;
    if (unit === 'pack') return value * product.defaultAmount;
    return product.gramsEach ? Math.max(0.05, Math.round((value * product.gramsEach) / 10) / 100) : value;
  }
  if (unit === 'kg' || unit === 'g') return product.defaultAmount;
  if (unit === 'piece' && product.packSize) return Math.ceil(value / product.packSize);
  return Math.max(1, Math.ceil(value));
}

/** Edit distance, giving up once it exceeds `limit`. */
export function editDistance(a: string, b: string, limit = 9): number {
  if (Math.abs(a.length - b.length) > limit) return limit + 1;
  let row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    for (let j = 1; j <= b.length; j++) {
      next.push(Math.min(row[j]! + 1, next[j - 1]! + 1, row[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1)));
    }
    row = next;
  }
  return row[b.length]!;
}

const stem = (word: string) => (word.length > 4 ? word.replace(/(ימ|ות|יה|ה|ת)$/, '') : word);
const stemAll = (phrase: string) => phrase.split(' ').map(stem).join(' ');

interface ProductIndex {
  exact: Map<string, string>;
  stems: Map<string, string>;
  names: { text: string; id: string }[];
  longest: number;
}

const indexCache = new WeakMap<readonly Product[], ProductIndex>();

function indexProducts(products: readonly Product[]): ProductIndex {
  let index = indexCache.get(products);
  if (index) return index;
  index = { exact: new Map(), stems: new Map(), names: [], longest: 1 };
  // Names first: another product's alias never hides a product's own name.
  for (const texts of [products.map((p) => [p.name]), products.map((p) => p.aliases)]) {
    for (const [i, product] of products.entries()) {
      for (const text of texts[i]!) {
        const key = normalize(text);
        if (!key) continue;
        if (!index.exact.has(key)) index.exact.set(key, product.id);
        if (!index.stems.has(stemAll(key))) index.stems.set(stemAll(key), product.id);
        index.names.push({ text: key, id: product.id });
        index.longest = Math.max(index.longest, key.split(' ').length);
      }
    }
  }
  indexCache.set(products, index);
  return index;
}

export const isQuantityWord = (token: string) => {
  const bare = token.startsWith('ו') ? token.slice(1) : token;
  return [token, bare].some((t) => NUMBERS.has(t) || UNITS.has(t)) || /^\d/.test(token);
};

function lookUp(index: ProductIndex, words: readonly string[]): string | undefined {
  const phrase = words.join(' ');
  const direct = index.exact.get(phrase);
  if (direct || (words.length === 1 && isQuantityWord(phrase))) return direct;
  const bySpelling = index.stems.get(stemAll(phrase));
  if (bySpelling) return bySpelling;
  // "וחלב", "והחלב": and / the / for...
  for (let cut = 1; cut <= 2 && /^[והלבשכמ]/.test(phrase.slice(cut - 1)) && words[0]!.length - cut >= 2; cut++) {
    const shorter = phrase.slice(cut);
    const found = index.exact.get(shorter) ?? index.stems.get(stemAll(shorter));
    if (found) return found;
  }
  return undefined;
}

/** The product whose name or alias is exactly these words. */
export const nameOf = (words: readonly string[], products: readonly Product[]) => indexProducts(products).exact.get(words.join(' '));

export function suggestProducts(text: string, products: readonly Product[], count = 3): string[] {
  const words = normalize(text).split(' ').filter((w) => w && !isQuantityWord(w));
  const query = words.join(' ');
  if (!query) return [];
  const scores = new Map<string, number>();
  for (const { text: name, id } of indexProducts(products).names) {
    const contains = name.includes(query) || words.some((w) => w.length > 2 && name.includes(w));
    const score = contains ? 0.2 : editDistance(query, name) / Math.max(query.length, name.length);
    if (score < (scores.get(id) ?? 0.4)) scores.set(id, score);
  }
  return [...scores].sort((a, b) => a[1] - b[1]).slice(0, count).map(([id]) => id);
}

type ParsedLine = Omit<ListLine, 'id'>;

/** Finds products by their names, aliases and close spellings. */
export function matchNames(tokens: readonly string[], products: readonly Product[]): Match[] {
  const index = indexProducts(products);
  const matches: Match[] = [];
  for (let i = 0; i < tokens.length; i++) {
    for (let size = Math.min(index.longest, tokens.length - i); size > 0; size--) {
      const id = lookUp(index, tokens.slice(i, i + size));
      if (!id) continue;
      matches.push({ id, start: i, end: i + size });
      i += size - 1;
      break;
    }
  }
  if (matches.length === 0) {
    // One typo, in a word long enough for that to be unambiguous.
    const typo = tokens.findIndex((t) => t.length >= 4 && !isQuantityWord(t) &&
      index.names.some((n) => n.text.length >= 4 && editDistance(t, n.text, 1) <= 1));
    if (typo >= 0) {
      const id = index.names.find((n) => n.text.length >= 4 && editDistance(tokens[typo]!, n.text, 1) <= 1)!.id;
      matches.push({ id, start: typo, end: typo + 1 });
    }
  }
  return matches;
}

const LAST_LETTERS = new Map(Object.entries(FINALS).map(([last, letter]) => [letter, last]));
/** Puts back the final letter forms that `normalize` removed. */
const readable = (tokens: readonly string[]) => tokens.map((t) => t.replace(/[כמנפצ]$/, (c) => LAST_LETTERS.get(c)!)).join(' ');

function parseChunk(raw: string, products: readonly Product[], byId: ReadonlyMap<string, Product>, match: Matcher): ParsedLine[] {
  const tokens = normalize(raw).split(' ').filter(Boolean);
  if (tokens.length === 0) return [];
  const { items: matches, stallId } = match(tokens);
  if (matches.length === 0) {
    // Only an amount, or only the name of a stall.
    if (stallId || tokens.every(isQuantityWord)) return [];
    const quantity = readQuantity(tokens);
    return [{ raw, productId: null, amount: quantity?.value ?? 1, suggestions: suggestProducts(raw, products) }];
  }

  const gapBefore = (i: number) => tokens.slice(matches[i - 1]?.end ?? 0, matches[i]!.start);
  const gapAfter = (i: number) => tokens.slice(matches[i]!.end, matches[i + 1]?.start ?? tokens.length);
  // "עגבניות 2 קילו": the amount follows the product when nothing precedes the first one.
  const amountFollows = !readQuantity(gapBefore(0)) && readQuantity(gapAfter(matches.length - 1)) !== null;
  return matches.map(({ id, start, end }, i) => {
    const quantity = readQuantity(amountFollows ? gapAfter(i) : gapBefore(i));
    if (id === null) {
      const written = matches.length === 1 ? raw : readable(tokens.slice(start, end));
      return { raw: written, productId: null, amount: quantity?.value ?? 1, suggestions: suggestProducts(written, products) };
    }
    const product = byId.get(id)!;
    return { raw: matches.length === 1 ? raw : product.name, productId: id, amount: toAmount(product, quantity), suggestions: [], ...(stallId && { stallId }) };
  });
}

/** Turns free text into list lines, joining repeated products. */
export function parseList(text: string, products: readonly Product[], match: Matcher = (words) => ({ items: matchNames(words, products) })): ListLine[] {
  const byId = new Map(products.map((p) => [p.id, p]));
  const chunks = text.split(/[\n;•|]|,(?!\d)|(?<!\d),/).map((c) => c.replace(/^[\s\-–*·.\d]*[.)]\s+|^[\s\-–*·✓]+/, '').trim());
  return mergeLines(chunks.flatMap((chunk) => parseChunk(chunk, products, byId, match)));
}

export function mergeLines(parsed: readonly ParsedLine[]): ListLine[] {
  const lines: ListLine[] = [];
  for (const line of parsed) {
    const same = line.productId === null ? undefined : lines.find((l) => l.productId === line.productId);
    if (same) {
      same.amount = Math.round((same.amount + line.amount) * 1000) / 1000;
      same.stallId ??= line.stallId;
      if (same.raw !== line.raw) same.raw += ` + ${line.raw}`;
    } else lines.push({ ...line, id: `line-${lines.length + 1}` });
  }
  return lines;
}
