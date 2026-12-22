import { useState } from 'react';
import type { Market } from '../types/market';
import { hasListAi } from '../services/readList';
import { MapIcon } from './icons';

const EXAMPLE = `קילו עגבניות
קילו וחצי מלפפונים
3 תירס מתוק
חלה וחבילת פיתות
12 ביצים
200 גרם זיתים
רבע קילו גבינה בולגרית
חצי קילו בשר טחון
פפריקה וכמון`;

interface Props {
  market: Market;
  text: string;
  isReading: boolean;
  problem: string | null;
  onText: (text: string) => void;
  onSubmit: () => void;
  onOpenMarket: () => void;
}

export function ListScreen({ market, text, isReading, problem, onText, onSubmit, onOpenMarket }: Props) {
  const [touched, setTouched] = useState(false);
  const selling = market.stalls.filter((s) => s.offers.length > 0).length;
  return (
    <main className="screen list-screen">
      <header className="list-head">
        <h1>מה צריך מהשוק?</h1>
        <p>כתבו או הדביקו את הרשימה כמו שהיא. נמצא לכל דבר דוכן, ונוביל אתכם אליו.</p>
      </header>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          setTouched(true);
          if (text.trim()) onSubmit();
        }}
      >
        <div className="card-note">
          <textarea
            aria-label="רשימת הקניות"
            value={text}
            onChange={(e) => onText(e.target.value)}
            placeholder={'קילו עגבניות\nחלה\n12 ביצים\nרבע קילו זיתים…'}
            rows={8}
          />
        </div>
        <div className="list-tools">
          {text
            ? <button type="button" className="text-button" onClick={() => onText('')}>ניקוי</button>
            : <button type="button" className="text-button" onClick={() => onText(EXAMPLE)}>רשימה לדוגמה</button>}
          <small className="muted">{hasListAi ? 'הרשימה נקראת בעזרת AI' : 'הרשימה נקראת במכשיר'}</small>
        </div>
        {((touched && !text.trim()) || problem) && <p className="alert" role="alert">{problem ?? 'הרשימה ריקה. כתבו לפחות מוצר אחד.'}</p>}
        <button className="primary" disabled={isReading}>{isReading ? 'קוראים את הרשימה…' : 'תכנון מסלול'}</button>
      </form>
      <button className="market-chip" onClick={onOpenMarket}>
        <MapIcon />
        <span><b>{market.metadata.name}</b><small>{selling} דוכנים וחנויות עם מוצרים</small></span>
        <span className="chip-action">מפת השוק</span>
      </button>
    </main>
  );
}
