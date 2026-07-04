/**
 * ListRow — design-system `listRow`: surface bg + hairline border, radius 18,
 * padding 11px 13px. Layout: leading slot (IconTile 38 or Avatar) + title/subtitle
 * stack + trailing slot (amount or badge). Becomes tappable when `onClick` is given.
 *
 * A tappable row is a `role="button"` element (a focusable, keyboard-activatable
 * div) rather than a native `<button>` — that keeps nested interactive controls
 * (a tappable Avatar, an admin action button, a `tel:` link) valid: the row may
 * contain its own buttons/links, which is illegal inside a real `<button>`. Those
 * inner controls call `stopPropagation` so they don't also trigger the row.
 * Pass `ariaLabel` so the row announces who/what it opens.
 */
import type { Component, JSX } from 'solid-js';
import { Show, splitProps } from 'solid-js';

export interface ListRowProps {
  /** Leading visual — an IconTile or Avatar element. */
  leading?: JSX.Element;
  title: JSX.Element;
  subtitle?: JSX.Element;
  /** Trailing slot — amount, badge, chevron. */
  trailing?: JSX.Element;
  onClick?: (e: MouseEvent | KeyboardEvent) => void;
  /** Accessible label for the whole row when it's tappable (e.g. the member name). */
  ariaLabel?: string;
  class?: string;
}

export const ListRow: Component<ListRowProps> = (props) => {
  const [local] = splitProps(props, [
    'leading',
    'title',
    'subtitle',
    'trailing',
    'onClick',
    'ariaLabel',
    'class',
  ]);

  const interactive = (): boolean => local.onClick !== undefined;

  return (
    <div
      role={interactive() ? 'button' : undefined}
      tabindex={interactive() ? 0 : undefined}
      aria-label={interactive() ? local.ariaLabel : undefined}
      onClick={(e) => local.onClick?.(e)}
      onKeyDown={(e) => {
        if (!interactive()) return;
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          local.onClick?.(e);
        }
      }}
      class={[
        'rounded-card border-line bg-surface flex w-full items-center gap-3 border p-[11px_13px] text-start',
        interactive() ? 'cursor-pointer transition-transform active:scale-[0.99]' : '',
        local.class ?? '',
      ]
        .filter(Boolean)
        .join(' ')}
    >
      <Show when={local.leading}>
        <span class="inline-flex shrink-0">{local.leading}</span>
      </Show>

      <span class="flex min-w-0 flex-1 flex-col gap-0.5">
        <span class="text-ink truncate text-[13px] font-bold">{local.title}</span>
        <Show when={local.subtitle}>
          <span class="text-ink-soft truncate text-[11px] font-medium">{local.subtitle}</span>
        </Show>
      </span>

      <Show when={local.trailing}>
        <span class="inline-flex shrink-0 items-center">{local.trailing}</span>
      </Show>
    </div>
  );
};
