/**
 * BenefitQr — a Benefit payment QR generated client-side from the collector's
 * IBAN + the amount owed. Encodes `{"iban":"<IBAN>","amount":"<decimal string>"}`
 * (amount as a 3-dp string, e.g. "60.000"), which a BenefitPay/banking app can
 * scan to prefill the transfer. Generated offline (no network) via `qrcode`,
 * lazy-loaded so it stays out of the initial chunk.
 */
import type { Component } from 'solid-js';
import { Suspense, createResource } from 'solid-js';
import { Skeleton } from '~/components/ui';
import { formatBHD } from '~/lib/format';

export interface BenefitQrProps {
  /** Collector IBAN to receive the transfer. */
  iban: string;
  /** Amount owed (number) — encoded as a 3-dp decimal string in the payload. */
  amount: number;
}

/** The Benefit payload: {"iban","amount"} with amount as a decimal string. */
function payload(iban: string, amount: number): string {
  return JSON.stringify({ iban, amount: amount.toFixed(3) });
}

export const BenefitQr: Component<BenefitQrProps> = (props) => {
  const [svg] = createResource(
    () => payload(props.iban, props.amount),
    async (data) => {
      const QRCode = (await import('qrcode')).default;
      // Fixed dark-on-white for scan contrast (QR can't follow the theme and stay
      // scannable); the dark is the brand ink value.
      return QRCode.toString(data, {
        type: 'svg',
        margin: 1,
        errorCorrectionLevel: 'M',
        color: { dark: '#3a1812', light: '#ffffff' },
      });
    },
  );

  return (
    <div class="rounded-card border-line bg-raised flex flex-col items-center gap-2.5 border p-4">
      <span class="text-ink-soft text-[11px] font-bold">امسح ببنفت للدفع</span>
      <Suspense fallback={<Skeleton width={180} height={180} radius="12px" />}>
        {/* qrcode emits a self-contained <svg>; render it inline, sized to 180px. */}
        <div
          class="h-[180px] w-[180px] overflow-hidden rounded-[12px] [&>svg]:h-full [&>svg]:w-full"
          role="img"
          aria-label="رمز بنفت للدفع"
          // eslint-disable-next-line solid/no-innerhtml
          innerHTML={svg()}
        />
      </Suspense>
      <span class="num text-maroon text-[15px] font-bold">{formatBHD(props.amount)}</span>
    </div>
  );
};
