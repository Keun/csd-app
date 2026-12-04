import type { BrowserWindow } from 'electron';

// Bewaakt de kalenderweergave: fouten uit de weergave komen in het logboek,
// en blijft het scherm leeg (bijv. na een vastgelopen hulpproces op een
// trage Pi), dan wordt de weergave opnieuw geladen.

/** Zo lang na het laden moet de kalender zichtbaar zijn (een Pi 3 is traag). */
export const RENDER_CHECK_MS = 30_000;
/** Zo lang mag het laden van de pagina duren. */
export const LOAD_TIMEOUT_MS = 60_000;
/** Zo vaak opnieuw laden bij een leeg scherm; daarna alleen nog loggen. */
export const MAX_BLANK_RELOADS = 3;

/** Links vervangen door <link> (iCal-links zijn geheim). */
export function maskUrls(text: string): string {
  return text.replace(/(https?|webcal|file):\/\/[^\s"')]*/gi, '<link>');
}

/** Script dat in de weergave controleert of de kalender getekend is. */
export const RENDERED_CHECK = `(() => {
  const root = document.getElementById('app');
  return Boolean(root && root.childElementCount > 0);
})()`;

/**
 * Bij een leeg scherm: hoe ver kwam de weergave? (document geladen, preload
 * actief, welke bestanden geladen, hoe lang de pagina al open is).
 */
export const BLANK_DIAGNOSIS = `(() => {
  const files = performance.getEntriesByType('resource').map((e) =>
    e.name.split('/').pop() + ' ' + Math.round(e.duration) + 'ms');
  return [
    'document ' + document.readyState,
    'preload ' + (typeof window.piPlanner),
    'scripts ' + document.scripts.length,
    'bestanden [' + files.join(', ') + ']',
    'open ' + Math.round(performance.now() / 1000) + 's',
  ].join('; ');
})()`;

export function watchRenderer(win: BrowserWindow, log: (line: string) => void): void {
  const wc = win.webContents;
  let blankReloads = 0;
  let timer: NodeJS.Timeout | undefined;

  wc.on('console-message', (event) => {
    if (event.level !== 'error' && event.level !== 'warning') return;
    log(`Weergave (${event.level}): ${maskUrls(event.message)}`);
  });

  const reloadBlank = (reason: string): void => {
    if (blankReloads >= MAX_BLANK_RELOADS) {
      log(`${reason}; niet meer opnieuw laden, zie de meldingen hierboven`);
      return;
    }
    blankReloads++;
    log(`${reason}; opnieuw laden (${blankReloads})`);
    // Reageert de weergave niet, dan na 5 s toch opnieuw laden.
    const noAnswer = new Promise<never>((_resolve, reject) =>
      setTimeout(() => reject(new Error('geen antwoord')), 5000),
    );
    Promise.race([wc.executeJavaScript(BLANK_DIAGNOSIS), noAnswer])
      .then((detail: unknown) => log(`Toestand weergave: ${maskUrls(String(detail))}`))
      .catch(() => log('Toestand weergave: onbekend (weergave reageert niet)'))
      .finally(() => {
        if (!win.isDestroyed()) wc.reload();
      });
  };

  // Blijft het laden hangen (bijv. omdat een hulpproces steeds stopt)?
  wc.on('did-start-loading', () => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      if (!win.isDestroyed())
        reloadBlank(`Kalender na ${LOAD_TIMEOUT_MS / 1000} s nog niet geladen`);
    }, LOAD_TIMEOUT_MS);
  });

  wc.on('did-fail-load', (_e, code, description, _url, isMainFrame) => {
    if (isMainFrame) log(`Kalenderweergave niet geladen: ${description} (${code})`);
  });

  wc.on('did-finish-load', () => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      if (win.isDestroyed()) return;
      wc.executeJavaScript(RENDERED_CHECK)
        .then((rendered: unknown) => {
          if (rendered === true) {
            if (blankReloads > 0) log('Kalender staat weer op het scherm');
            blankReloads = 0;
            return;
          }
          reloadBlank(`Kalender na ${RENDER_CHECK_MS / 1000} s nog leeg`);
        })
        .catch((error: unknown) => {
          log(
            `Kalender controleren mislukt: ${error instanceof Error ? error.message : String(error)}`,
          );
        });
    }, RENDER_CHECK_MS);
  });

  win.on('closed', () => clearTimeout(timer));
}
