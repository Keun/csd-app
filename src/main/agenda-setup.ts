import { join } from 'node:path';
import type { Config } from '../shared/types';
import { combineSources, type AgendaSource } from './agenda';
import { CalendarService, fetchIcs, fileCache } from './calendar';
import { ExcelAgendaService, nodeExcelDeps } from './excel-agenda';

/**
 * Bouwt de kalendermotor uit de config: iCal-links en/of de Excel-map.
 * Gedeeld door de Electron-app en de browsermodus. Nog niet gestart.
 */
export function createAgenda(
  config: Config,
  dataDir: string,
  log: (line: string) => void,
): AgendaSource {
  const sources: AgendaSource[] = [];
  if (config.icalUrls.length > 0) {
    sources.push(
      new CalendarService(config, {
        fetchText: fetchIcs,
        ...fileCache(join(dataDir, 'cache.json')),
        now: () => Date.now(),
        log,
      }),
    );
  }
  if (config.agendaFolder) {
    sources.push(
      new ExcelAgendaService(
        {
          folder: config.agendaFolder,
          timezone: config.timezone,
          calendarIndex: config.icalUrls.length,
        },
        nodeExcelDeps(join(dataDir, 'jaarplanning-cache.json'), log),
      ),
    );
  }
  return combineSources(sources, config.timezone);
}
