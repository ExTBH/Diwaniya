/**
 * Segmented — design-system `segmented`: surface bg + hairline border, radius 11,
 * active segment maroon bg / on-maroon text. Built on Kobalte Tabs for roving-tabindex
 * keyboard nav + aria. Used for صرف/مخطط style toggles.
 */
import { Tabs } from '@kobalte/core/tabs';
import type { Component } from 'solid-js';
import { For, splitProps } from 'solid-js';

export interface SegmentedOption {
  value: string;
  label: string;
}

export interface SegmentedProps {
  options: SegmentedOption[];
  value: string;
  onChange: (value: string) => void;
  class?: string;
  /** Accessible label for the tablist. */
  ariaLabel?: string;
}

export const Segmented: Component<SegmentedProps> = (props) => {
  const [local] = splitProps(props, ['options', 'value', 'onChange', 'class', 'ariaLabel']);

  return (
    <Tabs value={local.value} onChange={local.onChange} class={local.class}>
      <Tabs.List
        aria-label={local.ariaLabel}
        class="border-line bg-surface flex gap-1 rounded-[11px] border p-1"
      >
        <For each={local.options}>
          {(opt) => (
            <Tabs.Trigger
              value={opt.value}
              class={[
                'font-body flex-1 cursor-pointer rounded-[8px] px-3 py-2 text-center text-[12.5px] font-bold',
                'min-h-[40px] transition-colors',
                'text-ink-soft',
                'data-[selected]:bg-maroon data-[selected]:text-on-maroon',
              ].join(' ')}
            >
              {opt.label}
            </Tabs.Trigger>
          )}
        </For>
      </Tabs.List>
    </Tabs>
  );
};
