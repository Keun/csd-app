import type { PiPlannerApi } from '../shared/ipc';
import { createWebApi } from './web-api';

// Geen Electron-preload (browsermodus)? Dan dezelfde API via de lokale server.
// Moet als eerste geladen worden: andere modules gebruiken window.piPlanner.
const preloaded = (window as { piPlanner?: PiPlannerApi }).piPlanner;
if (!preloaded) {
  window.piPlanner = createWebApi();
}
