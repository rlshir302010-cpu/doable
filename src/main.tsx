import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { ensureSeeded } from './data/seed';
import { useSettings } from './state/settings';
import { useUI } from './state/ui';
import { App } from './ui/App';
import './styles/app.css';

useUI.setState({ route: { view: useSettings.getState().startView } });

void ensureSeeded().finally(() => {
  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      <App />
    </StrictMode>,
  );
});
