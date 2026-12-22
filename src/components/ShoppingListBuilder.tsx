import { useMemo, useState } from 'react';
import type { Product, StoreLayout } from '../types/store';
import { formatPrice } from '../utils/format';
import { categoryColors } from './categoryColors';

interface ShoppingListBuilderProps {
  store: StoreLayout;
  selectedIds: readonly string[];
  onChange: (productIds: string[]) => void;
}

export function ShoppingListBuilder({ store, selectedIds, onChange }: ShoppingListBuilderProps) {
  const [query, setQuery] = useState('');
  const colors = useMemo(() => categoryColors(store), [store]);
  const selected = new Set(selectedIds);

  const needle = query.trim().toLowerCase();
  const matches = store.products.filter(
    (p) => p.name.toLowerCase().includes(needle) || p.category.toLowerCase().includes(needle),
  );
  const groups = new Map<string, Product[]>();
  for (const p of matches) groups.set(p.category, [...(groups.get(p.category) ?? []), p]);

  const toggle = (id: string) =>
    onChange(selected.has(id) ? selectedIds.filter((other) => other !== id) : [...selectedIds, id]);

  return (
    <div className="sq-builder">
      <input
        type="search"
        className="sq-search"
        placeholder="Search products"
        aria-label="Search products"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
      />
      <div className="sq-catalog">
        {matches.length === 0 && <p className="sq-empty">Nothing matches “{query}”. Try a shorter word.</p>}
        {[...groups].map(([category, products]) => (
          <fieldset key={category}>
            <legend>
              <span className="sq-swatch" style={{ background: colors.get(category) }} />
              {category}
            </legend>
            {products.map((product) => (
              <label key={product.id} className="sq-product">
                <input type="checkbox" checked={selected.has(product.id)} onChange={() => toggle(product.id)} />
                <img src={product.imageUrl} alt="" width={28} height={28} loading="lazy" />
                <span>{product.name}</span>
                <span className="sq-product-price">{formatPrice(store, product.price)}</span>
              </label>
            ))}
          </fieldset>
        ))}
      </div>
    </div>
  );
}
