/**
 * Home (البيت) — the landing screen. Header (wordmark + warm greeting + notifications
 * bell), the صندوق الشهر hero pot with the كم في الصندوق line under it, four quick actions, the الكبار هالشهر draw, the
 * المناسبة الجاية event section, and the آخر المصاريف recent-spending section.
 *
 * Data: createResource over the fund queries. The month key is fetched first
 * (fetchCurrentFundMonth → string | null); the summary and الكبار resources are
 * driven off that month and only run when a month is open — passing `false`/`null`
 * as the source keeps a resource un-fetched, so fetchFundSummary is never called
 * with a null month. Every resource-reading section is wrapped in <Suspense>
 * (skeleton fallback) + <ErrorBoundary> (retry).
 */
import { createFileRoute, useNavigate } from '@tanstack/solid-router';
import { Bell, Inbox } from 'lucide-solid';
import {
  ErrorBoundary,
  Match,
  Show,
  Suspense,
  Switch,
  createEffect,
  createMemo,
  createResource,
  createSignal,
  lazy,
} from 'solid-js';
import { Button, EmptyState, IconTile, SaduBand, SkeletonCard } from '~/components/ui';
import { FundPotCard } from '~/features/fund/components/FundPotCard';
import { fetchCurrentFundMonth, fetchFundSummary } from '~/features/fund/queries';
import { NextEventSection, QuickActions, RecentSpendingSection } from '~/features/home/components';
import { EditProfileSheet } from '~/features/profile/components/EditProfileSheet';
import { fetchUnreadCount } from '~/features/notifications/queries';
import { MajorMembersCard } from '~/features/payments/components/MajorMembersCard';
import { fetchMonthMajors } from '~/features/payments/queries';
import { useAuth } from '~/lib/auth';
import { clearBadge, setBadge } from '~/lib/capabilities';

/**
 * "تصويت ناطرك" — the one open vote still waiting on this member, votable inline.
 * Lazily imported so the votes feature (queries + schema + ballot cards) stays in
 * its own async chunk and out of Home's initial chunk.
 */
const PendingVoteSection = lazy(() => import('~/features/votes/components/PendingVoteSection'));

/**
 * «في الصندوق …» — the one line under the fund card: the total the diwaniya holds
 * (and what it owes members), tapping through to /money. Lazily imported so the
 * fund-balance feature stays in its own chunk; silent (no skeleton, no error).
 */
const HomeFundLine = lazy(() => import('~/features/fund-balance/components/HomeFundLine'));

export const Route = createFileRoute('/_app/')({
  component: Home,
});

/** First word of the display name — keeps the greeting short and personal. */
function firstName(name: string | undefined): string {
  if (!name) return 'الغالي';
  return name.trim().split(/\s+/)[0] ?? name;
}

/** Small inline retry surface for a section that failed to load. */
function SectionError(props: { reset: () => void }) {
  return (
    <EmptyState
      icon={Inbox}
      title="ما قدرنا نجيب البيانات"
      description="صار خطأ بسيط — جرّب مرة ثانية."
      action={
        <Button variant="secondary" onClick={() => props.reset()}>
          إعادة المحاولة
        </Button>
      }
    />
  );
}

