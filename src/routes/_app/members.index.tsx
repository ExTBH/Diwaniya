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
 * القايد also gets a remove affordance (شيله) per row (never on himself): a
 * destructive confirmation bottom sheet, then the service-role `remove-member`
 * Edge Function deletes the auth user (profile cascades) and revokes the invite.
 * A member who has never signed in (profiles.has_entered=false) is badged
 * «معزوم — ما دش بعد».
 *
 * Data: fetchMembers + the current month's rotation, each a createResource wrapped
 * in <Suspense> (skeletons) and <ErrorBoundary> (retry). Numbers via lib/format.
 */
import { createFileRoute } from '@tanstack/solid-router';
import { UserMinus, Users } from 'lucide-solid';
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
import { Button, EmptyState, SaduBand, Sheet, SkeletonCard } from '~/components/ui';
import { MemberRow, memberNameOf } from '~/features/members/components/MemberRow';
import { fetchMembers, setMemberEmployed } from '~/features/members/queries';
import { removeMember } from '~/features/admin/queries';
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

  // Remove flow (شيله) — القايد picks a member, confirms in a bottom sheet, and
  // the remove-member Edge Function does the actual (service-role) deletion.
  const [removeTarget, setRemoveTarget] = createSignal<Profile | null>(null);
  const [removeBusy, setRemoveBusy] = createSignal(false);

  // Removal changes server state the client can't reproduce; refetch inside a
  // transition so the roster reconciles without re-suspending into skeletons.
  const [, startReconcile] = useTransition();

  async function handleConfirmRemove(): Promise<void> {
    const target = removeTarget();
    if (!target || removeBusy()) return;
    setRemoveBusy(true);
    try {
      await removeMember({ user_id: target.id });
      toast.success(`شلنا ${memberNameOf(target)} من الديوانية.`);
      setRemoveTarget(null);
      void startReconcile(() => {
        void membersActions.refetch();
      });
    } catch (err) {
      const code = err instanceof Error ? err.message : '';
      toast.error(
        code === 'member_has_activity'
          ? 'ما ينشال — عنده دفعات ومشاركات مسجلة بالديوانية.'
          : code === 'cannot_remove_self'
            ? 'ما تقدر تشيل نفسك يا القايد.'
            : 'ما زبطت، جرب مرة ثانية.',
      );
    } finally {
      setRemoveBusy(false);
    }
  }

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
                              onRemove={auth.isAdmin() ? setRemoveTarget : undefined}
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

      {/* Remove confirmation — iOS-style bottom sheet, destructive per semantic.danger. */}
      <Sheet
        open={removeTarget() !== null}
        onOpenChange={(open) => {
          if (!open && !removeBusy()) setRemoveTarget(null);
        }}
        title={removeTarget()?.has_entered === false ? 'تلغي الدعوة؟' : 'تبي تشيله؟'}
      >
        <Show when={removeTarget()}>
          {(target) => (
            <div class="flex flex-col gap-4 pb-2">
              {/* Same call either way, but a member who never entered has nothing
                  to lose — saying "نهائي" about them is just frightening. */}
              <p class="text-ink text-[14px] leading-relaxed">
                <Show
                  when={target().has_entered}
                  fallback={
                    <>
                      بنلغي دعوة <span class="font-bold">{memberNameOf(target())}</span> وينحذف
                      حسابه — ما دش الديوانية أصلاً. تقدر تدعوه مرة ثانية بأي وقت.
                    </>
                  }
                >
                  بنشيل <span class="font-bold">{memberNameOf(target())}</span> من الديوانية نهائي —
                  ينحذف حسابه وما يقدر يدش مرة ثانية إلا بدعوة يديدة.
                </Show>
              </p>
              <button
                type="button"
                disabled={removeBusy()}
                onClick={() => void handleConfirmRemove()}
                class="rounded-pill font-body inline-flex min-h-[52px] w-full items-center justify-center gap-2 text-[15px] font-bold transition-transform active:scale-[0.98] disabled:opacity-60"
                style={{
                  color: '#a8331f',
                  'background-color': 'rgba(168,51,31,0.10)',
                  'box-shadow': 'inset 0 0 0 1px rgba(168,51,31,0.30)',
                }}
              >
                <UserMinus size="1.2em" aria-hidden="true" />
                {removeBusy()
                  ? target().has_entered
                    ? 'نشيله…'
                    : 'نلغي…'
                  : target().has_entered
                    ? 'إي، شيله'
                    : 'إي، ألغِ الدعوة'}
              </button>
              <Button
                variant="secondary"
                fullWidth
                disabled={removeBusy()}
                onClick={() => setRemoveTarget(null)}
              >
                لا، خله
              </Button>
            </div>
          )}
        </Show>
      </Sheet>
    </>
  );
}
