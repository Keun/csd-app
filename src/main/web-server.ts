import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { extname, join, normalize, sep } from 'node:path';
import type { IpcEventChannel } from '../shared/ipc';
import type { AppInfo, CalendarEvent, ConfigState, PowerResult, SyncStatus } from '../shared/types';

// Browsermodus: de kalender draait in een gewone browser (Firefox) op
// http://localhost:<poort>. Deze server levert de gebouwde pagina en een
// kleine API met dezelfde acties als de Electron-preload.
//
// Beveiliging: alleen op 127.0.0.1; de Host-header moet localhost zijn (geen
// DNS-rebinding); acties (POST) vereisen de header X-Pi-Planner, die andere
// websites niet zonder toestemming (CORS) kunnen meesturen.

export const API_HEADER = 'x-pi-planner';

export interface WebHandlers {
  appInfo(): AppInfo;
  getConfig(): ConfigState;
  reloadConfig(): ConfigState;
  getEvents(year: number): CalendarEvent[];
  getStatus(): SyncStatus | null;
  refresh(): Promise<void>;
  shutdown(): Promise<PowerResult>;
  /** "Sluit app": na het antwoord stoppen (start-web.sh sluit dan Firefox). */
  quit(): void;
}

export interface WebServerOptions {
  staticDir: string;
  handlers: WebHandlers;
  log: (line: string) => void;
}

export interface WebServer {
  server: Server;
  /** Stuurt een gebeurtenis naar alle open pagina's (Server-Sent Events). */
  broadcast(channel: IpcEventChannel, value: unknown): void;
  close(): void;
}

const CONTENT_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.woff2': 'font/woff2',
  '.json': 'application/json; charset=utf-8',
  '.ico': 'image/x-icon',
};

export function isYear(v: unknown): v is number {
  return typeof v === 'number' && Number.isInteger(v) && v >= 1970 && v <= 2200;
}

/** Host-header toegestaan? Alleen localhost/127.0.0.1 op onze poort. */
export function isAllowedHost(host: string | undefined, port: number): boolean {
  return host === `localhost:${port}` || host === `127.0.0.1:${port}`;
}

/** Bestandspad binnen staticDir voor een URL-pad, of null (buiten de map). */
export function staticPath(staticDir: string, urlPath: string): string | null {
  let decoded: string;
  try {
    decoded = decodeURIComponent(urlPath);
  } catch {
    return null;
  }
  if (decoded.includes('\0')) return null;
  const relative = decoded === '/' ? 'index.html' : decoded.replace(/^\/+/, '');
  const full = normalize(join(staticDir, relative));
  const root = normalize(staticDir.endsWith(sep) ? staticDir : staticDir + sep);
  return full.startsWith(root) ? full : null;
}

function sendJson(res: ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(JSON.stringify(body ?? null));
}

export function createWebServer(options: WebServerOptions): WebServer {
  const { handlers, log } = options;
  const clients = new Set<ServerResponse>();

  const port = (): number => {
    const address = server.address();
    return typeof address === 'object' && address ? address.port : 0;
  };

  async function serveStatic(req: IncomingMessage, res: ServerResponse, path: string) {
    const file = staticPath(options.staticDir, path);
    if (!file) return sendJson(res, 404, { error: 'Niet gevonden' });
    try {
      const info = await stat(file);
      if (!info.isFile()) return sendJson(res, 404, { error: 'Niet gevonden' });
      const body = await readFile(file);
      res.writeHead(200, {
        'Content-Type': CONTENT_TYPES[extname(file)] ?? 'application/octet-stream',
        'Cache-Control': extname(file) === '.html' ? 'no-store' : 'max-age=31536000, immutable',
      });
      res.end(req.method === 'HEAD' ? undefined : body);
    } catch {
      sendJson(res, 404, { error: 'Niet gevonden' });
    }
  }

  function openStream(req: IncomingMessage, res: ServerResponse): void {
    res.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-store',
      Connection: 'keep-alive',
    });
    res.write(': verbonden\n\n');
    clients.add(res);
    req.on('close', () => clients.delete(res));
  }

  async function handleApi(req: IncomingMessage, res: ServerResponse, url: URL): Promise<void> {
    const route = `${req.method} ${url.pathname}`;
    if (req.method === 'POST') {
      // Acties alleen vanaf onze eigen pagina.
      const origin = req.headers.origin;
      const ownOrigin =
        origin === undefined ||
        origin === `http://localhost:${port()}` ||
        origin === `http://127.0.0.1:${port()}`;
      if (req.headers[API_HEADER] !== '1' || !ownOrigin) {
        return sendJson(res, 403, { error: 'Niet toegestaan' });
      }
    }
    switch (route) {
      case 'GET /api/info':
        return sendJson(res, 200, handlers.appInfo());
      case 'GET /api/config':
        log('Weergave gestart: instellingen opgevraagd');
        return sendJson(res, 200, handlers.getConfig());
      case 'POST /api/config/reload':
        return sendJson(res, 200, handlers.reloadConfig());
      case 'GET /api/events': {
        const year = Number(url.searchParams.get('year'));
        if (!isYear(year)) return sendJson(res, 400, { error: 'Ongeldig jaar' });
        return sendJson(res, 200, handlers.getEvents(year));
      }
      case 'GET /api/status':
        return sendJson(res, 200, handlers.getStatus());
      case 'GET /api/stream':
        return openStream(req, res);
      case 'POST /api/refresh':
        await handlers.refresh();
        return sendJson(res, 200, null);
      case 'POST /api/shutdown':
        return sendJson(res, 200, await handlers.shutdown());
      case 'POST /api/quit':
        sendJson(res, 200, null);
        res.on('finish', () => handlers.quit());
        return;
      default:
        return sendJson(res, 404, { error: 'Onbekende actie' });
    }
  }

  const server = createServer((req, res) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    if (!isAllowedHost(req.headers.host, port())) {
      sendJson(res, 403, { error: 'Niet toegestaan' });
      return;
    }
    const url = new URL(req.url ?? '/', `http://localhost:${port()}`);
    const work = url.pathname.startsWith('/api/')
      ? handleApi(req, res, url)
      : req.method === 'GET' || req.method === 'HEAD'
        ? serveStatic(req, res, url.pathname)
        : Promise.resolve(sendJson(res, 405, { error: 'Niet toegestaan' }));
    work.catch((error: unknown) => {
      log(`Fout bij ${req.method} ${url.pathname}: ${String(error)}`);
      if (!res.headersSent) sendJson(res, 500, { error: 'Interne fout' });
      else res.end();
    });
  });

  // Houdt de verbinding open (sommige proxies/browsers sluiten stille streams).
  const heartbeat = setInterval(() => {
    for (const client of clients) client.write(': ping\n\n');
  }, 25_000);
  heartbeat.unref();

  return {
    server,
    broadcast(channel, value) {
      const message = `event: ${channel}\ndata: ${JSON.stringify(value ?? null)}\n\n`;
      for (const client of clients) client.write(message);
    },
    close() {
      clearInterval(heartbeat);
      for (const client of clients) client.end();
      clients.clear();
      server.close();
    },
  };
}
