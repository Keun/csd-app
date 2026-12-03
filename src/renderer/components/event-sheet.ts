import type { CalendarEvent } from '../../shared/types';
import { eventSpan, type DateKey, type Formatters } from '../dates';
import { h } from '../dom';
import { icon } from '../icons';

export type SheetContent =
  | { kind: 'day'; day: DateKey; events: CalendarEvent[] }
  | { kind: 'event'; day: DateKey; event: CalendarEvent };

function eventDetails(event: CalendarEvent, day: DateKey, fmt: Formatters, full: boolean) {
  const span = eventSpan(event, fmt.timezone);
  const when =
    span.first === span.last
      ? fmt.eventTime(event)
      : `${fmt.longDate(span.first)} – ${fmt.longDate(span.last)}${
          event.allDay ? '' : ` · ${fmt.eventTime(event)}`
        }`;

  const item = h(
    'article',
    { class: 'sheet-event' },
    h('span', { class: 'sheet-event__bar' }),
    h(
      'div',
      { class: 'sheet-event__body' },
      h('h3', { class: 'sheet-event__title' }, event.title),
      h(
        'p',
        { class: 'sheet-event__meta' },
        icon('clock', 14),
        full ? when : fmt.eventTime(event, day),
      ),
      event.location
        ? h('p', { class: 'sheet-event__meta' }, icon('map-pin', 14), event.location)
        : null,
      full && event.description
        ? h(
            'p',
            { class: 'sheet-event__description' },
            icon('align-left', 14),
            h('span', {}, event.description),
          )
        : null,
    ),
  );
  item.style.setProperty('--event-color', event.color);
  return item;
}

/**
 * Detail-sheet: schuift omhoog, afgeronde hoeken. Sluit met Esc, de knop of
 * een klik op de achtergrond. Geeft een functie terug die de sheet sluit.
 */
export function openSheet(
  host: HTMLElement,
  content: SheetContent,
  fmt: Formatters,
  today: DateKey,
  onSelectEvent: (event: CalendarEvent, day: DateKey) => void,
  onClosed: () => void,
): () => void {
  const title = content.kind === 'day' ? fmt.relativeDay(content.day, today) : content.event.title;
  // "Vandaag" krijgt de volledige datum eronder; een gewone datum niet nog eens.
  const longDate = fmt.longDate(content.day, today);
  const subtitle = content.kind === 'event' || title !== longDate ? longDate : '';

  const close = h(
    'button',
    { class: 'icon-button sheet__close', attrs: { type: 'button', 'aria-label': 'Sluiten' } },
    icon('x', 16),
  );

  let body: HTMLElement;
  if (content.kind === 'day') {
    body = h('div', { class: 'sheet__body' });
    if (content.events.length === 0) {
      body.append(h('p', { class: 'sheet__empty' }, 'Geen afspraken.'));
    }
    for (const event of content.events) {
      const row = eventDetails(event, content.day, fmt, false);
      row.classList.add('sheet-event--clickable');
      row.addEventListener('click', () => onSelectEvent(event, content.day));
      body.append(row);
    }
  } else {
    body = h('div', { class: 'sheet__body' }, eventDetails(content.event, content.day, fmt, true));
  }

  const sheet = h(
    'div',
    { class: 'sheet', attrs: { role: 'dialog', 'aria-modal': 'true', 'aria-label': title } },
    h(
      'header',
      { class: 'sheet__header' },
      h(
        'div',
        {},
        h('h2', { class: 'sheet__title' }, content.kind === 'day' ? title : 'Afspraak'),
        subtitle ? h('p', { class: 'sheet__subtitle' }, subtitle) : null,
      ),
      close,
    ),
    body,
  );
  const backdrop = h('div', { class: 'sheet-backdrop' }, sheet);

  let closed = false;
  const dismiss = () => {
    if (closed) return;
    closed = true;
    backdrop.classList.add('is-closing');
    const remove = () => {
      backdrop.remove();
      onClosed();
    };
    const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (reduced) remove();
    else backdrop.addEventListener('animationend', remove, { once: true });
  };

  close.addEventListener('click', dismiss);
  backdrop.addEventListener('click', (e) => {
    if (e.target === backdrop) dismiss();
  });

  host.append(backdrop);
  // Focus voor toetsenbordgebruik, zonder focusring bij openen met muis/touch.
  close.focus({ focusVisible: false });
  return dismiss;
}
