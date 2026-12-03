import './styles/tokens.css';
import './styles/base.css';
import { resolveTheme } from '../shared/theme';

// Direct een thema zetten (geen flits), daarna het oordeel van het hoofdproces volgen.
document.documentElement.dataset.theme = resolveTheme('auto');

void window.piPlanner.getAppInfo().then((info) => {
  document.documentElement.dataset.theme = info.theme;
});
