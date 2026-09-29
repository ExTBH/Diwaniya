/**
 * Notifications (التذكيرات) — design-system §12.
 *
 * The member's reminders, newest first, grouped into اليوم / قبل. Each row is a
 * type-based IconTile + title/body + relative time, with a gold unread dot when
 * unread and a small dismiss (X) affordance. Tapping a row marks it read and
 * navigates to its url. A "علّم الكل مقروء" text button appears while anything is
 * unread — and once nothing is unread it gives way to "امسح الكل". BOTH deletes
 * confirm: clearing the list obviously, but the per-row X too — it is a 44px
 * target a thumb-width from the row it belongs to, and a dismissed reminder is
 * gone from the database, not archived. When push is supported but not yet
 * granted, a "فعّل التنبيهات" card lets the member enable web push.
 *
 * The list is a createListResource keyed on the user id, rendered inside its own
 * `<items.Section>` skeleton + retry. Mutations do NOT refetch: they patch or
 * drop the affected ROW (see applyLocal), so marking one reminder read updates
 * that row's gold dot and nothing else — no round trip, no re-suspend, and the
 * rest of the list isn't even touched. Only a FAILED write refreshes, to snap
 * back to server truth. The app-icon badge tracks the unread count via the
 * capability helper (a no-op when unsupported). All numbers go through
 * lib/format — never raw digits in the UI.
 */
import { createFileRoute, useNavigate } from '@tanstack/solid-router';
import {
  BadgeCheck,
  Bell,
  BellRing,
  CalendarClock,
  CalendarX,
  CheckCircle,
  ClipboardCheck,
  Coins,
  ClipboardX,
  Crown,
  Dices,
  Hourglass,
  Inbox,
  MessageSquarePlus,
  PartyPopper,
  PieChart,
  Receipt,
  RotateCcw,
  ShoppingCart,
  Trash2,
  Trophy,
  UserPlus,
  Vote,
  Wallet,
  X,
  XCircle,
  Zap,
} from 'lucide-solid';
import type { LucideIcon } from 'lucide-solid';
import { For, Show, createEffect, createMemo, createResource, createSignal } from 'solid-js';
import {
  Button,
  Card,
  ConfirmSheet,
  EmptyState,
  IconTile,
  SaduBand,
  SkeletonCard,
} from '~/components/ui';
import {
  dismiss,
  dismissAll,
  fetchNotifications,
  markAllRead,
  markRead,
} from '~/features/notifications/queries';
import type { Notification, NotificationType } from '~/features/notifications/schema';
import { useAuth } from '~/lib/auth';
import { setBadge, clearBadge } from '~/lib/capabilities';
import { createListResource } from '~/lib/data';
import { formatRelativeTime, isToday, toArabicDigits } from '~/lib/format';
import { getPushStatus, subscribeToPush } from '~/lib/push';
import { toast } from '~/lib/toast';

export const Route = createFileRoute('/_app/notifications')({
  component: NotificationsScreen,
});

/**
 * type → Lucide icon (design-system §12 iconography).
 *
 * Each type takes its FEATURE's icon from `iconography.map` in
 * design/design-system.json (payments → wallet, votes → vote, events →
 * party-popper, requests → message-square-plus, rotation → dices, instant votes →
 * zap, matching /more), so a notification is recognisable as belonging to the
 * screen it opens. The exceptions are the OUTCOME notifications — approved,
 * rejected, confirmed, closed, resolved — where what HAPPENED matters more than
 * which screen it came from, so they carry a status icon instead.
 *
 * Exhaustive by construction: `Record<NotificationType, …>` means a type added to
 * notificationTypeSchema without an icon here fails typecheck.
 */
