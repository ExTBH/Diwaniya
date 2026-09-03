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
 * The list is a createListResource and the threshold (from the diwaniya) a
 * plain resource, both read inside the list's own `<requests.Section>` skeleton
 * + retry. The "اطلب شي" CTA opens the CreateRequestSheet; approve / withdraw /
 * reject refresh the list so the server's authoritative state (count +
 * promotion) lands — reconciled ROW BY ROW, so the card that changed updates and
 * the rest of the list doesn't move. A delete just drops that row. Amounts and
 * counts always route through lib/format.
 */
import { createFileRoute, useNavigate } from '@tanstack/solid-router';
import { Inbox, MessageSquarePlus, Plus } from 'lucide-solid';
import { For, Show, createEffect, createMemo, createSignal } from 'solid-js';
import { Button, EmptyState, SaduBand, SkeletonCard } from '~/components/ui';
import { CreateRequestSheet } from '~/features/requests/components/CreateRequestSheet';
import { RequestCard } from '~/features/requests/components/RequestCard';
import { fetchRequests } from '~/features/requests/queries';
import type { RequestWithMeta } from '~/features/requests/schema';
import { fetchDiwaniya } from '~/features/fund/queries';
import { useAuth } from '~/lib/auth';
import { createListResource, createRecordResource } from '~/lib/data';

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
function SectionError(props: { retry: () => void }) {
  return (
    <EmptyState
      icon={Inbox}
      title="ما قدرنا نجيب الطلبات"
      description="صار خطأ بسيط — جرّب مرة ثانية."
      action={
        <Button variant="secondary" onClick={() => props.retry()}>
          إعادة المحاولة
        </Button>
      }
    />
  );
}

function RequestsScreen() {
  const auth = useAuth();
  const navigate = useNavigate();

  // The diwaniya carries the approval_threshold used in "X من Y موافقات". A
  // record resource because it is READ INSIDE the list's Section: a plain
  // resource's refetch re-registers with that Suspense, which would flash the
  // whole list back to skeletons even though the list itself never re-suspends.
  const diwaniya = createRecordResource(fetchDiwaniya);

  // Requests for the current user (carries myApproval). Keyed on the user id so
  // it refetches if the session changes.
  const requests = createListResource(
    () => auth.user()?.id ?? null,
    (id: string) => fetchRequests(id),
  );

  // The query's status order is alphabetical, so sort client-side: open first,
  // then approved, then rejected; newest-first within each group. The comparator
  // reads `status`, so a promotion re-sorts; a count change doesn't re-run it.
  const sorted = createMemo<RequestWithMeta[]>(() =>
    [...requests.rows()].sort((a, b) => {
      const byStatus = STATUS_RANK[a.status] - STATUS_RANK[b.status];
      if (byStatus !== 0) return byStatus;
      return b.created_at.localeCompare(a.created_at);
    }),
  );

  const threshold = (): number => diwaniya.value()?.approval_threshold ?? 0;

  const [createOpen, setCreateOpen] = createSignal(false);

  // Deep-link: open the create sheet straight away, then strip the param so a
  // refresh / back-nav doesn't reopen it.
  const search = Route.useSearch();
  createEffect(() => {
    if (!search().create) return;
    setCreateOpen(true);
    void navigate({ to: '/requests', search: {}, replace: true });
  });

  /**
   * After create / approve / withdraw / reject: refresh the list (and the
   * threshold, which القايد can change). The refresh reconciles into the rows
   * already on screen, so the authoritative count + any threshold promotion
   * land on the one card they belong to — no skeletons, no list rebuild.
   */
  async function refreshAll(): Promise<void> {
    await Promise.all([requests.refresh(), diwaniya.refresh()]);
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
          <requests.Section
            skeleton={
              <div class="flex flex-col gap-2.5">
                <For each={[0, 1, 2]}>{() => <SkeletonCard lines={3} />}</For>
              </div>
            }
            error={(retry) => <SectionError retry={retry} />}
          >
            {/* The threshold loads under THIS section's skeleton and retry —
                that's what Sync is for; without it the config would never sync,
                because a resource is only ever read inside a Section. */}
            <diwaniya.Sync />
            <Show
              when={sorted().length > 0}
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
                    onChanged={() => void refreshAll()}
                    onDeleted={() => requests.remove(request.id)}
                  />
                )}
              </For>
            </Show>
          </requests.Section>
        </section>
      </main>

      {/* Propose-a-request sheet. */}
      <CreateRequestSheet
        open={createOpen()}
        onOpenChange={setCreateOpen}
        onCreated={() => void refreshAll()}
      />
    </>
  );
}
