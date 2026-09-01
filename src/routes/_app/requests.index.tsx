/**
 * Requests (الطلبات) — design-system FEATURES §6.
 *
 * A member proposes a purchase; once approvals reach the diwaniya's snapshotted
 * threshold a server trigger promotes the request to 'approved' and creates a
 * planned_spending row. This screen lists every request (OPEN first, then
 * approved, then rejected, each newest-first) and lets members cast/withdraw
 * their approval optimistically; admins (القايد) can reject open requests, and
 * can delete any request outright (confirm sheet, from inside RequestCard).
 *
 * The list + the threshold (from the diwaniya) are read through createResource
 * and wrapped in their own <Suspense> skeleton + <ErrorBoundary> retry. The
 * "اطلب شي" CTA opens the CreateRequestSheet; on create/approve/withdraw/reject
 * the list refetches so the server's authoritative state (count + promotion) is
 * reflected. Amounts/counts always route through lib/format.
 */
import { createFileRoute, useNavigate } from '@tanstack/solid-router';
import { Inbox, MessageSquarePlus, Plus } from 'lucide-solid';
import {
  ErrorBoundary,
  For,
  Show,
  Suspense,
  createEffect,
  createMemo,
  createResource,
  createSignal,
  useTransition,
} from 'solid-js';
import { Button, EmptyState, SaduBand, SkeletonCard } from '~/components/ui';
import { CreateRequestSheet } from '~/features/requests/components/CreateRequestSheet';
import { RequestCard } from '~/features/requests/components/RequestCard';
import { fetchRequests } from '~/features/requests/queries';
import type { RequestWithMeta } from '~/features/requests/schema';
import { fetchDiwaniya } from '~/features/fund/queries';
import { useAuth } from '~/lib/auth';

/** `?create=1` (from the Home quick action / FAB) opens the create sheet on arrival. */
interface RequestsSearch {
  create?: true;
}

export const Route = createFileRoute('/_app/requests/')({
  validateSearch: (search: Record<string, unknown>): RequestsSearch => ({
    create: search.create === true || search.create === '1' ? true : undefined,
  }),
  component: RequestsScreen,
});

/** Sort rank by status — OPEN first, then approved, then rejected. */
const STATUS_RANK: Record<RequestWithMeta['status'], number> = {
  open: 0,
  approved: 1,
  rejected: 2,
};

/** Small inline retry surface for a section that failed to load. */
function SectionError(props: { reset: () => void }) {
  return (
    <EmptyState
      icon={Inbox}
      title="ما قدرنا نجيب الطلبات"
      description="صار خطأ بسيط — جرّب مرة ثانية."
      action={
        <Button variant="secondary" onClick={() => props.reset()}>
          إعادة المحاولة
        </Button>
      }
    />
  );
}

function RequestsScreen() {
  const auth = useAuth();
  const navigate = useNavigate();

  // The diwaniya carries the approval_threshold used in "X من Y موافقات".
  const [diwaniya, diwaniyaActions] = createResource(fetchDiwaniya);

  // Requests for the current user (carries myApproval). Keyed on the user id so
  // it refetches if the session changes.
  const [requests, requestsActions] = createResource(
    () => auth.user()?.id ?? null,
    (id) => fetchRequests(id),
  );

  // The query's status order is alphabetical, so sort client-side: open first,
  // then approved, then rejected; newest-first within each group.
  const sorted = createMemo<RequestWithMeta[]>(() =>
    [...(requests() ?? [])].sort((a, b) => {
      const byStatus = STATUS_RANK[a.status] - STATUS_RANK[b.status];
      if (byStatus !== 0) return byStatus;
      return b.created_at.localeCompare(a.created_at);
    }),
  );

  const threshold = (): number => diwaniya()?.approval_threshold ?? 0;

  const [createOpen, setCreateOpen] = createSignal(false);

  // Deep-link: open the create sheet straight away, then strip the param so a
  // refresh / back-nav doesn't reopen it.
  const search = Route.useSearch();
  createEffect(() => {
    if (!search().create) return;
    setCreateOpen(true);
    void navigate({ to: '/requests', search: {}, replace: true });
  });

  // Refetches run inside a transition so the authoritative state (server count +
  // any threshold promotion) lands WITHOUT re-suspending the list <Suspense> and
  // flashing its skeletons. The optimistic overlay in RequestCard already shows
  // the count/myApproval change instantly; this just reconciles underneath.
  const [, startReconcile] = useTransition();

  /** After create/approve/withdraw/reject: refetch the list (and threshold). */
  function refetchAll(): Promise<void> {
    return startReconcile(() => {
      void requestsActions.refetch();
      void diwaniyaActions.refetch();
    });
  }

  return (
    <>
      <SaduBand />
      <main class="flex flex-col gap-[18px] px-[18px] py-6">
        <h1 class="font-heading text-maroon text-3xl font-bold">الطلبات</h1>

        {/* Propose CTA */}
        <Button variant="primary" fullWidth leadingIcon={Plus} onClick={() => setCreateOpen(true)}>
          اطلب شي
        </Button>

        {/* Requests list */}
        <section class="flex flex-col gap-2.5" aria-label="قائمة الطلبات">
          <ErrorBoundary fallback={(_err, reset) => <SectionError reset={reset} />}>
            <Suspense
              fallback={
                <div class="flex flex-col gap-2.5">
                  <For each={[0, 1, 2]}>{() => <SkeletonCard lines={3} />}</For>
                </div>
              }
            >
              {/* Read both resources here so they gate the same skeleton: the
                  diwaniya read (compared to undefined so a missing config row —
                  resolved null — still counts as loaded) gates on the config
                  resource, sorted() reads the requests resource. */}
              <Show
                when={diwaniya() !== undefined && sorted().length > 0}
                fallback={
                  <EmptyState
                    icon={MessageSquarePlus}
                    title="ما فيه طلبات"
                    description="تبي شي للديوانية؟ اطلبه وخلّ الجماعة يوافقون 🤝"
                    action={
                      <Button variant="gold" leadingIcon={Plus} onClick={() => setCreateOpen(true)}>
                        اطلب شي
                      </Button>
                    }
                  />
                }
              >
                <For each={sorted()}>
                  {(request) => (
                    <RequestCard
                      request={request}
                      threshold={threshold()}
                      onChanged={() => void refetchAll()}
                    />
                  )}
                </For>
              </Show>
            </Suspense>
          </ErrorBoundary>
        </section>
      </main>

      {/* Propose-a-request sheet. */}
      <CreateRequestSheet
        open={createOpen()}
        onOpenChange={setCreateOpen}
        onCreated={() => void refetchAll()}
      />
    </>
  );
}
