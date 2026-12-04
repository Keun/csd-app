import { appendFileSync, mkdirSync, renameSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

// Logboek in ~/.local/state/pi-planner/app.log (SPEC), zodat je via SSH kunt
// zien wat er misging. Bij 5 MB wordt het oude bestand app.log.1. Nooit links
// of andere geheimen loggen: dat is de verantwoordelijkheid van de aanroeper.

export const MAX_LOG_BYTES = 5 * 1024 * 1024;

export interface Logger {
  (message: string): void;
  /** Pad van het logbestand, of null als er alleen naar de console wordt gelogd. */
  file: string | null;
}

/** Map voor het logboek: PI_PLANNER_LOG_DIR, anders $XDG_STATE_HOME of ~/.local/state. */
export function logDirectory(env: NodeJS.ProcessEnv, home = homedir()): string {
  if (env.PI_PLANNER_LOG_DIR) return env.PI_PLANNER_LOG_DIR;
  const state = env.XDG_STATE_HOME || join(home, '.local', 'state');
  return join(state, 'pi-planner');
}

export function formatLine(message: string, now = new Date()): string {
  // Eén regel per melding, ook als de tekst regeleinden bevat.
  return `${now.toISOString()} ${message.replace(/\r?\n/g, ' ⏎ ')}\n`;
}

/**
 * Maakt een logger. `toFile` uit (ontwikkelmodus): alleen de console.
 * Lukt schrijven naar het bestand niet, dan gaat het door via de console.
 */
export function createLogger(options: {
  toFile: boolean;
  toConsole: boolean;
  dir: string;
  maxBytes?: number;
}): Logger {
  const maxBytes = options.maxBytes ?? MAX_LOG_BYTES;
  let file: string | null = null;
  if (options.toFile) {
    try {
      mkdirSync(options.dir, { recursive: true, mode: 0o700 });
      file = join(options.dir, 'app.log');
    } catch {
      file = null;
    }
  }

  const logger = ((message: string) => {
    const line = formatLine(message);
    if (options.toConsole || !logger.file) process.stdout.write(`[pi-planner] ${line}`);
    if (!logger.file) return;
    try {
      let size = 0;
      try {
        size = statSync(logger.file).size;
      } catch {
        size = 0;
      }
      if (size + line.length > maxBytes && size > 0) renameSync(logger.file, `${logger.file}.1`);
      appendFileSync(logger.file, line, { mode: 0o600 });
    } catch {
      logger.file = null; // bijv. schijf vol: niet blijven proberen
      process.stdout.write(`[pi-planner] ${line}`);
    }
  }) as Logger;
  logger.file = file;
  return logger;
}
