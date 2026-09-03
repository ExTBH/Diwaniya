/**
 * DuesHero — the signed-in member's own قسط for the open month, on the majlis
 * RaisedCard. Shows the ONE amount they owe (there is no base/surcharge split
 * any more — القايد composes each member's own قسط), a «من الكبار» mark when
 * they are one, a status badge, and the right action for the current status:
 *   unpaid  → gold "ادفع الحين" CTA (opens the PaySheet)
 *   claimed → "بانتظار تأكيد القايد" + a تراجع (unclaim) action
 *   paid    → a confirmed state, no action
 *
 * Pure presentational: takes the already-fetched payment + amount and emits
 * intents (onPay / onUnclaim) so the route owns the resource + mutations.
 */
import { BadgeCheck, Clock, Wallet } from 'lucide-solid';
import type { Component } from 'solid-js';
import { Match, Show, Switch, createSignal } from 'solid-js';
import { Badge, Button } from '~/components/ui';
import type { PaymentStatus } from '~/features/payments/schema';
import { formatBHD } from '~/lib/format';

export interface DuesHeroProps {
  status: PaymentStatus;
  /** The whole قسط owed this month — one number, off the member's own row. */
  expected: number;
  /** This member is marked one of الكبار this month (a mark, not extra money). */
  isMajor?: boolean;
  /** Open the PaySheet. */
  onPay: () => void;
  /** Revert a claim back to unpaid; resolves once done. */
  onUnclaim: () => Promise<void>;
}

const STATUS_LABEL: Record<PaymentStatus, string> = {
  unpaid: 'باقي عليك',
  claimed: 'بانتظار تأكيد القايد',
  paid: 'مؤكّد',
};

export const DuesHero: Component<DuesHeroProps> = (props) => {
  const [unclaiming, setUnclaiming] = createSignal(false);

  async function handleUnclaim(): Promise<void> {
    if (unclaiming()) return;
    setUnclaiming(true);
    try {
      await props.onUnclaim();
    } finally {
      setUnclaiming(false);
    }
  }

  return (
    <section
      class="rounded-raised text-on-maroon relative overflow-hidden p-[18px_20px] shadow-[0_12px_30px_var(--shadow)]"
      style={{ background: 'linear-gradient(155deg,#6e1f2a,#8a2733)' }}
      aria-label="قسطك هالشهر"
    >
      {/* ornamentCorner motif — matches RaisedCard / FundPotCard. */}
      <span
        aria-hidden="true"
        class="pointer-events-none absolute end-0 top-0 h-28 w-28"
        style={{
          background:
            'repeating-linear-gradient(45deg,rgba(244,233,213,0.07) 0 8px,transparent 8px 16px)',
          'mask-image': 'radial-gradient(circle at 100% 0, #000, transparent 72%)',
          '-webkit-mask-image': 'radial-gradient(circle at 100% 0, #000, transparent 72%)',
        }}
      />

      <div class="relative flex flex-col gap-3">
        <div class="flex items-center justify-between gap-2">
          <span class="text-gold-soft text-[13px] font-bold">قسطك هالشهر</span>
          <span class="rounded-pill text-on-maroon inline-flex items-center gap-1.5 bg-black/25 px-[11px] py-[5px] text-[11px] font-bold">
            <Switch>
              <Match when={props.status === 'paid'}>
                <BadgeCheck size="1em" aria-hidden="true" />
              </Match>
              <Match when={props.status === 'claimed'}>
                <Clock size="1em" aria-hidden="true" />
              </Match>
              <Match when={props.status === 'unpaid'}>
                <Wallet size="1em" aria-hidden="true" />
              </Match>
            </Switch>
            {STATUS_LABEL[props.status]}
          </span>
        </div>

        <div class="flex flex-wrap items-baseline gap-2.5">
          <span class="num text-[40px] leading-none font-bold">{formatBHD(props.expected)}</span>
          {/* The mark, next to the number it explains — «why is mine bigger؟». */}
          <Show when={props.isMajor}>
            <Badge variant="warning">من الكبار</Badge>
          </Show>
        </div>

        <Switch>
          <Match when={props.status === 'unpaid'}>
            <Button variant="gold" fullWidth leadingIcon={Wallet} onClick={() => props.onPay()}>
              ادفع الحين
            </Button>
          </Match>

          <Match when={props.status === 'claimed'}>
            <div class="flex flex-col gap-2">
              <p class="text-gold-soft text-[12px] leading-relaxed">
                سجّلنا دفعتك — ناطرين القايد يأكّدها. لو عندك ملاحظة تقدر تتراجع.
              </p>
              <Button
                variant="secondary"
                fullWidth
                disabled={unclaiming()}
                onClick={() => void handleUnclaim()}
                class="!border-on-maroon/40 !text-on-maroon"
              >
                <Show when={!unclaiming()} fallback="نتراجع…">
                  تراجع
                </Show>
              </Button>
            </div>
          </Match>

          <Match when={props.status === 'paid'}>
            <p class="text-gold-soft inline-flex items-center gap-2 text-[13px] font-bold">
              <BadgeCheck size="1.1em" aria-hidden="true" />
              مشكور — قسطك واصل ومؤكّد 🤝
            </p>
          </Match>
        </Switch>
      </div>
    </section>
  );
};
