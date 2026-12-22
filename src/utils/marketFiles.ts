import type { Market, Offer, Placement, Product, Stall } from '../types/market';
import { normalize } from './parseList';
import { StallDistances, entranceNode } from './routing';

// ---------------------------------------------------------------------------
// Market map (JSON)
// ---------------------------------------------------------------------------

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const isNumber = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const isText = (v: unknown): v is string => typeof v === 'string' && v.trim() !== '';

function placementProblem(p: unknown): string | null {
  if (!isRecord(p)) return 'חסר מיקום מוצר (placement)';
  if (p.type === 'counter') return null;
  if (p.type === 'crate') return isNumber(p.across) && Math.abs(p.across) <= 1 ? null : 'בארגז, across צריך להיות בין ‎-1 ל-1';
  if (p.type !== 'shelf') return 'סוג המיקום צריך להיות shelf, crate או counter';
  if (!['right', 'left', 'back'].includes(p.side as string)) return 'במדף, side צריך להיות right, left או back';
  if (!isNumber(p.along) || p.along < 0) return 'במדף, along צריך להיות מספר מטרים';
  return [1, 2, 3, 4].includes(p.level as number) ? null : 'במדף, level צריך להיות 1 עד 4';
}

/** Everything wrong with a map file, in words its author can act on. Empty when it is usable. */
export function marketProblems(data: unknown): string[] {
  if (!isRecord(data)) return ['הקובץ אינו מפת שוק.'];
  if (data.schemaVersion !== 2) return ['הקובץ אינו מפת שוק בגרסה 2 (schemaVersion: 2). אפשר להוריד מכאן קובץ לדוגמה.'];
  const problems: string[] = [];
  const need = (ok: boolean, message: string) => {
    if (!ok) problems.push(message);
    return ok;
  };
  const m = data.metadata;
  if (!isRecord(m) || !isText(m.id) || !isText(m.name)) problems.push('חסרים שם ומזהה לשוק (metadata.id, metadata.name).');
  else need(isNumber(m.width) && m.width > 0 && isNumber(m.height) && m.height > 0 && isNumber(m.upBearing), 'חסרות מידות השוק או כיוון המפה (width, height, upBearing).');
  const lists = ['streets', 'entrances', 'stalls', 'products'] as const;
  for (const key of lists) need(Array.isArray(data[key]) && data[key].length > 0, `הרשימה ${key} חסרה או ריקה.`);
  if (problems.length > 0) return problems;

  const { streets, entrances, stalls, products } = data as Record<(typeof lists)[number], unknown[]>;
  const ids = (list: unknown[], label: string) => {
    const seen = new Set<string>();
    for (const [i, item] of list.entries()) {
      if (!isRecord(item) || !isText(item.id)) problems.push(`${label} מספר ${i + 1}: חסר מזהה (id).`);
      else if (seen.has(item.id)) problems.push(`${label}: המזהה "${item.id}" מופיע פעמיים.`);
      else seen.add(item.id);
      if (isRecord(item) && !isText(item.name)) problems.push(`${label} "${String(item.id)}": חסר שם.`);
    }
    return seen;
  };
  const streetIds = ids(streets!, 'רחוב');
  ids(entrances!, 'כניסה');
  ids(stalls!, 'דוכן');
  const productIds = ids(products!, 'מוצר');
  const isPoint = (p: unknown) => isRecord(p) && isNumber(p.x) && isNumber(p.y);
  for (const s of streets!.filter(isRecord)) {
    need(isNumber(s.width) && Array.isArray(s.points) && s.points.length > 1 && s.points.every(isPoint), `רחוב "${String(s.name)}": צריך רוחב ולפחות שתי נקודות עם x ו-y.`);
  }
  for (const e of entrances!) need(isPoint(e), `כניסה "${String(isRecord(e) && e.name)}": חסרים x ו-y.`);
  for (const p of products!.filter(isRecord)) {
    need(Array.isArray(p.aliases) && p.aliases.every((a) => typeof a === 'string') && isText(p.unit) && isText(p.category) && typeof p.emoji === 'string' && isNumber(p.defaultAmount) && p.defaultAmount > 0, `מוצר "${String(p.name)}": צריך aliases, unit, category, emoji ו-defaultAmount.`);
  }
  for (const s of stalls!.filter(isRecord)) {
    const label = `דוכן "${String(s.name)}"`;
    need(s.kind === 'stall' || s.kind === 'shop', `${label}: kind צריך להיות stall או shop.`);
    need(isPoint(s) && isNumber(s.facing) && isNumber(s.width) && s.width > 0 && isNumber(s.depth) && s.depth > 0, `${label}: חסרים x, y, facing, width או depth.`);
    need(isText(s.streetId) && streetIds.has(s.streetId), `${label}: הרחוב "${String(s.streetId)}" לא קיים.`);
    need(isRecord(s.look) && isText(s.look.signColor) && isText(s.look.signTextColor) && Array.isArray(s.look.goodsColors) && s.look.goodsColors.every(isText), `${label}: חסרים צבעי חזית (look).`);
    if (!need(Array.isArray(s.offers), `${label}: חסרה רשימת מוצרים (offers).`)) continue;
    for (const o of s.offers as unknown[]) {
      if (!isRecord(o) || !isText(o.productId) || !productIds.has(o.productId)) problems.push(`${label}: המוצר "${String(isRecord(o) && o.productId)}" לא נמצא ברשימת המוצרים.`);
      else if (!isNumber(o.price) || o.price < 0) problems.push(`${label}: מחיר לא תקין ל-"${o.productId}".`);
      else {
        const issue = placementProblem(o.placement);
        if (issue) problems.push(`${label}, "${o.productId}": ${issue}.`);
      }
    }
  }
  if (problems.length > 0) return problems;

  const market = data as unknown as Market;
  const distances = new StallDistances(market, entranceNode(market.entrances[0]!.id));
  for (const stall of market.stalls) {
    if (!distances.isReachable(stall.id)) problems.push(`דוכן "${stall.name}": אין דרך הליכה אליו מהכניסה "${market.entrances[0]!.name}". כדאי לבדוק שהרחוב שלו מתחבר לשאר הרחובות.`);
  }
  return problems;
}

