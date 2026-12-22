import type { StoreLayout } from '../types/store';

export function formatPrice(store: StoreLayout, price: number | null): string {
  if (price === null) return 'No price';
  return new Intl.NumberFormat('en-IL', { style: 'currency', currency: store.metadata.currency }).format(price);
}

export function formatDistance(store: StoreLayout, units: number): string {
  return `${Math.round(units * (store.metadata.metersPerUnit ?? 1))} m`;
}

export const capitalize = (text: string): string => text.charAt(0).toUpperCase() + text.slice(1);
