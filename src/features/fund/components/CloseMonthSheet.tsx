/**
 * CloseMonthSheet — «سكّر الشهر»: القايد closes the open month, early or on time.
 *
 * Closing is one-way (there is no reopen) but it DESTROYS nothing, so it rides the
 * shared `ConfirmSheet` in its `primary` tone. What this sheet adds on top is the
 * one thing القايد must see before he taps: who has NOT settled. The group decided
 * that unpaid and claimed rows survive a close untouched — the member still owes
 * it, can still claim, and القايد can still confirm on the closed month — so the
 * sheet names those people rather than letting a closed month read as a balanced
 * one. «اللي ما دفع يبقى عليه ويقدر يسدّد بعدين» is the promise it makes, and it is
 * the promise `enforce_payment_update` keeps.
 *
 * The outstanding list comes from the rows the month card already holds (it
 * fetched them to total the أقساط), so opening the sheet costs no round trip. The
 * RPC's own `{unpaid, claimed}` counts are what the success toast reports — those
 * are the server's word at the moment of the close, which can differ from the
 * card's if somebody claimed while the sheet sat open.
 *
 * «Already closed» is not an error to the user: another phone closed it first,
 * so the sheet closes, says so, and asks the card to refresh (`onAlreadyClosed`).
 *
 * Other errors: `ConfirmSheet` toasts `errorMessage` when `onConfirm` throws. That prop
 * is read at catch time, so the mapped line is written into a signal just before
 * the rethrow — the primitive stays one-message-per-sheet and this sheet still
 * says WHICH guard refused (already closed on another phone, never opened…).
 *
 * Default-exported so the month card can `lazy(() => import(...))` it: nobody
 * but القايد, once a month, ever opens it.
 */
import { Lock } from 'lucide-solid';
import { Show, createMemo, createSignal, type Component } from 'solid-js';
import { ConfirmSheet } from '~/components/ui';
import { closeMonth, isMonthAlreadyClosedError, monthErrorMessage } from '~/features/fund/queries';
import type { CloseMonthResult } from '~/features/fund/schema';
import type { MemberPayment } from '~/features/payments/schema';
import { formatMonthYear, parseDateOnly, toArabicDigits } from '~/lib/format';
import { toast } from '~/lib/toast';

export interface CloseMonthSheetProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** The open month being closed — a first-of-month date string (`YYYY-MM-01`). */
  month: string;
  /** The month's payment rows, as the card holds them. Only unsettled ones are listed. */
  rows: readonly MemberPayment[];
  /** Called after a successful close so the card can move on to the next month. */
  onClosed: (result: CloseMonthResult) => void;
  /**
   * The month turned out to be closed ALREADY (another phone got there first).
   * The sheet closes itself; the card should refresh so it moves on too.
   */
  onAlreadyClosed: () => void;
}

/** Names joined the way the majlis lists them: «أحمد، علي، حسن». */
function names(rows: readonly MemberPayment[]): string {
  return rows.map((r) => r.member.display_name).join('، ');
}

const CloseMonthSheet: Component<CloseMonthSheetProps> = (props) => {
  const label = (): string => formatMonthYear(parseDateOnly(props.month));

  const unpaid = createMemo(() => props.rows.filter((r) => r.status === 'unpaid'));
  const claimed = createMemo(() => props.rows.filter((r) => r.status === 'claimed'));
  const allSettled = (): boolean => unpaid().length === 0 && claimed().length === 0;

  const [errorMessage, setErrorMessage] = createSignal('ما زبطت، حاول مرة ثانية.');

  async function confirm(): Promise<void> {
    let result: CloseMonthResult;
    try {
      result = await closeMonth(props.month);
    } catch (error) {
      // Closed from another phone meanwhile: the outcome القايد wanted already
      // happened. Returning (not rethrowing) lets ConfirmSheet close, and the
      // card refreshes onto the next month instead of offering a dead retry.
      if (isMonthAlreadyClosedError(error)) {
        toast.show(
          `${label()} متسكّر من قبل`,
          'info',
          'واحد سكّره من تلفون ثاني — ننقلك للشهر اللي بعده.',
        );
        props.onAlreadyClosed();
        return;
      }
      setErrorMessage(monthErrorMessage(error));
      throw error;
    }

    const outstanding = result.unpaid + result.claimed;
    toast.success(
      `سكّرنا صندوق ${label()}`,
      outstanding > 0
        ? `${toArabicDigits(outstanding)} لسا عليهم — يقدرون يسدّدون بعدين.`
        : 'الكل دفع — الصندوق كامل.',
    );
    // Not awaited: the sheet closes now and the card shows its own skeleton
    // while it loads the next month.
    props.onClosed(result);
  }

  return (
    <ConfirmSheet
      open={props.open}
      onOpenChange={props.onOpenChange}
      title="نسكّر الشهر؟"
      tone="primary"
      body={
        <>
          بتسكّر صندوق <span class="num text-ink font-bold">{label()}</span> وبنعلّم الربع. بعدها ما
          تقدر تعدّل أقساطه، وتقدر تفتح الشهر الجاي على طول.{' '}
          <Show when={allSettled()}>
            <span class="text-ink font-bold">الكل دفع قسطه — الصندوق كامل.</span>
          </Show>
        </>
      }
      consequence={
        allSettled() ? undefined : (
          <>
            <Show when={unpaid().length > 0}>
              لسا ما دفع: <span class="font-bold">{names(unpaid())}</span>.{' '}
            </Show>
            <Show when={claimed().length > 0}>
              قال إنه دفع وينتظر تأكيدك: <span class="font-bold">{names(claimed())}</span>.{' '}
            </Show>
            اللي ما دفع يبقى عليه ويقدر يسدّد بعدين.
          </>
        )
      }
      confirmLabel="سكّر الشهر"
      pendingLabel="نسكّر…"
      cancelLabel="خلّه مفتوح"
      confirmIcon={Lock}
      errorMessage={errorMessage()}
      onConfirm={confirm}
    />
  );
};

export default CloseMonthSheet;
