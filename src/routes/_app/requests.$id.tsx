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
import { createFileRoute, useNavigate } from '@tanstack/solid-router';
import { ChevronRight, MessageSquarePlus } from 'lucide-solid';
import { ErrorBoundary, Show, Suspense, createResource, useTransition } from 'solid-js';
import { Button, EmptyState, SaduBand, SkeletonCard } from '~/components/ui';
import { fetchDiwaniya } from '~/features/fund/queries';
import { RequestCard } from '~/features/requests/components/RequestCard';
import { fetchRequest } from '~/features/requests/queries';
import { useAuth } from '~/lib/auth';

export const Route = createFileRoute('/_app/requests/$id')({
  component: RequestDetailScreen,
});

/** Inline retry surface for a failed load. */
function SectionError(props: { reset: () => void }) {
  return (
    <EmptyState
      icon={MessageSquarePlus}
      title="ما قدرنا نجيب الطلب"
      description="صار خطأ بسيط — جرّب مرة ثانية."
      action={
        <Button variant="secondary" onClick={() => props.reset()}>
          إعادة المحاولة
        </Button>
      }
    />
  );
}

function RequestDetailScreen() {
  const params = Route.useParams();
  const auth = useAuth();
  const navigate = useNavigate();

  // userId falls back to '' — the _app guard guarantees a session, and fetching
  // unconditionally avoids a "not found" flash during the hydration window.
  const [request, requestActions] = createResource(
    () => ({ id: params().id, userId: auth.user()?.id ?? '' }),
    (key) => fetchRequest(key.id, key.userId),
  );

  const [diwaniya, diwaniyaActions] = createResource(fetchDiwaniya);

  // RequestCard flips وافق optimistically, but the server may promote the طلب to
  // 'approved' on the threshold-th approval — a roll-up the optimistic flip
  // cannot reproduce. Reconcile inside a transition so the authoritative state
  // lands WITHOUT re-suspending this screen and flashing its skeleton.
  const [, startReconcile] = useTransition();

  function refetch(): Promise<void> {
    return startReconcile(() => {
      void requestActions.refetch();
      void diwaniyaActions.refetch();
    });
  }

  function goBack(): void {
    void navigate({ to: '/requests' });
  }

  return (
    <>
      <SaduBand />
      <main class="flex flex-col gap-[18px] px-[18px] py-6">
        {/* Back — RTL: the chevron points to the inline-end (right). */}
        <button
          type="button"
          onClick={goBack}
          class="text-ink-soft inline-flex min-h-[44px] items-center gap-1.5 self-start text-[13px] font-bold"
        >
          <ChevronRight size="1.1em" aria-hidden="true" />
          الطلبات
        </button>

        <ErrorBoundary fallback={(_err, reset) => <SectionError reset={reset} />}>
          <Suspense fallback={<SkeletonCard lines={4} />}>
            {/* Both resources are read in the `when`, so one skeleton gates both.
                diwaniya is compared to undefined, not truthiness: a missing config
                row resolves to null and still counts as loaded. */}
            <Show
              when={diwaniya() !== undefined && request()}
              fallback={
                <EmptyState
                  icon={MessageSquarePlus}
                  title="ما لقينا الطلب"
                  description="يمكن انلغى أو الرابط غلط."
                  action={
                    <Button variant="secondary" onClick={goBack}>
                      رجوع للطلبات
                    </Button>
                  }
                />
              }
            >
              {(req) => (
                <RequestCard
                  request={req()}
                  threshold={diwaniya()?.approval_threshold ?? 0}
                  onChanged={() => void refetch()}
                  // Deleting from HERE can't just refetch — the طلب is gone, so
                  // this screen would settle on its "ما لقينا الطلب" state. Go
                  // back to the list instead.
                  onDeleted={goBack}
                />
              )}
            </Show>
          </Suspense>
        </ErrorBoundary>
      </main>
    </>
  );
}