const TYPE_ICON: Record<NotificationType, LucideIcon> = {
  payment_due: Wallet,
  vote_created: Vote,
  vote_closing: Vote,
  event_tomorrow: PartyPopper,
  request_approved: CheckCircle,
  rotation_drawn: Dices,
  chore_assigned: ClipboardCheck,
  generic: Bell,
  instant_vote_created: Zap,
  request_created: MessageSquarePlus,
  request_rejected: XCircle,
  month_opened: Wallet,
  payment_confirmed: BadgeCheck,
  event_created: PartyPopper,
  payment_claim_pending: Hourglass,
  chore_overdue: ClipboardX,
  // Both "the result is in" — the titles («طلعت النتيجة» / «طلع الاختيار»)
  // disambiguate, the icon says the same thing about both.
  vote_closed: Trophy,
  instant_vote_result: Trophy,
  request_promoted: ShoppingCart,
  // Links to /budget, so it takes the design system's budget icon.
  month_closed: PieChart,
  event_updated: CalendarClock,
  spending_added: Receipt,
  member_joined: UserPlus,
  // Crown is already the admin badge elsewhere in the app.
  admin_granted: Crown,
  request_reopened: RotateCcw,
  // design-system iconography.map → plannedDue / plannedOverdue.
  planned_due: CalendarClock,
  planned_overdue: CalendarX,
  // Money back INTO a member's hand from the صندوق — design-system iconography.map → fund.
  spending_repaid: Coins,
};

/** Small inline retry surface for the list when it fails to load. */
function SectionError(props: { retry: () => void }) {
  return (
    <EmptyState
      icon={Inbox}
      title="ما قدرنا نجيب التذكيرات"
      description="صار خطأ بسيط — جرّب مرة ثانية."
      action={
        <Button variant="secondary" onClick={() => props.retry()}>
          إعادة المحاولة
        </Button>
      }
    />
  );
}

/**
 * "فعّل التنبيهات" — shown only when this device is genuinely NOT subscribed
 * (`getPushStatus()` → 'off'), not merely when permission isn't granted: a device
 * can have permission and still have no usable subscription/row.
 */
function EnablePushCard(props: { onDone: () => void }) {
  const [busy, setBusy] = createSignal(false);
  // null until the member acts, then a warm result line.
  const [result, setResult] = createSignal<'granted' | 'denied' | 'failed' | null>(null);

  const onEnable = async (): Promise<void> => {
    setBusy(true);
    setResult(null);
    const res = await subscribeToPush();
    setBusy(false);
    setResult(res.ok ? 'granted' : res.reason === 'denied' ? 'denied' : 'failed');
    props.onDone();
  };

  return (
    <Card>
      <div class="flex items-start gap-3">
        <IconTile icon={BellRing} />
        <div class="flex min-w-0 flex-1 flex-col gap-1">
          <p class="text-ink text-[14px] font-bold">خلّنا نوصلك التنبيهات</p>
          <p class="text-ink-soft text-[12px] leading-relaxed">
            فعّل التنبيهات وتوصلك أول بأول — قسط، تصويت، مناسبة، وكل اللي يهمك.
          </p>
          <Show when={result() === 'granted'}>
            <p class="text-ink-soft mt-1 text-[12px] leading-relaxed">
              تمام! من الحين بتوصلك التنبيهات على جهازك 🎉
            </p>
          </Show>
          <Show when={result() === 'denied'}>
            <p class="text-ink-soft mt-1 text-[12px] leading-relaxed">
              التنبيهات مرفوضة من إعدادات جهازك — افتح الإعدادات وسمّح لنا عشان توصلك 🙏
            </p>
          </Show>
          <Show when={result() === 'failed'}>
            <p class="text-ink-soft mt-1 text-[12px] leading-relaxed">
              ما ضبطت معانا هالمرة — جرّب مرة ثانية بعد شوي.
            </p>
          </Show>
          <Show when={result() !== 'granted'}>
            <div class="mt-2">
              <Button onClick={() => void onEnable()} disabled={busy()}>
                {busy() ? 'لحظة…' : 'فعّل التنبيهات'}
              </Button>
            </div>
          </Show>
        </div>
      </div>
    </Card>
  );
}

