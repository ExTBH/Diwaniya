/**
 * Votes (التصاويت) — design-system FEATURES §5.
 *
 * A member opens a group decision — either a list of options or a yes/no — with
 * an optional deadline. This screen lists every vote (OPEN first, then closed,
 * each newest-first) as tappable cards and opens the "سوّ تصويت" sheet to create
 * one. Tapping a card navigates to the detail screen where ballots are cast.
 *
 * The list is a createListResource keyed on the user id (so ballotCount /
 * myVoted reflect the current voter), rendered inside its own `<votes.Section>`
 * skeleton + retry. Creating a vote refreshes the list in place — the new card
 * appears without the section flashing back to skeletons.
 */
import { createFileRoute, useNavigate } from '@tanstack/solid-router';
import { Inbox, Plus, Vote } from 'lucide-solid';
import { For, Show, createEffect, createMemo, createSignal } from 'solid-js';
import { Button, EmptyState, SaduBand, SkeletonCard } from '~/components/ui';
import { CreateVoteSheet } from '~/features/votes/components/CreateVoteSheet';
import { errorText } from '~/features/votes/errorText';
import { VoteCard } from '~/features/votes/components/VoteCard';
import { fetchVotes } from '~/features/votes/queries';
import type { VoteListItem } from '~/features/votes/schema';
import { useAuth } from '~/lib/auth';
import { createListResource } from '~/lib/data';

/** `?create=1` (from the Home quick action / FAB) opens the create sheet on arrival. */
interface VotesSearch {
  create?: true;
}

export const Route = createFileRoute('/_app/votes/')({
  validateSearch: (search: Record<string, unknown>): VotesSearch => ({
    create: search.create === true || search.create === '1' ? true : undefined,
  }),
  component: VotesScreen,
});

/** Small inline retry surface for a section that failed to load — surfaces the real error. */
function SectionError(props: { error: unknown; retry: () => void }) {
  return (
    <EmptyState
      icon={Inbox}
      title="ما قدرنا نجيب التصاويت"
      description={`صار خطأ — جرّب مرة ثانية. (${errorText(props.error)})`}
      action={
        <Button variant="secondary" onClick={() => props.retry()}>
          إعادة المحاولة
        </Button>
      }
    />
  );
}

function VotesScreen() {
  const auth = useAuth();
  const navigate = useNavigate();

  // Votes for the current user (carries ballotCount + myVoted). Keyed on the user
  // id so it refetches if the session changes.
  const votes = createListResource(
    () => auth.user()?.id ?? null,
    (id: string) => fetchVotes(id),
  );

  // The query orders newest-first; surface OPEN votes on top of that. The
  // comparator reads `status`, so a vote closing re-sorts — but a change to any
  // OTHER field doesn't re-run this, it just updates the card that shows it.
  const sorted = createMemo<VoteListItem[]>(() =>
    [...votes.rows()].sort((a, b) => {
      const aOpen = a.status === 'open' ? 0 : 1;
      const bOpen = b.status === 'open' ? 0 : 1;
      if (aOpen !== bOpen) return aOpen - bOpen;
      return b.created_at.localeCompare(a.created_at);
    }),
  );

  const [createOpen, setCreateOpen] = createSignal(false);

  // Deep-link: open the create sheet straight away, then strip the param so a
  // refresh / back-nav doesn't reopen it.
  const search = Route.useSearch();
  createEffect(() => {
    if (!search().create) return;
    setCreateOpen(true);
    void navigate({ to: '/votes', search: {}, replace: true });
  });

  return (
    <>
      <SaduBand />
      <main class="flex flex-col gap-[18px] px-[18px] py-6">
        <h1 class="font-heading text-maroon text-3xl font-bold">التصاويت</h1>

        {/* Create CTA */}
        <Button variant="primary" fullWidth leadingIcon={Plus} onClick={() => setCreateOpen(true)}>
          سوّ تصويت
        </Button>

        {/* Votes list */}
        <section class="flex flex-col gap-2.5" aria-label="قائمة التصاويت">
          <votes.Section
            skeleton={
              <div class="flex flex-col gap-2.5">
                <For each={[0, 1, 2]}>{() => <SkeletonCard lines={2} />}</For>
              </div>
            }
            error={(retry, error) => <SectionError error={error} retry={retry} />}
          >
            <Show
              when={sorted().length > 0}
              fallback={
                <EmptyState
                  icon={Vote}
                  title="ما فيه تصاويت"
                  description="عندك قرار للجماعة؟ سوّ تصويت وخلّهم يقولون رأيهم 🤝"
                  action={
                    <Button variant="gold" leadingIcon={Plus} onClick={() => setCreateOpen(true)}>
                      سوّ تصويت
                    </Button>
                  }
                />
              }
            >
              <For each={sorted()}>
                {(vote) => (
                  <VoteCard vote={vote} onSelect={(id) => void navigate({ to: `/votes/${id}` })} />
                )}
              </For>
            </Show>
          </votes.Section>
        </section>
      </main>

      {/* Create-a-vote sheet. */}
      <CreateVoteSheet
        open={createOpen()}
        onOpenChange={setCreateOpen}
        onCreated={() => void votes.refresh()}
      />
    </>
  );
}