function Home() {
  const auth = useAuth();
  const navigate = useNavigate();
  const greetingName = createMemo(() => firstName(auth.profile()?.display_name));

  // Unread notifications — drives the bell dot and the app-icon badge. Keyed on the
  // user id so a null source simply doesn't fetch.
  const userId = createMemo(() => auth.user()?.id ?? null);
  const [unreadCount] = createResource(userId, (id) => fetchUnreadCount(id));
  const hasUnread = createMemo(() => (unreadCount() ?? 0) > 0);

  // Mirror the unread count onto the app-icon badge (no-op when unsupported).
  createEffect(() => {
    const count = unreadCount() ?? 0;
    if (count > 0) setBadge(count);
    else clearBadge();
  });

  // 1) The open month (or null). Drives every dependent resource. State-guarded
  //    so the resource is only ever READ once it's settled: it feeds resource
  //    sources at component scope, outside the section <Suspense> boundaries,
  //    where a pending read would register with the route-level Suspense (wedging
  //    the pending screen if the fetch fails) and an errored read would throw past
  //    the section boundaries. Loading/error states render off `monthData.state`.
  const [monthData, monthActions] = createResource(fetchCurrentFundMonth);
  const month = (): string | null =>
    monthData.state === 'ready' ? (monthData()?.month ?? null) : null;

  // 2) Summary + rotation — keyed off the month. A null/false source key means the
  //    resource simply doesn't fetch, so we never call the fetchers without a month.
  const [summary] = createResource(month, (m) => fetchFundSummary(m));
  // الكبار هالشهر — the members MARKED كبار on the month's composition, each with
  // their own قسط (the mark lives on the payment row now, not a rotation table).
  const [majors] = createResource(month, (m) => fetchMonthMajors(m));

  // Onboarding: a member's name + phone are required. New members (invited with
  // just an email) land here with an incomplete profile — force the edit sheet
  // open and keep it non-dismissable until both are filled.
  const needsOnboarding = createMemo<boolean>(() => {
    const p = auth.profile();
    return !!p && (!p.display_name?.trim() || !p.phone?.trim());
  });
  const [editOpen, setEditOpen] = createSignal(false);
  createEffect(() => {
    if (needsOnboarding()) setEditOpen(true);
  });

  return (
    <>
      <SaduBand />
      <main class="flex flex-col gap-[18px] px-[18px] py-6">
        {/* Header — wordmark, warm greeting, notifications bell (dot static for now). */}
        <header class="flex items-start justify-between gap-3">
          <div class="flex flex-col gap-1">
            <h1 class="font-heading text-maroon text-3xl font-bold">الديوانية</h1>
            <p class="text-ink-soft text-sm">هلا والله يا {greetingName()} 👋</p>
          </div>
          <button
            type="button"
            class="relative inline-flex min-h-[44px] min-w-[44px] items-center justify-center"
            aria-label="التنبيهات"
            onClick={() => void navigate({ to: '/notifications' })}
          >
            <IconTile icon={Bell} size={42} />
            {/* Unread dot — shown when the member has unread notifications. */}
            <Show when={hasUnread()}>
              <span
                class="border-bg absolute end-1 top-1 block h-2.5 w-2.5 rounded-full border-2"
                style={{ 'background-color': 'var(--gold-bright)' }}
                aria-hidden="true"
              />
            </Show>
          </button>
        </header>

        {/* Fund pot hero — the month gate renders off monthData.state (reading
            .state never suspends or throws): errored → retry, loading → skeleton,
            no open month → empty state, open month → the summary card. */}
        <ErrorBoundary fallback={(_err, reset) => <SectionError reset={reset} />}>
          <Switch
            fallback={
              <EmptyState
                icon={Inbox}
                title="ما فتح صندوق هالشهر بعد"
                description="أول ما القايد يفتح صندوق الشهر بيبيّن هني 🤝"
              />
            }
          >
            <Match when={monthData.state === 'errored'}>
              <SectionError reset={() => void monthActions.refetch()} />
            </Match>
            <Match when={monthData.state !== 'ready'}>
              <SkeletonCard lines={3} />
            </Match>
            <Match when={month()}>
              <Suspense fallback={<SkeletonCard lines={3} />}>
                <Show when={summary()}>{(s) => <FundPotCard summary={s()} />}</Show>
              </Suspense>
            </Match>
          </Switch>
        </ErrorBoundary>

        {/* كم في الصندوق — independent of the month (the fund carries over), so it
            shows even before a month is open. A bare <Suspense>: the line renders
            nothing until it has a number, and never holds Home up. */}
        <Suspense>
          <HomeFundLine />
        </Suspense>

        {/* Quick actions — static, no data. */}
        <QuickActions />

        {/* تصويت ناطرك — vote straight from Home. The lazy chunk gets a bare
            <Suspense> (no fallback): the section hides itself when nothing is
            pending, so Home must show nothing at all until it resolves. */}
        <Suspense>
          <PendingVoteSection />
        </Suspense>

        {/* الكبار هالشهر — own Suspense + ErrorBoundary; only when a month is open. */}
        <Show when={month()}>
          <ErrorBoundary fallback={(_err, reset) => <SectionError reset={reset} />}>
            <Suspense fallback={<SkeletonCard lines={3} />}>
              <Show when={majors()}>{(rows) => <MajorMembersCard members={rows()} />}</Show>
            </Suspense>
          </ErrorBoundary>
        </Show>

        {/* Next event + recent spending — each owns its resource/Suspense/error. */}
        <NextEventSection />
        <RecentSpendingSection />
      </main>

      {/* First-run / incomplete-profile onboarding — name + phone are required. */}
      <EditProfileSheet
        open={editOpen()}
        profile={auth.profile()}
        onboarding={needsOnboarding()}
        onOpenChange={(o) => {
          // Can't dismiss while the profile is still incomplete.
          if (!o && needsOnboarding()) return;
          setEditOpen(o);
        }}
        onSaved={() => setEditOpen(false)}
      />
    </>
  );
}
