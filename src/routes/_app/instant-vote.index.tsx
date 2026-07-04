/**
 * Instant Vote (تصويت سريع) — design-system FEATURES §7.
 *
 * A quick poll over food places: members either vote for where to eat
 * ('poll' mode, the tally decides) or let the app draw a place at random
 * ('random' mode, resolved client-side then persisted). This screen lists every
 * instant vote (newest first) and links each into its detail; the "سوّ تصويت
 * سريع" CTA opens CreateInstantVoteSheet.
 *
 * The list is read through createResource and wrapped in its own <Suspense>
 * skeleton + <ErrorBoundary> retry. Resolved-winner names are resolved by
 * mapping result_place_id against the food directory (fetched once). On create
 * the list refetches so the new vote appears. Counts route through lib/format.
 */
import { createFileRoute } from '@tanstack/solid-router';
import { Utensils, Zap } from 'lucide-solid';
import {
  ErrorBoundary,
  For,
  Show,
  Suspense,
  createMemo,
  createResource,
  createSignal,
} from 'solid-js';
import { Button, EmptyState, SaduBand, SkeletonCard } from '~/components/ui';
import { CreateInstantVoteSheet } from '~/features/instant-vote/components/CreateInstantVoteSheet';
import { InstantVoteCard } from '~/features/instant-vote/components/InstantVoteCard';
import { fetchInstantVotes } from '~/features/instant-vote/queries';
import { fetchFoodPlaces } from '~/features/food/queries';
import { useAuth } from '~/lib/auth';

export const Route = createFileRoute('/_app/instant-vote/')({
  component: InstantVoteScreen,
});

/** Small inline retry surface for a section that failed to load. */
function SectionError(props: { reset: () => void }) {
  return (
    <EmptyState
      icon={Utensils}
      title="ما قدرنا نجيب التصويتات"
      description="صار خطأ بسيط — جرّب مرة ثانية."
      action={
        <Button variant="secondary" onClick={() => props.reset()}>
          إعادة المحاولة
        </Button>
      }
    />
  );
}

function InstantVoteScreen() {
  const auth = useAuth();

  // Instant votes for the current user (carries myVoted). Keyed on the user id.
  const [votes, votesActions] = createResource(
    () => auth.user()?.id ?? null,
    (id) => fetchInstantVotes(id),
  );

  // The food directory — used only to resolve a winner's name for resolved votes.
  const [places] = createResource(fetchFoodPlaces);

  // place_id → name, for showing "الفايز: …" on resolved cards.
  const nameById = createMemo<Map<string, string>>(() => {
    const map = new Map<string, string>();
    for (const p of places() ?? []) map.set(p.id, p.name);
    return map;
  });

  const [createOpen, setCreateOpen] = createSignal(false);

  return (
    <>
      <SaduBand />
      <main class="flex flex-col gap-[18px] px-[18px] py-6">
        <header class="flex flex-col gap-1">
          <h1 class="font-heading text-maroon text-3xl font-bold">تصويت سريع</h1>
          <p class="text-ink-soft text-[13px] font-medium">وين ناكل الليلة؟ 🍽️</p>
        </header>

        {/* Create CTA */}
        <Button variant="primary" fullWidth leadingIcon={Zap} onClick={() => setCreateOpen(true)}>
          سوّ تصويت سريع
        </Button>

        {/* Votes list */}
        <section class="flex flex-col gap-2.5" aria-label="قائمة التصويتات السريعة">
          <ErrorBoundary fallback={(_err, reset) => <SectionError reset={reset} />}>
            <Suspense
              fallback={
                <div class="flex flex-col gap-2.5">
                  <For each={[0, 1, 2]}>{() => <SkeletonCard lines={2} />}</For>
                </div>
              }
            >
              <Show
                when={(votes() ?? []).length > 0}
                fallback={
                  <EmptyState
                    icon={Utensils}
                    title="ما فيه تصويتات"
                    description="جوعان؟ سوّ تصويت وخلّ الجماعة يقررون وين العشا 🤝"
                    action={
                      <Button variant="gold" leadingIcon={Zap} onClick={() => setCreateOpen(true)}>
                        سوّ تصويت سريع
                      </Button>
                    }
                  />
                }
              >
                <For each={votes()}>
                  {(vote) => (
                    <InstantVoteCard
                      vote={vote}
                      resultName={
                        vote.result_place_id ? (nameById().get(vote.result_place_id) ?? null) : null
                      }
                    />
                  )}
                </For>
              </Show>
            </Suspense>
          </ErrorBoundary>
        </section>
      </main>

      {/* Create-a-vote sheet. */}
      <CreateInstantVoteSheet
        open={createOpen()}
        onOpenChange={setCreateOpen}
        onCreated={() => void votesActions.refetch()}
      />
    </>
  );
}
