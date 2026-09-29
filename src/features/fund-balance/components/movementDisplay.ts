/**
 * How a fund movement reads on screen — its icon and the words beside it — and
 * how the history is cut into months. Pure, side-effect-free lookups; the SQL
 * view (`fund_movements`) decides what a movement IS, this only names it.
 */
import { CircleMinus, CirclePlus, HandCoins, Receipt, Wallet } from 'lucide-solid';
import type { LucideIcon } from 'lucide-solid';
import type { FundMovement, FundMovementKind } from '../schema';

/**
 * One Lucide icon per kind. Payments reuse the design system's `payments` icon
 * (wallet), spending the receipt Home already uses for a صرف; a repayment is money
 * handed back to a member; adjustments are a plain plus / minus.
 */
export const MOVEMENT_ICON: Record<FundMovementKind, LucideIcon> = {
  payment: Wallet,
  spending: Receipt,
  repayment: HandCoins,
  adjustment_in: CirclePlus,
  adjustment_out: CircleMinus,
};

/** The short word in front of the member's name in a history row's subtitle. */
export const MOVEMENT_KIND_LABEL: Record<FundMovementKind, string> = {
  payment: 'قسط',
  spending: 'صرف',
  repayment: 'رجّعنا له',
  adjustment_in: 'دخل الصندوق',
  adjustment_out: 'طلع من الصندوق',
};

/** An adjustment is the only movement القايد may delete from the history. */
export function isAdjustment(kind: FundMovementKind): boolean {
  return kind === 'adjustment_in' || kind === 'adjustment_out';
}

/**
 * The month a movement belongs to, as `YYYY-MM` in the device's calendar. The view
 * dates date-only sources at Bahrain midnight, so a device in Bahrain puts each
 * one under the month it happened in.
 *
 * The history groups by this STRING rather than by freshly-built group objects:
 * `<For>` keys on identity, and a string key is identical across refreshes, so a
 * month (and the reconciled rows inside it) survives a refresh instead of being
 * rebuilt.
 */
export function monthKeyOf(movement: Pick<FundMovement, 'occurred_at'>): string {
  const at = new Date(movement.occurred_at);
  return `${at.getFullYear()}-${String(at.getMonth() + 1).padStart(2, '0')}`;
}

/** The first of a `YYYY-MM` month, local — for the heading («سبتمبر ٢٠٢٦»). */
export function monthStart(key: string): Date {
  const [year, month] = key.split('-').map(Number);
  return new Date(year ?? 1970, (month ?? 1) - 1, 1);
}
