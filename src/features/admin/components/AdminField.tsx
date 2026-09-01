/**
 * AdminField — a labelled input row for the القايد settings forms. Styled with
 * design tokens (border-line, bg-surface, rounded-button, >=44px hit target),
 * mirroring the login screen inputs. Numeric fields render their value via the
 * caller (the caller owns formatting); the raw <input> stays Western-digit for
 * editing, while display-only stats elsewhere go through lib/format.
 *
 * `multiline` swaps the <input> for a <textarea> with the same token classes —
 * same border, surface, radius and focus treatment, just taller. Used for the
 * القايد notification body, where a one-line input would hide most of what is
 * being sent.
 *
 * Pure presentational + controlled: the parent owns the signal.
 */
import type { Component, JSX } from 'solid-js';
import { Show, splitProps } from 'solid-js';

const inputClass =
  'border-line bg-surface text-ink rounded-button placeholder:text-ink-soft/60 ' +
  'min-h-[44px] w-full border px-4 text-base outline-none ' +
  'focus:border-maroon transition-colors';

export interface AdminFieldProps {
  label: string;
  /** Optional helper / hint line under the label. */
  hint?: string;
  value: string;
  onInput: (value: string) => void;
  type?: 'text' | 'email' | 'tel';
  inputmode?: JSX.HTMLAttributes<HTMLInputElement>['inputmode'];
  placeholder?: string;
  /** Force LTR for emails / IBANs / phone numbers. */
  ltr?: boolean;
  /** Render a textarea instead of an input (same styling, `rows` tall). */
  multiline?: boolean;
  rows?: number;
  disabled?: boolean;
}

export const AdminField: Component<AdminFieldProps> = (props) => {
  const [local] = splitProps(props, [
    'label',
    'hint',
    'value',
    'onInput',
    'type',
    'inputmode',
    'placeholder',
    'ltr',
    'multiline',
    'rows',
    'disabled',
  ]);

  return (
    <label class="flex flex-col gap-1.5">
      <span class="text-ink text-[13px] font-bold">{local.label}</span>
      <Show when={local.hint}>
        <span class="text-ink-soft text-[11px]">{local.hint}</span>
      </Show>
      <Show
        when={local.multiline}
        fallback={
          <input
            class={inputClass}
            type={local.type ?? 'text'}
            inputmode={local.inputmode}
            dir={local.ltr ? 'ltr' : undefined}
            placeholder={local.placeholder}
            value={local.value}
            disabled={local.disabled}
            onInput={(e) => local.onInput(e.currentTarget.value)}
          />
        }
      >
        <textarea
          class={`${inputClass} resize-y py-3 leading-relaxed`}
          rows={local.rows ?? 3}
          dir={local.ltr ? 'ltr' : undefined}
          placeholder={local.placeholder}
          value={local.value}
          disabled={local.disabled}
          onInput={(e) => local.onInput(e.currentTarget.value)}
        />
      </Show>
    </label>
  );
};
