import { resolveTheme } from '../shared/theme';
import type { CalendarEvent, PublicConfig, SyncStatus } from '../shared/types';
import { openSheet, type SheetContent } from './components/event-sheet';
import { createMenubar, type ViewName } from './components/menubar';
import { createMiroPanel } from './components/miro-panel';
import { openShutdownDialog, setOverlayHooks } from './components/shutdown-dialog';
import { fitMonthCells, renderMonthView } from './components/month-view';
import { renderUpcomingList } from './components/upcoming-list';
import { renderYearView } from './components/year-view';
import { addMonths, eventsByDay, Formatters, isoWeek, parseKey, type DateKey } from './dates';
import { h } from './dom';
import { setupReduceEffects } from './effects';
import { icon } from './icons';

/** Na 10 minuten zonder bediening terug naar vandaag. */
const IDLE_RESET_MS = 10 * 60_000;
const SWIPE_MIN_PX = 60;

interface State {
  view: ViewName;
  year: number;
  month: number;
  today: DateKey;
  now: number;
  events: CalendarEvent[];
  eventsYear: number | null;
  status: SyncStatus | null;
  miroVisible: boolean;
}

/** Bouwt de planning (bovenbalk, weergaven, sheet) en houdt hem actueel. */
export function mountApp(root: HTMLElement, config: PublicConfig): () => void {
  const api = window.piPlanner;
  const fmt = new Formatters(config.timezone, config.locale);
  const cleanups: (() => void)[] = [];

  const now = Date.now();
  const today = fmt.today(now);
  const { year, month } = parseKey(today);
  const state: State = {
    view: 'year',
    year,
    month,
    today,
    now,
    events: [],
    eventsYear: null,
    status: null,
    miroVisible: config.miroEnabled && config.miroVisibleOnStart,
  };

  // --- DOM-skelet --------------------------------------------------------

  const menubar = createMenubar(
    fmt,
    {
      onView: (view) => {
        state.view = view;
        void refresh();
      },
      onToggleMiro: () => toggleMiro(),
      onReloadMiro: () => void api.reloadMiro(),
      onPower: () => void openShutdownDialog(),
    },
    { miroEnabled: config.miroEnabled },
  );

  const title = h('h1', { class: 'planner__title' });
  const prev = navButton('chevron-left', 'Vorige', () => navigate(-1));
  const next = navButton('chevron-right', 'Volgende', () => navigate(1));
  const todayButton = h(
    'button',
    { class: 'button button--secondary', attrs: { type: 'button' } },
    'Vandaag',
  );
  todayButton.addEventListener('click', () => goToday());

  const viewHost = h('div', { class: 'planner__view' });
  const planner = h(
    'main',
    { class: 'planner' },
    h(
      'div',
      { class: 'planner__header' },
      title,
      h('div', { class: 'planner__nav' }, prev, next, todayButton),
    ),
    viewHost,
  );

  // Het Miro-kader; het hoofdproces legt het echte bord eroverheen.
  const miro = createMiroPanel({ onRetry: () => void api.reloadMiro() });

  const app = h(
    'div',
    { class: 'app' },
    menubar.el,
    h('div', { class: 'workspace' }, planner, config.miroEnabled ? miro.el : null),
  );
  app.style.setProperty('--miro-percent', `${config.miroWidthPercent}%`);
  root.replaceChildren(app);

  function navButton(name: 'chevron-left' | 'chevron-right', label: string, onClick: () => void) {
    const b = h(
      'button',
      { class: 'icon-button', attrs: { type: 'button', 'aria-label': label, title: label } },
      icon(name, 18),
    );
    b.addEventListener('click', onClick);
    return b;
  }

  // --- Rendering ---------------------------------------------------------

  function applyTheme(): void {
    document.documentElement.dataset.theme = resolveTheme(config.theme, new Date(state.now));
  }

  function renderMenubar(): void {
    menubar.update({
      view: state.view,
      week: isoWeek(state.today),
      status: state.status,
      miroVisible: state.miroVisible,
      now: state.now,
    });
  }

  function renderPlanner(): void {
    const isCurrent =
      state.view === 'upcoming' ||
      (state.view === 'year'
        ? state.year === parseKey(state.today).year
        : `${state.year}-${String(state.month).padStart(2, '0')}` === state.today.slice(0, 7));

    if (state.view === 'year') {
      title.replaceChildren(String(state.year));
    } else if (state.view === 'month') {
      title.replaceChildren(
        h('strong', {}, fmt.month(state.month)),
        ' ',
        h('span', { class: 'planner__title-year' }, String(state.year)),
      );
    } else {
      title.replaceChildren('Komend');
    }
    prev.hidden = next.hidden = state.view === 'upcoming';
    todayButton.disabled = isCurrent;
    planner.dataset.view = state.view;

    let view: HTMLElement;
    if (state.view === 'year') {
      view = renderYearView({
        year: state.year,
        events: state.events,
        today: state.today,
        fmt,
        onDay: openDay,
      });
    } else if (state.view === 'month') {
      view = renderMonthView({
        year: state.year,
        month: state.month,
        events: state.events,
        today: state.today,
        fmt,
        onDay: openDay,
        onEvent: openEvent,
      });
    } else {
      view = renderUpcomingList({
        events: state.events,
        today: state.today,
        now: state.now,
        fmt,
        onEvent: openEvent,
      });
    }
    viewHost.replaceChildren(view);
    if (state.view === 'month') requestAnimationFrame(() => fitMonthCells(viewHost));
  }

  /** Afspraken voor het juiste jaar ophalen (alleen als nodig) en tekenen. */
  async function refresh(force = false): Promise<void> {
    const wanted = state.view === 'upcoming' ? parseKey(state.today).year : state.year;
    if (force || wanted !== state.eventsYear) {
      const events = await api.getEvents(wanted);
      state.events = events;
      state.eventsYear = wanted;
    }
    renderMenubar();
    renderPlanner();
  }

  // --- Navigatie ---------------------------------------------------------

  function navigate(delta: number): void {
    if (state.view === 'year') {
      state.year += delta;
    } else if (state.view === 'month') {
      const next = addMonths(state.year, state.month, delta);
      state.year = next.year;
      state.month = next.month;
    } else {
      return;
    }
    closeSheet?.();
    void refresh();
  }

  function goToday(): void {
    const { year, month } = parseKey(state.today);
    state.year = year;
    state.month = month;
    closeSheet?.();
    void refresh();
  }

  // --- Sheet -------------------------------------------------------------

  let closeSheet: (() => void) | null = null;

  function showSheet(content: SheetContent): void {
    closeSheet?.();
    closeSheet = openSheet(planner, content, fmt, state.today, openEvent, () => {
      closeSheet = null;
    });
  }

  function openDay(day: DateKey): void {
    const events = eventsByDay(state.events, fmt.timezone, day, day).get(day) ?? [];
    showSheet({ kind: 'day', day, events });
  }

  function openEvent(event: CalendarEvent, day: DateKey): void {
    showSheet({ kind: 'event', day, event });
  }

  // --- Miro tonen/verbergen ------------------------------------------------

  // Tijdens de overgang (300 ms) staat het bord even weg: een view per frame
  // verschuiven hapert op de Pi. Daarna komt het precies over het kader terug.
  let miroAnimating = false;
  /** Afsluitvenster open: Miro staat dan even weg (de view ligt anders erboven). */
  let overlayOpen = false;
  let miroAnimationTimer: ReturnType<typeof setTimeout> | null = null;

  function syncMiroBounds(): void {
    const bounds = state.miroVisible && !miroAnimating && !overlayOpen ? miro.bounds() : null;
    void api.setMiroBounds(bounds);
  }

  function endMiroAnimation(): void {
    if (miroAnimationTimer) clearTimeout(miroAnimationTimer);
    miroAnimationTimer = null;
    if (!miroAnimating) return;
    miroAnimating = false;
    syncMiroBounds();
    if (state.view === 'month') fitMonthCells(viewHost);
  }

  function toggleMiro(): void {
    if (!config.miroEnabled) return; // geen Miro-bord ingesteld
    state.miroVisible = !state.miroVisible;
    miroAnimating = true;
    syncMiroBounds();
    app.dataset.miro = state.miroVisible ? 'visible' : 'hidden';
    renderMenubar();
    // transitionend komt niet als effecten uit staan; dan na de duur zelf afronden.
    if (miroAnimationTimer) clearTimeout(miroAnimationTimer);
    miroAnimationTimer = setTimeout(endMiroAnimation, 400);
  }
  app.dataset.miro = state.miroVisible ? 'visible' : 'hidden';

  miro.el.addEventListener('transitionend', (e) => {
    if (e.target === miro.el && e.propertyName === 'flex-basis') endMiroAnimation();
  });
  const miroObserver = new ResizeObserver(() => {
    if (!miroAnimating) syncMiroBounds();
  });
  miroObserver.observe(miro.frame);
  const onWindowResize = () => syncMiroBounds();
  window.addEventListener('resize', onWindowResize);
  cleanups.push(() => {
    miroObserver.disconnect();
    window.removeEventListener('resize', onWindowResize);
    if (miroAnimationTimer) clearTimeout(miroAnimationTimer);
    void api.setMiroBounds(null);
  });

  cleanups.push(
    setOverlayHooks({
      beforeOpen: async () => {
        miro.setSnapshot(state.miroVisible ? await api.getMiroSnapshot() : null);
        overlayOpen = true;
        await api.setMiroBounds(null);
      },
      afterClose: () => {
        overlayOpen = false;
        syncMiroBounds();
        miro.setSnapshot(null);
      },
    }),
  );
  cleanups.push(api.onMiroState((s) => miro.setState(s)));
  void api.getMiroState().then((s) => miro.setState(s));
  cleanups.push(
    api.onShortcut((shortcut) => {
      if (shortcut === 'toggle-miro') toggleMiro();
    }),
  );

  // --- Toetsen, vegen en inactiviteit ---------------------------------------

  let lastInteraction = Date.now();
  const markActive = () => {
    lastInteraction = Date.now();
  };
  for (const type of ['pointerdown', 'keydown', 'wheel', 'touchstart'] as const) {
    window.addEventListener(type, markActive, { passive: true, capture: true });
    cleanups.push(() => window.removeEventListener(type, markActive, { capture: true }));
  }

  const onKey = (e: KeyboardEvent) => {
    if (e.key === 'Escape') {
      if (closeSheet) {
        e.preventDefault();
        closeSheet();
      }
      return;
    }
    if (closeSheet || e.ctrlKey || e.altKey || e.metaKey) return;
    if (e.key === 'ArrowLeft') navigate(-1);
    if (e.key === 'ArrowRight') navigate(1);
  };
  window.addEventListener('keydown', onKey);
  cleanups.push(() => window.removeEventListener('keydown', onKey));

  let swipeStart: { x: number; y: number } | null = null;
  let suppressClick = false;
  viewHost.addEventListener('pointerdown', (e) => {
    swipeStart = { x: e.clientX, y: e.clientY };
    suppressClick = false;
  });
  viewHost.addEventListener('pointerup', (e) => {
    if (!swipeStart) return;
    const dx = e.clientX - swipeStart.x;
    const dy = e.clientY - swipeStart.y;
    swipeStart = null;
    if (Math.abs(dx) >= SWIPE_MIN_PX && Math.abs(dy) < Math.abs(dx) / 2) {
      suppressClick = true; // de klik die op een veeggebaar volgt niet als dag-klik zien
      navigate(dx < 0 ? 1 : -1);
    }
  });
  viewHost.addEventListener('pointercancel', () => {
    swipeStart = null;
  });
  viewHost.addEventListener(
    'click',
    (e) => {
      if (!suppressClick) return;
      suppressClick = false;
      e.stopPropagation();
      e.preventDefault();
    },
    true,
  );

  // --- Klok, middernacht, thema en inactiviteit (elke minuut) -------------------

  let minuteTimer: ReturnType<typeof setTimeout> | null = null;
  function tick(): void {
    state.now = Date.now();
    const today = fmt.today(state.now);
    const dayChanged = today !== state.today;
    state.today = today;
    applyTheme();

    const idle = Date.now() - lastInteraction >= IDLE_RESET_MS;
    const { year, month } = parseKey(today);
    const away = state.year !== year || state.month !== month || closeSheet !== null;
    if (idle && away) {
      goToday(); // tekent opnieuw
    } else if (dayChanged || state.view === 'upcoming') {
      void refresh(); // nieuwe "vandaag" (of afgelopen afspraken weglaten)
    } else {
      renderMenubar();
    }
    // Op de minuutgrens; na sluimerstand corrigeert dit zichzelf.
    minuteTimer = setTimeout(tick, 60_000 - (Date.now() % 60_000) + 50);
  }
  minuteTimer = setTimeout(tick, 60_000 - (Date.now() % 60_000) + 50);
  cleanups.push(() => {
    if (minuteTimer) clearTimeout(minuteTimer);
  });

  // --- Gegevens uit het hoofdproces -----------------------------------------

  cleanups.push(api.onEventsUpdated(() => void refresh(true)));
  cleanups.push(
    api.onSyncStatus((status) => {
      state.status = status;
      renderMenubar();
    }),
  );
  void api.getSyncStatus().then((status) => {
    state.status = status;
    renderMenubar();
  });

  const resizeObserver = new ResizeObserver(() => {
    if (state.view === 'month') fitMonthCells(viewHost);
  });
  resizeObserver.observe(viewHost);
  cleanups.push(() => resizeObserver.disconnect());

  cleanups.push(setupReduceEffects(config.reduceEffects));

  applyTheme();
  void refresh(true);

  return () => {
    closeSheet?.();
    for (const fn of cleanups) fn();
  };
}