export function readMarketFile(text: string): { market: Market } | { problems: string[] } {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    return { problems: ['הקובץ אינו JSON תקין.'] };
  }
  const problems = marketProblems(data);
  return problems.length > 0 ? { problems } : { market: data as Market };
}

// ---------------------------------------------------------------------------
// Price list (CSV)
// ---------------------------------------------------------------------------

const CSV_HEADER = ['דוכן', 'מוצר', 'מחיר', 'יחידה', 'מיקום'];

const SIDES = { ימין: 'right', שמאל: 'left', אחורי: 'back' } as const;
const sideName = (side: 'right' | 'left' | 'back') => Object.entries(SIDES).find(([, s]) => s === side)![0];

/** "מדף ימין 2 קומה 3", "ארגז -0.5", "דלפק". */
export function formatPlacement(p: Placement): string {
  if (p.type === 'counter') return 'דלפק';
  if (p.type === 'crate') return `ארגז ${p.across}`;
  return `מדף ${sideName(p.side)} ${p.along} קומה ${p.level}`;
}

export function readPlacement(text: string): Placement | null {
  const t = text.trim();
  if (t.startsWith('דלפק')) return { type: 'counter' };
  const crate = /^ארגז\s*(-?\d*\.?\d+)?$/.exec(t);
  if (crate) return { type: 'crate', across: Math.min(1, Math.max(-1, Number(crate[1] ?? 0))) };
  const shelf = /^מדף\s+(ימין|שמאל|אחורי)(?:\s+(\d*\.?\d+))?(?:\s+קומה\s+([1-4]))?$/.exec(t);
  if (!shelf) return null;
  return {
    type: 'shelf',
    side: SIDES[shelf[1] as keyof typeof SIDES],
    along: Number(shelf[2] ?? 1.5),
    level: Number(shelf[3] ?? 2) as 1 | 2 | 3 | 4,
  };
}

/** Splits CSV or tab-separated text, honouring quoted cells. */
export function readCsv(text: string): string[][] {
  const clean = text.replace(/^\ufeff/, '');
  const firstLine = clean.split('\n', 1)[0]!;
  const separator = ['\t', ';', ','].find((s) => firstLine.includes(s)) ?? ',';
  const rows: string[][] = [[]];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < clean.length; i++) {
    const c = clean[i]!;
    if (quoted) {
      if (c === '"' && clean[i + 1] === '"') { cell += '"'; i++; }
      else if (c === '"') quoted = false;
      else cell += c;
    } else if (c === '"' && cell.trim() === '') { quoted = true; cell = ''; }
    else if (c === separator || c === '\n') {
      rows.at(-1)!.push(cell.trim());
      cell = '';
      if (c === '\n') rows.push([]);
    } else cell += c;
  }
  rows.at(-1)!.push(cell.trim());
  return rows.filter((row) => row.some(Boolean));
}

