/**
 * Events (المناسبات) — design-system FEATURES §4.
 *
 * Lists the group's gatherings (مناسبة). The soonest upcoming event is surfaced as
 * a maroon RaisedCard hero with attendee avatars and inline RSVP (أنا جاي ✓ /
 * معتذر); the rest of the upcoming events follow as ListRows that open the detail.
 * Past events are dropped from this screen (it's about what's coming).
 *
 * The list is read through createResource (keyed on the user id so myRsvp is
 * correct) and wrapped in its own <Suspense> skeleton + <ErrorBoundary> retry.
 * "سوّ مناسبة" opens the CreateEventSheet; on create/RSVP the list refetches so the
 * server's authoritative counts + ordering land. Dates/counts route through
 * lib/format + the event display helpers.
 */
import { createFileRoute, useNavigate } from '@tanstack/solid-router';
import { CalendarDays, PartyPopper, Plus } from 'lucide-solid';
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
import { Button, EmptyState, IconTile, ListRow, SaduBand, SkeletonCard } from '~/components/ui';
import { AttendeeStack } from '~/features/events/components/AttendeeStack';
import { CreateEventSheet } from '~/features/events/components/CreateEventSheet';
import { NextEventHero } from '~/features/events/components/NextEventHero';
import { eventWhenLabel } from '~/features/events/components/eventDisplay';
import { fetchEvents } from '~/features/events/queries';
import type { EventWithRsvps } from '~/features/events/schema';
import { useAuth } from '~/lib/auth';

/** `?create=1` (from the Home quick action / FAB) opens the create sheet on arrival. */
interface EventsSearch {
  create?: true;
}

export const Route = createFileRoute('/_app/events/')({
  validateSearch: (search: Record<string, unknown>): EventsSearch => ({
    create: search.create === true || search.create === '1' ? true : undefined,
  }),
  component: EventsScreen,
});

/** Small inline retry surface for a section that failed to load. */
function SectionError(props: { reset: () => void }) {
  return (
    <EmptyState
      icon={CalendarDays}
      title="ما قدرنا نجيب المناسبات"
      description="صار خطأ بسيط — جرّب مرة ثانية."
      action={
        <Button variant="secondary" onClick={() => props.reset()}>
          إعادة المحاولة
        </Button>
      }
    />
  );
}

function EventsScreen() {
  const auth = useAuth();
  const navigate = useNavigate();

  // Events for the current user (carry myRsvp + roll-ups). Keyed on the user id.
  const [events, eventsActions] = createResource(
    () => auth.user()?.id ?? null,
    (id) => fetchEvents(id),
  );

  // Only what's coming. fetchEvents returns ascending by start time, so this stays
  // ordered soonest-first; the head is the hero, the tail is the list.
  const upcoming = createMemo<EventWithRsvps[]>(() => {
    const now = Date.now();
    return (events() ?? []).filter((e) => new Date(e.starts_at).getTime() >= now);
  });

  const hero = (): EventWithRsvps | undefined => upcoming()[0];
  const rest = (): EventWithRsvps[] => upcoming().slice(1);

  const [createOpen, setCreateOpen] = createSignal(false);

  // Deep-link: open the create sheet straight away, then strip the param so a
  // refresh / back-nav doesn't reopen it.
  const search = Route.useSearch();
  createEffect(() => {
    if (!search().create) return;
    setCreateOpen(true);
    void navigate({ to: '/events', search: {}, replace: true });
  });

  // RSVP flips the member's own choice optimistically (inside RsvpButtons), but
  // the going/declining counts, attendee avatars and ordering are server
  // roll-ups the optimistic flip can't reproduce, so a refetch is genuinely
  // needed. Running it inside a transition lands the authoritative roll-ups
  // WITHOUT re-suspending the list <Suspense> and flashing its skeletons.
  const [, startReconcile] = useTransition();

  function refetch(): Promise<void> {
    return startReconcile(() => {
      void eventsActions.refetch();
    });
  }

  return (
    <>
      <SaduBand />
      <main class="flex flex-col gap-[18px] px-[18px] py-6">
        <h1 class="font-heading text-maroon text-3xl font-bold">المناسبات</h1>

        {/* Create CTA */}
        <Button variant="primary" fullWidth leadingIcon={Plus} onClick={() => setCreateOpen(true)}>
          سوّ مناسبة
        </Button>

        <section class="flex flex-col gap-[18px]" aria-label="قائمة المناسبات">
          <ErrorBoundary fallback={(_err, reset) => <SectionError reset={reset} />}>
            <Suspense
              fallback={
                <div class="flex flex-col gap-2.5">
                  <For each={[0, 1, 2]}>{() => <SkeletonCard lines={3} />}</For>
                </div>
              }
            >
              <Show
                when={upcoming().length > 0}
                fallback={
                  <EmptyState
                    icon={PartyPopper}
                    title="ما فيه مناسبات جاية"
                    description="سوّ أول مناسبة وخبّر الجماعة 🎉"
                    action={
                      <Button variant="gold" leadingIcon={Plus} onClick={() => setCreateOpen(true)}>
                        سوّ مناسبة
                      </Button>
                    }
                  />
                }
              >
                {/* Next-event hero */}
                <Show when={hero()}>
                  {(next) => (
                    <NextEventHero
                      event={next()}
                      onOpen={() => void navigate({ to: '/events/$id', params: { id: next().id } })}
                      onChanged={() => void refetch()}
                    />
                  )}
                </Show>

                {/* Remaining upcoming events */}
                <Show when={rest().length > 0}>
                  <div class="flex flex-col gap-2.5">
                    <span class="text-ink-soft text-[12px] font-bold">باقي المناسبات</span>
                    <For each={rest()}>
                      {(event) => (
                        <ListRow
                          leading={<IconTile icon={CalendarDays} />}
                          title={event.title}
                          subtitle={eventWhenLabel(event)}
                          trailing={
                            <AttendeeStack
                              members={event.goingMembers}
                              count={event.goingCount}
                              max={3}
                            />
                          }
                          onClick={() =>
                            void navigate({ to: '/events/$id', params: { id: event.id } })
                          }
                        />
                      )}
                    </For>
                  </div>
                </Show>
              </Show>
            </Suspense>
          </ErrorBoundary>
        </section>
      </main>

      {/* Create-an-event sheet. */}
      <CreateEventSheet
        open={createOpen()}
        onOpenChange={setCreateOpen}
        onCreated={() => void refetch()}
      />
    </>
  );
}
