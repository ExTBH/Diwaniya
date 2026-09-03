/**
 * Instant Vote detail (تصويت سريع — التفاصيل) — design-system FEATURES §7.
 *
 * Two modes share this screen:
 *   - 'poll'   → per-place tallies (name + ProgressBar + count + "صوتك"), plus
 *     the full food directory as choosable rows; tapping a place casts/changes
 *     the member's ballot OPTIMISTICALLY then refetches the authoritative tally.
 *     The leading place is highlighted.
 *   - 'random' → a "اختر لنا عشوائي" button (creator/admin only) that draws a
 *     place client-side (Math.random over the food directory — the locked
 *     design) then persists it via resolveInstantVote, revealing the winner.
 *     The draw CONFIRMS first: it is one-way — the vote is resolved for the whole
 *     group, and the only way back is deleting the vote and starting over.
 *
 * When resolved, the winner shows prominently with one-tap call / WhatsApp /
 * maps actions (reused food contact pattern; share-style action gated by
 * can.share()). The detail + directory are read via createResource, wrapped in
 * <Suspense> skeleton + <ErrorBoundary> retry. Counts route through lib/format.
 *
 * The creator (or القايد) also gets "احذف التصويت" → DeleteInstantVoteSheet →
 * deleteInstantVote → navigate back (the ballots cascade server-side).
 */
import { createFileRoute } from '@tanstack/solid-router';
import { Check, Dice5, MapPin, MessageCircle, Phone, Trash2, Utensils } from 'lucide-solid';
import { For, Show, createMemo, createResource, createSignal } from 'solid-js';
import {
  Badge,
  Button,
  Card,
  ConfirmSheet,
  EmptyState,
  IconTile,
  ProgressBar,
  RaisedCard,
  SaduBand,
  SkeletonCard,
} from '~/components/ui';
import { fetchFoodPlaces } from '~/features/food/queries';
import type { FoodPlace } from '~/features/food/schema';
import { DeleteInstantVoteSheet } from '~/features/instant-vote/components/DeleteInstantVoteSheet';
import {
  castInstantBallot,
  fetchInstantVoteDetail,
  resolveInstantVote,
} from '~/features/instant-vote/queries';
import type { InstantVoteDetail } from '~/features/instant-vote/schema';
import { useAuth } from '~/lib/auth';
import { useGoBack } from '~/lib/navigation';
import { createRecordResource } from '~/lib/data';
import { can } from '~/lib/capabilities';
import { toArabicDigits } from '~/lib/format';

export const Route = createFileRoute('/_app/instant-vote/$id')({
  component: InstantVoteDetailScreen,
});

/** Inline retry surface for a section that failed to load. */
function SectionError(props: { retry: () => void }) {
  return (
    <EmptyState
      icon={Utensils}
      title="ما قدرنا نجيب التصويت"
      description="صار خطأ بسيط — جرّب مرة ثانية."
      action={
        <Button variant="secondary" onClick={() => props.retry()}>
          إعادة المحاولة
        </Button>
      }
    />
  );
}

