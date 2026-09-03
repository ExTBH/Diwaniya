/**
 * Event detail (مناسبة) — design-system FEATURES §4.
 *
 * The full view of one gathering: title, when (date · time), where (الديوانية or
 * the place text with a pin), the optional note, and the two attendee lists
 * (جايين / معتذرين) as avatar rows. The current user RSVPs inline (optimistic,
 * then refetch). The creator (created_by === me) or an admin (القايد) gets edit
 * (reuses the create sheet semantics via CreateEventSheet is out of scope here —
 * delete is the destructive action) and delete (confirm sheet → deleteEvent →
 * navigate back).
 *
 * The event is a createRecordResource (keyed on id + user) rendered inside its
 * own `<event.Section>` skeleton + retry — an RSVP reconciles the new roll-ups
 * into the record on screen instead of re-mounting it; a <Show> handles the not-found
 * (null) case. Counts/dates route through lib/format + the display helpers.
 */
import { createFileRoute } from '@tanstack/solid-router';
import { CalendarDays, ChevronRight, MapPin, NotebookPen, Trash2 } from 'lucide-solid';
import { For, Show, createMemo, createSignal } from 'solid-js';
import { Button, Card, EmptyState, SaduBand, SkeletonCard } from '~/components/ui';
import { MemberAvatar } from '~/features/members/components/MemberAvatar';
import { DeleteEventSheet } from '~/features/events/components/DeleteEventSheet';
import { RsvpButtons } from '~/features/events/components/RsvpButtons';
import {
  eventDateLabel,
  eventPlaceLabel,
  eventTimeLabel,
  nameInitial,
} from '~/features/events/components/eventDisplay';
import { fetchEvent } from '~/features/events/queries';
import type { EventWithRsvps, RsvpMember } from '~/features/events/schema';
import { useAuth } from '~/lib/auth';
import { useGoBack } from '~/lib/navigation';
import { createRecordResource } from '~/lib/data';
import { toArabicDigits } from '~/lib/format';

export const Route = createFileRoute('/_app/events/$id')({
  component: EventDetailScreen,
});

/** Inline retry surface for a failed load. */
function SectionError(props: { retry: () => void }) {
  return (
    <EmptyState
      icon={CalendarDays}
      title="ما قدرنا نجيب المناسبة"
      description="صار خطأ بسيط — جرّب مرة ثانية."
      action={
        <Button variant="secondary" onClick={() => props.retry()}>
          إعادة المحاولة
        </Button>
      }
    />
  );
}

/**
 * A labelled avatar row for one RSVP group (جايين / معتذرين). `members` is
 * required: a group that renders only its count tells you five people answered
 * without saying who, which is the one thing you open the event to find out.
 */
function AttendeeRow(props: {
  label: string;
  count: number;
  members: RsvpMember[];
  /** Group-specific empty line — "nobody declined" is good news, not a gap. */
  emptyLabel: string;
}) {
  return (
    <div class="flex flex-col gap-2">
      <span class="text-ink-soft text-[12px] font-bold">
        {props.label} – {toArabicDigits(props.count)}
      </span>
      <Show
        when={props.members.length > 0}
        fallback={<span class="text-ink-soft text-[12px]">{props.emptyLabel}</span>}
      >
        <div class="flex flex-wrap gap-3">
          <For each={props.members}>
            {(member) => (
              <div class="flex flex-col items-center gap-1" style={{ width: '52px' }}>
                <MemberAvatar
                  memberId={member.member_id}
                  name={member.display_name}
                  size="split"
                  initials={nameInitial(member.display_name)}
                  src={member.avatar_url ?? undefined}
                  alt={member.display_name}
                />
                <span class="text-ink-soft w-full truncate text-center text-[10.5px] font-medium">
                  {member.display_name}
                </span>
              </div>
            )}
          </For>
        </div>
      </Show>
    </div>
  );
}

