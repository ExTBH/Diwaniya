/**
 * الأعضاء (Members) — FEATURES.md §10. The roster of the diwaniya's 10 members.
 *
 * Each member is a ListRow: avatar + name, with tags the client can actually
 * know — موظف (employment, a profile column), كبير هالشهر (this month's major-split
 * draw), أنت (the signed-in user), and قايد (profiles.is_admin — the server-managed
 * DISPLAY mirror of the JWT admin claim; authorization always reads the JWT).
 *
 * القايد (admin) gets an employment toggle on each row, calling the admin-gated
 * `set_member_employed` RPC — applied optimistically by patching THAT member's
 * row (one field, one re-render), and refreshed only if the write fails, to snap
 * back to server truth.
 *
 * Removing a member (شيله / إلغاء الدعوة) is deliberately NOT on this screen.
 * It's destructive and irreversible, and an icon button wedged into a dense list
 * of tappable rows is too easy to hit by mistake; القايد now opens the member's
 * own page (/members/$id) — where he can see whether the guy even entered and
 * what he has on record — and removes from there, next to the rest of أدوات القايد.
 * A member who has never signed in (profiles.has_entered=false) is still badged
 * «معزوم — ما دش بعد» here.
 *
 * Data: fetchMembers as a createListResource (rendered inside its own
 * `<members.Section>` skeleton + retry) plus the OPEN month's كبار
 * (fetchOpenMonthMajors — not the calendar month) in a silent Section of its own.
 * Numbers via lib/format.
 */
import { createFileRoute } from '@tanstack/solid-router';
import { Users } from 'lucide-solid';
import { For, Show, createMemo, createSignal } from 'solid-js';
import { Button, EmptyState, SaduBand, SkeletonCard } from '~/components/ui';
import { MemberRow } from '~/features/members/components/MemberRow';
import { fetchMembers, setMemberEmployed } from '~/features/members/queries';
import type { Profile } from '~/features/members/schema';
import { fetchOpenMonthMajors } from '~/features/payments/queries';
import { useAuth } from '~/lib/auth';
import { createListResource } from '~/lib/data';
import { toast } from '~/lib/toast';
import { toArabicDigits } from '~/lib/format';

export const Route = createFileRoute('/_app/members/')({
  component: MembersScreen,
});

function MembersScreen() {
  const auth = useAuth();

  const members = createListResource(fetchMembers);
  // الكبار of the OPEN month (not the calendar one — after an early close they
  // differ); none while no month is open. A list resource: its rows are a store,
  // readable from every MemberRow without suspending the list. It syncs in its
  // own silent Section below — the badge is decoration, so it neither holds the
  // list's skeleton nor takes the list down if it fails.
  const majors = createListResource(fetchOpenMonthMajors);

  // The members marked كبار on the open month's composition (كبار هالشهر).
  const majorIds = createMemo(() => new Set(majors.rows().map((row) => row.member_id)));

  // Members whose employment toggle is mid-flight (disabled while pending).
  const [pendingIds, setPendingIds] = createSignal<ReadonlySet<string>>(new Set());

  const markPending = (id: string, on: boolean): void => {
    setPendingIds((prev) => {
      const next = new Set(prev);
      if (on) next.add(id);
      else next.delete(id);
      return next;
    });
  };

  /**
   * القايد flips a member's employment. The patch touches ONE field on ONE row,
   * so only that row's موظف tag re-renders — the rest of the roster doesn't move
   * and nothing is re-fetched. We reconcile on FAILURE only, to snap that row
   * back to server truth.
   */
  async function handleToggleEmployed(member: Profile): Promise<void> {
    const next = !member.is_employed;
    markPending(member.id, true);
    members.patch(member.id, { is_employed: next });

    try {
      await setMemberEmployed(member.id, next);
    } catch {
      toast.error('ما زبطت، جرب مرة ثانية.');
      await members.refresh();
    } finally {
      markPending(member.id, false);
    }
  }

  return (
    <>
      <SaduBand />
      <main class="flex flex-col gap-[14px] px-[18px] py-6">
        <members.Section
          skeleton={
            <div class="flex flex-col gap-[14px]">
              <SkeletonCard lines={2} />
              <SkeletonCard lines={6} />
            </div>
          }
          error={(retry) => (
            <EmptyState
              icon={Users}
              title="ما قدرنا نجيب الأعضاء"
              description="صار خطأ بسيط. جرب مرة ثانية."
              action={
                <Button variant="secondary" onClick={() => retry()}>
                  حاول مرة ثانية
                </Button>
              }
            />
          )}
        >
          <header class="flex flex-col gap-0.5">
            <h1 class="font-heading text-maroon text-3xl font-bold">الأعضاء</h1>
            <p class="text-ink-soft text-[13px] font-medium">
              {toArabicDigits(members.rows().length)} أعضاء في الديوانية
            </p>
          </header>

          <Show
            when={members.rows().length > 0}
            fallback={
              <EmptyState
                icon={Users}
                title="ما في أعضاء بعد"
                description="أول ما ينضمون الربع، بتشوفهم هني."
              />
            }
          >
            <ul class="flex flex-col gap-2.5">
              <For each={members.rows()}>
                {(member) => (
                  <li>
                    <MemberRow
                      member={member}
                      isMe={member.id === auth.user()?.id}
                      isMajor={majorIds().has(member.id)}
                      isAdmin={auth.isAdmin()}
                      pending={pendingIds().has(member.id)}
                      onToggleEmployed={(m) => {
                        void handleToggleEmployed(m);
                      }}
                    />
                  </li>
                )}
              </For>
            </ul>
          </Show>
        </members.Section>
        {/* الكبار badges — synced here, silently: no skeleton, and a failure just
            leaves the badges off. Renders nothing itself. */}
        <majors.Section skeleton={null} error={() => null}>
          {null}
        </majors.Section>
      </main>
    </>
  );
}
