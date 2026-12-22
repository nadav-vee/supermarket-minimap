import { useMemo, useState } from 'react';
import type { Market, Product } from '../types/market';
import { normalize } from '../utils/parseList';
import { Sheet } from './Sheet';

interface Props {
  market: Market;
  title: string;
  suggestions: readonly string[];
  onPick: (productId: string) => void;
  onClose: () => void;
}

export function ProductPicker({ market, title, suggestions, onPick, onClose }: Props) {
  const [query, setQuery] = useState('');
  const sold = useMemo(() => {
    const ids = new Set(market.stalls.flatMap((s) => s.offers.map((o) => o.productId)));
    return market.products.filter((p) => ids.has(p.id));
  }, [market]);
  const key = normalize(query);
  const shown = key
    ? sold.filter((p) => [p.name, ...p.aliases, p.category].some((t) => normalize(t).includes(key)))
    : [...sold].sort((a, b) => Number(suggestions.includes(b.id)) - Number(suggestions.includes(a.id)));
  const row = (p: Product) => (
    <li key={p.id}>
      <button onClick={() => onPick(p.id)}>
        <span className="emoji">{p.emoji}</span>
        <span>{p.name}</span>
        <small>{p.category}</small>
      </button>
    </li>
  );
  return (
    <Sheet title={title} onClose={onClose}>
      <input type="search" className="field" placeholder="חיפוש מוצר" aria-label="חיפוש מוצר" value={query} onChange={(e) => setQuery(e.target.value)} />
      <ul className="picker">{shown.map(row)}</ul>
      {shown.length === 0 && <p className="muted">אין מוצר כזה במפת השוק. אפשר להוסיף אותו במסך טעינת המפה.</p>}
    </Sheet>
  );
}
