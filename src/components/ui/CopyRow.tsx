/**
 * CopyRow — a labelled value with a copy button: an IconTile, the label, the
 * value (`dir="ltr"`, end-aligned, in the numeric font), and «نسخ».
 *
 * Copy goes through the Clipboard API behind a feature detect. When the
 * clipboard is unavailable — or refuses — the row SELECTS the value instead and
 * says so, because a copy button that silently does nothing is worse than one
 * that hands you the text highlighted. `navigator.clipboard.writeText` is on the
 * eslint-plugin-compat allowlist on the strength of exactly that fallback (the
 * `#available` discipline in CLAUDE.md).
 *
 * `href` makes the value a `tel:`/`mailto:` link as well, without taking the
 * copy affordance away — tapping the number calls, tapping نسخ copies.
 *
 * Lives in the primitive library because two features need it: the Benefit
 * details in the PaySheet (IBAN / phone) and «بياناتك» on the profile.
 */
import { Copy } from 'lucide-solid';
import type { Component, JSX } from 'solid-js';
import { Show } from 'solid-js';
import { IconTile } from './IconTile';
import type { LucideIcon } from 'lucide-solid';
import { toast } from '~/lib/toast';

export interface CopyRowProps {
  icon: LucideIcon;
  label: string;
  value: string;
  /** Accessible label for the copy button, e.g. «انسخ رقم الجوال». */
  copyAriaLabel: string;
  /** Optional tel:/mailto: link — makes the value tappable but keeps copy. */
  href?: string;
  /** Maroon (tappable) vs ink (plain) value tone. */
  tone?: 'ink' | 'maroon';
  /** Trailing slot after the copy button (e.g. an edit affordance). */
  trailing?: JSX.Element;
}

/** Whether the Clipboard API is usable (feature-detected; eslint-allowlisted). */
function canCopy(): boolean {
  return typeof navigator !== 'undefined' && 'clipboard' in navigator;
}

export const CopyRow: Component<CopyRowProps> = (props) => {
  let valueRef: HTMLSpanElement | undefined;

  async function copy(): Promise<void> {
    if (canCopy()) {
      try {
        await navigator.clipboard.writeText(props.value);
        toast.success('تم النسخ ✓');
        return;
      } catch {
        // fall through to the selection fallback + error toast
      }
    }
    // Clipboard unavailable (or it failed): select the value so the member can
    // copy it by hand, and tell them with an error toast.
    if (valueRef) {
      const selection = window.getSelection();
      const range = document.createRange();
      range.selectNodeContents(valueRef);
      selection?.removeAllRanges();
      selection?.addRange(range);
    }
    toast.error('ما نقدر ننسخ تلقائياً — حدّدناه لك، انسخه يدوياً');
  }

  const valueClass = (): string =>
    `${props.tone === 'maroon' ? 'text-maroon' : 'text-ink'} num truncate text-end text-[13px] font-bold`;

  return (
    <div class="flex items-center gap-3">
      <IconTile icon={props.icon} />
      <span class="flex min-w-0 flex-1 flex-col gap-0.5">
        <span class="text-ink-soft text-[11px] font-medium">{props.label}</span>
        <Show
          when={props.href}
          fallback={
            <span ref={valueRef} dir="ltr" class={valueClass()}>
              {props.value}
            </span>
          }
        >
          {(href) => (
            <a href={href()} class="no-underline">
              <span ref={valueRef} dir="ltr" class={valueClass()}>
                {props.value}
              </span>
            </a>
          )}
        </Show>
      </span>
      <button
        type="button"
        onClick={() => void copy()}
        aria-label={props.copyAriaLabel}
        class="text-maroon inline-flex min-h-[44px] min-w-[44px] items-center justify-center gap-1.5 text-[12px] font-bold"
      >
        <Copy size="1.1em" aria-hidden="true" />
        نسخ
      </button>
      {props.trailing}
    </div>
  );
};
