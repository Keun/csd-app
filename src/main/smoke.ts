import { app, type BrowserWindow } from 'electron';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';

/** Wacht op eindige animaties (spinners en pulsen lopen oneindig door). */
const FINITE_ANIMATIONS_DONE = `Promise.all(document.getAnimations()
  .filter((a) => a.effect && a.effect.getComputedTiming().iterations !== Infinity)
  .map((a) => a.finished.catch(() => null))).then(() => true)`;

interface Scenario {
  name: string;
  width: number;
  height: number;
  view: 'year' | 'month' | 'upcoming';
  miro: boolean;
  theme?: 'light' | 'dark';
  /** Optioneel: na het tekenen op deze dag klikken (detail-sheet). */
  clickDay?: string;
}

/**
 * Visuele scenario's (PI_PLANNER_SMOKE_SCENARIOS = JSON-lijst, schermafdrukken
 * in PI_PLANNER_SMOKE_DIR). Viewportgrootte via CDP-emulatie, zodat ook 1920 × 1080
 * te testen is op een kleiner scherm. Meet of er iets overloopt.
 */
async function runScenarios(win: BrowserWindow, scenarios: Scenario[], dir: string) {
  const wc = win.webContents;
  wc.debugger.attach('1.3');
  const results: unknown[] = [];
  for (const sc of scenarios) {
    await wc.debugger.sendCommand('Emulation.setDeviceMetricsOverride', {
      width: sc.width,
      height: sc.height,
      deviceScaleFactor: 1,
      mobile: false,
    });
    const measured: unknown = await wc.executeJavaScript(`(async () => {
      const sc = ${JSON.stringify(sc)};
      const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
      document.querySelector('.sheet-backdrop')?.remove();
      document.querySelector('.segmented__item[data-view="' + sc.view + '"]')?.click();
      const app = document.querySelector('.app');
      if (app && (app.dataset.miro === 'visible') !== sc.miro) {
        window.dispatchEvent(new KeyboardEvent('keydown', { key: 'm', ctrlKey: true }));
      }
      if (sc.theme) document.documentElement.dataset.theme = sc.theme;
      await sleep(450);
      if (sc.clickDay) {
        const label = sc.clickDay;
        const btn = [...document.querySelectorAll('.day')].find((b) => (b.getAttribute('aria-label') || '').startsWith(label));
        btn?.click();
        await sleep(350);
      }
      await ${FINITE_ANIMATIONS_DONE};
      const over = (el) => el && (el.scrollHeight > el.clientHeight + 1 || el.scrollWidth > el.clientWidth + 1);
      const cards = [...document.querySelectorAll('.month-card')];
      const view = document.querySelector('.planner__view');
      const planner = document.querySelector('.planner');
      return {
        name: sc.name,
        viewport: innerWidth + 'x' + innerHeight,
        plannerWidth: planner ? Math.round(planner.getBoundingClientRect().width) : null,
        pageOverflow: document.documentElement.scrollHeight > innerHeight || document.documentElement.scrollWidth > innerWidth,
        viewOverflow: sc.view === 'upcoming' ? null : over(view?.firstElementChild),
        cardsOverflowing: cards.filter(over).length,
        cardSize: cards[0] ? Math.round(cards[0].clientWidth) + 'x' + Math.round(cards[0].clientHeight) : null,
        dayCircle: (() => { const d = document.querySelector('.day__number'); return d ? Math.round(d.getBoundingClientRect().width) : null; })(),
        todayMarked: document.querySelectorAll('.day--today, .month-cell--today').length,
        sheetOpen: Boolean(document.querySelector('.sheet')),
      };
    })()`);
    const shot = (await wc.debugger.sendCommand('Page.captureScreenshot', { format: 'png' })) as {
      data: string;
    };
    writeFileSync(join(dir, `${sc.name}.png`), Buffer.from(shot.data, 'base64'));
    results.push(measured);
  }
  wc.debugger.detach();
  return results;
}

/**
 * Rookproef voor `npm run smoke`: controleert in de echte renderer dat er geen
 * Node-toegang is en dat de CSP actief is, maakt een schermafdruk en sluit af.
 * Alleen actief met de omgevingsvariabele PI_PLANNER_SMOKE (= pad voor de PNG).
 */
export async function runSmokeChecks(win: BrowserWindow, screenshotPath: string): Promise<void> {
  const wc = win.webContents;
  wc.on('render-process-gone', (_e, d) =>
    process.stderr.write(`SMOKE renderer weg: ${d.reason}\n`),
  );
  wc.on('did-start-navigation', (d) => process.stderr.write(`SMOKE navigatie: ${d.url}\n`));
  wc.on('console-message', (e) => {
    if (e.level === 'error' || e.level === 'warning') {
      process.stderr.write(`SMOKE console ${e.level}: ${e.message}\n`);
    }
  });
  const stage = (name: string) => process.stderr.write(`SMOKE stap: ${name}\n`);
  await new Promise<void>((resolve) => win.webContents.once('did-finish-load', () => resolve()));
  stage('geladen');
  await new Promise((resolve) => setTimeout(resolve, 500));
  // Wachten tot in-animaties klaar zijn, anders is de schermafdruk half doorzichtig.
  await win.webContents.executeJavaScript(FINITE_ANIMATIONS_DONE);

  stage('animaties klaar');
  const result: unknown = await win.webContents.executeJavaScript(`(() => {
    let evalBlocked = false;
    try { new Function('return 1')(); } catch { evalBlocked = true; }
    const meta = document.querySelector('meta[http-equiv="Content-Security-Policy"]');
    return {
      typeofRequire: typeof window.require,
      typeofProcess: typeof window.process,
      typeofModule: typeof window.module,
      typeofBuffer: typeof window.Buffer,
      preloadApi: typeof window.piPlanner === 'object' ? Object.keys(window.piPlanner) : null,
      csp: meta ? meta.getAttribute('content') : null,
      evalBlocked,
      theme: document.documentElement.dataset.theme,
      bodyBackground: getComputedStyle(document.body).backgroundColor,
      visibleText: document.body.innerText.trim().slice(0, 2000),
    };
  })()`);

  stage('beveiligingscontrole klaar');
  // Wachten tot de eerste synchronisatie klaar is (max. 25 s).
  const calendar: unknown = await win.webContents.executeJavaScript(`(async () => {
    const api = window.piPlanner;
    const deadline = Date.now() + 25000;
    let status = await api.getSyncStatus();
    while (status && status.state === 'syncing' && Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, 250));
      status = await api.getSyncStatus();
    }
    const year = new Date().getFullYear();
    const events = status ? await api.getEvents(year) : [];
    return {
      status,
      year,
      eventCount: events.length,
      allDayCount: events.filter((e) => e.allDay).length,
      calendars: [...new Set(events.map((e) => e.calendarIndex))],
    };
  })()`);

  const scenariosJson = process.env.PI_PLANNER_SMOKE_SCENARIOS;
  const scenarios = scenariosJson
    ? await runScenarios(
        win,
        JSON.parse(scenariosJson) as Scenario[],
        process.env.PI_PLANNER_SMOKE_DIR ?? '.',
      )
    : undefined;

  const [width, height] = win.getContentSize();
  const image = await win.webContents.capturePage();
  writeFileSync(screenshotPath, image.toPNG());

  process.stdout.write(
    `SMOKE_RESULT ${JSON.stringify({ ...(result as object), calendar, scenarios, window: { width, height } })}\n`,
  );
  app.exit(0);
}
