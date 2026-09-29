/**
 * FundBalanceHero — «كم في الصندوق», the /money hero. A RaisedCard (the same
 * surface as Home's صندوق الشهر) with the total the diwaniya actually holds, the
 * two sides of it (in / out), and — when the fund owes members for something
 * they paid out of pocket — that debt on a chip.
 *
 * Pure presentational: takes an already-fetched FundBalance. The number is
 * derived server-side (`fund_balance()`); nothing here computes it.
 *
 * A negative balance uses `semantic.dangerOnMaroon`, not `danger`: the plain
 * danger red is 1.3–1.7:1 on the maroon gradient, i.e. unreadable exactly when
 * it matters most. It also gets a «الصندوق ناقص» chip, so the state does not
 * rest on colour alone.
 */
import { CircleAlert } from 'lucide-solid';
import type { Component } from 'solid-js';
import { Show } from 'solid-js';
import { RaisedCard } from '~/components/ui';
import { formatBHD } from '~/lib/format';
import type { FundBalance } from '../schema';

export interface FundBalanceHeroProps {
  balance: FundBalance;
}

export const FundBalanceHero: Component<FundBalanceHeroProps> = (props) => (
  <RaisedCard aria-label="كم في الصندوق">
    <div class="flex flex-col gap-3">
      <span class="text-gold-soft text-[13px] font-bold">كم في الصندوق</span>

      <span
        class="num text-[40px] leading-none font-bold"
        classList={{ 'text-danger-on-maroon': props.balance.balance < 0 }}
      >
        {formatBHD(props.balance.balance)}
      </span>

      <Show when={props.balance.balance < 0}>
        <span class="rounded-pill border-danger-on-maroon-border bg-danger-on-maroon-fill text-danger-on-maroon inline-flex items-center gap-1 self-start border px-[11px] py-[5px] text-[11px] font-bold">
          <CircleAlert size="1em" aria-hidden="true" />
          الصندوق ناقص — صرفنا أكثر من اللي دخل
        </span>
      </Show>

      <div class="flex items-center justify-between gap-3 text-[12px] font-bold">
        <span class="text-on-maroon/75">
          دخل <span class="num text-on-maroon">{formatBHD(props.balance.total_in)}</span>
        </span>
        <span class="text-on-maroon/75">
          طلع <span class="num text-on-maroon">{formatBHD(props.balance.total_out)}</span>
        </span>
      </div>

      <Show when={props.balance.owed_to_members > 0}>
        <span class="rounded-pill text-on-maroon inline-flex items-center gap-1 self-start bg-black/25 px-[11px] py-[5px] text-[11px] font-bold">
          الصندوق عليه للجماعة <span class="num">{formatBHD(props.balance.owed_to_members)}</span>
        </span>
      </Show>
    </div>
  </RaisedCard>
);
