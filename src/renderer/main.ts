import './web-bootstrap';
import './styles/tokens.css';
import './styles/base.css';
import './styles/components.css';
import { resolveTheme } from '../shared/theme';
import type { ConfigState } from '../shared/types';
import { mountApp } from './app';
import { renderConfigError } from './components/config-error';
import { openShutdownDialog } from './components/shutdown-dialog';

const root = document.getElementById('app') as HTMLElement;

// Direct een thema zetten (geen flits); de app volgt daarna de config.
document.documentElement.dataset.theme = resolveTheme('auto');

let unmount: (() => void) | null = null;

async function retry(): Promise<void> {
  await window.piPlanner.reloadConfig();
}

function render(state: ConfigState): void {
  unmount?.();
  unmount = null;
  if (!state.ok) {
    document.documentElement.dataset.theme = resolveTheme('auto');
    root.replaceChildren(
      renderConfigError({ path: state.path, errors: state.errors, onRetry: retry }),
    );
    return;
  }
  unmount = mountApp(root, state.config);
}

// Het afsluitvenster werkt altijd, ook op het foutscherm van de config.
window.piPlanner.onShortcut((shortcut) => {
  if (shortcut === 'shutdown-dialog') void openShutdownDialog();
});
window.piPlanner.onConfigChanged(render);
void window.piPlanner.getConfig().then(render);
