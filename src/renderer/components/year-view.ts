import type { CalendarEvent } from '../../shared/types';
import { assignLanes, eventsByDay, makeKey, type DateKey, type Formatters } from '../dates';
import { h } from '../dom';
import { renderMonthCard } from './month-card';

export interface YearViewProps {
  year: number;
  events: CalendarEvent[];
  today: DateKey;
  fmt: Formatters;
  onDay(day: DateKey): void;
}

/** Jaarweergave: raster van 12 maandkaarten (4 × 3), past zonder scrollen. */
export function renderYearView({ year, events, today, fmt, onDay }: YearViewProps): HTMLElement {
  const from = makeKey(year, 1, 1);
  const to = makeKey(year, 12, 31);
  const byDay = eventsByDay(events, fmt.timezone, from, to);
  const lanes = assignLanes(events, fmt.timezone);

  const grid = h('div', { class: 'year-grid' });
  for (let month = 1; month <= 12; month++) {
    grid.append(renderMonthCard({ year, month, today, byDay, lanes, fmt, onDay }));
  }
  return grid;
}
