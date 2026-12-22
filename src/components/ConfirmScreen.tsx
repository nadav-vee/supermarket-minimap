import { useMemo, useState } from 'react';
import type { Market } from '../types/market';
import { formatAmount, formatDuration } from '../utils/format';
import { describeStall } from '../utils/guidance';
import type { ListLine } from '../utils/parseList';
import { offersFor, planShopping, type PlanItem, type PlanMode, type ShoppingPlan } from '../utils/planShopping';
import { entranceNode } from '../utils/routing';
import { TrashIcon } from './icons';
import { MarketMap } from './MarketMap';
import { PriceTag } from './PriceTag';
import { ProductPicker } from './ProductPicker';
import { StallFront } from './StallFront';
import { StallPicker } from './StallPicker';

const MODES: { id: PlanMode; label: string }[] = [
  { id: 'balanced', label: 'מאוזן' },
  { id: 'cheap', label: 'הכי זול' },
  { id: 'short', label: 'הכי קצר' },
];

export interface ConfirmedTrip {
  plan: ShoppingPlan;
  items: PlanItem[];
  entranceId: string;
}

interface Props {
  market: Market;
  lines: ListLine[];
  onLines: (lines: ListLine[]) => void;
  onBack: () => void;
  onStart: (trip: ConfirmedTrip) => void;
}

