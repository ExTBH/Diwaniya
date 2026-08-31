/**
 * Vote detail (تصويت) — design-system FEATURES §5.
 *
 * One vote with its live tally and the current user's ballot. For an OPTIONS vote
 * each option shows a ProgressBar of its share, its count, and a صوتك highlight on
 * the user's pick; tapping an option (while open) casts a ballot OPTIMISTICALLY
 * (update myBallot + tallies locally) then calls the query and refetches the
 * authoritative state. For a YES/NO vote two buttons (إيه ✓ / لا) carry counts and
 * % bars. When the vote is CLOSED the winner is highlighted and voting is off. The
 * creator (or القايد) sees "اقفل التصويت" → a confirm sheet → closeVote → refetch,
 * and "احذف التصويت" → DeleteVoteSheet → deleteVote → navigate back (the options
 * and every ballot cascade server-side).
 *
 * The detail is read through createResource (keyed on id + user id) wrapped in its
 * own <Suspense> skeleton + <ErrorBoundary> retry. All numbers/dates go through
 * lib/format.
 */
import { createFileRoute, useNavigate } from '@tanstack/solid-router';
import { ArrowRight, Inbox, Lock, Trash2 } from 'lucide-solid';
import {
  ErrorBoundary,
  Show,
  Suspense,
  createMemo,
  createResource,
  createSignal,
  useTransition,
} from 'solid-js';
import { Badge, Button, Card, EmptyState, SaduBand, Sheet, SkeletonCard } from '~/components/ui';
import { DeleteVoteSheet } from '~/features/votes/components/DeleteVoteSheet';
import { VoteBallotCards } from '~/features/votes/components/VoteBallotCards';
import { errorText } from '~/features/votes/errorText';
import { closeVote, fetchVoteDetail } from '~/features/votes/queries';
import type { VoteDetail } from '~/features/votes/schema';
import { useAuth } from '~/lib/auth';
import { formatDate, toArabicDigits } from '~/lib/format';

export const Route = createFileRoute('/_app/votes/$id')({
  component: VoteDetailScreen,
});

/** Small inline retry surface for a section that failed to load — surfaces the real error. */
function SectionError(props: { error: unknown; reset: () => void }) {
  return (
    <EmptyState
      icon={Inbox}
      title="ما قدرنا نجيب التصويت"
      description={`صار خطأ — جرّب مرة ثانية. (${errorText(props.error)})`}
      action={
        <Button variant="secondary" onClick={() => props.reset()}>
          إعادة المحاولة
        </Button>
      }
    />
  );
}

function VoteDetailScreen() {
  const params = Route.useParams();
  const auth = useAuth();
  const navigate = useNavigate();

  // Keyed on id + user id so the tally + myBallot reflect the right voter.
  const [detail, detailActions] = createResource(
    () => ({ id: params().id, userId: auth.user()?.id ?? null }),
    ({ id, userId }) => fetchVoteDetail(id, userId ?? ''),
  );

  // Reconcile inside a transition: casting a ballot recomputes the tally and
  // closing computes the winner (server-derived), so a refetch is genuinely
  // needed — but wrapping it keeps the detail <Suspense> from re-suspending and
  // flashing its skeleton. The optimistic overlay shows the change instantly,
  // and we await the transition before clearing it so the server tally is in
  // place when the overlay drops (no flash of stale data).
  const [, startReconcile] = useTransition();

  function refetch(): Promise<void> {
    return startReconcile(() => {
      void detailActions.refetch();
    });
  }

  const [deleteOpen, setDeleteOpen] = createSignal(false);

  function goBack(): void {
    void navigate({ to: '/votes' });
  }

  return (
    <>
      <SaduBand />
      <main class="flex flex-col gap-[18px] px-[18px] py-6">
        {/* Back */}
        <button
          type="button"
          onClick={goBack}
          class="text-ink-soft inline-flex min-h-[44px] items-center gap-1.5 self-start text-[13px] font-bold"
        >
          <ArrowRight size="1.1em" />
          التصاويت
        </button>

        <section aria-label="تفاصيل التصويت">
          <ErrorBoundary
            fallback={(err: unknown, reset) => <SectionError error={err} reset={reset} />}
          >
            <Suspense fallback={<SkeletonCard lines={5} />}>
              <Show
                when={detail()}
                fallback={
                  <EmptyState
                    icon={Inbox}
                    title="التصويت مو موجود"
                    description="يمكن انحذف أو الرابط غلط."
                  />
                }
              >
                {(vote) => (
                  <VoteBody
                    vote={vote()}
                    currentUserId={auth.user()?.id ?? null}
                    isAdmin={auth.isAdmin()}
                    onChanged={refetch}
                    onDelete={() => setDeleteOpen(true)}
                  />
                )}
              </Show>
            </Suspense>
          </ErrorBoundary>
        </section>
      </main>

      {/* Delete confirm — only meaningful once the vote is loaded. */}
      <Show when={detail()}>
        {(vote) => (
          <DeleteVoteSheet
            open={deleteOpen()}
            onOpenChange={setDeleteOpen}
            voteId={vote().id}
            voteTitle={vote().title}
            onDeleted={goBack}
          />
        )}
      </Show>
    </>
  );
}

