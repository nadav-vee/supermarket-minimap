import { useMemo, useState, type ChangeEvent } from 'react';
import type { Market, Stall } from '../types/market';
import { decodeText, exportPrices, importPrices, readMarketFile } from '../utils/marketFiles';
import { normalize } from '../utils/parseList';
import { readStallPhoto } from '../utils/photo';
import { describeStall } from '../utils/guidance';
import { MarketMap } from './MarketMap';
import { StallFront } from './StallFront';

interface Props {
  market: Market;
  isBuiltIn: boolean;
  onMarket: (market: Market) => Promise<void>;
  onReset: () => Promise<void>;
  onBack: () => void;
}

interface Report {
  title: string;
  problems: string[];
  isError: boolean;
}

function download(name: string, text: string, type: string) {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const link = Object.assign(document.createElement('a'), { href: url, download: name });
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

const NO_ROUTE: string[] = [];
const SHOWN_PROBLEMS = 8;

export function MarketScreen({ market, isBuiltIn, onMarket, onReset, onBack }: Props) {
  const [report, setReport] = useState<Report | null>(null);
  const [query, setQuery] = useState('');
  const [busy, setBusy] = useState(false);

  const status = useMemo(() => {
    const offers = market.stalls.flatMap((s) => s.offers);
    return [
      { label: 'מחירים שנבדקו', have: offers.filter((o) => !o.estimated).length, of: offers.length },
      { label: 'דוכנים עם תמונה', have: market.stalls.filter((s) => s.look.photo).length, of: market.stalls.length },
      { label: 'מיקומים ידועים', have: market.stalls.filter((s) => s.position !== 'estimate').length, of: market.stalls.length },
    ];
  }, [market]);

  const key = normalize(query);
  const shown = market.stalls.filter((s) => !key || [s.name, s.category].some((t) => normalize(t).includes(key)));

  /** Runs one upload, keeping the button busy and turning any failure into a message. */
  const upload = (handle: (file: File) => Promise<Report>) => async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    setBusy(true);
    try {
      setReport(await handle(file));
    } catch (error) {
      const isFull = error instanceof DOMException && error.name === 'QuotaExceededError';
      setReport({ title: isFull ? 'אין מספיק מקום פנוי במכשיר.' : 'לא הצלחנו לקרוא את הקובץ.', problems: [], isError: true });
    } finally {
      setBusy(false);
    }
  };

  const loadMap = upload(async (file) => {
    const result = readMarketFile(decodeText(await file.arrayBuffer()));
    if ('problems' in result) return { title: 'המפה לא נטענה. מה צריך לתקן:', problems: result.problems, isError: true };
    await onMarket(result.market);
    return { title: `נטענה המפה של ${result.market.metadata.name}: ${result.market.stalls.length} דוכנים.`, problems: [], isError: false };
  });
  const loadPrices = upload(async (file) => {
    const result = importPrices(market, decodeText(await file.arrayBuffer()));
    const changed = result.updated + result.added;
    if (changed > 0) await onMarket(result.market);
    return {
      title: changed > 0 ? `עודכנו ${result.updated} מחירים ונוספו ${result.added} מוצרים לדוכנים.` : 'לא עודכן אף מחיר.',
      problems: result.problems,
      isError: changed === 0,
    };
  });
  const loadPhoto = (stall: Stall) => upload(async (file) => {
    const look = await readStallPhoto(file);
    await onMarket({
      ...market,
      stalls: market.stalls.map((s) => (s.id === stall.id ? { ...s, look: { ...s.look, ...look, goodsColors: look.goodsColors.length > 0 ? look.goodsColors : s.look.goodsColors, source: 'photo' } } : s)),
    });
    return { title: `התמונה של ${stall.name} נשמרה, והצבעים במפה וב-AR נלקחו ממנה.`, problems: [], isError: false };
  });

  return (
    <main className="screen market-screen">
      <header className="bar">
        <button className="text-button" onClick={onBack}>חזרה לרשימה</button>
        <h1>מפת השוק</h1>
      </header>

      <section className="overview">
        <MarketMap market={market} view="overview" path={[]} route={NO_ROUTE} label={`מפת ${market.metadata.name}`} />
        {market.metadata.attribution && <small className="credit">{market.metadata.attribution.join(' · ')}</small>}
      </section>
      <div className="market-title">
        <h2>{market.metadata.name}</h2>
        <small>{market.streets.length} רחובות · {market.stalls.length} דוכנים · {market.products.length} מוצרים</small>
      </div>
      <ul className="coverage">
        {status.map(({ label, have, of }) => (
          <li key={label}>
            <span>{label}</span><b dir="ltr">{have}/{of}</b>
            <span className="progress"><i style={{ width: `${of > 0 ? (have / of) * 100 : 0}%` }} /></span>
          </li>
        ))}
      </ul>

      <section className="uploads" aria-busy={busy}>
        <label className="secondary">טעינת מפה (JSON)<input type="file" accept=".json,application/json" onChange={loadMap} disabled={busy} /></label>
        <label className="secondary">טעינת מחירון (CSV)<input type="file" accept=".csv,.tsv,.txt,text/csv" onChange={loadPrices} disabled={busy} /></label>
        <button className="text-button" onClick={() => download(`${market.metadata.id}.json`, JSON.stringify(market, null, 1), 'application/json')}>הורדת המפה כקובץ</button>
        <button className="text-button" onClick={() => download(`${market.metadata.id}-prices.csv`, exportPrices(market), 'text/csv')}>הורדת המחירון לעריכה באקסל</button>
        {!isBuiltIn && <button className="text-button" onClick={() => void onReset().then(() => setReport({ title: 'חזרנו למפה המקורית.', problems: [], isError: false }))}>חזרה למפה המקורית</button>}
      </section>
      {report && (
        <div className={report.isError ? 'alert' : 'success'} role="status">
          <b>{report.title}</b>
          {report.problems.length > 0 && <ul>{report.problems.slice(0, SHOWN_PROBLEMS).map((p) => <li key={p}>{p}</li>)}</ul>}
          {report.problems.length > SHOWN_PROBLEMS && <small>ועוד {report.problems.length - SHOWN_PROBLEMS}</small>}
        </div>
      )}

      <section>
        <h2>תמונות של הדוכנים</h2>
        <p className="muted">תמונה של החזית מחליפה את הציור, והצבעים של השלט והסחורה נלקחים ממנה. הכול נשמר רק במכשיר הזה.</p>
        <input type="search" className="field" placeholder="חיפוש דוכן" aria-label="חיפוש דוכן" value={query} onChange={(e) => setQuery(e.target.value)} />
        <ul className="stall-photos">
          {shown.map((stall) => (
            <li key={stall.id}>
              <StallFront stall={stall} />
              <span><b>{stall.name}</b><small>{describeStall(market, stall)}</small></span>
              <label className="chip">{stall.look.photo ? 'החלפה' : 'צילום'}<input type="file" accept="image/*" onChange={loadPhoto(stall)} disabled={busy} aria-label={`תמונה של ${stall.name}`} /></label>
            </li>
          ))}
        </ul>
      </section>
      {market.metadata.notes && <details className="notes"><summary>מה בדוק ומה משוער במפה הזו</summary><ul>{market.metadata.notes.map((n) => <li key={n}>{n}</li>)}</ul></details>}
    </main>
  );
}
