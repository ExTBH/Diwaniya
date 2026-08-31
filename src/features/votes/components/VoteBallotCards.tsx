/**
 * VoteBallotCards — the tappable ballot surface for one vote (تصويت). For an
 * OPTIONS vote it renders a card per option with a ProgressBar of its share, its
 * count and a صوتك highlight on the member's pick; for a YES/NO vote two cards
 * (إيه ✓ / لا) with counts and % bars. Tapping a card (while the vote is open)
 * casts a ballot OPTIMISTICALLY — the local myBallot + tallies move instantly —
 * then calls castBallot and asks the owner to refetch the authoritative state.
 * When the vote is CLOSED the winner is highlighted and voting is off.
 *
 * Extracted so the vote DETAIL screen and the Home "تصويت ناطرك" section share one
 * implementation of the casting logic — never two. The owner supplies the
 * Zod-parsed VoteDetail and an onChanged refetch; optional onBusyChange lets the
 * owner disable its own controls while a ballot is in flight.
 *
 * All numbers route through lib/format; icons are Lucide line/currentColor.
 */
import { Check, X } from 'lucide-solid';
import type { Component } from 'solid-js';
import { For, Show, createSignal } from 'solid-js';
import { Dynamic } from 'solid-js/web';
import { Badge, Card, ProgressBar } from '~/components/ui';
import { toArabicDigits } from '~/lib/format';
import { castBallot } from '../queries';
import type { MyBallot, VoteDetail } from '../schema';
import { optionIcon } from './optionIcon';

export interface VoteBallotCardsProps {
  vote: VoteDetail;
  currentUserId: string | null;
  /** Refetch the authoritative detail after a ballot lands. */
  onChanged: () => void | Promise<void>;
  /** Notified while a ballot is in flight, so the owner can gate its controls. */
  onBusyChange?: (busy: boolean) => void;
}

/** The tally key a ballot contributes to: an option id, or 'yes' / 'no'. */
function ballotKey(b: MyBallot | null): string | null {
  if (!b) return null;
  if (b.option_id) return b.option_id;
  if (b.choice === true) return 'yes';
  if (b.choice === false) return 'no';
  return null;
}

export const VoteBallotCards: Component<VoteBallotCardsProps> = (props) => {
  const isOpen = (): boolean => props.vote.status === 'open';

  // Optimistic ballot override: `undefined` means "use the server value".
  const [optimisticBallot, setOptimisticBallot] = createSignal<MyBallot | null | undefined>(
    undefined,
  );
  // Optimistic count deltas, keyed by option id or 'yes' / 'no'.
  const [deltas, setDeltas] = createSignal<Record<string, number>>({});
  const [busy, setBusy] = createSignal(false);

  function markBusy(value: boolean): void {
    setBusy(value);
    props.onBusyChange?.(value);
  }

  const myBallot = (): MyBallot | null => {
    const o = optimisticBallot();
    return o === undefined ? props.vote.myBallot : o;
  };

  const countFor = (key: string, base: number): number => Math.max(0, base + (deltas()[key] ?? 0));
  const ballotCount = (): number => props.vote.ballotCount;

  /** Apply an optimistic ballot move then call castBallot + refetch. */
  async function cast(selection: { optionId?: string; choice?: boolean }): Promise<void> {
    if (busy() || !isOpen() || !props.currentUserId) return;
    const prevBallot = myBallot();
    const prevDeltas = deltas();
    markBusy(true);

    // Compute optimistic deltas: drop the old pick, add the new one.
    const next = { ...prevDeltas };
    const oldKey = ballotKey(prevBallot);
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
      // Server is authoritative now; clear the optimistic overlay.
      setOptimisticBallot(undefined);
      setDeltas({});
    } catch {
      // Roll back.
      setOptimisticBallot(prevBallot);
      setDeltas(prevDeltas);
    } finally {
      markBusy(false);
    }
  }

  return (
    <>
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
    </>
  );
};
