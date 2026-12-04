import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { AddressInfo } from 'node:net';
import {
  createWebServer,
  isAllowedHost,
  staticPath,
  type WebHandlers,
  type WebServer,
} from '../src/main/web-server';

describe('isAllowedHost', () => {
  it('alleen localhost op de eigen poort', () => {
    expect(isAllowedHost('localhost:8765', 8765)).toBe(true);
    expect(isAllowedHost('127.0.0.1:8765', 8765)).toBe(true);
    expect(isAllowedHost('evil.example:8765', 8765)).toBe(false);
    expect(isAllowedHost('localhost:80', 8765)).toBe(false);
    expect(isAllowedHost(undefined, 8765)).toBe(false);
  });
});

describe('staticPath', () => {
  it('blijft binnen de map', () => {
    expect(staticPath('/app/dist', '/')).toBe(join('/app/dist', 'index.html'));
    expect(staticPath('/app/dist', '/assets/a.js')).toBe(join('/app/dist', 'assets/a.js'));
    expect(staticPath('/app/dist', '/../package.json')).toBeNull();
    expect(staticPath('/app/dist', '/..%2f..%2fetc/passwd')).toBeNull();
    expect(staticPath('/app/dist', '/%E0%A4%A')).toBeNull();
  });
});

describe('createWebServer', () => {
  let web: WebServer | null = null;
  afterEach(() => {
    web?.close();
    web = null;
  });

  async function start(overrides: Partial<WebHandlers> = {}) {
    const dir = mkdtempSync(join(tmpdir(), 'pi-web-'));
    writeFileSync(join(dir, 'index.html'), '<!doctype html><p>hoi</p>');
    const calls: string[] = [];
    const handlers: WebHandlers = {
      appInfo: () => ({ isDev: false, theme: 'light' }),
      getConfig: () => ({ ok: false, path: 'x', errors: [] }),
      reloadConfig: () => ({ ok: false, path: 'x', errors: [] }),
      getEvents: () => [],
      getStatus: () => null,
      refresh: async () => {
        calls.push('refresh');
      },
      shutdown: async () => {
        calls.push('shutdown');
        return { ok: true, dryRun: true };
      },
      quit: () => calls.push('quit'),
      ...overrides,
    };
    web = createWebServer({ staticDir: dir, handlers, log: () => undefined });
    const server = web.server;
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const port = (server.address() as AddressInfo).port;
    return { base: `http://localhost:${port}`, calls };
  }

  it('levert de pagina en de API', async () => {
    const { base } = await start();
    const page = await fetch(`${base}/`);
    expect(page.status).toBe(200);
    expect(page.headers.get('content-type')).toContain('text/html');
    const info = (await (await fetch(`${base}/api/info`)).json()) as { theme: string };
    expect(info.theme).toBe('light');
    expect((await fetch(`${base}/api/events?year=12`)).status).toBe(400);
  });

  it('acties alleen met de eigen header en zonder vreemde origin', async () => {
    const { base, calls } = await start();
    expect((await fetch(`${base}/api/shutdown`, { method: 'POST' })).status).toBe(403);
    const foreign = await fetch(`${base}/api/shutdown`, {
      method: 'POST',
      headers: { 'X-Pi-Planner': '1', Origin: 'http://evil.example' },
    });
    expect(foreign.status).toBe(403);
    expect(calls).toEqual([]);
    const ok = await fetch(`${base}/api/shutdown`, {
      method: 'POST',
      headers: { 'X-Pi-Planner': '1', Origin: base },
    });
    expect(ok.status).toBe(200);
    expect(calls).toEqual(['shutdown']);
  });

  it('stuurt meldingen via de stream', async () => {
    const { base } = await start();
    const controller = new AbortController();
    const response = await fetch(`${base}/api/stream`, { signal: controller.signal });
    if (!response.body || !web) throw new Error('geen stream');
    const reader = response.body.getReader();
    await reader.read(); // ": verbonden"
    web.broadcast('calendar:events-updated', 7);
    const chunk = new TextDecoder().decode((await reader.read()).value);
    expect(chunk).toBe('event: calendar:events-updated\ndata: 7\n\n');
    controller.abort();
  });
});
