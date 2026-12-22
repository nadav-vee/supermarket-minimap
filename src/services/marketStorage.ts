import type { Market } from '../types/market';

/** The loaded map, with its photos, stays on this device. */
const DATABASE = 'market-guide';
const STORE = 'market';
const KEY = 'current';

function run<T>(mode: IDBTransactionMode, action: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    const open = indexedDB.open(DATABASE, 1);
    open.onupgradeneeded = () => open.result.createObjectStore(STORE);
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const transaction = open.result.transaction(STORE, mode);
      const request = action(transaction.objectStore(STORE));
      transaction.oncomplete = () => {
        open.result.close();
        resolve(request.result);
      };
      transaction.onerror = transaction.onabort = () => reject(transaction.error);
    };
  });
}

export const loadSavedMarket = (): Promise<unknown> => run('readonly', (s) => s.get(KEY));
export const saveMarket = (market: Market): Promise<unknown> => run('readwrite', (s) => s.put(market, KEY));
export const forgetSavedMarket = (): Promise<unknown> => run('readwrite', (s) => s.delete(KEY));
