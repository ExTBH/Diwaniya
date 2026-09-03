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
 * Below the ballot, "منو صوّت وشنو؟" names WHO picked each option — the same
 * avatar-row treatment the event screen gives its attendees, and for the same
 * reason: a bare count tells you five people voted without telling you who, which
 * is the thing you opened the vote to find out. Votes here are a majlis show of
 * hands, not a secret ballot, and `vote_ballots` has always been readable by every
 * member, so this shows data the client already had and was discarding.
 *
 * The detail is a createRecordResource (keyed on id + user id) rendered inside
 * its own `<detail.Section>` skeleton + retry. A cast ballot refreshes it, and
 * the new tally is reconciled INTO the record on screen — the counts and bars
 * change, the page doesn't. All numbers/dates go through lib/format.
 */
import { createFileRoute } from '@tanstack/solid-router';
import { ArrowRight, Inbox, Lock, Trash2 } from 'lucide-solid';
import { For, Show, createMemo, createSignal } from 'solid-js';
import { Badge, Button, Card, EmptyState, SaduBand, Sheet, SkeletonCard } from '~/components/ui';
import { MemberAvatar } from '~/features/members/components/MemberAvatar';
import { DeleteVoteSheet } from '~/features/votes/components/DeleteVoteSheet';
import { VoteBallotCards } from '~/features/votes/components/VoteBallotCards';
import { errorText } from '~/features/votes/errorText';
import { closeVote, fetchVoteDetail } from '~/features/votes/queries';
import type { VoteDetail, VoteVoter } from '~/features/votes/schema';
import { useAuth } from '~/lib/auth';
import { useGoBack } from '~/lib/navigation';
import { createRecordResource } from '~/lib/data';
import { formatTimeUntil, isPast, nameInitial, toArabicDigits } from '~/lib/format';
import { useNow } from '~/lib/useNow';

export const Route = createFileRoute('/_app/votes/$id')({
  component: VoteDetailScreen,
});

/** Small inline retry surface for a section that failed to load — surfaces the real error. */
function SectionError(props: { error: unknown; retry: () => void }) {
  return (
    <EmptyState
      icon={Inbox}
      title="ما قدرنا نجيب التصويت"
      description={`صار خطأ — جرّب مرة ثانية. (${errorText(props.error)})`}
      action={
        <Button variant="secondary" onClick={() => props.retry()}>
          إعادة المحاولة
        </Button>
      }
    />
  );
}

