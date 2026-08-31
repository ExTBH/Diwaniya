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
import { ArrowRight, Check, Inbox, Lock, Trash2, X } from 'lucide-solid';
import {
  ErrorBoundary,
  For,
  Show,
  Suspense,
  createMemo,
  createResource,
  createSignal,
  useTransition,
} from 'solid-js';
import { Dynamic } from 'solid-js/web';
import {
  Badge,
  Button,
  Card,
  EmptyState,
  ProgressBar,
  SaduBand,
  Sheet,
  SkeletonCard,
} from '~/components/ui';
import { DeleteVoteSheet } from '~/features/votes/components/DeleteVoteSheet';
import { optionIcon } from '~/features/votes/components/optionIcon';
import { errorText } from '~/features/votes/errorText';
import { castBallot, closeVote, fetchVoteDetail } from '~/features/votes/queries';
import type { MyBallot, VoteDetail } from '~/features/votes/schema';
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

  // Optimistic ballot override: null means "use the server value".
  const [optimisticBallot, setOptimisticBallot] = createSignal<MyBallot | null | undefined>(
    undefined,
  );
  // Optimistic per-option / yes-no count deltas, keyed by option id or 'yes'/'no'.
  const [deltas, setDeltas] = createSignal<Record<string, number>>({});

  const [busy, setBusy] = createSignal(false);
  const [confirmClose, setConfirmClose] = createSignal(false);
  const [closing, setClosing] = createSignal(false);

  const myBallot = (): MyBallot | null => {
    const o = optimisticBallot();
    return o === undefined ? props.vote.myBallot : o;
  };

  const countFor = (key: string, base: number): number => Math.max(0, base + (deltas()[key] ?? 0));

  const deadlineText = createMemo<string | null>(() =>
    props.vote.deadline ? formatDate(new Date(props.vote.deadline)) : null,
  );

  /** Apply an optimistic ballot move then call castBallot + refetch. */
  async function cast(selection: { optionId?: string; choice?: boolean }): Promise<void> {
    if (busy() || !isOpen() || !props.currentUserId) return;
    const prevBallot = myBallot();
    const prevDeltas = deltas();
    setBusy(true);

    // Compute optimistic deltas: drop the old pick, add the new one.
    const next = { ...prevDeltas };
    const keyOf = (b: MyBallot | null): string | null => {
      if (!b) return null;
      if (b.option_id) return b.option_id;
      if (b.choice === true) return 'yes';
      if (b.choice === false) return 'no';
      return null;
    };
    const oldKey = keyOf(prevBallot);
    const newKey =
      selection.optionId ??
      (selection.choice === true ? 'yes' : selection.choice === false ? 'no' : null);
    if (oldKey && oldKey !== newKey) next[oldKey] = (next[oldKey] ?? 0) - 1;
    if (newKey && newKey !== oldKey) next[newKey] = (next[newKey] ?? 0) + 1;

    setDeltas(next);
    setOptimisticBallot({
      option_id: selection.optionId ?? null,
      choice: selection.choice ?? null,
    });

    try {
      await castBallot(props.vote.id, props.currentUserId, selection);
      await props.onChanged();
      // Server is authoritative now; clear the optimistic overlay on next render.
      setOptimisticBallot(undefined);
      setDeltas({});
    } catch {
      // Roll back.
      setOptimisticBallot(prevBallot);
      setDeltas(prevDeltas);
    } finally {
      setBusy(false);
    }
  }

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

      {/* OPTIONS vote */}
      <Show when={props.vote.type === 'options'}>
        <div class="flex flex-col gap-2.5">
          <For each={props.vote.options}>
            {(opt) => {
              const base = (): number =>
                props.vote.tallies.find((t) => t.option_id === opt.id)?.count ?? 0;
              const count = (): number => countFor(opt.id, base());
              const mine = (): boolean => myBallot()?.option_id === opt.id;
              const isWinner = (): boolean => !isOpen() && props.vote.winner_option_id === opt.id;
              return (
                <Card
                  class={`flex flex-col gap-2 ${isOpen() ? 'cursor-pointer transition-transform active:scale-[0.99]' : ''}`}
                  classList={{ 'ring-2 ring-[var(--maroon)]': mine() || isWinner() }}
                  role={isOpen() ? 'button' : undefined}
                  tabindex={isOpen() ? 0 : undefined}
                  onClick={() => {
                    if (isOpen()) void cast({ optionId: opt.id });
                  }}
                  onKeyDown={(e) => {
                    if (isOpen() && (e.key === 'Enter' || e.key === ' ')) {
                      e.preventDefault();
                      void cast({ optionId: opt.id });
                    }
                  }}
                >
                  <div class="flex items-center gap-2.5">
                    <Dynamic
                      component={optionIcon(opt.icon)}
                      size="1.2em"
                      class="text-maroon shrink-0"
                    />
                    <span class="text-ink flex-1 text-[14px] font-bold">{opt.label}</span>
                    <Show when={mine()}>
                      <span class="text-[11px] font-bold" style={{ color: '#1f7a4d' }}>
                        صوتك ✓
                      </span>
                    </Show>
                    <Show when={isWinner()}>
                      <Badge variant="success">الفايز</Badge>
                    </Show>
                    <span class="num text-maroon min-w-[2ch] text-end text-[14px] font-bold">
                      {toArabicDigits(count())}
                    </span>
                  </div>
                  <ProgressBar value={count()} max={ballotCount()} label={opt.label} />
                </Card>
              );
            }}
          </For>
        </div>
      </Show>

      {/* YES/NO vote */}
      <Show when={props.vote.type === 'yes_no'}>
        {(() => {
          const yes = (): number => countFor('yes', props.vote.yesCount);
          const no = (): number => countFor('no', props.vote.noCount);
          const total = (): number => yes() + no();
          const pct = (n: number): number => (total() <= 0 ? 0 : Math.round((n / total()) * 100));
          const myYes = (): boolean => myBallot()?.choice === true;
          const myNo = (): boolean => myBallot()?.choice === false;
          const yesWins = (): boolean => !isOpen() && yes() >= no();
          return (
            <div class="flex flex-col gap-2.5">
              {/* إيه */}
              <Card
                class={`flex flex-col gap-2 ${isOpen() ? 'cursor-pointer transition-transform active:scale-[0.99]' : ''}`}
                classList={{ 'ring-2 ring-[var(--maroon)]': myYes() || (yesWins() && !isOpen()) }}
                role={isOpen() ? 'button' : undefined}
                tabindex={isOpen() ? 0 : undefined}
                onClick={() => {
                  if (isOpen()) void cast({ choice: true });
                }}
                onKeyDown={(e) => {
                  if (isOpen() && (e.key === 'Enter' || e.key === ' ')) {
                    e.preventDefault();
                    void cast({ choice: true });
                  }
                }}
              >
                <div class="flex items-center gap-2.5">
                  <Check size="1.2em" class="text-maroon shrink-0" />
                  <span class="text-ink flex-1 text-[14px] font-bold">إيه</span>
                  <Show when={myYes()}>
                    <span class="text-[11px] font-bold" style={{ color: '#1f7a4d' }}>
                      صوتك ✓
                    </span>
                  </Show>
                  <span class="num text-maroon text-[13px] font-bold">
                    {toArabicDigits(pct(yes()))}٪
                  </span>
                  <span class="num text-maroon min-w-[2ch] text-end text-[14px] font-bold">
                    {toArabicDigits(yes())}
                  </span>
                </div>
                <ProgressBar value={yes()} max={total()} label="إيه" />
              </Card>

              {/* لا */}
              <Card
                class={`flex flex-col gap-2 ${isOpen() ? 'cursor-pointer transition-transform active:scale-[0.99]' : ''}`}
                classList={{ 'ring-2 ring-[var(--maroon)]': myNo() || (!yesWins() && !isOpen()) }}
                role={isOpen() ? 'button' : undefined}
                tabindex={isOpen() ? 0 : undefined}
                onClick={() => {
                  if (isOpen()) void cast({ choice: false });
                }}
                onKeyDown={(e) => {
                  if (isOpen() && (e.key === 'Enter' || e.key === ' ')) {
                    e.preventDefault();
                    void cast({ choice: false });
                  }
                }}
              >
                <div class="flex items-center gap-2.5">
                  <X size="1.2em" class="text-maroon shrink-0" />
                  <span class="text-ink flex-1 text-[14px] font-bold">لا</span>
                  <Show when={myNo()}>
                    <span class="text-[11px] font-bold" style={{ color: '#1f7a4d' }}>
                      صوتك ✓
                    </span>
                  </Show>
                  <span class="num text-maroon text-[13px] font-bold">
                    {toArabicDigits(pct(no()))}٪
                  </span>
                  <span class="num text-maroon min-w-[2ch] text-end text-[14px] font-bold">
                    {toArabicDigits(no())}
                  </span>
                </div>
                <ProgressBar value={no()} max={total()} label="لا" />
              </Card>
            </div>
          );
        })()}
      </Show>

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
