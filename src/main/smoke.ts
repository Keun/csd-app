import { app, type BrowserWindow } from 'electron';
import type { MiroPanel } from './miro';
import { writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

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
        document.querySelector('.icon-button[aria-label="Miro"]')?.click();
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
/** Schermafdruk; mislukt dat (bijv. venster bedekt), dan alleen melden. */
async function capture(wc: Electron.WebContents, path: string): Promise<void> {
  try {
    writeFileSync(path, (await wc.capturePage()).toPNG());
    return;
  } catch {
    // Valt terug op het DevTools-protocol (werkt ook als het venster bedekt is).
  }
  const attached = wc.debugger.isAttached();
  try {
    if (!attached) wc.debugger.attach('1.3');
    const shot = (await wc.debugger.sendCommand('Page.captureScreenshot', { format: 'png' })) as {
      data: string;
    };
    writeFileSync(path, Buffer.from(shot.data, 'base64'));
  } catch (e) {
    process.stderr.write(`SMOKE schermafdruk mislukt: ${(e as Error).message}\n`);
  } finally {
    if (!attached && wc.debugger.isAttached()) wc.debugger.detach();
  }
}

/**
 * Miro: wachten tot het bord geladen is (of faalt), plek controleren en in de
 * echte Miro-pagina proberen weg te navigeren en een extern venster te openen.
 */
async function checkMiro(win: BrowserWindow, getMiro: () => MiroPanel | null, shotPath: string) {
  const deadline = Date.now() + 30_000;
  let miro = getMiro();
  while (miro && miro.getState().state === 'loading' && Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, 250));
    miro = getMiro();
  }
  const wc = miro?.webContents;
  if (!miro || !wc) return { present: false };
  const state = miro.getState();
  const frame: unknown = await win.webContents.executeJavaScript(`(() => {
    const f = document.querySelector('.miro-frame');
    if (!f) return null;
    const r = f.getBoundingClientRect();
    return { x: Math.round(r.left + f.clientLeft), y: Math.round(r.top + f.clientTop), width: f.clientWidth, height: f.clientHeight };
  })()`);
  const result: Record<string, unknown> = {
    present: true,
    state,
    host: new URL(wc.getURL() || 'about:blank').hostname,
    userAgentHasElectron: /Electron/.test(wc.getUserAgent()),
    frame,
    layout: miro.layoutInfo(),
  };
  // Miro verbergen en weer tonen (knop in de bovenbalk), daarna opnieuw meten.
  const click = `document.querySelector('.icon-button[aria-label="Miro"]').click(); true`;
  await win.webContents.executeJavaScript(click);
  await new Promise((r) => setTimeout(r, 600));
  result.layoutHidden = miro.layoutInfo();
  await win.webContents.executeJavaScript(click);
  await new Promise((r) => setTimeout(r, 600));
  result.layoutShownAgain = miro.layoutInfo();
  if (state.state === 'ready') {
    await new Promise((r) => setTimeout(r, 3000));
    await capture(wc, shotPath);
    const before = wc.getURL();
    result.windowOpenBlocked = await wc.executeJavaScript(
      `window.open('https://example.org/', '_blank') === null`,
    );
    await wc.executeJavaScript(`location.href = 'https://example.org/'; true`);
    await new Promise((r) => setTimeout(r, 1500));
    result.navigationBlocked = wc.getURL() === before;
  }
  return result;
}