function InstantVoteDetailScreen() {
  const params = Route.useParams();
  const auth = useAuth();

  // Detail keyed on (voteId, userId) so it refetches on either change. We always
  // fetch (userId falls back to '' — the _app guard guarantees a session, so this
  // only matters for the brief hydration window; fetching avoids a "not found"
  // flash and keeps behaviour consistent with the votes detail screen).
  const detailKey = createMemo(() => [params().id, auth.user()?.id ?? ''] as const);
  const detail = createRecordResource(
    () => detailKey(),
    ([ivId, uid]) => fetchInstantVoteDetail(ivId, uid),
  );

  // The food directory — poll choices + the random draw pool.
  const [places] = createResource(fetchFoodPlaces);

  // Optimistic ballot: the place_id the member just tapped, before refetch lands.
  const [optimisticBallot, setOptimisticBallot] = createSignal<string | null>(null);
  const [busy, setBusy] = createSignal(false);

  // Casting recomputes the server tally and resolving draws/persists the winner
  // (server-derived state that's displayed), so a fetch is genuinely needed — it
  // reconciles into the record on screen, so the bars and counts move without
  // the screen re-mounting. We await it before dropping the optimistic overlay
  // so the authoritative tally is already in place.
  const refresh = (): Promise<void> => detail.refresh();

  const myBallot = (): string | null => optimisticBallot() ?? detail.value()?.myBallot ?? null;

  const isCreator = (): boolean => detail.value()?.created_by === auth.user()?.id;
  const canResolve = (): boolean => isCreator() || auth.isAdmin();
  // Same authority deletes it (RLS enforces; this only gates the affordance).
  const canManage = canResolve;

  const [deleteOpen, setDeleteOpen] = createSignal(false);

  // Back = where you CAME FROM (this screen opens from several places), falling
  // back to the list when it was opened directly. See lib/navigation.
  const goBack = useGoBack('/instant-vote', 'تصويت سريع');

  // Top-tally place_id (the current leader), if any ballots exist.
  const leadingPlaceId = createMemo<string | null>(() => {
    const top = (detail.value()?.tallies ?? [])[0];
    return top && top.count > 0 ? top.place_id : null;
  });

  /** Cast / change the member's ballot, optimistically, then refetch the tally. */
  async function vote(placeId: string): Promise<void> {
    const uid = auth.user()?.id;
    if (!uid || busy() || myBallot() === placeId) return;
    setBusy(true);
    const previous = optimisticBallot();
    setOptimisticBallot(placeId);
    try {
      await castInstantBallot(params().id, uid, placeId);
      await refresh();
      // The refetched detail now carries the authoritative myBallot.
      setOptimisticBallot(null);
    } catch {
      setOptimisticBallot(previous);
    } finally {
      setBusy(false);
    }
  }

  // The draw confirms before it runs — see drawRandom.
  const [drawOpen, setDrawOpen] = createSignal(false);

  /**
   * Random mode: draw a place CLIENT-SIDE then persist it (the locked design).
   * Throws so the ConfirmSheet reports a failure and stays open for the retry.
   */
  async function drawRandom(): Promise<void> {
    const pool = places() ?? [];
    if (pool.length === 0) return;
    setBusy(true);
    try {
      const pick = pool[Math.floor(Math.random() * pool.length)];
      if (!pick) return;
      await resolveInstantVote(params().id, pick.id);
      await refresh();
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <SaduBand />
      <main class="flex flex-col gap-[18px] px-[18px] py-6">
        <detail.Section
          skeleton={
            <div class="flex flex-col gap-2.5">
              <For each={[0, 1, 2]}>{() => <SkeletonCard lines={2} />}</For>
            </div>
          }
          error={(retry) => <SectionError retry={retry} />}
        >
          <Show
            when={detail.value()}
            fallback={
              <EmptyState
                icon={Utensils}
                title="ما لقينا التصويت"
                description="يمكن انحذف أو الرابط غلط."
              />
            }
          >
            {(d) => (
              <DetailBody
                detail={d()}
                places={places() ?? []}
                myBallot={myBallot()}
                leadingPlaceId={leadingPlaceId()}
                busy={busy()}
                canResolve={canResolve()}
                canManage={canManage()}
                onVote={(id) => void vote(id)}
                onDrawRandom={() => setDrawOpen(true)}
                onDelete={() => setDeleteOpen(true)}
              />
            )}
          </Show>
        </detail.Section>
      </main>

      {/* Draw confirm. Not a delete — hence the primary tone — but one-way:
          once a winner is drawn the vote is closed for everybody. */}
      <ConfirmSheet
        open={drawOpen()}
        onOpenChange={setDrawOpen}
        title="نسحب عشوائي؟"
        body="بنختار مكان من الدليل على بركة الله، وينقفل التصويت على اللي يطلع."
        consequence="ما فيه سحبة ثانية — لو ما عيبكم، بتحتاجون تصويت يديد."
        confirmLabel="اسحب"
        pendingLabel="نسحب…"
        confirmIcon={Dice5}
        tone="primary"
        errorMessage="ما قدرنا نسحب. جرّب مرة ثانية."
        onConfirm={drawRandom}
      />

      {/* Delete confirm — only meaningful once the vote is loaded. */}
      <Show when={detail.value()}>
        {(d) => (
          <DeleteInstantVoteSheet
            open={deleteOpen()}
            onOpenChange={setDeleteOpen}
            instantVoteId={d().id}
            instantVoteTitle={d().title}
            onDeleted={goBack.back}
          />
        )}
      </Show>
    </>
  );
}

interface DetailBodyProps {
  detail: InstantVoteDetail;
  places: FoodPlace[];
  myBallot: string | null;
  leadingPlaceId: string | null;
  busy: boolean;
  canResolve: boolean;
  canManage: boolean;
  onVote: (placeId: string) => void;
  onDrawRandom: () => void;
  onDelete: () => void;
}

function DetailBody(props: DetailBodyProps) {
  const isRandom = (): boolean => props.detail.mode === 'random';
  const resolved = (): boolean => props.detail.resultPlace !== null;

  return (
    <>
      {/* Header */}
      <header class="flex items-start gap-3">
        <IconTile icon={isRandom() ? Dice5 : Utensils} size={46} />
        <div class="flex min-w-0 flex-1 flex-col gap-1">
          <h1 class="font-heading text-maroon text-2xl font-bold">{props.detail.title}</h1>
          <div class="flex items-center gap-2">
            <Badge variant="neutral">
              <Show when={isRandom()} fallback="استطلاع">
                عشوائي
              </Show>
            </Badge>
            <span class="text-ink-soft text-[11.5px] font-bold">
              {toArabicDigits(props.detail.total)} صوت
            </span>
          </div>
        </div>
      </header>

      {/* Resolved winner — prominent, with contact actions */}
      <Show when={props.detail.resultPlace}>{(place) => <WinnerCard place={place()} />}</Show>

      {/* POLL mode */}
      <Show when={!isRandom()}>
        {/* Current tallies */}
        <Show when={props.detail.tallies.length > 0}>
          <section class="flex flex-col gap-2.5" aria-label="النتائج الحالية">
            <h2 class="text-ink-soft text-[12px] font-bold">النتائج لين الحين</h2>
            <For each={props.detail.tallies}>
              {(tally) => (
                <Card class="flex flex-col gap-2">
                  <div class="flex items-center justify-between gap-2">
                    <span class="text-ink min-w-0 flex-1 truncate text-[13.5px] font-bold">
                      {tally.place_name}
                    </span>
                    <div class="flex shrink-0 items-center gap-2">
                      <Show when={tally.place_id === props.leadingPlaceId}>
                        <Badge variant="warning">متقدّم</Badge>
                      </Show>
                      <Show when={tally.place_id === props.myBallot}>
                        <span
                          class="inline-flex items-center gap-1 text-[11px] font-bold"
                          style={{ color: '#1f7a4d' }}
                        >
                          <Check size="1em" aria-hidden="true" />
                          صوتك
                        </span>
                      </Show>
                      <span class="num text-maroon text-[14px] font-bold">
                        {toArabicDigits(tally.count)}
                      </span>
                    </div>
                  </div>
                  <ProgressBar
                    value={tally.count}
                    max={props.detail.total || 1}
                    label={`أصوات ${tally.place_name}`}
                  />
                </Card>
              )}
            </For>
          </section>
        </Show>

        {/* Choose a place to vote (hidden once resolved) */}
        <Show when={!resolved()}>
          <section class="flex flex-col gap-2.5" aria-label="اختر مطعم">
            <h2 class="text-ink-soft text-[12px] font-bold">صوّت لمطعم</h2>
            <Show
              when={props.places.length > 0}
              fallback={
                <EmptyState
                  icon={Utensils}
                  title="ما فيه مطاعم بالدليل"
                  description="القايد لازم يضيف مطاعم قبل لا نصوّت."
                />
              }
            >
              <For each={props.places}>
                {(place) => {
                  const chosen = (): boolean => place.id === props.myBallot;
                  return (
                    <Button
                      variant={chosen() ? 'secondary' : 'primary'}
                      fullWidth
                      leadingIcon={chosen() ? Check : Utensils}
                      disabled={props.busy}
                      onClick={() => props.onVote(place.id)}
                    >
                      <Show when={chosen()} fallback={place.name}>
                        {place.name} — صوتك ✓
                      </Show>
                    </Button>
                  );
                }}
              </For>
            </Show>
          </section>
        </Show>
      </Show>

      {/* RANDOM mode */}
      <Show when={isRandom() && !resolved()}>
        <Card class="flex flex-col items-center gap-3 text-center">
          <IconTile icon={Dice5} size={56} />
          <p class="text-ink-soft text-[13px] leading-relaxed">
            خلّونا نخليها على البخت — نسحب لكم مطعم عشوائي من الدليل 🎲
          </p>
          <Show
            when={props.canResolve}
            fallback={<p class="text-ink-soft text-[12px] font-bold">ينتظر القايد يسحب المطعم.</p>}
          >
            <Button
              variant="gold"
              fullWidth
              leadingIcon={Dice5}
              disabled={props.busy || props.places.length === 0}
              onClick={() => props.onDrawRandom()}
            >
              <Show when={!props.busy} fallback="نسحب…">
                اختر لنا عشوائي
              </Show>
            </Button>
          </Show>
        </Card>
      </Show>

      {/* Creator / admin delete control — destructive, so it sits last. */}
      <Show when={props.canManage}>
        <Button
          variant="danger"
          fullWidth
          leadingIcon={Trash2}
          disabled={props.busy}
          onClick={() => props.onDelete()}
        >
          احذف التصويت
        </Button>
      </Show>
    </>
  );
}

/** The resolved winner, shown on a maroon hero with one-tap contact actions. */
function WinnerCard(props: { place: FoodPlace }) {
  const mapsHref = (): string | undefined => props.place.maps_url ?? undefined;
  const telHref = (): string | undefined =>
    props.place.phone ? `tel:${props.place.phone}` : undefined;
  const waHref = (): string | undefined => {
    const wa = props.place.whatsapp ?? props.place.phone;
    if (!wa) return undefined;
    const digits = wa.replace(/[^\d]/g, '');
    return digits ? `https://wa.me/${digits}` : undefined;
  };

  return (
    <RaisedCard class="flex flex-col gap-3">
      <span class="text-on-maroon/80 text-[12px] font-bold">الفايز 🎉</span>
      <h2 class="font-heading text-on-maroon text-2xl font-bold">{props.place.name}</h2>
      <Show when={props.place.area}>
        {(area) => <span class="text-on-maroon/80 text-[12px] font-medium">{area()}</span>}
      </Show>

      {/* Contact actions — call / WhatsApp / maps. */}
      <div class="mt-1 flex flex-wrap gap-2">
        <Show when={telHref()}>
          {(href) => (
            <a
              href={href()}
              class="rounded-pill text-on-maroon inline-flex min-h-[44px] items-center gap-2 bg-black/25 px-4 text-[13px] font-bold no-underline"
              aria-label={`اتصل على ${props.place.name}`}
            >
              <Phone size="1.05em" aria-hidden="true" />
              اتصل
            </a>
          )}
        </Show>
        <Show when={waHref()}>
          {(href) => (
            <a
              href={href()}
              target="_blank"
              rel="noopener noreferrer"
              class="rounded-pill text-on-maroon inline-flex min-h-[44px] items-center gap-2 bg-black/25 px-4 text-[13px] font-bold no-underline"
              aria-label={`واتساب ${props.place.name}`}
            >
              <MessageCircle size="1.05em" aria-hidden="true" />
              واتساب
            </a>
          )}
        </Show>
        <Show when={mapsHref()}>
          {(href) => (
            <a
              href={href()}
              target="_blank"
              rel="noopener noreferrer"
              class="rounded-pill text-on-maroon inline-flex min-h-[44px] items-center gap-2 bg-black/25 px-4 text-[13px] font-bold no-underline"
              aria-label={`موقع ${props.place.name} على الخريطة`}
            >
              <MapPin size="1.05em" aria-hidden="true" />
              الموقع
            </a>
          )}
        </Show>
        {/* Share — gated by can.share(); enhancement only. */}
        <Show when={can.share()}>
          <button
            type="button"
            class="rounded-pill bg-gold-bright text-ink inline-flex min-h-[44px] items-center gap-2 px-4 text-[13px] font-extrabold"
            onClick={() => {
              void navigator.share({
                title: props.place.name,
                text: `الفايز الليلة: ${props.place.name} 🎉`,
              });
            }}
          >
            شارك
          </button>
        </Show>
      </div>
    </RaisedCard>
  );
}