function EventDetailScreen() {
  const params = Route.useParams();
  const auth = useAuth();

  // Always fetch (userId falls back to '' — the _app guard guarantees a session);
  // avoids a "not found" flash during the hydration window.
  const eventKey = createMemo(() => ({ id: params().id, userId: auth.user()?.id ?? '' }));
  const event = createRecordResource(
    () => eventKey(),
    (key) => fetchEvent(key.id, key.userId),
  );

  const [deleteOpen, setDeleteOpen] = createSignal(false);

  // Creator-or-admin may manage (RLS enforces; this only gates the UI affordance).
  const canManage = createMemo<boolean>(() => {
    const e = event.value();
    if (!e) return false;
    return auth.isAdmin() || e.created_by === auth.user()?.id;
  });

  /**
   * RSVP flips the member's own choice optimistically (inside RsvpButtons), but
   * the going/declining counts and the attendee avatar rows are server roll-ups
   * the local flip can't reproduce, so a fetch is genuinely needed. It lands as
   * a reconcile into the record: the counts and the avatar row update, the rest
   * of the screen doesn't move.
   */
  function refresh(): Promise<void> {
    return event.refresh();
  }

  // Back = where you CAME FROM (this screen opens from several places), falling
  // back to the list when it was opened directly. See lib/navigation.
  const goBack = useGoBack('/events', 'المناسبات');

  return (
    <>
      <SaduBand />
      <main class="flex flex-col gap-[18px] px-[18px] py-6">
        {/* Back — RTL: chevron points to the inline-end (right). */}
        <button
          type="button"
          onClick={goBack.back}
          class="text-ink-soft inline-flex min-h-[44px] items-center gap-1.5 self-start text-[13px] font-bold"
        >
          <ChevronRight size="1.1em" aria-hidden="true" />
          {goBack.label()}
        </button>

        <event.Section
          skeleton={<SkeletonCard lines={5} />}
          error={(retry) => <SectionError retry={retry} />}
        >
          <Show
            when={event.value()}
            fallback={
              <EmptyState
                icon={CalendarDays}
                title="ما لقينا المناسبة"
                description="يمكن انلغت أو الرابط غلط."
                action={
                  <Button variant="secondary" onClick={goBack.back}>
                    رجوع للمناسبات
                  </Button>
                }
              />
            }
          >
            {(ev) => (
              <EventDetail
                event={ev()}
                canManage={canManage()}
                onChanged={refresh}
                onDelete={() => setDeleteOpen(true)}
              />
            )}
          </Show>
        </event.Section>
      </main>

      {/* Delete confirm — only meaningful when the event is loaded + manageable. */}
      <Show when={event.value()}>
        {(ev) => (
          <DeleteEventSheet
            open={deleteOpen()}
            onOpenChange={setDeleteOpen}
            eventId={ev().id}
            eventTitle={ev().title}
            onDeleted={goBack.back}
          />
        )}
      </Show>
    </>
  );
}

/** The loaded event body — split out so the resource read gates a single render. */
function EventDetail(props: {
  event: EventWithRsvps;
  canManage: boolean;
  onChanged: () => void | Promise<void>;
  onDelete: () => void;
}) {
  return (
    <div class="flex flex-col gap-[18px]">
      {/* Header card: title + when/where + note */}
      <Card class="flex flex-col gap-3">
        <h1 class="font-heading text-ink text-[24px] leading-tight font-bold">
          {props.event.title}
        </h1>

        <div class="flex items-center gap-2">
          <CalendarDays size="1em" class="text-maroon" aria-hidden="true" />
          <span class="text-ink-soft text-[13px] font-bold">
            {eventDateLabel(props.event)} · {eventTimeLabel(props.event)}
          </span>
        </div>

        <div class="flex items-center gap-2">
          <MapPin size="1em" class="text-maroon" aria-hidden="true" />
          <span class="text-ink-soft text-[13px] font-bold">{eventPlaceLabel(props.event)}</span>
        </div>

        <Show when={props.event.note}>
          {(note) => (
            <div class="flex items-start gap-2">
              <NotebookPen size="1em" class="text-maroon mt-0.5 shrink-0" aria-hidden="true" />
              <p class="text-ink-soft text-[12.5px] leading-relaxed">{note()}</p>
            </div>
          )}
        </Show>
      </Card>

      {/* RSVP */}
      <div class="flex flex-col gap-2">
        <span class="text-ink-soft text-[12px] font-bold">إنت جاي؟</span>
        <RsvpButtons
          eventId={props.event.id}
          myRsvp={props.event.myRsvp}
          onChanged={props.onChanged}
        />
      </div>

      {/* Attendees */}
      <Card class="flex flex-col gap-4">
        <span class="text-ink font-heading text-[15px] font-bold">منو جاي؟</span>
        <AttendeeRow
          label="جايين"
          count={props.event.goingCount}
          members={props.event.goingMembers}
          emptyLabel="ما في أحد بعد 👀"
        />
        <AttendeeRow
          label="معتذرين"
          count={props.event.decliningCount}
          members={props.event.decliningMembers}
          emptyLabel="ولا أحد اعتذر 🙌"
        />
      </Card>

      {/* Manage — creator or admin */}
      <Show when={props.canManage}>
        <Button
          variant="secondary"
          fullWidth
          leadingIcon={Trash2}
          onClick={() => props.onDelete()}
          class="!border-danger/30 !text-danger"
        >
          ألغِ المناسبة
        </Button>
      </Show>
    </div>
  );
}
