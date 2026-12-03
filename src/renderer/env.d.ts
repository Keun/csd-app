import type { PiPlannerApi } from '../shared/ipc';

declare global {
  interface Window {
    piPlanner: PiPlannerApi;
  }
}

export {};