interface VoteBodyProps {
  vote: VoteDetail;
  currentUserId: string | null;
  isAdmin: boolean;
  onChanged: () => void | Promise<void>;
  onDelete: () => void;
}

function VoteBody(props: VoteBodyProps) {
  const isOpen = (): boolean => props.vote.status === 'open';
  // Creator-or-admin may manage (RLS enforces; this only gates the affordance).
  // Deleting is allowed whether the vote is open or closed — unlike closing.
  const canManage = (): boolean => props.isAdmin || props.vote.created_by === props.currentUserId;
  const canClose = (): boolean => isOpen() && canManage();

  // Ballot casting (and its optimistic overlay) lives in VoteBallotCards, shared
  // with the Home "تصويت ناطرك" section; `busy` only gates the manage controls
  // while a ballot is in flight.
  const [busy, setBusy] = createSignal(false);
  const [confirmClose, setConfirmClose] = createSignal(false);
  const [closing, setClosing] = createSignal(false);

  const deadlineText = createMemo<string | null>(() =>
    props.vote.deadline ? formatDate(new Date(props.vote.deadline)) : null,
  );

  async function doClose(): Promise<void> {
    if (closing()) return;
    setClosing(true);
    try {
      await closeVote(props.vote.id);
      setConfirmClose(false);
      await props.onChanged();
    } catch {
      // Leave the sheet open; a retry is a tap away.
    } finally {
      setClosing(false);
    }
  }

  const ballotCount = (): number => props.vote.ballotCount;

  return (
    <div class="flex flex-col gap-4">
      {/* Header card */}
      <Card class="flex flex-col gap-3">
        <div class="flex items-start gap-3">
          <h1 class="text-ink flex-1 text-[18px] leading-snug font-bold">{props.vote.title}</h1>
          <Show when={isOpen()} fallback={<Badge variant="neutral">مقفّل</Badge>}>
            <Badge variant="warning">مفتوح</Badge>
          </Show>
        </div>
        <div class="flex items-center justify-between">
          <span class="text-ink-soft text-[11.5px] font-bold">
            {toArabicDigits(ballotCount())} صوّتوا
          </span>
          <Show when={deadlineText()}>
            {(d) => <span class="text-ink-soft text-[11.5px] font-bold">آخر موعد {d()}</span>}
          </Show>
        </div>
      </Card>

      {/* Ballot surface — shared with the Home "تصويت ناطرك" section. */}
      <VoteBallotCards
        vote={props.vote}
        currentUserId={props.currentUserId}
        onChanged={props.onChanged}
        onBusyChange={setBusy}
      />

      {/* Creator / admin close control. */}
      <Show when={canClose()}>
        <Button
          variant="secondary"
          fullWidth
          leadingIcon={Lock}
          disabled={busy()}
          onClick={() => setConfirmClose(true)}
        >
          اقفل التصويت
        </Button>
      </Show>

      {/* Creator / admin delete control — destructive, so it sits last. */}
      <Show when={canManage()}>
        <Button
          variant="secondary"
          fullWidth
          leadingIcon={Trash2}
          disabled={busy()}
          onClick={() => props.onDelete()}
          class="!border-danger/30 !text-danger"
        >
          احذف التصويت
        </Button>
      </Show>

      {/* Confirm-close sheet. */}
      <Sheet open={confirmClose()} onOpenChange={setConfirmClose} title="تقفل التصويت؟">
        <div class="flex flex-col gap-4">
          <p class="text-ink-soft text-[13px] leading-relaxed">
            بعد ما تقفله ما حد يقدر يصوّت، ويتسجّل الفايز على طول. متأكد؟
          </p>
          <Button
            variant="primary"
            fullWidth
            leadingIcon={Lock}
            disabled={closing()}
            onClick={() => void doClose()}
          >
            <Show when={!closing()} fallback="نقفل…">
              إي، اقفله
            </Show>
          </Button>
          <Button variant="secondary" fullWidth onClick={() => setConfirmClose(false)}>
            لا، خلّه مفتوح
          </Button>
        </div>
      </Sheet>
    </div>
  );
}
