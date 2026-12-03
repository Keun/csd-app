import type { CalendarEvent } from '../../shared/types';
import { addDays, eventsByDay, type DateKey, type Formatters } from '../dates';
import { h } from '../dom';
import { icon } from '../icons';

export const UPCOMING_DAYS = 30;

export interface UpcomingProps {
  events: CalendarEvent[];
  today: DateKey;
  now: number;
  fmt: Formatters;
  onEvent(event: CalendarEvent, day: DateKey): void;
}

/** Lijst van de komende 30 dagen, gegroepeerd per dag. */
export function renderUpcomingList({
  events,
  today,
  now,
  fmt,
  onEvent,
}: UpcomingProps): HTMLElement {
  const last = addDays(today, UPCOMING_DAYS - 1);
  const byDay = eventsByDay(events, fmt.timezone, today, last);
  const days = [...byDay.keys()].sort();

  const list = h('div', { class: 'upcoming' });

  for (const day of days) {
    // Vandaag: afgelopen afspraken met tijd weglaten.
    const items = (byDay.get(day) ?? []).filter(
      (e) => day !== today || e.allDay || Date.parse(e.end) > now,
    );
    if (items.length === 0) continue;

    const group = h(
      'section',
      { class: 'upcoming__day' },
      h(
        'h3',
        { class: `upcoming__date${day === today ? ' upcoming__date--today' : ''}` },
        fmt.relativeDay(day, today),
      ),
    );
    const ul = h('ul', { class: 'upcoming__items' });
    for (const event of items) {
      const row = h(
        'li',
        { class: 'upcoming__item', attrs: { role: 'button', tabindex: '0' } },
        h('span', { class: 'upcoming__bar' }),
        h('span', { class: 'upcoming__time' }, fmt.eventTime(event, day)),
        h(
          'span',
          { class: 'upcoming__main' },
          h('span', { class: 'upcoming__title' }, event.title),
          event.location
            ? h('span', { class: 'upcoming__location' }, icon('map-pin', 12), event.location)
            : null,
        ),
      );
      row.style.setProperty('--event-color', event.color);
      row.addEventListener('click', () => onEvent(event, day));
      ul.append(row);
    }
    group.append(ul);
    list.append(group);
  }

  if (list.childElementCount === 0) {
    list.append(
      h(
        'div',
        { class: 'empty-state' },
        icon('calendar-days', 32),
        h('p', {}, `Geen afspraken in de komende ${UPCOMING_DAYS} dagen.`),
      ),
    );
  }
  return list;
}
