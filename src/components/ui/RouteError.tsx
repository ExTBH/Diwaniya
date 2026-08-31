/**
 * RouteError — the app-wide route-level error screen, wired as the router's
 * `defaultErrorComponent`. Replaces TanStack's English "Something went wrong! /
 * Unknown error" default with the majlis voice: a friendly Arabic headline +
 * retry, and the REAL technical detail (Supabase code/details/hint, Zod issues)
 * behind a collapsible «التفاصيل التقنية» so bug reports are actionable.
 */
import type { ErrorComponentProps } from '@tanstack/solid-router';
import { CloudOff } from 'lucide-solid';
import type { Component } from 'solid-js';
import { describeError } from '~/lib/errors';
import { Button } from './Button';
import { EmptyState } from './EmptyState';

export const RouteError: Component<ErrorComponentProps> = (props) => {
  return (
    <main class="flex min-h-[60dvh] flex-col items-center justify-center gap-4 px-[18px] py-6">
      <EmptyState
        icon={CloudOff}
        title="صار شي غلط"
        description="ما قدرنا نفتح هالصفحة — جرّب مرة ثانية، وإذا تكرّرت خبّر القايد."
        action={
          <Button variant="secondary" onClick={() => props.reset()}>
            إعادة المحاولة
          </Button>
        }
      />
      <details class="w-full max-w-sm">
        <summary class="text-ink-soft cursor-pointer text-center text-[12px]">
          التفاصيل التقنية
        </summary>
        <pre
          dir="ltr"
          class="text-ink-soft mt-2 overflow-x-auto p-3 text-start font-mono text-[11px] leading-relaxed whitespace-pre-wrap"
          style={{
            'background-color': 'var(--chip)',
            'border-radius': 'var(--radius-card)',
          }}
        >
          {describeError(props.error)}
        </pre>
      </details>
    </main>
  );
};
