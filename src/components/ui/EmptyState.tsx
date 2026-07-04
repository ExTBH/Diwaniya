/**
 * EmptyState — centered icon + warm Arabic message for empty lists. Caller passes the
 * copy (Bahraini-dialect voice) and an optional action (e.g. a Button).
 */
import type { LucideIcon } from 'lucide-solid';
import type { Component, JSX } from 'solid-js';
import { Show, splitProps } from 'solid-js';
import { Dynamic } from 'solid-js/web';

export interface EmptyStateProps {
  /** Lucide icon component shown in a soft chip tile. */
  icon: LucideIcon;
  /** Headline — warm Bahraini-dialect copy from the caller. */
  title: string;
  /** Optional supporting line. */
  description?: string;
  /** Optional action slot (e.g. a Button). */
  action?: JSX.Element;
  class?: string;
}

export const EmptyState: Component<EmptyStateProps> = (props) => {
  const [local] = splitProps(props, ['icon', 'title', 'description', 'action', 'class']);

  return (
    <div
      class={`flex flex-col items-center justify-center gap-3 px-6 py-12 text-center ${local.class ?? ''}`}
    >
      <span
        class="text-maroon inline-flex items-center justify-center rounded-full"
        style={{
          width: '64px',
          height: '64px',
          'background-color': 'var(--chip)',
          'font-size': '28px',
        }}
        aria-hidden="true"
      >
        <Dynamic component={local.icon} size="1em" />
      </span>
      <p class="text-ink font-heading text-[18px] font-bold">{local.title}</p>
      <Show when={local.description}>
        <p class="text-ink-soft max-w-[28ch] text-[13px] leading-relaxed">{local.description}</p>
      </Show>
      <Show when={local.action}>
        <div class="mt-1">{local.action}</div>
      </Show>
    </div>
  );
};
