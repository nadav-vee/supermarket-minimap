import '@fontsource-variable/rubik';
import '@fontsource/karantina/400.css';
import '@fontsource/karantina/700.css';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './components/App';
import './components/app.css';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
