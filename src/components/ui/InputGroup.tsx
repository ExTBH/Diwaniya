/**
 * InputGroup — an input wrapped in a bordered container with optional leading
 * (`prefix`) and trailing (`suffix`) addons, à la shadcn's Input Group. The whole
 * group reads as one field: the border highlights on focus-within, and the addons
 * are muted, non-interactive text by default (e.g. a fixed domain suffix).
 *
 * Built from existing design tokens (no new ones): border-line / bg-surface /
 * rounded-button / ink / ink-mute, matching the app's other inputs. Addons sit at
 * the inline edges, so RTL/LTR is honoured via the container `dir`.
 */
import type { Component, JSX } from 'solid-js';
import { Show, mergeProps, splitProps } from 'solid-js';

export interface InputGroupProps {
  value: string;
  onInput: (value: string) => void;
  /**
   * Filter each keystroke. Returns the cleaned value; `onInput` receives the
   * cleaned result, and the DOM input is forced to it immediately — so rejected
   * characters never stick, even when the cleaned value equals the current model
   * (which otherwise wouldn't re-render in Solid).
   */
  sanitize?: (raw: string) => string;
  placeholder?: string;
  /** Trailing addon at the inline-end (e.g. "@diwaniya.test"). */
  suffix?: JSX.Element;
  /** Leading addon at the inline-start. */
  prefix?: JSX.Element;
  type?: 'text' | 'email' | 'tel' | 'url';
  inputmode?: 'text' | 'email' | 'tel' | 'url' | 'numeric' | 'decimal';
  autocomplete?: string;
  autofocus?: boolean;
  dir?: 'ltr' | 'rtl';
  disabled?: boolean;
  /**
   * Suppress browser/extension autofill (password managers, address bar). Sets
   * autocomplete="off" plus the per-manager opt-out data attributes (1Password,
   * LastPass, Dashlane) and disables autocorrect/capitalize — useful for fields
   * that aren't real credentials (e.g. a dev-only username box).
   */
  ignorePasswordManagers?: boolean;
  'aria-label'?: string;
  class?: string;
}

export const InputGroup: Component<InputGroupProps> = (props) => {
  const merged = mergeProps({ type: 'text' as const }, props);
  const [local] = splitProps(merged, [
    'value',
    'onInput',
    'sanitize',
    'placeholder',
    'suffix',
    'prefix',
    'type',
    'inputmode',
    'autocomplete',
    'autofocus',
    'dir',
    'disabled',
    'ignorePasswordManagers',
    'aria-label',
    'class',
  ]);

  // Per-manager opt-out attributes, applied only when ignorePasswordManagers is set.
  const ignoreAttrs = (): Record<string, string | boolean> =>
    local.ignorePasswordManagers
      ? {
          autocomplete: 'off',
          autocapitalize: 'off',
          autocorrect: 'off',
          spellcheck: false,
          'data-1p-ignore': 'true',
          'data-lpignore': 'true',
          'data-form-type': 'other',
        }
      : { autocomplete: local.autocomplete ?? '' };

  return (
    <div
      dir={local.dir}
      class={
        'border-line bg-surface rounded-button focus-within:border-maroon ' +
        'flex min-h-[44px] w-full items-center gap-1.5 border px-4 transition-colors ' +
        (local.class ?? '')
      }
    >
      <Show when={local.prefix}>
        <span class="text-ink-mute shrink-0 text-base select-none">{local.prefix}</span>
      </Show>

      <input
        class="text-ink placeholder:text-ink-soft/60 min-w-0 flex-1 bg-transparent text-base outline-none"
        type={local.type}
        inputmode={local.inputmode}
        autofocus={local.autofocus}
        disabled={local.disabled}
        placeholder={local.placeholder}
        value={local.value}
        onInput={(e) => {
          const el = e.currentTarget;
          const clean = local.sanitize ? local.sanitize(el.value) : el.value;
          // Force the DOM back to the cleaned value so rejected chars can't stick
          // (Solid won't re-render if the model value is unchanged).
          if (clean !== el.value) el.value = clean;
          local.onInput(clean);
        }}
        aria-label={local['aria-label']}
        {...ignoreAttrs()}
      />

      <Show when={local.suffix}>
        <span class="text-ink-mute shrink-0 text-base select-none">{local.suffix}</span>
      </Show>
    </div>
  );
};
