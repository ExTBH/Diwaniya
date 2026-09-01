/**
 * Chores (المهام) — recurring group tasks with fair rotation.
 *
 * Two sections, each its own resource + Suspense + ErrorBoundary:
 *   1. Today's board — a maroon RaisedCard hero "مهامك اليوم" with the signed-in
 *      member's turns (خلصتها toggle), then the rest of today's turns as
 *      read-only rows. Occurrences are generated server-side every morning;
 *      this screen only reads them and toggles `status`.
 *   2. "كل المهام" — every chore definition with its schedule, mode and next-up.
 *
 * Creating a chore is القايد-only (the button is gated by auth.isAdmin(); RLS is
 * the real guard) but the screen itself is visible to every member. "سوّ مهمة"
 * opens the CreateChoreSheet; on create/toggle the lists refetch inside a
 * transition so the authoritative server state lands without skeleton flashes.
 */
import { createFileRoute, useNavigate } from '@tanstack/solid-router';
import { ClipboardList, Plus } from 'lucide-solid';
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
import { Button, EmptyState, RaisedCard, SaduBand, SkeletonCard } from '~/components/ui';
import { ChoreOccurrenceRow } from '~/features/chores/components/ChoreOccurrenceRow';
import { ChoreRow } from '~/features/chores/components/ChoreRow';
import { CreateChoreSheet } from '~/features/chores/components/CreateChoreSheet';
import { fetchChores, fetchOpenOccurrences } from '~/features/chores/queries';
import type { OccurrenceWithChore } from '~/features/chores/schema';
import { useAuth } from '~/lib/auth';
import { toArabicDigits } from '~/lib/format';

/** `?create=1` (from the Home quick action / FAB) opens the create sheet on arrival. */
interface ChoresSearch {
  create?: true;
}

export const Route = createFileRoute('/_app/chores/')({
  validateSearch: (search: Record<string, unknown>): ChoresSearch => ({
    create: search.create === true || search.create === '1' ? true : undefined,
  }),
  component: ChoresScreen,
});

/** Small inline retry surface for a section that failed to load. */
function SectionError(props: { reset: () => void }) {
  return (
    <EmptyState
      icon={ClipboardList}
      title="ما قدرنا نجيب المهام"
      description="صار خطأ بسيط — جرّب مرة ثانية."
      action={
        <Button variant="secondary" onClick={() => props.reset()}>
          إعادة المحاولة
        </Button>
      }
    />
  );
}

