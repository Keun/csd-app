import {
  session as electronSession,
  WebContentsView,
  type BrowserWindow,
  type Session,
  type WebContents,
} from 'electron';
import type { MiroState } from '../shared/types';
import {
  chromeUserAgent,
  hostOf,
  isAllowedNavigation,
  loadErrorMessage,
  popupDecision,
  retryDelayMs,
  sanitizeBounds,
  type Bounds,
} from './miro-policy';

// Het Miro-bord als losse WebContentsView naast de kalender. De renderer
// bepaalt de plek (het Miro-kader in de lay-out) en geeft die door; dit
// paneel legt de view er precies overheen.

export const MIRO_PARTITION = 'persist:miro';
/** Hoekradius van het kader (12 px) min de rand van 1 px eromheen. */
const RADIUS = 11;
/** Rechten die Miro mag gebruiken; de rest (camera, locatie, meldingen) niet. */
const ALLOWED_PERMISSIONS = new Set(['clipboard-read', 'clipboard-sanitized-write', 'fullscreen']);

export interface MiroOptions {
  url: string;
  backgroundColor: string;
  onState(state: MiroState): void;
  /** Toetsen die ook in Miro moeten werken (sneltoetsen van de app). */
  onBeforeInput(event: Electron.Event, input: Electron.Input, source: WebContents): void;
  log(message: string): void;
}

let sessionPrepared = false;

/** Eenmalig: user-agent, rechten en downloads voor de Miro-sessie. */
function prepareSession(log: (message: string) => void): Session {
  const ses = electronSession.fromPartition(MIRO_PARTITION);
  if (sessionPrepared) return ses;
  sessionPrepared = true;
  ses.setUserAgent(chromeUserAgent(ses.getUserAgent()));
  ses.setPermissionRequestHandler((_wc, permission, callback) =>
    callback(ALLOWED_PERMISSIONS.has(permission)),
  );
  ses.setPermissionCheckHandler((_wc, permission) => ALLOWED_PERMISSIONS.has(permission));
  ses.on('will-download', (event) => {
    event.preventDefault();
    log('Download vanuit Miro geblokkeerd (kioskmodus)');
  });
  return ses;
}

export class MiroPanel {
  private readonly win: BrowserWindow;
  private readonly options: MiroOptions;
  private view: WebContentsView | null = null;
  private url: string;
  private state: MiroState = { state: 'loading' };
  private bounds: Bounds | null = null;
  /** De huidige paginalading is mislukt (dan geen "klaar" melden). */
  private failed = false;
  private attempts = 0;
  private retryTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(win: BrowserWindow, options: MiroOptions) {
    this.win = win;
    this.options = options;
    this.url = options.url;
  }

  get webContents(): WebContents | null {
    return this.view?.webContents ?? null;
  }

  getState(): MiroState {
    return this.state;
  }

  /**
   * Momentopname van het bord als JPEG-data-URL, zodat het afsluitvenster de
   * vervaagde achtergrond kan tonen terwijl de echte view even weg is.
   */
  async snapshot(): Promise<string | null> {
    const wc = this.view?.webContents;
    if (!wc || this.state.state !== 'ready' || !this.bounds || !this.view?.getVisible()) {
      return null;
    }
    try {
      const image = await wc.capturePage();
      return image.isEmpty()
        ? null
        : `data:image/jpeg;base64,${image.toJPEG(70).toString('base64')}`;
    } catch {
      return null;
    }
  }

  /** Voor de rookproef: waar de view staat en of hij zichtbaar is. */
  layoutInfo(): { bounds: Bounds | null; visible: boolean } {
    const view = this.view;
    return { bounds: view ? view.getBounds() : null, visible: view?.getVisible() ?? false };
  }

  start(): void {
    if (this.view) return;
    prepareSession(this.options.log);
    const view = new WebContentsView({
      webPreferences: {
        partition: MIRO_PARTITION,
        contextIsolation: true,
        sandbox: true,
        nodeIntegration: false,
        webSecurity: true,
        spellcheck: false,
      },
    });
    this.view = view;
    view.setBorderRadius(RADIUS);
    view.setBackgroundColor(this.options.backgroundColor);
    view.setVisible(false);
    this.win.contentView.addChildView(view);
    this.attach(view.webContents);
    this.load();
  }

  /** Nieuwe bord-URL (na het opnieuw inlezen van de config). */
  setUrl(url: string): void {
    if (url === this.url) return;
    this.url = url;
    this.load();
  }

  /** Plek uit de renderer (CSS-pixels); null = verbergen. */
  setBounds(raw: unknown): void {
    const zoom = this.win.webContents.getZoomFactor();
    const scaled =
      raw && typeof raw === 'object'
        ? Object.fromEntries(
            Object.entries(raw as Record<string, unknown>).map(([k, v]) => [
              k,
              typeof v === 'number' ? v * zoom : v,
            ]),
          )
        : null;
    const [width, height] = this.win.getContentSize();
    this.bounds = sanitizeBounds(scaled, width ?? 0, height ?? 0);
    this.apply();
  }

