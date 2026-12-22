import type { Market } from '../types/market';
import { formatAmount, formatDuration } from '../utils/format';
import { PriceTag } from './PriceTag';
import type { TripResult } from './TripScreen';

export function SummaryScreen({ market, result, onNew }: { market: Market; result: TripResult; onNew: () => void }) {
  const products = new Map(market.products.map((p) => [p.id, p]));
  const taken = result.items.filter((i) => i.status === 'taken');
  const left = result.items.filter((i) => i.status !== 'taken');
  const estimated = taken.some((i) => market.stalls.find((s) => s.id === i.stallId)?.offers.find((o) => o.productId === i.productId)?.estimated);
  const list = (items: typeof taken) => (
    <ul className="checklist">
      {items.map((i) => {
        const p = products.get(i.productId)!;
        return <li key={i.id}><span className="emoji">{p.emoji}</span><span><b>{p.name}</b><small>{formatAmount(i.amount, p)} · {market.stalls.find((s) => s.id === i.stallId)?.name}</small></span></li>;
      })}
    </ul>
  );
  return (
    <main className="screen summary-screen">
      <header className="list-head">
        <h1>{left.length === 0 ? 'הסל מלא!' : 'סיימנו'}</h1>
        <p>לקחתם {taken.length} מתוך {result.items.length} מוצרים, תוך {formatDuration(result.minutes * 60)}.</p>
      </header>
      <p className="summary-price"><PriceTag price={result.spent} estimated={estimated} large /></p>
      {left.length > 0 && <section><h2>לא נלקחו</h2>{list(left)}</section>}
      {taken.length > 0 && <section><h2>בסל</h2>{list(taken)}</section>}
      <footer className="dock"><button className="primary" onClick={onNew}>רשימה חדשה</button></footer>
    </main>
  );
}