export function decodeText(bytes: ArrayBuffer): string {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder('windows-1255').decode(bytes); // What Hebrew Excel saves by default.
  }
}

export interface PriceImport {
  market: Market;
  updated: number;
  added: number;
  problems: string[];
}

/** Merges a price list into the market. Every price it sets counts as confirmed. */
export function importPrices(market: Market, text: string): PriceImport {
  const [header, ...rows] = readCsv(text);
  const column = (name: string) => header?.findIndex((h) => normalize(h).startsWith(normalize(name))) ?? -1;
  const at = { stall: column('דוכן'), product: column('מוצר'), price: column('מחיר'), unit: column('יחידה'), place: column('מיקום') };
  if (at.stall < 0 || at.product < 0 || at.price < 0) {
    return { market, updated: 0, added: 0, problems: ['בשורה הראשונה צריכות להופיע הכותרות: דוכן, מוצר, מחיר.'] };
  }
  const problems: string[] = [];
  const products = [...market.products];
  const stalls = new Map(market.stalls.map((s) => [s.id, { ...s, offers: [...s.offers] }]));
  const byText = <T extends { id: string; name: string }>(list: Iterable<T>, value: string) => {
    const key = normalize(value);
    return [...list].find((x) => x.id === value || normalize(x.name) === key);
  };
  let updated = 0;
  let added = 0;
  for (const [i, row] of rows.entries()) {
    const line = `שורה ${i + 2}`;
    const cell = (index: number) => (index < 0 ? '' : row[index] ?? '');
    const stall = byText<Stall>(stalls.values(), cell(at.stall));
    if (!stall) { problems.push(`${line}: הדוכן "${cell(at.stall)}" לא נמצא במפה.`); continue; }
    const price = Number(cell(at.price).replace(/[₪\s]/g, '').replace(',', '.'));
    if (!cell(at.price) || !Number.isFinite(price) || price < 0) { problems.push(`${line}: המחיר "${cell(at.price)}" אינו מספר.`); continue; }
    const name = cell(at.product);
    if (!name) { problems.push(`${line}: חסר שם מוצר.`); continue; }
    const placement = cell(at.place) ? readPlacement(cell(at.place)) : undefined;
    if (placement === null) { problems.push(`${line}: המיקום "${cell(at.place)}" לא מובן. דוגמאות: "מדף ימין 2 קומה 3", "ארגז", "דלפק".`); continue; }

    let product: Product | undefined =
      byText(products, name) ?? products.find((p) => p.aliases.some((a) => normalize(a) === normalize(name)));
    if (!product) {
      const unit = /^(קג|קילו|ק)?$/.test(normalize(cell(at.unit))) ? 'kg' : cell(at.unit);
      product = { id: `custom-${normalize(name).replace(/\s+/g, '-')}`, name, aliases: [], category: stall.category, emoji: '🧺', unit, defaultAmount: unit === 'kg' ? 0.5 : 1 };
      products.push(product);
    }
    const { id } = product;
    const known = stall.offers.findIndex((o) => o.productId === id);
    const offer: Offer = {
      productId: id,
      price,
      placement: placement ?? stall.offers[known]?.placement ?? (stall.kind === 'stall' ? { type: 'crate', across: 0 } : { type: 'counter' }),
    };
    if (known >= 0) { stall.offers[known] = offer; updated++; }
    else { stall.offers.push(offer); added++; }
  }
  if (updated + added === 0) return { market, updated, added, problems };
  return { market: { ...market, products, stalls: market.stalls.map((s) => stalls.get(s.id)!) }, updated, added, problems };
}

export function exportPrices(market: Market): string {
  const products = new Map(market.products.map((p) => [p.id, p]));
  const quote = (v: string | number) => (/[",\n]/.test(String(v)) ? `"${String(v).replaceAll('"', '""')}"` : String(v));
  const rows = market.stalls.flatMap((s) =>
    s.offers.map((o) => {
      const product = products.get(o.productId)!;
      return [s.name, product.name, o.price, product.unit === 'kg' ? 'ק"ג' : product.unit, formatPlacement(o.placement)];
    }),
  );
  return `\ufeff${[CSV_HEADER, ...rows].map((r) => r.map(quote).join(',')).join('\r\n')}\r\n`;
}
