// Regels voor het Miro-paneel: waarheen het mag navigeren, welke pop-ups mogen
// (alleen inloggen) en de rechthoek die de renderer doorgeeft. Los van Electron,
// zodat het getest kan worden.

/** Inlogpagina's die Miro gebruikt (Google, Microsoft, Apple). */
const LOGIN_HOSTS = [
  'accounts.google.com',
  'accounts.youtube.com',
  'login.microsoftonline.com',
  'login.live.com',
  'account.live.com',
  'appleid.apple.com',
  'idmsa.apple.com',
];
/** Domeinen waarvan alle subdomeinen bij het inloggen horen. */
const LOGIN_DOMAINS = ['google.com', 'microsoftonline.com'];

function parse(url: string): URL | null {
  try {
    return new URL(url);
  } catch {
    return null;
  }
}

const isUnder = (host: string, domain: string) => host === domain || host.endsWith(`.${domain}`);

/** https://miro.com/… of een subdomein daarvan. */
export function isMiroUrl(url: string): boolean {
  const u = parse(url);
  return u !== null && u.protocol === 'https:' && isUnder(u.hostname, 'miro.com');
}

export function isLoginUrl(url: string): boolean {
  const u = parse(url);
  if (!u || u.protocol !== 'https:') return false;
  return LOGIN_HOSTS.includes(u.hostname) || LOGIN_DOMAINS.some((d) => isUnder(u.hostname, d));
}

/** Mag het Miro-paneel (of een inlogvenster) naar deze pagina? */
export function isAllowedNavigation(url: string): boolean {
  return url === 'about:blank' || isMiroUrl(url) || isLoginUrl(url);
}

export type PopupDecision = 'login-window' | 'open-in-panel' | 'deny';

/**
 * Wat te doen als Miro een nieuw venster wil openen:
 * - inloggen (Google/Microsoft/Apple, of Miro's eigen inlogstappen): klein venster;
 * - een andere Miro-pagina (bijv. een ander bord): in het paneel zelf;
 * - al het andere (externe links): blokkeren, zodat je niet uit de kiosk komt.
 */
export function popupDecision(url: string): PopupDecision {
  if (isLoginUrl(url)) return 'login-window';
  if (isMiroUrl(url)) {
    const path = parse(url)?.pathname ?? '';
    return /\/(login|signup|sso|oauth|social|auth)(\/|$)/i.test(path)
      ? 'login-window'
      : 'open-in-panel';
  }
  return 'deny';
}

/** Alleen de host, voor in het logboek (geen volledige links loggen). */
export function hostOf(url: string): string {
  return parse(url)?.hostname || 'onbekend';
}

/**
 * User-agent van gewone desktop-Chrome: zonder "Electron/…" en de app-naam,
 * anders weigeren Miro of de Google-login soms de browser.
 */
export function chromeUserAgent(userAgent: string): string {
  return userAgent
    .replace(/\s(Electron|pi-planner)\/\S+/gi, '')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

export interface Bounds {
  x: number;
  y: number;
  width: number;
  height: number;
}

/**
 * Controleert de rechthoek uit de renderer en houdt hem binnen het venster.
 * Geeft null bij onzin of als er niets van overblijft.
 */
export function sanitizeBounds(raw: unknown, maxWidth: number, maxHeight: number): Bounds | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const r = raw as Record<string, unknown>;
  const nums = [r.x, r.y, r.width, r.height];
  if (!nums.every((n): n is number => typeof n === 'number' && Number.isFinite(n))) return null;
  const [x0, y0, w0, h0] = nums as [number, number, number, number];
  const x = Math.max(0, Math.round(x0));
  const y = Math.max(0, Math.round(y0));
  const right = Math.min(maxWidth, Math.round(x0 + w0));
  const bottom = Math.min(maxHeight, Math.round(y0 + h0));
  const width = right - x;
  const height = bottom - y;
  return width >= 1 && height >= 1 ? { x, y, width, height } : null;
}

/** Korte Nederlandse uitleg bij een laadfout van Chromium. */
export function loadErrorMessage(code: number): string {
  switch (code) {
    case -106:
      return 'Geen internetverbinding.';
    case -105:
    case -137:
      return 'Miro is niet bereikbaar (naam niet gevonden). Controleer de internetverbinding.';
    case -7:
    case -118:
      return 'Miro reageert niet (time-out).';
    case -100:
    case -101:
    case -102:
    case -104:
    case -109:
    case -130:
    case -21:
    case -15:
      return 'Geen verbinding met Miro. Controleer het netwerk.';
    default:
      return code <= -200 && code > -300
        ? 'Er is een probleem met het beveiligingscertificaat.'
        : `Laden mislukt (foutcode ${code}).`;
  }
}

/** Wachttijd voor een nieuwe poging na de n-de mislukte poging (vanaf 1). */
export function retryDelayMs(attempt: number): number {
  return [15_000, 30_000, 60_000][attempt - 1] ?? 60_000;
}