/** One notification as a ListRow-style card. */
function NotificationRow(props: {
  item: Notification;
  onOpen: (n: Notification) => void;
  onDismiss: (n: Notification) => void;
}) {
  const when = createMemo(() => formatRelativeTime(new Date(props.item.created_at)));

  return (
    <div class="rounded-card border-line bg-surface relative flex items-center gap-3 border p-[11px_13px]">
      <button
        type="button"
        class="flex min-w-0 flex-1 items-center gap-3 text-start"
        onClick={() => props.onOpen(props.item)}
      >
        <IconTile icon={TYPE_ICON[props.item.type]} />
        <span class="flex min-w-0 flex-1 flex-col gap-0.5">
          <span class="flex items-center gap-2">
            <Show when={!props.item.read}>
              <span
                class="block h-2 w-2 shrink-0 rounded-full"
                style={{ 'background-color': 'var(--gold-bright)' }}
                aria-label="غير مقروء"
              />
            </Show>
            <span class="text-ink truncate text-[13px] font-bold">{props.item.title}</span>
          </span>
          <Show when={props.item.body}>
            {(body) => <span class="text-ink-soft truncate text-[11px] font-medium">{body()}</span>}
          </Show>
          <span class="text-ink-soft text-[11px]">{when()}</span>
        </span>
      </button>

      <button
        type="button"
        class="text-ink-soft inline-flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center"
        aria-label="احذف التذكير"
        onClick={() => props.onDismiss(props.item)}
      >
        <X size="1.1em" />
      </button>
    </div>
  );
}

