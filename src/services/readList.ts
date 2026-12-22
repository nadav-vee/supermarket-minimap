import type { Market } from '../types/market';
import { mergeLines, parseList, suggestProducts, toAmount, type ListLine, type Quantity } from '../utils/parseList';

/** Address of the AI service in `server/`. Without one, lists are read on the device. */
const AI_URL: string | undefined = import.meta.env.VITE_LIST_AI_URL;
const TIMEOUT_MS = 20_000;

export const hasListAi = Boolean(AI_URL);

interface AiLine {
  raw: string;
  productId: string | null;
  quantity: number | null;
  unit: Quantity['unit'] | null;
}

const isAiLine = (v: unknown): v is AiLine => {
  if (typeof v !== 'object' || v === null) return false;
  const line = v as Record<string, unknown>;
  return typeof line.raw === 'string' && (line.productId === null || typeof line.productId === 'string');
};

export function linesFromAi(answer: unknown, market: Market): ListLine[] {
  const lines = (answer as { lines?: unknown } | null)?.lines;
  if (!Array.isArray(lines) || !lines.every(isAiLine)) throw new Error('Unexpected answer from the list service');
  const products = new Map(market.products.map((p) => [p.id, p]));
  return mergeLines(
    lines.map(({ raw, productId, quantity, unit }) => {
      const product = productId === null ? undefined : products.get(productId);
      const asked = typeof quantity === 'number' && quantity > 0 ? { value: quantity, unit: unit ?? 'piece' } : null;
      return {
        raw,
        productId: product?.id ?? null,
        amount: product ? toAmount(product, asked) : asked?.value ?? 1,
        suggestions: product ? [] : suggestProducts(raw, market.products),
      };
    }),
  );
}

export async function readShoppingList(text: string, market: Market): Promise<{ lines: ListLine[]; by: 'ai' | 'device' }> {
  if (AI_URL) {
    try {
      const response = await fetch(AI_URL, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ text, products: market.products.map(({ id, name, unit }) => ({ id, name, unit })) }),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      if (!response.ok) throw new Error(`List service answered ${response.status}`);
      return { lines: linesFromAi(await response.json(), market), by: 'ai' };
    } catch (error) {
      console.warn('Reading the list on the device instead:', error);
    }
  }
  return { lines: parseList(text, market.products), by: 'device' };
}