function VoteDetailScreen() {
  const params = Route.useParams();
  const auth = useAuth();

  // Keyed on id + user id so the tally + myBallot reflect the right voter. The
  // key is a memo so its identity is stable between reads (see `stale`).
  const voteKey = createMemo(() => ({ id: params().id, userId: auth.user()?.id ?? null }));
  const detail = createRecordResource(
    () => voteKey(),
    ({ id, userId }) => fetchVoteDetail(id, userId ?? ''),
  );

  /**
   * Casting a ballot recomputes the tally and closing computes the winner —
   * both server-derived, so a fetch is genuinely needed. It lands as a reconcile
   * into the record already on screen: the counts and the bars move, nothing
   * re-mounts, and the ballot cards' optimistic overlay drops onto the server's
   * numbers rather than onto a rebuilt page.
   */
  function refresh(): Promise<void> {
    return detail.refresh();
  }

  const [deleteOpen, setDeleteOpen] = createSignal(false);

  // Back = where you CAME FROM (this screen opens from several places), falling
  // back to the list when it was opened directly. See lib/navigation.
  const goBack = useGoBack('/votes', 'التصاويت');

  return (
    <>
      <SaduBand />
      <main class="flex flex-col gap-[18px] px-[18px] py-6">
        {/* Back */}
        <button
          type="button"
          onClick={goBack.back}
          class="text-ink-soft inline-flex min-h-[44px] items-center gap-1.5 self-start text-[13px] font-bold"
        >
          <ArrowRight size="1.1em" />
          {goBack.label()}
        </button>

        <section aria-label="تفاصيل التصويت">
          <detail.Section
            skeleton={<SkeletonCard lines={5} />}
            error={(retry, err) => <SectionError error={err} retry={retry} />}
          >
            <Show
              when={detail.value()}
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
                  onChanged={refresh}
                  onDelete={() => setDeleteOpen(true)}
                />
              )}
            </Show>
          </detail.Section>
        </section>
      </main>

      {/* Delete confirm — only meaningful once the vote is loaded. */}
      <Show when={detail.value()}>
        {(vote) => (
          <DeleteVoteSheet
            open={deleteOpen()}
            onOpenChange={setDeleteOpen}
            voteId={vote().id}
            voteTitle={vote().title}
            onDeleted={goBack.back}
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

/**
 * A labelled avatar row for one voting bloc (an option, or إيه / لا). `members` is
 * required — see the screen docstring for why a count on its own is the wrong
 * answer. Renders nothing when nobody picked it, so an unpicked option doesn't
 * leave an empty row.
 */
function VoterRow(props: { label: string; voters: VoteVoter[]; highlight?: boolean }) {
  return (
    <Show when={props.voters.length > 0}>
      <div class="flex flex-col gap-2">
        <span class={`text-[12px] font-bold ${props.highlight ? 'text-maroon' : 'text-ink-soft'}`}>
          {props.label} – {toArabicDigits(props.voters.length)}
        </span>
        <div class="flex flex-wrap gap-3">
          <For each={props.voters}>
            {(voter) => (
              <div class="flex flex-col items-center gap-1" style={{ width: '52px' }}>
                <MemberAvatar
                  memberId={voter.member_id}
                  name={voter.display_name}
                  size="split"
                  initials={nameInitial(voter.display_name)}
                  src={voter.avatar_url ?? undefined}
                  alt={voter.display_name}
                />
                <span class="text-ink-soft w-full truncate text-center text-[10.5px] font-medium">
                  {voter.display_name}
                </span>
              </div>
            )}
          </For>
        </div>
      </div>
    </Show>
  );
}

/**
 * Who voted for what. For an options vote, one row per option that got a ballot;
 * for a yes/no vote, an إيه row and a لا row. Empty until somebody votes.
 */
function VoterBreakdown(props: { vote: VoteDetail }) {
  const isOptions = (): boolean => props.vote.type === 'options';

  /** The option label for a tally row — options are matched by id, not by index. */
  const labelFor = (optionId: string): string =>
    props.vote.options.find((o) => o.id === optionId)?.label ?? '—';

  return (
    <Card class="flex flex-col gap-4">
      <span class="text-ink font-heading text-[15px] font-bold">منو صوّت وشنو؟</span>

      <Show
        when={props.vote.ballotCount > 0}
        fallback={<span class="text-ink-soft text-[12px]">ما صوّت أحد بعد 👀</span>}
      >
        <Show
          when={isOptions()}
          fallback={
            <>
              <VoterRow label="إيه" voters={props.vote.yesVoters} />
              <VoterRow label="لا" voters={props.vote.noVoters} />
            </>
          }
        >
          <For each={props.vote.tallies}>
            {(tally) => (
              <VoterRow
                label={labelFor(tally.option_id)}
                voters={tally.voters}
                highlight={props.vote.winner_option_id === tally.option_id}
              />
            )}
          </For>
        </Show>
      </Show>
    </Card>
  );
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
  // So the countdown keeps counting while the screen is open.
  const now = useNow();

  // Relative, at the deadline's own granularity — «خلال ١٠ دقايق» rather than the
  // old day-rounded «باقي ١ يوم». Once it has passed, an open vote is out of time
  // even though nothing auto-closes it server-side.
  const deadlineText = createMemo<string | null>(() => {
    const raw = props.vote.deadline;
    if (!raw) return null;
    const when = new Date(raw);
    if (isPast(when, now())) return 'انتهى الوقت';
    return formatTimeUntil(when, now());
  });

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
            {(d) => (
              <span
                class={`text-[11.5px] font-bold ${
                  props.vote.deadline && isPast(new Date(props.vote.deadline), now())
                    ? 'text-danger'
                    : 'text-ink-soft'
                }`}
              >
                {d()}
              </span>
            )}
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

      {/* Who voted for what — the point of opening a vote you've already answered. */}
      <VoterBreakdown vote={props.vote} />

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
