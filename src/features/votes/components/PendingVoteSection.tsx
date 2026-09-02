/**
 * PendingVoteSection — the live vote on Home, with the ballot cards INLINE so a
 * member can vote in a single tap instead of More → التصاويت → the vote → an option.
 *
 * It shows the ONE most urgent open vote: unvoted first (soonest deadline), and
 * otherwise a vote the member has ALREADY answered, for as long as it is still
 * running. It used to disappear the moment you voted, which read as the whole
 * decision having been settled — but the tally is still moving, the ballot is still
 * changeable, and a live decision is exactly what belongs on Home. The heading
 * follows: «تصويت ناطرك» while it needs the member, «تصويت شغّال» once it doesn't.
 * See fetchPendingVote for the pick and why an expired-but-open vote is excluded.
 *
 * Casting reuses VoteBallotCards — the exact same optimistic implementation the
 * detail screen uses, never a second copy. A "الكل" link keeps the full list one
 * tap away, and only one vote is ever shown so Home doesn't become a second
 * votes screen.
 *
 * Owns its createResource + <Suspense> skeleton + <ErrorBoundary> retry, mirroring
 * the neighbouring Home sections. When no vote is live the whole section renders
 * NOTHING (no heading, no empty card) — Home stays quiet.
 *
 * Default-exported so Home can `lazy(() => import(...))` it and keep the votes
 * feature out of the initial chunk.
 */
import { Link, useNavigate } from '@tanstack/solid-router';
import { ChevronLeft, Vote } from 'lucide-solid';
import type { Component } from 'solid-js';
import { ErrorBoundary, Show, Suspense, createResource, useTransition } from 'solid-js';
import { Button, Card, EmptyState, SkeletonCard } from '~/components/ui';
import { useAuth } from '~/lib/auth';
import { formatTimeUntil, toArabicDigits } from '~/lib/format';
import { useNow } from '~/lib/useNow';
import { fetchPendingVote, fetchVoteDetail } from '../queries';
import { VoteBallotCards } from './VoteBallotCards';

/** Compact retry surface when the section fails to load. */
const SectionRetry: Component<{ reset: () => void }> = (props) => (
  <Card>
    <EmptyState
      icon={Vote}
      title="ما قدرنا نجيب التصويت"
      description="صار خطأ بسيط — جرّب مرة ثانية."
      action={
        <Button variant="secondary" onClick={() => props.reset()}>
          إعادة المحاولة
        </Button>
      }
    />
  </Card>
);

const PendingVoteSection: Component = () => {
  const auth = useAuth();
  const navigate = useNavigate();
  // Keeps the deadline label from freezing at whatever it said on first render.
  const now = useNow();

  // Keyed on the user id — a null source simply doesn't fetch.
  //
  // Once a vote is on screen it is PINNED (a plain, non-reactive memo of what the
  // resource last resolved): a refetch after casting re-reads THAT vote's detail
  // instead of re-picking, so the card updates in place (صوتك ✓ + new tally)
  // rather than swapping to a different vote the instant the member votes. It
  // falls back to picking again if the pinned vote is gone.
  //
  // fetchPendingVote no longer drops a voted vote, so the pin is no longer what
  // keeps the card from vanishing — it now only stops the card from SWAPPING to a
  // different vote mid-interaction, which is still worth having.
  let pinnedId: string | null = null;
  const [pending, pendingActions] = createResource(
    () => auth.user()?.id ?? null,
    async (id) => {
      const detail = pinnedId
        ? ((await fetchVoteDetail(pinnedId, id)) ?? (await fetchPendingVote(id)))
        : await fetchPendingVote(id);
      pinnedId = detail?.id ?? null;
      return detail;
    },
  );

  // Tallies are server-derived, so a ballot needs a refetch — inside a transition
  // so the section reconciles WITHOUT re-suspending and flashing its skeleton.
  const [, startReconcile] = useTransition();
  const refetch = (): Promise<void> => startReconcile(() => void pendingActions.refetch());

  return (
    <ErrorBoundary fallback={(_err, reset) => <SectionRetry reset={reset} />}>
      <Suspense fallback={<SkeletonCard lines={3} />}>
        {/* No pending vote → nothing at all (no heading, no empty card). */}
        <Show when={pending()}>
          {(vote) => (
            <section
              class="flex flex-col gap-2.5"
              aria-label={vote().myBallot ? 'تصويت شغّال' : 'تصويت ناطرك'}
            >
              <div class="flex items-center justify-between">
                <h2 class="text-ink font-heading text-[18px] font-bold">
                  {vote().myBallot ? 'تصويت شغّال' : 'تصويت ناطرك'}
                </h2>
                <Link
                  to="/votes"
                  class="text-maroon inline-flex items-center gap-0.5 text-[12px] font-bold"
                >
                  الكل
                  <ChevronLeft size="14px" aria-hidden="true" />
                </Link>
              </div>

              {/* Title + meta — tapping opens the full vote. */}
              <Card
                class="flex cursor-pointer flex-col gap-2 transition-transform active:scale-[0.99]"
                role="button"
                tabindex={0}
                onClick={() => void navigate({ to: '/votes/$id', params: { id: vote().id } })}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    void navigate({ to: '/votes/$id', params: { id: vote().id } });
                  }
                }}
              >
                <span class="text-ink text-[15px] leading-snug font-bold">{vote().title}</span>
                <div class="flex items-center justify-between">
                  <span class="text-ink-soft text-[11.5px] font-bold">
                    {toArabicDigits(vote().ballotCount)} صوّتوا
                    <Show when={!vote().myBallot} fallback=" · صوتك وصل ✓">
                      {' · ناطرين صوتك'}
                    </Show>
                  </span>
                  {/* Relative and honest about its granularity: a vote closing in
                      ten minutes says so instead of rounding up to a day. */}
                  <Show when={vote().deadline}>
                    {(d) => (
                      <span class="text-ink-soft text-[11.5px] font-bold">
                        {formatTimeUntil(new Date(d()), now())}
                      </span>
                    )}
                  </Show>
                </div>
              </Card>

              {/* Inline ballot — same casting logic as the detail screen. */}
              <VoteBallotCards
                vote={vote()}
                currentUserId={auth.user()?.id ?? null}
                onChanged={refetch}
              />
            </section>
          )}
        </Show>
      </Suspense>
    </ErrorBoundary>
  );
};

export default PendingVoteSection;
