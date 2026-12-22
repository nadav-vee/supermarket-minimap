import { useState } from 'react';
import { useShoppingQuest } from '../hooks/useShoppingQuest';
import type { StoreLayout } from '../types/store';
import { formatDistance } from '../utils/format';
import { pathLength } from '../utils/geometry';
import { GamifiedMinimap } from './GamifiedMinimap';
import { QuestChecklist } from './QuestChecklist';
import { ShoppingListBuilder } from './ShoppingListBuilder';
import './storeQuest.css';

/** The whole feature: pick a store, build a list, walk the route. */
export function StoreQuest({ stores }: { stores: readonly StoreLayout[] }) {
  const [storeId, setStoreId] = useState(stores[0]?.metadata.id);
  const store = stores.find((s) => s.metadata.id === storeId);
  if (!store) return <p className="sq-empty">No stores yet. Add a layout file to data/stores/.</p>;
  return (
    <StoreSession key={store.metadata.id} store={store} stores={stores} onStoreChange={setStoreId} />
  );
}

interface StoreSessionProps {
  store: StoreLayout;
  stores: readonly StoreLayout[];
  onStoreChange: (storeId: string) => void;
}

function StoreSession({ store, stores, onStoreChange }: StoreSessionProps) {
  const quest = useShoppingQuest(store);
  const [mobileTab, setMobileTab] = useState<'list' | 'map'>('list');
  const { dispatch, started, items, plan } = quest;
  const count = items.length;

  const start = () => {
    dispatch({ type: 'start' });
    setMobileTab('map');
  };
  const newList = () => {
    dispatch({ type: 'setList', productIds: [] });
    setMobileTab('list');
  };

  return (
    <main className="sq-app" data-tab={mobileTab}>
      <aside className="sq-panel">
        {started ? (
          <div className="sq-panel-head">
            <h1>Your list</h1>
            <button className="sq-link" onClick={newList}>
              End quest
            </button>
          </div>
        ) : (
          <div className="sq-panel-head">
            <h1>What do you need?</h1>
            <label className="sq-select">
              <span>Store</span>
              <select value={store.metadata.id} onChange={(e) => onStoreChange(e.target.value)}>
                {stores.map(({ metadata }) => (
                  <option key={metadata.id} value={metadata.id}>
                    {metadata.name}
                  </option>
                ))}
              </select>
            </label>
          </div>
        )}
        {started ? (
          <QuestChecklist quest={quest} />
        ) : (
          <>
            <ShoppingListBuilder
              store={store}
              selectedIds={items.map((i) => i.product.id)}
              onChange={(productIds) => dispatch({ type: 'setList', productIds })}
            />
            <div className="sq-panel-foot">
              <p>
                {count === 0
                  ? 'Tick items to see your route'
                  : `${count} ${count === 1 ? 'item' : 'items'}, ${formatDistance(store, pathLength(plan.waypoints))} walk`}
              </p>
              <button className="sq-button sq-button-primary" disabled={count === 0} onClick={start}>
                Start quest
              </button>
            </div>
          </>
        )}
      </aside>
      <GamifiedMinimap quest={quest} onNewList={newList} />
      <nav className="sq-tabs" aria-label="View">
        {(['list', 'map'] as const).map((tab) => (
          <button key={tab} aria-pressed={mobileTab === tab} onClick={() => setMobileTab(tab)}>
            {tab === 'list' ? 'List' : 'Map'}
          </button>
        ))}
      </nav>
    </main>
  );
}
