import type { StoreLayout } from '../types/store';
import { validateStore } from '../utils/validateStore';

/**
 * Every JSON file in data/stores/ is a store; dropping one in is all it takes to add it.
 * `import.meta.glob` is Vite-specific. In another bundler, replace it with plain JSON imports.
 */
const files = import.meta.glob<StoreLayout>('/data/stores/*.json', { eager: true, import: 'default' });

export const stores: StoreLayout[] = Object.entries(files).flatMap(([path, store]) => {
  const issues = validateStore(store);
  if (issues.length > 0) {
    console.error(`${path} was skipped because its layout is invalid:\n- ${issues.join('\n- ')}`);
    return [];
  }
  return [store];
});
