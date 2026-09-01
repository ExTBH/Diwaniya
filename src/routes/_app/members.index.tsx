/**
 * الأعضاء (Members) — FEATURES.md §10. The roster of the diwaniya's 10 members.
 *
 * Each member is a ListRow: avatar + name, with tags the client can actually
 * know — موظف (employment, a profile column), كبير هالشهر (this month's major-split
 * draw), أنت (the signed-in user), and قايد (profiles.is_admin — the server-managed
 * DISPLAY mirror of the JWT admin claim; authorization always reads the JWT).
 *
 * القايد (admin) gets an employment toggle on each row, calling the admin-gated
 * `set_member_employed` RPC — applied optimistically, then reconciled by a refetch
 * (on success and on failure, so a rejected write snaps back to server truth).
 *
 * Removing a member (شيله / إلغاء الدعوة) is deliberately NOT on this screen.
 * It's destructive and irreversible, and an icon button wedged into a dense list
 * of tappable rows is too easy to hit by mistake; القايد now opens the member's
 * own page (/members/$id) — where he can see whether the guy even entered and
 * what he has on record — and removes from there, next to the rest of أدوات القايد.
 * A member who has never signed in (profiles.has_entered=false) is still badged
 * «معزوم — ما دش بعد» here.
 *
 * Data: fetchMembers + the current month's rotation, each a createResource wrapped
 * in <Suspense> (skeletons) and <ErrorBoundary> (retry). Numbers via lib/format.
 */
import { createFileRoute } from '@tanstack/solid-router';
import { Users } from 'lucide-solid';
import {
  ErrorBoundary,
  For,
  Show,
  Suspense,
  createMemo,
  createResource,
  createSignal,
} from 'solid-js';
import { Button, EmptyState, SaduBand, SkeletonCard } from '~/components/ui';
import { MemberRow } from '~/features/members/components/MemberRow';
import { fetchMembers, setMemberEmployed } from '~/features/members/queries';
import type { Profile } from '~/features/members/schema';
import { fetchMonthRotation } from '~/features/rotation/queries';
import { useAuth } from '~/lib/auth';
import { toast } from '~/lib/toast';
import { toArabicDigits } from '~/lib/format';

export const Route = createFileRoute('/_app/members/')({
  component: MembersScreen,
});

/** First-of-month key 'YYYY-MM-01' for the current month, for the rotation lookup. */
function currentMonthKey(now: Date = new Date()): string {
  const year = String(now.getFullYear());
  const month = String(now.getMonth() + 1).padStart(2, '0');
  return `${year}-${month}-01`;
}

function MembersScreen() {
  const auth = useAuth();
  const monthKey = currentMonthKey();

  const [members, membersActions] = createResource(fetchMembers);
  const [rotation] = createResource(() => monthKey, fetchMonthRotation);

  // The set of member ids drawn for this month's major split (كبار هالشهر).
  const majorIds = createMemo(() => new Set((rotation() ?? []).map((r) => r.member_id)));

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
   * القايد flips a member's employment. Optimistically patch the roster in place —
   * just that one row's `is_employed` updates (fine-grained via <For>). We do NOT
   * refetch on success: a refetch would re-suspend the list <Suspense> and flash
   * the skeletons like a reload. We only reconcile on FAILURE, to snap that row
   * back to server truth.
   */
  async function handleToggleEmployed(member: Profile): Promise<void> {
    const next = !member.is_employed;
    markPending(member.id, true);

    membersActions.mutate((rows) =>
      rows?.map((row) => (row.id === member.id ? { ...row, is_employed: next } : row)),
    );

    try {
      await setMemberEmployed(member.id, next);
    } catch {
      toast.error('ما زبطت، جرب مرة ثانية.');
      await membersActions.refetch();
    } finally {
      markPending(member.id, false);
    }
  }

  return (
    <>
      <SaduBand />
      <main class="flex flex-col gap-[14px] px-[18px] py-6">
        <ErrorBoundary
          fallback={(_err, reset) => (
            <EmptyState
              icon={Users}
              title="ما قدرنا نجيب الأعضاء"
              description="صار خطأ بسيط. جرب مرة ثانية."
              action={
                <Button
                  variant="secondary"
                  onClick={() => {
                    reset();
                    void membersActions.refetch();
                  }}
                >
                  حاول مرة ثانية
                </Button>
              }
            />
          )}
        >
          <Suspense
            fallback={
              <div class="flex flex-col gap-[14px]">
                <SkeletonCard lines={2} />
                <SkeletonCard lines={6} />
              </div>
            }
          >
            <Show when={members()}>
              {(rows) => (
                <>
                  <header class="flex flex-col gap-0.5">
                    <h1 class="font-heading text-maroon text-3xl font-bold">الأعضاء</h1>
                    <p class="text-ink-soft text-[13px] font-medium">
                      {toArabicDigits(rows().length)} أعضاء في الديوانية
                    </p>
                  </header>

                  <Show
                    when={rows().length > 0}
                    fallback={
                      <EmptyState
                        icon={Users}
                        title="ما في أعضاء بعد"
                        description="أول ما ينضمون الربع، بتشوفهم هني."
                      />
                    }
                  >
                    <ul class="flex flex-col gap-2.5">
                      <For each={rows()}>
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
                </>
              )}
            </Show>
          </Suspense>
        </ErrorBoundary>
      </main>
    </>
  );
}
