import type { CalendarEvent } from '../../shared/types';
import {
  eventSpan,
  eventsByDay,
  isMultiDay,
  isoWeek,
  monthGrid,
  type DateKey,
  type Formatters,
} from '../dates';
import { h } from '../dom';

export interface MonthViewProps {
  year: number;
  month: number;
  events: CalendarEvent[];
  today: DateKey;
  fmt: Formatters;
  onDay(day: DateKey): void;
  onEvent(event: CalendarEvent, day: DateKey): void;
}

/** Grote maandweergave met titels in de cellen en "+3 meer" bij overloop. */
export function renderMonthView(props: MonthViewProps): HTMLElement {
  const { year, month, events, today, fmt, onDay, onEvent } = props;
  const prefix = `${year}-${String(month).padStart(2, '0')}`;
  let days = monthGrid(year, month);
  // Alleen weken tonen die in deze maand vallen (5 of 6).
  if (!days.slice(35).some((d) => d.startsWith(prefix))) days = days.slice(0, 35);
  const byDay = eventsByDay(events, fmt.timezone, days[0] ?? '', days.at(-1) ?? '');

  const head = h(
    'div',
    { class: 'month-view__head' },
    h('span'),
    ...fmt.weekdayInitials().map((d) => h('span', { class: 'month-view__weekday' }, d)),
  );

  const body = h('div', { class: 'month-view__body' });
  body.style.setProperty('--weeks', String(days.length / 7));

  for (let i = 0; i < days.length; i++) {
    const day = days[i] ?? '';
    if (i % 7 === 0) body.append(h('span', { class: 'month-view__weeknr' }, String(isoWeek(day))));

    const inMonth = day.startsWith(prefix);
    const classes = ['month-cell'];
    if (!inMonth) classes.push('month-cell--outside');
    if (i % 7 >= 5) classes.push('month-cell--weekend');
    if (day < today) classes.push('month-cell--past');
    if (day === today) classes.push('month-cell--today');

    const list = h('ul', { class: 'month-cell__events' });
    for (const event of byDay.get(day) ?? []) {
      // Hele dag en meerdaags: gekleurde balk-chip; anders stip + begintijd.
      const timed = !event.allDay && !isMultiDay(event, fmt.timezone);
      const showTime = timed && eventSpan(event, fmt.timezone).first === day;
      const item = h(
        'li',
        { class: timed ? 'chip chip--timed' : 'chip chip--allday' },
        timed ? h('span', { class: 'dot' }) : null,
        showTime ? h('span', { class: 'chip__time' }, fmt.timeOf(Date.parse(event.start))) : null,
        h('span', { class: 'chip__title' }, event.title),
      );
      item.style.setProperty('--event-color', event.color);
      item.addEventListener('click', (e) => {
        e.stopPropagation();
        onEvent(event, day);
      });
      list.append(item);
    }

    const cell = h(
      'div',
      { class: classes.join(' '), attrs: { role: 'button', tabindex: '0' } },
      h('span', { class: 'month-cell__number' }, String(Number(day.slice(8)))),
      list,
      h('span', { class: 'month-cell__more', attrs: { hidden: '' } }),
    );
    cell.addEventListener('click', () => onDay(day));
    body.append(cell);
  }

  return h('div', { class: 'month-view' }, head, body);
}

/**
 * Na de layout: afspraken die niet in een cel passen verbergen en "+n meer"
 * tonen. Opnieuw aanroepen bij een andere schermgrootte.
 */
export function fitMonthCells(root: HTMLElement): void {
  for (const cell of root.querySelectorAll<HTMLElement>('.month-cell')) {
    const list = cell.querySelector<HTMLElement>('.month-cell__events');
    const more = cell.querySelector<HTMLElement>('.month-cell__more');
    if (!list || !more) continue;
    const items = [...list.children] as HTMLElement[];
    for (const item of items) item.hidden = false;
    more.hidden = true;
    if (list.scrollHeight <= list.clientHeight) continue;

    more.hidden = false;
    let hidden = 0;
    for (let i = items.length - 1; i >= 0 && list.scrollHeight > list.clientHeight; i--) {
      const item = items[i];
      if (!item) continue;
      item.hidden = true;
      hidden++;
      more.textContent = `+${hidden} meer`;
    }
  }
}
