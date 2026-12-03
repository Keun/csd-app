import type { ConfigError } from '../../shared/types';
import { h } from '../dom';
import { icon } from '../icons';

interface Props {
  path: string;
  errors: ConfigError[];
  onRetry: () => Promise<void>;
}

/** Nette foutmelding in Apple-stijl bij een ongeldige config.json. */
export function renderConfigError({ path, errors, onRetry }: Props): HTMLElement {
  const count = errors.length === 1 ? '1 probleem' : `${errors.length} problemen`;

  const retry = h(
    'button',
    { class: 'button button--primary', attrs: { type: 'button' } },
    'Opnieuw proberen',
  );
  retry.addEventListener('click', () => {
    retry.disabled = true;
    retry.textContent = 'Bezig met laden…';
    void onRetry().finally(() => {
      retry.disabled = false;
      retry.textContent = 'Opnieuw proberen';
    });
  });

  const list = h(
    'ul',
    { class: 'config-error__list' },
    ...errors.map((e) =>
      h(
        'li',
        { class: 'config-error__item' },
        e.field ? h('code', { class: 'config-error__field' }, e.field) : null,
        h('span', {}, e.message),
      ),
    ),
  );

  const panel = h(
    'section',
    {
      class: 'config-error panel animate-in',
      attrs: { role: 'alertdialog', 'aria-labelledby': 'config-error-title' },
    },
    h('div', { class: 'config-error__icon' }, icon('triangle-alert', 28)),
    h(
      'h1',
      { class: 'config-error__title', attrs: { id: 'config-error-title' } },
      'De instellingen kloppen nog niet',
    ),
    h(
      'p',
      { class: 'config-error__lead' },
      `Pi Planner vond ${count} in config.json. Pas het bestand aan en kies daarna Opnieuw proberen.`,
    ),
    list,
    path
      ? h(
          'p',
          { class: 'config-error__path' },
          h('span', { class: 'label' }, 'Bestand'),
          h('code', {}, path),
        )
      : null,
    h('div', { class: 'config-error__actions' }, retry),
  );

  return h('div', { class: 'config-error-screen' }, panel);
}
