import '@fontsource-variable/rubik';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { StoreQuest } from './components/StoreQuest';
import { stores } from './data/stores';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <StoreQuest stores={stores} />
  </StrictMode>,
);
