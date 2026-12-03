import './styles/tokens.css';
import './styles/base.css';
import './styles/components.css';
import { resolveTheme } from '../shared/theme';
import type { ConfigState } from '../shared/types';
import { renderConfigError } from './components/config-error';

const root = document.getElementById('app') as HTMLElement;

// Direct een thema zetten (geen flits), daarna het oordeel van het hoofdproces volgen.
document.documentElement.dataset.theme = resolveTheme('auto');

async function applyTheme(): Promise<void> {
  const info = await window.piPlanner.getAppInfo();
  document.documentElement.dataset.theme = info.theme;
}

async function retry(): Promise<void> {
  await window.piPlanner.reloadConfig();
}

function render(state: ConfigState): void {
  void applyTheme();
  if (!state.ok) {
    root.replaceChildren(
      renderConfigError({ path: state.path, errors: state.errors, onRetry: retry }),
    );
    return;
  }
  // De planning en Miro volgen in fase 4 en 5.
  root.replaceChildren();
}

window.piPlanner.onConfigChanged(render);
void window.piPlanner.getConfig().then(render);