  /** Opnieuw laden (knop in de bovenbalk, Ctrl+Shift+R of "Opnieuw proberen"). */
  reload(): void {
    this.attempts = 0;
    this.load();
  }

  destroy(): void {
    this.clearRetry();
    const view = this.view;
    this.view = null;
    if (!view) return;
    this.win.contentView.removeChildView(view);
    view.webContents.close();
  }

  // ------------------------------------------------------------------------

  private load(): void {
    const wc = this.view?.webContents;
    if (!wc) return;
    this.clearRetry();
    this.failed = false;
    this.setState({ state: 'loading' });
    wc.loadURL(this.url).catch(() => {
      // Fouten komen ook binnen via did-fail-load; daar wordt het afgehandeld.
    });
  }

  /** Alleen tonen als er een plek is en de pagina geladen is. */
  private apply(): void {
    const view = this.view;
    if (!view) return;
    const show = this.bounds !== null && this.state.state === 'ready';
    if (this.bounds) view.setBounds(this.bounds);
    view.setVisible(show);
  }

  private setState(state: MiroState): void {
    this.state = state;
    this.apply();
    this.options.onState(state);
  }

  private clearRetry(): void {
    if (this.retryTimer) clearTimeout(this.retryTimer);
    this.retryTimer = null;
  }

  /** Fout tonen en het later vanzelf opnieuw proberen (bijv. netwerk nog niet klaar na opstarten). */
  private fail(message: string): void {
    this.failed = true;
    this.attempts++;
    const delay = retryDelayMs(this.attempts);
    this.clearRetry();
    this.retryTimer = setTimeout(() => this.load(), delay);
    this.options.log(`Miro laden mislukt: ${message} Nieuwe poging over ${delay / 1000} s.`);
    this.setState({ state: 'error', message, retryInSeconds: delay / 1000 });
  }

  private attach(wc: WebContents): void {
    wc.on('before-input-event', (event, input) => this.options.onBeforeInput(event, input, wc));

    wc.on('did-start-navigation', (details) => {
      if (details.isMainFrame && !details.isSameDocument) this.failed = false;
    });
    wc.on('did-fail-load', (_e, code, _description, _url, isMainFrame) => {
      // -3 = afgebroken (bijv. doorgestuurd); geen echte fout.
      if (!isMainFrame || code === -3) return;
      this.fail(loadErrorMessage(code));
    });
    wc.on('did-finish-load', () => {
      if (this.failed || this.state.state === 'ready') return;
      this.attempts = 0;
      this.setState({ state: 'ready' });
    });
    wc.on('render-process-gone', (_e, details) => {
      if (details.reason === 'clean-exit') return;
      this.fail('Miro is vastgelopen.');
    });

    this.guard(wc, true);
  }

  /** Navigatie- en pop-upbeleid, voor het paneel en voor inlogvensters. */
  private guard(wc: WebContents, isPanel: boolean): void {
    const block = (event: Electron.Event, url: string) => {
      if (isAllowedNavigation(url)) return;
      event.preventDefault();
      this.options.log(`Navigatie naar ${hostOf(url)} geblokkeerd`);
    };
    wc.on('will-navigate', (event) => block(event, event.url));
    wc.on('will-redirect', (event) => {
      if (event.isMainFrame) block(event, event.url);
    });

    wc.setWindowOpenHandler(({ url }) => {
      const decision = popupDecision(url);
      if (decision === 'open-in-panel') {
        if (isPanel) void wc.loadURL(url).catch(() => undefined);
        else void this.view?.webContents.loadURL(url).catch(() => undefined);
        return { action: 'deny' };
      }
      if (decision === 'deny') {
        this.options.log(`Externe link naar ${hostOf(url)} geblokkeerd`);
        return { action: 'deny' };
      }
      return {
        action: 'allow',
        overrideBrowserWindowOptions: {
          parent: this.win,
          modal: true,
          width: 520,
          height: 720,
          autoHideMenuBar: true,
          title: 'Inloggen',
          backgroundColor: this.options.backgroundColor,
          webPreferences: {
            partition: MIRO_PARTITION,
            contextIsolation: true,
            sandbox: true,
            nodeIntegration: false,
          },
        },
      };
    });

    wc.on('did-create-window', (child) => {
      this.guard(child.webContents, false);
      // Esc sluit het inlogvenster (in de kiosk is er anders geen uitweg).
      child.webContents.on('before-input-event', (event, input) => {
        if (input.type === 'keyDown' && input.key === 'Escape') {
          event.preventDefault();
          child.close();
        }
      });
    });
  }
}
