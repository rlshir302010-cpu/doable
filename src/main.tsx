import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { ensureSeeded } from './data/seed';
import { isArtifact } from './platform';
import { saveNow, startCloud } from './sync/cloudSync';
import { useSettings } from './state/settings';
import { useUI } from './state/ui';
import { App } from './ui/App';
import './styles/app.css';

useUI.setState({ route: { view: useSettings.getState().startView } });

const render = () =>
  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      <App />
    </StrictMode>,
  );

if (isArtifact) {
  const root = document.getElementById('root')!;
  const say = (text: string) => {
    root.innerHTML = '<div class="boot-msg"></div>';
    root.firstElementChild!.textContent = text;
  };
  say('Loading your tasks…');
  const slow = setTimeout(() => say('Still connecting to your saved tasks…'), 12_000);
  void startCloud().then(async (result) => {
    clearTimeout(slow);
    if (result === 'unavailable') {
      say('Doable couldn’t reach your saved tasks. Make sure you’re signed in to Claude, then reload this page.');
      return;
    }
    if (result === 'empty') {
      await ensureSeeded();
      await saveNow();
    }
    render();
  });
} else {
  void ensureSeeded().finally(render);
}
