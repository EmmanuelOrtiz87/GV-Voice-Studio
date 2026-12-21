import '../../../packages/gv-design-system/src/shell/interactions.css';
import { StrictMode } from 'react';
import '../../../packages/gv-design-system/browser/back-to-top';
import { createRoot } from 'react-dom/client';
import App from './App';
import './styles.css';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
