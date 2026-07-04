/**
 * PaySheet — the "ادفع قسطك" bottom sheet, opened from the dues hero.
 *
 * Flow: the member pays externally (Benefit transfer to القايد) then taps "دفعت"
 * to self-claim. Money state is admin-authoritative — claim only advances the
 * member's own row to 'claimed'; القايد confirms it later. The claim is
 * optimistic: we report success up to the screen immediately (which closes the
 * sheet + flips local status), and the screen reconciles via refetch.
 *
 * Benefit details (collector name / IBAN / phone) come from the diwaniya config.
 * IBAN + phone copy uses the Clipboard API behind a feature-detect (allowlisted
 * in eslint), with a select-all text fallback (see CopyRow). A Benefit payment QR
 * (encoding {iban, amount}) is generated client-side and lazy-mounted so the
 * qrcode dep stays out of the main chunk. Pure presentational otherwise — the
 * route owns the resources / Suspense / ErrorBoundary.
 */
import { BadgeCheck, Copy, Landmark, Phone, QrCode, User, Wallet } from 'lucide-solid';
import type { LucideIcon } from 'lucide-solid';
import type { Component } from 'solid-js';
import { Show, Suspense, createSignal, lazy } from 'solid-js';
import { Button, EmptyState, IconTile, Sheet, Skeleton } from '~/components/ui';
import type { Diwaniya } from '~/features/fund/schema';
import { formatBHD } from '~/lib/format';
import { toast } from '~/lib/toast';

// The QR generator (and its qrcode dep) load on demand, off the initial chunk.
const BenefitQr = lazy(() => import('./BenefitQr').then((m) => ({ default: m.BenefitQr })));

export interface PaySheetProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** The diwaniya config carrying the Benefit collector details. */
  diwaniya: Diwaniya;
  /** Total the member owes this month (base + major extra). */
  expected: number;
  /** The member's payment row id, or null if no row exists for the month. */
  paymentId: string | null;
  /** Self-claim action — resolves once the row is advanced to 'claimed'. */
  onClaim: () => Promise<void>;
}

/** Whether the Clipboard API is usable (feature-detected; eslint-allowlisted). */
function canCopy(): boolean {
  return typeof navigator !== 'undefined' && 'clipboard' in navigator;
}

/**
 * CopyRow — a single benefit detail line (icon + label + dir=ltr right-aligned
 * value) with a copy button. Copy uses the Clipboard API and confirms with a
 * success toast; if the clipboard is unavailable it selects the text and shows
 * an error toast. When `href` is set the value is also a tappable `<a>` (tel:).
 */
const CopyRow: Component<{
  icon: LucideIcon;
  label: string;
  value: string;
  copyAriaLabel: string;
  /** Optional tel:/mailto: link — makes the value tappable but keeps copy. */
  href?: string;
  /** Maroon (tappable) vs ink (plain) value tone. */
  tone?: 'ink' | 'maroon';
}> = (props) => {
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

  const valueClass = () =>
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
    </div>
  );
};

export const PaySheet: Component<PaySheetProps> = (props) => {
  const [claiming, setClaiming] = createSignal(false);
  const [qrOpen, setQrOpen] = createSignal(false);

  /** Open the QR sheet — close the pay sheet first so the dialogs don't stack. */
  function openQr(): void {
    setQrOpen(true);
    props.onOpenChange(false);
  }

  /** Close the QR sheet and bring the pay sheet back. */
  function closeQr(): void {
    setQrOpen(false);
    // Defer the reopen to the next macrotask: dismissing via the Escape key
    // closes the QR sheet, and a synchronous reopen would let the same keypress
    // immediately re-close the pay sheet. A scrim tap doesn't have this issue,
    // but the deferral is safe for both.
    setTimeout(() => props.onOpenChange(true), 0);
  }

  async function handleClaim(): Promise<void> {
    if (claiming()) return;
    setClaiming(true);
    try {
      await props.onClaim();
    } finally {
      setClaiming(false);
    }
  }

  return (
    <>
      <Sheet open={props.open} onOpenChange={props.onOpenChange} title="ادفع قسطك">
        <Show
          when={props.paymentId}
          fallback={
            <EmptyState
              icon={Wallet}
              title="ما عندك قسط مفتوح"
              description="أول ما القايد يفتح صندوق الشهر بيطلع لك قسطك هني 🤝"
            />
          }
        >
          <div class="flex flex-col gap-4">
            <p class="text-ink-soft text-[13px] leading-relaxed">
              حوّل المبلغ لـ القايد عبر «بنفت»، وبعدها اضغط «دفعت» عشان يوصله إنك سدّدت ويأكّده.
            </p>

            {/* Expected amount */}
            <div class="rounded-card border-line bg-surface flex items-center justify-between border p-[13px_15px]">
              <span class="text-ink-soft text-[12px] font-bold">المبلغ المطلوب</span>
              <span class="num text-maroon text-[18px] font-bold">{formatBHD(props.expected)}</span>
            </div>

            {/* Benefit details */}
            <div class="flex flex-col gap-2.5">
              <span class="text-ink-soft text-[11px] font-bold">تفاصيل بنفت</span>

              <Show when={props.diwaniya.benefit_collector_name}>
                {(name) => (
                  <div class="flex items-center gap-3">
                    <IconTile icon={User} />
                    <span class="flex min-w-0 flex-1 flex-col gap-0.5">
                      <span class="text-ink-soft text-[11px] font-medium">المستلم</span>
                      <span class="text-ink truncate text-[13px] font-bold">{name()}</span>
                    </span>
                  </div>
                )}
              </Show>

              <Show when={props.diwaniya.benefit_iban}>
                {(iban) => (
                  <CopyRow
                    icon={Landmark}
                    label="الآيبان (IBAN)"
                    value={iban()}
                    copyAriaLabel="نسخ الآيبان"
                    tone="ink"
                  />
                )}
              </Show>

              <Show when={props.diwaniya.benefit_phone}>
                {(phone) => (
                  <CopyRow
                    icon={Phone}
                    label="الهاتف"
                    value={phone()}
                    copyAriaLabel="نسخ رقم الهاتف"
                    href={`tel:${phone()}`}
                    tone="maroon"
                  />
                )}
              </Show>
            </div>

            {/* Benefit QR — hidden by default; opens in its own sheet on demand. */}
            <Show when={props.diwaniya.benefit_iban && props.expected > 0}>
              <Button variant="secondary" fullWidth leadingIcon={QrCode} onClick={openQr}>
                أظهر رمز بنفت
              </Button>
            </Show>

            {/* Primary CTA — self-claim */}
            <Button
              variant="gold"
              fullWidth
              leadingIcon={BadgeCheck}
              disabled={claiming()}
              onClick={() => void handleClaim()}
            >
              <Show when={!claiming()} fallback="نسجّل دفعتك…">
                دفعت
              </Show>
            </Button>
          </div>
        </Show>
      </Sheet>

      {/* Benefit QR sheet — a sibling dialog (not nested) so it doesn't collapse
          the pay sheet. The pay sheet swaps out while it's open and returns on close. */}
      <Show when={qrOpen()}>
        <Sheet
          open
          onOpenChange={(o) => {
            if (!o) closeQr();
          }}
          title="رمز بنفت للدفع"
        >
          <Show when={props.diwaniya.benefit_iban}>
            {(iban) => (
              <Suspense fallback={<Skeleton height={236} radius="var(--radius-card)" />}>
                <BenefitQr iban={iban()} amount={props.expected} />
              </Suspense>
            )}
          </Show>
        </Sheet>
      </Show>
    </>
  );
};