function ChoresScreen() {
  const auth = useAuth();
  const navigate = useNavigate();

  // The open board (everyone's turns): today's, plus any one-time chore whose date
  // has slipped and is still pending. Mine are split out reactively below.
  const [occurrences, occurrencesActions] = createResource(fetchOpenOccurrences);
  // Every chore definition with its pool + next-up roll-up.
  const [chores, choresActions] = createResource(fetchChores);

  const myId = (): string | null => auth.user()?.id ?? null;

  const mine = createMemo<OccurrenceWithChore[]>(() =>
    (occurrences() ?? []).filter((o) => o.member_id === myId()),
  );
  const others = createMemo<OccurrenceWithChore[]>(() =>
    (occurrences() ?? []).filter((o) => o.member_id !== myId()),
  );
  const myPendingCount = (): number => mine().filter((o) => o.status === 'pending').length;

  const [createOpen, setCreateOpen] = createSignal(false);

  // Deep-link: open the create sheet straight away, then strip the param so a
  // refresh / back-nav doesn't reopen it.
  const search = Route.useSearch();
  createEffect(() => {
    if (!search().create) return;
    setCreateOpen(true);
    void navigate({ to: '/chores', search: {}, replace: true });
  });

  // Toggling a turn / creating a chore changes server-derived state (done_at,
  // rotation pointer, pool order) the client can't reproduce, so a refetch is
  // genuinely needed. Running it inside a transition lands the authoritative
  // rows WITHOUT re-suspending the sections and flashing their skeletons.
  const [, startReconcile] = useTransition();

  function refetch(): Promise<void> {
    return startReconcile(() => {
      void occurrencesActions.refetch();
      void choresActions.refetch();
    });
  }

  return (
    <>
      <SaduBand />
      <main class="flex flex-col gap-[18px] px-[18px] py-6">
        <h1 class="font-heading text-maroon text-3xl font-bold">المهام</h1>

        {/* Create CTA — القايد only (RLS is the real guard). */}
        <Show when={auth.isAdmin()}>
          <Button
            variant="primary"
            fullWidth
            leadingIcon={Plus}
            onClick={() => setCreateOpen(true)}
          >
            سوّ مهمة
          </Button>
        </Show>

        {/* Today's board */}
        <section class="flex flex-col gap-[18px]" aria-label="المهام المفتوحة">
          <ErrorBoundary fallback={(_err, reset) => <SectionError reset={reset} />}>
            <Suspense fallback={<SkeletonCard lines={3} />}>
              <Show
                when={(occurrences() ?? []).length > 0}
                fallback={
                  <EmptyState
                    icon={ClipboardList}
                    title="ما فيه مهام"
                    description="الديرة مرتاحة — الدور يمشي بروحه كل يوم الصبح."
                  />
                }
              >
                {/* My turns hero */}
                <RaisedCard>
                  <div class="flex flex-col gap-3">
                    <div class="flex items-center justify-between">
                      <h2 class="font-heading text-[18px] font-bold">مهامك اليوم</h2>
                      <Show when={myPendingCount() > 0}>
                        <span class="num text-gold-bright text-[15px] font-bold">
                          {toArabicDigits(myPendingCount())}
                        </span>
                      </Show>
                    </div>
                    <Show
                      when={mine().length > 0}
                      fallback={
                        <p class="text-on-maroon/85 text-[13px] font-medium">
                          ما عليك شي اليوم، ارتاح 🙌
                        </p>
                      }
                    >
                      <div class="flex flex-col gap-2">
                        <For each={mine()}>
                          {(occurrence) => (
                            <ChoreOccurrenceRow
                              occurrence={occurrence}
                              mine
                              onChanged={() => void refetch()}
                            />
                          )}
                        </For>
                      </div>
                    </Show>
                  </div>
                </RaisedCard>

                {/* Everyone else's turns today */}
                <Show when={others().length > 0}>
                  <div class="flex flex-col gap-2.5">
                    <span class="text-ink-soft text-[12px] font-bold">دور الجماعة اليوم</span>
                    <For each={others()}>
                      {(occurrence) => <ChoreOccurrenceRow occurrence={occurrence} mine={false} />}
                    </For>
                  </div>
                </Show>
              </Show>
            </Suspense>
          </ErrorBoundary>
        </section>

        {/* All chores */}
        <section class="flex flex-col gap-2.5" aria-label="كل المهام">
          <span class="text-ink-soft text-[12px] font-bold">كل المهام</span>
          <ErrorBoundary fallback={(_err, reset) => <SectionError reset={reset} />}>
            <Suspense
              fallback={
                <div class="flex flex-col gap-2.5">
                  <For each={[0, 1]}>{() => <SkeletonCard lines={2} />}</For>
                </div>
              }
            >
              <Show
                when={(chores() ?? []).length > 0}
                fallback={
                  <EmptyState
                    icon={ClipboardList}
                    title="ما فيه مهام بعد"
                    description="أول مهمة تنسوّى تبيّن هني."
                    action={
                      <Show when={auth.isAdmin()}>
                        <Button
                          variant="gold"
                          leadingIcon={Plus}
                          onClick={() => setCreateOpen(true)}
                        >
                          سوّ مهمة
                        </Button>
                      </Show>
                    }
                  />
                }
              >
                <For each={chores() ?? []}>{(chore) => <ChoreRow chore={chore} />}</For>
              </Show>
            </Suspense>
          </ErrorBoundary>
        </section>
      </main>

      {/* Create-a-chore sheet (القايد only opens it). */}
      <CreateChoreSheet
        open={createOpen()}
        onOpenChange={setCreateOpen}
        onCreated={() => void refetch()}
      />
    </>
  );
}
