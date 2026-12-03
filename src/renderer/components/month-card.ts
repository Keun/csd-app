import type { CalendarEvent } from '../../shared/types';
import { isoWeek, isMultiDay, monthGrid, type DateKey, type Formatters, type Lane } from '../dates';
import { h } from '../dom';

export interface MonthCardProps {
  year: number;
  month: number;
  today: DateKey;
  byDay: Map<DateKey, CalendarEvent[]>;
  lanes: Lane[];
  fmt: Formatters;
  onDay(day: DateKey): void;
}

const MAX_DOTS = 3;
const MAX_LANES = 2;

/** Eén maandkaart in de jaarweergave: weeknummers, stipjes en meerdaagse balken. */
export function renderMonthCard(props: MonthCardProps): HTMLElement {
  const { year, month, today, byDay, lanes, fmt, onDay } = props;
  const days = monthGrid(year, month);
  const prefix = `${year}-${String(month).padStart(2, '0')}`;

  const head = h(
    'div',
    { class: 'month-card__row month-card__row--head' },
    h('span', { class: 'month-card__weeknr' }),
    ...fmt.weekdayInitials().map((d) => h('span', { class: 'month-card__weekday' }, d)),
  );

  const rows: HTMLElement[] = [];
  for (let w = 0; w < 6; w++) {
    const week = days.slice(w * 7, w * 7 + 7);
    const monday = week[0] ?? '';
    const inMonth = week.some((d) => d.startsWith(prefix));
    const row = h(
      'div',
      { class: 'month-card__row' },
      h('span', { class: 'month-card__weeknr' }, inMonth ? String(isoWeek(monday)) : ''),
    );
    for (const [i, day] of week.entries()) {
      row.append(renderDay(day, i, day.startsWith(prefix)));
    }
    rows.push(row);
  }

  function renderDay(day: DateKey, column: number, inMonth: boolean): HTMLElement {
    if (!inMonth) return h('span', { class: 'day day--outside', attrs: { 'aria-hidden': 'true' } });

    const events = byDay.get(day) ?? [];
    const dots = events.filter((e) => !isMultiDay(e, fmt.timezone));
    const classes = ['day'];
    if (column >= 5) classes.push('day--weekend');
    if (day < today) classes.push('day--past');
    if (day === today) classes.push('day--today');

    const button = h(
      'button',
      {
        class: classes.join(' '),
        attrs: {
          type: 'button',
          'aria-label': `${fmt.longDate(day)}, ${events.length === 1 ? '1 afspraak' : `${events.length} afspraken`}`,
        },
      },
      h('span', { class: 'day__number' }, String(Number(day.slice(8)))),
    );

    if (dots.length > 0) {
      const dotRow = h('span', { class: 'day__dots' });
      for (const e of dots.slice(0, MAX_DOTS)) {
        const dot = h('span', { class: 'dot' });
        dot.style.setProperty('--event-color', e.color);
        dotRow.append(dot);
      }
      if (dots.length > MAX_DOTS) dotRow.append(h('span', { class: 'dot dot--more' }));
      button.append(dotRow);
    }

    const bars = h('span', { class: 'day__bars' });
    for (const lane of lanes) {
      if (lane.lane >= MAX_LANES || day < lane.first || day > lane.last) continue;
      const bar = h('span', { class: 'bar' });
      bar.style.setProperty('--event-color', lane.event.color);
      bar.style.setProperty('--lane', String(lane.lane));
      // Afgeronde uiteinden aan het begin en eind, en aan de randen van de week.
      if (day === lane.first || column === 0) bar.classList.add('bar--start');
      if (day === lane.last || column === 6) bar.classList.add('bar--end');
      bars.append(bar);
    }
    if (bars.childElementCount > 0) button.append(bars);

    button.addEventListener('click', () => onDay(day));
    return button;
  }

  return h(
    'section',
    { class: 'month-card', attrs: { 'aria-label': `${fmt.month(month)} ${year}` } },
    h('h2', { class: 'month-card__title' }, fmt.month(month)),
    h('div', { class: 'month-card__grid' }, head, ...rows),
  );
}