export function ConfirmScreen({ market, lines, onLines, onBack, onStart }: Props) {
  const [mode, setMode] = useState<PlanMode>('balanced');
  const [entranceId, setEntranceId] = useState(market.entrances[0]!.id);
  const [chosen, setChosen] = useState<Record<string, string>>({});
  const [editing, setEditing] = useState<{ kind: 'product' | 'stall'; id: string } | null>(null);

  const products = useMemo(() => new Map(market.products.map((p) => [p.id, p])), [market]);
  const stalls = useMemo(() => new Map(market.stalls.map((s) => [s.id, s])), [market]);
  const items = useMemo(
    () => lines.flatMap(({ id, productId, amount, stallId }): PlanItem[] => {
      const wanted = chosen[id] ?? stallId;
      return productId === null ? [] : [{ id, productId, amount, ...(wanted && { stallId: wanted }) }];
    }),
    [lines, chosen],
  );
  const plan = useMemo(() => planShopping(market, items, entranceNode(entranceId), mode), [market, items, entranceId, mode]);
  const route = useMemo(() => plan.stops.map((s) => s.stallId), [plan]);
  const byId = new Map(lines.map((l) => [l.id, l]));
  const unknown = lines.filter((l) => l.productId === null);
  const missing = plan.missing.map((id) => byId.get(id)!);

  const update = (id: string, change: Partial<ListLine>) => onLines(lines.map((l) => (l.id === id ? { ...l, ...change } : l)));
  const remove = (id: string) => onLines(lines.filter((l) => l.id !== id));
  const setProduct = (id: string, productId: string) => {
    const line = byId.get(id)!;
    const product = products.get(productId)!;
    const same = line.productId !== null && products.get(line.productId)!.unit === product.unit;
    update(id, { productId, amount: same ? line.amount : product.defaultAmount });
    setChosen(({ [id]: _, ...rest }) => rest);
    setEditing(null);
  };
  const edited = editing && byId.get(editing.id);

  return (
    <main className="screen confirm-screen">
      <header className="bar">
        <button className="text-button" onClick={onBack}>חזרה לרשימה</button>
        <h1>המסלול שלכם</h1>
      </header>

      {(unknown.length > 0 || missing.length > 0) && (
        <section className="attention">
          <h2>צריך עזרה עם {unknown.length + missing.length === 1 ? 'שורה אחת' : `${unknown.length + missing.length} שורות`}</h2>
          {[...unknown, ...missing].map((line) => (
            <div key={line.id} className="attention-line">
              <p><b>{line.raw}</b><small>{line.productId === null ? 'לא זיהינו מוצר' : 'אף דוכן במפה לא מוכר את זה'}</small></p>
              <div className="chips">
                {line.suggestions.map((id) => products.get(id)).map((p) => p && (
                  <button key={p.id} className="chip" onClick={() => setProduct(line.id, p.id)}>{p.emoji} {p.name}</button>
                ))}
                <button className="chip chip-quiet" onClick={() => setEditing({ kind: 'product', id: line.id })}>בחירת מוצר</button>
                <button className="chip chip-quiet" onClick={() => remove(line.id)}>הסרה</button>
              </div>
            </div>
          ))}
        </section>
      )}

      {plan.stops.length > 0 && (
        <>
          <section className="overview">
            <MarketMap market={market} view="overview" path={plan.path} route={route} label={`מפת המסלול: ${plan.stops.length} דוכנים`} />
            {market.metadata.attribution && <small className="credit">{market.metadata.attribution.join(' · ')}</small>}
          </section>
          <dl className="totals">
            <div className="totals-price"><dt>מחיר משוער</dt><dd><PriceTag price={plan.total} estimated={plan.hasEstimates} large /></dd></div>
            <div><dt>זמן</dt><dd>{formatDuration(plan.seconds)}</dd></div>
            <div><dt>הליכה</dt><dd>{Math.round(plan.meters)} מ׳</dd></div>
            <div><dt>דוכנים</dt><dd>{plan.stops.length}</dd></div>
          </dl>
          <div className="options">
            <div className="segments" role="group" aria-label="איך לבחור דוכנים">
              {MODES.map((m) => <button key={m.id} aria-pressed={mode === m.id} onClick={() => setMode(m.id)}>{m.label}</button>)}
            </div>
            <label className="entrance">
              מתחילים מ
              <select value={entranceId} onChange={(e) => setEntranceId(e.target.value)}>
                {market.entrances.map((e) => <option key={e.id} value={e.id}>{e.name}</option>)}
              </select>
            </label>
          </div>
        </>
      )}

      <ol className="stops">
        {plan.stops.map((stop, index) => {
          const stall = stalls.get(stop.stallId)!;
          return (
            <li key={stop.stallId} className="stop">
              <header>
                <span className="stop-number">{index + 1}</span>
                <StallFront stall={stall} />
                <div>
                  <h2>{stall.name}</h2>
                  <small>{describeStall(market, stall)}{stall.position === 'estimate' && ' · מיקום משוער'}</small>
                </div>
              </header>
              <ul>
                {stop.itemIds.map((id) => {
                  const line = byId.get(id)!;
                  const product = products.get(line.productId!)!;
                  const offer = stall.offers.find((o) => o.productId === product.id)!;
                  const step = product.unit === 'kg' ? (line.amount < 0.5 ? 0.05 : 0.25) : 1;
                  const down = product.unit === 'kg' && line.amount <= 0.5 ? 0.05 : step;
                  const setAmount = (amount: number) => update(id, { amount: Math.round(Math.max(product.unit === 'kg' ? 0.05 : 1, amount) * 100) / 100 });
                  return (
                    <li key={id} className="item">
                      <button className="item-product" onClick={() => setEditing({ kind: 'product', id })} aria-label={`${product.name}, החלפת מוצר`}>
                        <span className="emoji">{product.emoji}</span>
                        <span><b>{product.name}</b>{line.raw !== product.name && <small>כתבתם: {line.raw}</small>}{!chosen[id] && line.stallId && line.stallId !== stall.id && <small>ב{stalls.get(line.stallId)?.name} אין את זה במפה</small>}</span>
                      </button>
                      <PriceTag price={offer.price * line.amount} estimated={offer.estimated} />
                      <div className="item-tools">
                        <span className="stepper">
                          <button onClick={() => setAmount(line.amount + step)} aria-label={`עוד ${product.name}`}>+</button>
                          <output>{formatAmount(line.amount, product)}</output>
                          <button onClick={() => setAmount(line.amount - down)} aria-label={`פחות ${product.name}`}>−</button>
                        </span>
                        <button className="text-button" onClick={() => setEditing({ kind: 'stall', id })}>דוכן אחר</button>
                        <button className="icon-button" onClick={() => remove(id)} aria-label={`הסרת ${product.name}`}><TrashIcon size={18} /></button>
                      </div>
                    </li>
                  );
                })}
              </ul>
            </li>
          );
        })}
      </ol>

      {market.metadata.notes && plan.stops.length > 0 && (
        <details className="notes">
          <summary>מה בדוק ומה משוער במפה הזו</summary>
          <ul>{market.metadata.notes.map((n) => <li key={n}>{n}</li>)}</ul>
        </details>
      )}
      {lines.length === 0 && <p className="muted empty">הרשימה ריקה. חזרו אחורה והוסיפו מוצרים.</p>}

      <footer className="dock">
        <button className="primary" disabled={plan.stops.length === 0} onClick={() => onStart({ plan, items, entranceId })}>אישור ויציאה לדרך</button>
      </footer>

      {editing?.kind === 'product' && edited && (
        <ProductPicker market={market} title={`במקום "${edited.raw}"`} suggestions={edited.suggestions} onPick={(id) => setProduct(editing.id, id)} onClose={() => setEditing(null)} />
      )}
      {editing?.kind === 'stall' && edited?.productId && (
        <StallPicker
          market={market}
          title={`איפה לקנות ${products.get(edited.productId)!.name}`}
          product={products.get(edited.productId)!}
          offers={offersFor(market, edited.productId).sort((a, b) => a.offer.price - b.offer.price)}
          current={plan.stops.find((s) => s.itemIds.includes(editing.id))?.stallId}
          onPick={(stallId) => {
            setChosen((c) => ({ ...c, [editing.id]: stallId }));
            setEditing(null);
          }}
          onClose={() => setEditing(null)}
        />
      )}
    </main>
  );
}
