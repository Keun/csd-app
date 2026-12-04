import { defineConfig, type Plugin } from 'vite';
import { resolve } from 'node:path';

// Strikte CSP voor de gebouwde renderer. In ontwikkelmodus heeft Vite inline
// styles (CSS-injectie) en een websocket (HMR) nodig.
const CSP_PROD = [
  "default-src 'none'",
  "script-src 'self'",
  "style-src 'self'",
  "font-src 'self'",
  "img-src 'self' data:",
  // 'self': in de browsermodus praat de pagina met de lokale server.
  "connect-src 'self'",
  "base-uri 'none'",
  "form-action 'none'",
  "frame-src 'none'",
  "object-src 'none'",
].join('; ');

const CSP_DEV = [
  "default-src 'none'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "font-src 'self'",
  "img-src 'self' data:",
  "connect-src 'self' ws://localhost:*",
  "base-uri 'none'",
  "form-action 'none'",
  "frame-src 'none'",
  "object-src 'none'",
].join('; ');

function cspPlugin(): Plugin {
  let isDev = false;
  return {
    name: 'pi-planner-csp',
    configResolved(config) {
      isDev = config.command === 'serve';
    },
    transformIndexHtml(html) {
      const csp = isDev ? CSP_DEV : CSP_PROD;
      return html.replace(
        '<!-- CSP -->',
        `<meta http-equiv="Content-Security-Policy" content="${csp}" />`,
      );
    },
  };
}

export default defineConfig({
  root: resolve(__dirname, 'src/renderer'),
  base: './',
  plugins: [cspPlugin()],
  server: { port: 5173, strictPort: true },
  build: {
    outDir: resolve(__dirname, 'dist/renderer'),
    emptyOutDir: true,
    // Electron (Chromium) én Firefox (browsermodus op de Pi).
    target: ['chrome140', 'firefox128'],
  },
});