function NotificationsScreen() {
  const auth = useAuth();
  const navigate = useNavigate();
  const userId = createMemo(() => auth.user()?.id ?? null);

  // List keyed on the user id; a null source means it simply doesn't fetch.
  // Every mutation below writes THIS list directly — see applyLocal.
  const items = createListResource(
    () => userId(),
    (id: string) => fetchNotifications(id),
  );

  // "نمسح كل التذكيرات؟" confirm sheet.
  const [confirmClear, setConfirmClear] = createSignal(false);

  const unreadCount = createMemo(() => items.rows().filter((n) => !n.read).length);

  // Keep the app-icon badge in sync with the unread count (no-op when unsupported).
  createEffect(() => {
    const count = unreadCount();
    if (count > 0) setBadge(count);
    else clearBadge();
  });

  const today = createMemo<readonly Notification[]>(() =>
    items.rows().filter((n) => isToday(new Date(n.created_at))),
  );
  const earlier = createMemo<readonly Notification[]>(() =>
    items.rows().filter((n) => !isToday(new Date(n.created_at))),
  );

  // Push enable affordance, driven by the REAL subscription state (browser
  // subscription + DB row), not by Notification.permission. `.state`/`.latest` are
  // read instead of calling the resource so a pending check never suspends the
  // whole screen behind a card that is usually hidden.
  const [pushStatus, { refetch: refetchPush }] = createResource(getPushStatus);
  const showPushCard = createMemo(
    () => pushStatus.state === 'ready' && pushStatus.latest?.state === 'off',
  );

  /**
   * Every mutation here writes the list LOCALLY and leaves it there.
   *
   * It used to `refetch()`, which reads as the whole page reloading: dismissing
   * one reminder swapped the entire list for the skeleton and rebuilt it. Now
   * `apply` touches only the rows that changed — a read flips one row's `read`
   * field, a dismiss drops one row's DOM node — with no round trip.
   *
   * On failure we refresh instead of stitching the old list back: the server is
   * the authority on what a failed write left behind, and the refresh no longer
   * costs a skeleton. The member is told either way, so the UI never quietly
   * disagrees with the database.
   */
  function applyLocal(apply: () => void, write: () => Promise<void>): void {
    apply();
    void write().catch(() => {
      void items.refresh();
      toast.error('ما ضبطت، حاول مرة ثانية.');
    });
  }

  const onOpen = (n: Notification): void => {
    if (!n.read) {
      applyLocal(
        () => items.patch(n.id, { read: true }),
        () => markRead(n.id),
      );
    }
    if (n.url) void navigate({ to: n.url });
  };

  // A dismiss is a delete, so it confirms — see the module docstring.
  const [dismissTarget, setDismissTarget] = createSignal<Notification | null>(null);

  const onDismiss = (n: Notification): void => {
    setDismissTarget(n);
  };

  const onConfirmDismiss = (): void => {
    const target = dismissTarget();
    if (!target) return;
    applyLocal(
      () => items.remove(target.id),
      () => dismiss(target.id),
    );
  };

  const onMarkAll = (): void => {
    const id = userId();
    if (!id) return;
    const unread = items.rows().filter((row) => !row.read);
    applyLocal(
      () => unread.forEach((row) => items.patch(row.id, { read: true })),
      () => markAllRead(id),
    );
  };

  /**
   * "امسح الكل" — offered only once nothing is unread, so it can never bin a
   * reminder the member hasn't seen. Confirmed first: it clears the whole list
   * and there is no undo.
   */
  const onDeleteAll = (): void => {
    const id = userId();
    if (!id) return;
    const all = items.rows().map((row) => row.id);
    applyLocal(
      () => all.forEach((rowId) => items.remove(rowId)),
      () => dismissAll(id),
    );
  };

  return (
    <>
      <SaduBand />
      <main class="flex flex-col gap-[14px] px-[18px] py-6">
        <header class="flex items-center justify-between gap-3">
          <h1 class="font-heading text-maroon text-3xl font-bold">التذكيرات</h1>
          {/* One slot, two states: while anything is unread the action is to
              read it; once it's all read the only thing left to do with the
              list is clear it. */}
          <Show
            when={unreadCount() > 0}
            fallback={
              <Show when={items.rows().length > 0}>
                <button
                  type="button"
                  class="text-ink-soft inline-flex min-h-[44px] items-center gap-1.5 px-1 text-[13px] font-bold"
                  onClick={() => setConfirmClear(true)}
                >
                  <Trash2 size="1.05em" aria-hidden="true" />
                  امسح الكل
                </button>
              </Show>
            }
          >
            <button
              type="button"
              class="text-maroon inline-flex min-h-[44px] items-center px-1 text-[13px] font-bold"
              onClick={onMarkAll}
            >
              علّم الكل مقروء
            </button>
          </Show>
        </header>

        <Show when={showPushCard()}>
          <EnablePushCard onDone={() => void refetchPush()} />
        </Show>

        <items.Section
          skeleton={<SkeletonCard lines={4} />}
          error={(retry) => <SectionError retry={retry} />}
        >
          <Show
            when={items.rows().length > 0}
            fallback={
              <EmptyState
                icon={Bell}
                title="ما عندك تذكيرات 🌙"
                description="أول ما يصير شي يهمك بنوصلك خبر هني."
              />
            }
          >
            <div class="flex flex-col gap-[14px]">
              <Show when={today().length > 0}>
                <section class="flex flex-col gap-[9px]">
                  <h2 class="text-ink-soft px-1 text-[12px] font-bold">
                    اليوم · {toArabicDigits(today().length)}
                  </h2>
                  <For each={today()}>
                    {(item) => (
                      <NotificationRow item={item} onOpen={onOpen} onDismiss={onDismiss} />
                    )}
                  </For>
                </section>
              </Show>

              <Show when={earlier().length > 0}>
                <section class="flex flex-col gap-[9px]">
                  <h2 class="text-ink-soft px-1 text-[12px] font-bold">قبل</h2>
                  <For each={earlier()}>
                    {(item) => (
                      <NotificationRow item={item} onOpen={onOpen} onDismiss={onDismiss} />
                    )}
                  </For>
                </section>
              </Show>
            </div>
          </Show>
        </items.Section>
      </main>

      {/* One reminder. Small, but still a delete — the row's X used to fire it. */}
      <ConfirmSheet
        open={dismissTarget() !== null}
        onOpenChange={(open) => {
          if (!open) setDismissTarget(null);
        }}
        title="نمسح التذكير؟"
        body={
          <>
            <span class="text-ink font-bold">{dismissTarget()?.title}</span> بينمسح من تذكيراتك وما
            فيه رجعة.
          </>
        }
        confirmLabel="امسحه"
        confirmIcon={Trash2}
        onConfirm={onConfirmDismiss}
      />

      {/* Clearing the whole list has no undo, so it gets a confirm — the same
          bottom-sheet shape the other destructive flows use. */}
      <ConfirmSheet
        open={confirmClear()}
        onOpenChange={setConfirmClear}
        title="نمسح كل التذكيرات؟"
        body={
          <>
            بتنمسح كل التذكيرات عندك — {toArabicDigits(items.rows().length)} تذكير. ما فيه رجعة، بس
            ما بتفوتك أي شي جاي.
          </>
        }
        confirmLabel="امسحها كلها"
        cancelLabel="لا، خلّها"
        confirmIcon={Trash2}
        onConfirm={onDeleteAll}
      />
    </>
  );
}
