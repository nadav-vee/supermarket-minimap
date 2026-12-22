import type { Market } from '../types/market';
import data from '../../data/markets/machane-yehuda.json';

export const builtInMarket = data as unknown as Market;
