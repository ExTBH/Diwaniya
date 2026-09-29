/**
 * HomeFundLine — the one line under Home's صندوق الشهر card: how much the
 * diwaniya actually holds, and (when there is any) what the fund owes members
 * who paid out of pocket. Tapping it opens /money.
 *
 * SILENT by design: it has its own resource and Section, but the skeleton is
 * nothing and a failure renders nothing — this line must never hold Home up or
 * put an error card on it. Home lazily imports it, so the fund-balance feature
 * stays in its own chunk.
 *
 * A صرف logged from the FAB changes the balance, so it refreshes off the shared
 * log version (in place — no flash), the same way the budget screen does.
 */
import { Link } from '@tanstack/solid-router';
import { ChevronLeft, Coins } from 'lucide-solid';
import type { Component } from 'solid-js';
import { Show, createEffect, on } from 'solid-js';
import { logSpendingSheet } from '~/features/spending/logSheet.store';
import { createRecordResource } from '~/lib/data';
import { formatBHD } from '~/lib/format';
import { fetchFundBalance } from '../queries';

const HomeFundLine: Component = () => {
  const balance = createRecordResource(fetchFundBalance);

  createEffect(
    on(
      () => logSpendingSheet.version(),
      () => void balance.refresh(),
      { defer: true },
    ),
  );

  return (
    <balance.Section skeleton={null} error={() => null}>
      <Show when={balance.value()}>
        {(b) => (
          <Link
            to="/money"
            class="text-ink-soft -mt-2 flex min-h-[44px] items-center gap-2 px-1.5 text-[12px] font-bold"
          >
            <Coins size="1.15em" class="text-gold shrink-0" aria-hidden="true" />
            <span class="flex min-w-0 flex-1 flex-wrap items-center gap-x-1.5">
              <span>
                في الصندوق{' '}
                <span class="num" classList={{ 'text-danger': b().balance < 0 }}>
                  {formatBHD(b().balance)}
                </span>
              </span>
              <Show when={b().owed_to_members > 0}>
                <span>
                  · عليه للجماعة <span class="num">{formatBHD(b().owed_to_members)}</span>
                </span>
              </Show>
            </span>
            <ChevronLeft size="1.15em" class="text-ink-mute shrink-0" aria-hidden="true" />
          </Link>
        )}
      </Show>
    </balance.Section>
  );
};

export default HomeFundLine;