/** Map voor schermafdrukken: PI_PLANNER_SMOKE_DIR, anders de map van de hoofdafdruk (nooit het project). */
function smokeDir(): string {
  return process.env.PI_PLANNER_SMOKE_DIR ?? dirname(process.env.PI_PLANNER_SMOKE ?? tmpdir());
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * Afsluitvenster: echte toetsaanslagen (sendInputEvent) naar Miro en de
 * kalender, zodat before-input-event meedoet. Alleen met DRY_RUN=1.
 */
async function checkShutdown(win: BrowserWindow, getMiro: () => MiroPanel | null, dir: string) {
  const wc = win.webContents;
  const miroWc = getMiro()?.webContents ?? null;
  const press = async (target: Electron.WebContents, keyCode: string, modifiers: string[] = []) => {
    const mods = modifiers as Electron.KeyboardInputEvent['modifiers'];
    target.sendInputEvent({ type: 'keyDown', keyCode, modifiers: mods });
    target.sendInputEvent({ type: 'keyUp', keyCode, modifiers: mods });
    await sleep(450);
  };
  const dialog = () =>
    wc.executeJavaScript(`(() => {
      const d = document.querySelector('.dialog-backdrop:not(.is-closing) .dialog');
      return d ? { title: d.querySelector('.dialog__title').textContent, focused: document.activeElement?.textContent ?? null,
        buttons: [...d.querySelectorAll('button')].map((b) => b.textContent) } : null;
    })()`) as Promise<unknown>;
  const miroLayout = () => getMiro()?.layoutInfo().visible ?? null;
  const out: Record<string, unknown> = { dryRun: process.env.DRY_RUN === '1' };
  if (process.env.DRY_RUN !== '1') return out;

  // 1. Esc in Miro: geen venster, Miro blijft staan.
  if (miroWc) {
    miroWc.focus();
    await press(miroWc, 'Escape');
    out.escInMiro = { dialog: await dialog(), miroVisible: miroLayout() };
    // 2. Ctrl+Alt+Q met focus in Miro.
    await press(miroWc, 'Q', ['control', 'alt']);
    out.fromMiro = { dialog: await dialog(), miroVisible: miroLayout() };
    await capture(wc, join(dir, 'shutdown-dialog.png'));
    // 3. Esc sluit het venster; Miro komt terug.
    await press(wc, 'Escape');
    await sleep(300);
    out.afterEsc = { dialog: await dialog(), miroVisible: miroLayout() };
  }
  // 4. Ctrl+Alt+Q in de kalender, dan Enter = Zet uit (proefmodus).
  wc.focus();
  await press(wc, 'Q', ['control', 'alt']);
  out.fromCalendar = await dialog();
  await press(wc, 'Return');
  out.afterEnter = await dialog();
  await sleep(2800);
  out.afterDryRun = await dialog();
  return out;
}

export async function runSmokeChecks(
  win: BrowserWindow,
  screenshotPath: string,
  getMiro: () => MiroPanel | null = () => null,
): Promise<void> {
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

  stage('agenda klaar');
  const miro = await checkMiro(win, getMiro, screenshotPath.replace(/\.png$/, '-miro.png'));
  stage('miro klaar');
  const shutdown = await checkShutdown(win, getMiro, smokeDir());
  stage('afsluiten klaar');

  const scenariosJson = process.env.PI_PLANNER_SMOKE_SCENARIOS;
  const scenarios = scenariosJson
    ? await runScenarios(win, JSON.parse(scenariosJson) as Scenario[], smokeDir())
    : undefined;

  const [width, height] = win.getContentSize();
  const image = await win.webContents.capturePage();
  writeFileSync(screenshotPath, image.toPNG());

  process.stdout.write(
    `SMOKE_RESULT ${JSON.stringify({ ...(result as object), calendar, miro, shutdown, scenarios, window: { width, height } })}\n`,
  );
  if (process.env.PI_PLANNER_SMOKE_QUIT === '1') {
    // "Sluit app" via de echte knop; het proces moet met code 0 eindigen.
    await win.webContents.executeJavaScript(
      `document.querySelector('.icon-button[aria-label="Uitzetten"]').click(); true`,
    );
    await sleep(800);
    await win.webContents.executeJavaScript(
      `[...document.querySelectorAll('.dialog button')].find((b) => b.textContent === 'Sluit app').click(); true`,
    );
    await sleep(5000);
    process.stderr.write('SMOKE: app is niet gesloten\n');
    app.exit(3);
    return;
  }
  app.exit(0);
}
