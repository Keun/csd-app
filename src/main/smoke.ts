import { app, type BrowserWindow } from 'electron';
import { writeFileSync } from 'node:fs';

/**
 * Rookproef voor `npm run smoke`: controleert in de echte renderer dat er geen
 * Node-toegang is en dat de CSP actief is, maakt een schermafdruk en sluit af.
 * Alleen actief met de omgevingsvariabele PI_PLANNER_SMOKE (= pad voor de PNG).
 */
export async function runSmokeChecks(win: BrowserWindow, screenshotPath: string): Promise<void> {
  await new Promise<void>((resolve) => win.webContents.once('did-finish-load', () => resolve()));
  await new Promise((resolve) => setTimeout(resolve, 500));
  // Wachten tot in-animaties klaar zijn, anders is de schermafdruk half doorzichtig.
  await win.webContents.executeJavaScript(
    'Promise.all(document.getAnimations().map((a) => a.finished)).then(() => true)',
  );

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

  const [width, height] = win.getContentSize();
  const image = await win.webContents.capturePage();
  writeFileSync(screenshotPath, image.toPNG());

  process.stdout.write(
    `SMOKE_RESULT ${JSON.stringify({ ...(result as object), window: { width, height } })}\n`,
  );
  app.exit(0);
}
