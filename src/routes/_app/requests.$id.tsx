/**
 * Request detail (طلب) — the destination the request notifications point at.
 *
 * Rows 6, 7 and 9 of docs/notifications-plan.md all link here. They used to link
 * to /requests — the LIST — because this route did not exist, which is exactly
 * the bug plan D2 names: «{name} يقترح ...» landing you on a screen where you
 * still have to find the طلب it meant. With ten members and a scrolling list
 * that is a small annoyance; with a push notification it is the difference
 * between one tap and a hunt.
 *
 * Deliberately thin. RequestCard already owns the whole interaction — proposer,
 * reason, cost, approval progress, the optimistic وافق toggle, and القايد's رفض —
 * so this route is the detail SHELL around it (back link, not-found state,
 * Suspense/ErrorBoundary) and nothing else. Duplicating the card's body here to
 * make the page look "more detailed" would mean two renderings of a طلب that
 * could drift.
 *
 * Data: fetchRequest (keyed on id + user, for myApproval) and fetchDiwaniya (for
 * the approval threshold), both read inside the same <Suspense> so one skeleton
 * gates both.
 */
import { createFileRoute } from '@tanstack/solid-router';
import { ChevronRight, MessageSquarePlus } from 'lucide-solid';
import { Show, createMemo } from 'solid-js';
import { Button, EmptyState, SaduBand, SkeletonCard } from '~/components/ui';
import { fetchDiwaniya } from '~/features/fund/queries';
import { RequestCard } from '~/features/requests/components/RequestCard';
import { fetchRequest } from '~/features/requests/queries';
import { useAuth } from '~/lib/auth';
import { useGoBack } from '~/lib/navigation';
import { createRecordResource } from '~/lib/data';

export const Route = createFileRoute('/_app/requests/$id')({
  component: RequestDetailScreen,
});

/** Inline retry surface for a failed load. */
function SectionError(props: { retry: () => void }) {
  return (
    <EmptyState
      icon={MessageSquarePlus}
      title="ما قدرنا نجيب الطلب"
      description="صار خطأ بسيط — جرّب مرة ثانية."
      action={
        <Button variant="secondary" onClick={() => props.retry()}>
          إعادة المحاولة
        </Button>
      }
    />
  );
}

function RequestDetailScreen() {
  const params = Route.useParams();
  const auth = useAuth();

  // userId falls back to '' — the _app guard guarantees a session, and fetching
  // unconditionally avoids a "not found" flash during the hydration window.
  const requestKey = createMemo(() => ({ id: params().id, userId: auth.user()?.id ?? '' }));
  const request = createRecordResource(
    () => requestKey(),
    (key) => fetchRequest(key.id, key.userId),
  );

  // A record resource, not a plain one: it is read INSIDE the Section below, and
  // a plain resource's refetch would re-suspend that boundary (flashing the
  // screen) even though the request record itself reconciles in place.
  const diwaniya = createRecordResource(fetchDiwaniya);

  /**
   * RequestCard flips وافق optimistically, but the server may promote the طلب to
   * 'approved' on the threshold-th approval — a roll-up the local flip cannot
   * reproduce. The refresh reconciles into the record on screen, so the count
   * and the badge change in place instead of the screen re-mounting.
   */
  async function refresh(): Promise<void> {
    await Promise.all([request.refresh(), diwaniya.refresh()]);
  }

  // Back = where you CAME FROM (this screen opens from several places), falling
  // back to the list when it was opened directly. See lib/navigation.
  const goBack = useGoBack('/requests', 'الطلبات');

  return (
    <>
      <SaduBand />
      <main class="flex flex-col gap-[18px] px-[18px] py-6">
        {/* Back — RTL: the chevron points to the inline-end (right). */}
        <button
          type="button"
          onClick={goBack.back}
          class="text-ink-soft inline-flex min-h-[44px] items-center gap-1.5 self-start text-[13px] font-bold"
        >
          <ChevronRight size="1.1em" aria-hidden="true" />
          {goBack.label()}
        </button>

        <request.Section
          skeleton={<SkeletonCard lines={4} />}
          error={(retry) => <SectionError retry={retry} />}
        >
          {/* The threshold loads under THIS section's skeleton and retry — see
              lib/data's Sync: a resource is only ever read inside a Section. */}
          <diwaniya.Sync />
          <Show
            when={request.value()}
            fallback={
              <EmptyState
                icon={MessageSquarePlus}
                title="ما لقينا الطلب"
                description="يمكن انلغى أو الرابط غلط."
                action={
                  <Button variant="secondary" onClick={goBack.back}>
                    رجوع للطلبات
                  </Button>
                }
              />
            }
          >
            {(req) => (
              <RequestCard
                request={req()}
                threshold={diwaniya.value()?.approval_threshold ?? 0}
                onChanged={() => void refresh()}
                // Deleting from HERE can't just refetch — the طلب is gone, so
                // this screen would settle on its "ما لقينا الطلب" state. Go
                // back to the list instead.
                onDeleted={goBack.back}
              />
            )}
          </Show>
        </request.Section>
      </main>
    </>
  );
}
