import { useCallback, useEffect, useState } from 'react';
import { builtInMarket } from '../data/market';
import { forgetSavedMarket, loadSavedMarket, saveMarket } from '../services/marketStorage';
import { loadListModel, readShoppingList } from '../services/readList';
import type { Market } from '../types/market';
import { marketProblems } from '../utils/marketFiles';
import type { ListLine } from '../utils/parseList';
import { ConfirmScreen, type ConfirmedTrip } from './ConfirmScreen';
import { ListScreen } from './ListScreen';
import { MarketScreen } from './MarketScreen';
import { SummaryScreen } from './SummaryScreen';
import { TripScreen, type TripResult } from './TripScreen';

type Screen = { name: 'list' | 'confirm' | 'market' } | { name: 'trip'; trip: ConfirmedTrip } | { name: 'summary'; result: TripResult };

const LIST_KEY = 'market-guide-list';
const readSavedText = () => {
  try {
    return localStorage.getItem(LIST_KEY) ?? '';
  } catch {
    return '';
  }
};

export function App() {
  const [market, setMarket] = useState<Market>(builtInMarket);
  const [screen, setScreen] = useState<Screen>({ name: 'list' });
  const [text, setText] = useState(readSavedText);
  const [lines, setLines] = useState<ListLine[]>([]);
  const [isReading, setIsReading] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  useEffect(() => {
    loadListModel().catch(() => {}); // Ready before the list is; tried again when it is read.
  }, []);
  useEffect(() => {
    loadSavedMarket()
      .then((saved) => {
        if (saved && marketProblems(saved).length === 0) setMarket(saved as Market);
      })
      .catch(() => {}); // Private browsing without storage: the built-in map still works.
  }, []);
  useEffect(() => {
    try {
      localStorage.setItem(LIST_KEY, text);
    } catch {
      // Only means the list is not remembered.
    }
  }, [text]);
  useEffect(() => {
    window.scrollTo(0, 0);
  }, [screen.name]);

  const finish = useCallback((result: TripResult) => setScreen({ name: 'summary', result }), []);
  const showList = () => setScreen({ name: 'list' });

  const submit = async () => {
    setIsReading(true);
    setProblem(null);
    const read = await readShoppingList(text, market);
    setIsReading(false);
    if (read.length === 0) return setProblem('לא מצאנו מוצרים ברשימה. כתבו מוצר בכל שורה, למשל "קילו עגבניות".');
    setLines(read);
    setScreen({ name: 'confirm' });
  };

  switch (screen.name) {
    case 'list':
      return <ListScreen market={market} text={text} isReading={isReading} problem={problem} onText={(t) => { setText(t); setProblem(null); }} onSubmit={() => void submit()} onOpenMarket={() => setScreen({ name: 'market' })} />;
    case 'confirm':
      return <ConfirmScreen market={market} lines={lines} onLines={setLines} onBack={showList} onStart={(trip) => setScreen({ name: 'trip', trip })} />;
    case 'trip':
      return <TripScreen market={market} trip={screen.trip} onFinish={finish} onExit={showList} />;
    case 'summary':
      return <SummaryScreen market={market} result={screen.result} onNew={() => { setText(''); showList(); }} />;
    case 'market':
      return (
        <MarketScreen
          market={market}
          isBuiltIn={market === builtInMarket}
          onMarket={async (next) => { await saveMarket(next); setMarket(next); }}
          onReset={async () => { await forgetSavedMarket(); setMarket(builtInMarket); }}
          onBack={showList}
        />
      );
  }
}
