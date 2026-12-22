import type { StoreLayout } from '../types/store';

// Yellow is reserved for the route and its coins, so it is not in the shelf palette.
const PALETTE = [
  '#ff8a7a', '#62d08b', '#7cc0ff', '#f79ac4', '#b79cf5', '#4fd3c9',
  '#ffab5e', '#a9d86a', '#8fa8ff', '#e3a88a', '#d58be8', '#9fd7e8',
];

/** Gives each shelf category in the store its own colour, in order of appearance. */
export function categoryColors(store: StoreLayout): Map<string, string> {
  const categories = [...new Set(store.shelves.map((s) => s.category))].filter((c) => c !== 'Checkout');
  const colors = new Map(categories.map((c, i) => [c, PALETTE[i % PALETTE.length]!]));
  return colors.set('Checkout', '#c9d6e6');
}
