import type { Product } from '../types/market';

export const formatMeters = (meters: number): string => {
  const n = Math.max(1, Math.round(meters));
  return n === 1 ? 'מטר אחד' : `${n} מטרים`;
};

export const formatPrice = (shekels: number): string =>
  `₪${shekels.toLocaleString('he-IL', { minimumFractionDigits: 0, maximumFractionDigits: shekels < 100 ? 1 : 0 })}`;

const tidy = (n: number) => String(Math.round(n * 100) / 100);

/** "1.5 ק״ג", "200 גרם", "3 × צרור". */
export function formatAmount(amount: number, product: Pick<Product, 'unit'>): string {
  if (product.unit === 'kg') return amount < 1 ? `${Math.round(amount * 1000)} גרם` : `${tidy(amount)} ק״ג`;
  return amount === 1 ? product.unit : `${tidy(amount)} × ${product.unit}`;
}

export const unitPriceLabel = (product: Pick<Product, 'unit'>): string =>
  product.unit === 'kg' ? 'לק״ג' : `ל${product.unit}`;

export const formatClock = (date: Date): string =>
  date.toLocaleTimeString('he-IL', { hour: '2-digit', minute: '2-digit' });

export const formatDuration = (seconds: number): string => {
  const minutes = Math.max(1, Math.round(seconds / 60));
  if (minutes < 60) return minutes === 1 ? 'דקה' : `${minutes} דק׳`;
  return `${Math.floor(minutes / 60)}:${String(minutes % 60).padStart(2, '0')} שע׳`;
};
