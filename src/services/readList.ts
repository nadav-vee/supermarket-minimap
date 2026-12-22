import modelUrl from '../model/list-model.bin?url';
import { ListModel } from '../model/listModel';
import { matchWithModel } from '../model/matchWithModel';
import type { Market } from '../types/market';
import { parseList, type ListLine } from '../utils/parseList';

let loading: Promise<ListModel> | undefined;

/** Fetches the model that ships with the app, once. */
export function loadListModel(): Promise<ListModel> {
  loading ??= fetch(modelUrl)
    .then(async (response) => {
      if (!response.ok) throw new Error(`The list model answered ${response.status}`);
      return new ListModel(await response.arrayBuffer());
    })
    .catch((error: unknown) => {
      loading = undefined; // Lets the next list try again.
      throw error;
    });
  return loading;
}

/** Reads the list on the phone. Without the model, by product names only. */
export async function readShoppingList(text: string, market: Market): Promise<ListLine[]> {
  try {
    const match = matchWithModel(await loadListModel(), market);
    return parseList(text, market.products, match);
  } catch (error) {
    console.warn('Reading the list by names only:', error);
    return parseList(text, market.products);
  }
}
