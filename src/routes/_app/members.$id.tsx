/**
 * Member profile (ملف العضو) — a read-only view any signed-in member can open by
 * tapping another member's avatar anywhere in the app.
 *
 * Hero: avatar + name + a subtitle line (موظف · من ربع التأسيس / من ربع التأسيس), a
 * كبير-هالشهر badge when the member is in this month's major-split draw, an "أنت" tag
 * when viewing yourself, and a القايد badge from profiles.is_admin — the
 * server-managed DISPLAY mirror of the JWT admin claim (authorization itself
 * always reads the JWT via public.is_admin(), never this column).
 *
 * الضيف (profiles.is_guest) — somebody who sits with the group but does not pay —
 * is marked HERE and nowhere else. It is not a display flag: marking it takes
 * that member's UNPAID قسط off every open month and pulls the month's target
 * down with it (set_member_guest), so it belongs with the rest of أدوات القايد
 * rather than on a roster row you can hit with a thumb. A قسط already claimed or
 * confirmed is kept by the RPC and reported back — the toast says so, because
 * that is the one case where the board still shows a قسط for a ضيف.
 *
 * القايد tools (never on self): employment toggle, the ضيف mark, edit details,
 * promote/demote قايد, and remove the member — the role change confirms in a bottom sheet then
 * calls the service-role `set-admin` Edge Function; the target's own JWT only
 * picks the change up on their next token refresh or re-login, so the copy says so.
 *
 * Removal (شيله / إلغاء الدعوة) lives HERE and nowhere else. It used to be an icon
 * button on each members-list row, but a destructive, irreversible action sitting
 * in a dense list of tappable rows is too easy to hit by accident — and the list
 * doesn't show القايد what he needs to judge it. On this page he already sees
 * whether the guy ever entered and what he has on record, so the decision is
 * informed. It confirms in a bottom sheet, then the service-role `remove-member`
 * Edge Function deletes the auth user (the profile cascades) and revokes the
 * invite. Because the deleted member is the very thing this screen renders, a
 * successful removal does NOT refetch — it navigates back to /members.
 *
 * Then three roll-up stat cards (paid months / total paid / events attending) via
 * fetchMyStats (RLS scopes the rows; reused for the viewed id), and contact actions
 * (اتصل / واتساب) when the member has a phone.
 *
 * The member is read through createResource (keyed on the route id, so it refetches
 * on navigation) wrapped in its own <Suspense> skeleton + <ErrorBoundary> retry; a
 * <Show> handles the not-found (null) case. The كبير badge keys off the OPEN
 * month's كبار (fetchOpenMonthMajors), not the calendar month. All numbers route
 * through lib/format.
 */
import { createFileRoute } from '@tanstack/solid-router';
import {
  Briefcase,
  ChevronRight,
  Coffee,
  Crown,
  MessageCircle,
  Phone,
  UserMinus,
  UserPen,
  Users,
} from 'lucide-solid';
import type { JSX } from 'solid-js';
import { Show, createMemo, createResource, createSignal } from 'solid-js';
import { Badge, Button, Card, EmptyState, SaduBand, Sheet, SkeletonCard } from '~/components/ui';
import { EditProfileSheet } from '~/features/profile/components/EditProfileSheet';
import type { ProfileEditData } from '~/features/profile/components/EditProfileSheet';
import { removeMember, setMemberAdmin } from '~/features/admin/queries';
import { AvatarPhoto } from '~/features/members/components/AvatarPhoto';
import { memberNameOf } from '~/features/members/components/MemberRow';
import {
  adminUpdateMember,
  fetchMember,
  setMemberEmployed,
  setMemberGuest,
} from '~/features/members/queries';
import type { Profile } from '~/features/members/schema';
import { fetchMyStats } from '~/features/profile/queries';
import { fetchOpenMonthMajors } from '~/features/payments/queries';
import { useAuth } from '~/lib/auth';
import { useGoBack } from '~/lib/navigation';
import { createListResource, createRecordResource } from '~/lib/data';
import { formatBHD, toArabicDigits } from '~/lib/format';
import { toast } from '~/lib/toast';

export const Route = createFileRoute('/_app/members/$id')({
  component: MemberProfileScreen,
});

/** First grapheme of a display name, for the avatar fallback initials. */
function initialOf(name: string): string {
  return [...name.trim()][0] ?? '؟';
}

/** Strip everything but digits/`+` so a free-typed number forms a valid wa.me link. */
function whatsappHref(raw: string): string {
  return `https://wa.me/${raw.replace(/[^\d]/g, '')}`;
}

/** WhatsApp brand green — design-system `semantic.whatsapp`, the WA action only. */
const WHATSAPP_GREEN = '#25d366';

function MemberProfileScreen() {
  const params = Route.useParams();
  const auth = useAuth();

  // The member record reconciles field by field (see lib/data), so an admin
  // toggle updates the one tag it changes instead of re-mounting the profile.
  const member = createRecordResource(
    () => params().id,
    (id: string) => fetchMember(id),
  );

  // Stats are keyed on the viewed id; RLS scopes the underlying rows server-side.
  const [stats, statsActions] = createResource(
    () => params().id,
    (id) => fetchMyStats(id),
  );

  // The OPEN month's كبار — to badge the member as كبير هالشهر (not the calendar
  // month: after an early close they differ; no badge while no month is open).
  // Synced in its own silent Section below, so the badge never holds or breaks
  // the profile's.
  const majors = createListResource(fetchOpenMonthMajors);

  const isMe = createMemo<boolean>(() => params().id === auth.user()?.id);
  const isMajorThisMonth = createMemo<boolean>(() =>
    majors.rows().some((row) => row.member_id === params().id),
  );

  // Admin: editing this member's details (the generalized EditProfileSheet).
  const [editOpen, setEditOpen] = createSignal(false);

  // Admin: employment toggle. No-flash — patch the one field, and only refresh
  // (to roll back) when the server rejects.
  const [employPending, setEmployPending] = createSignal(false);

  async function toggleEmployed(target: Profile): Promise<void> {
    if (employPending()) return;
    const next = !target.is_employed;
    setEmployPending(true);
    member.patch({ is_employed: next });
    try {
      await setMemberEmployed(target.id, next);
    } catch {
      toast.error('ما زبط التغيير، حاول مرة ثانية.');
      // Roll back to the server's truth only on failure.
      void member.refresh();
    } finally {
      setEmployPending(false);
    }
  }

  // Admin: the ضيف mark. Unlike employment this MOVES MONEY — the RPC takes the
  // member's unpaid قسط off every open month and re-derives those targets — so
  // the patch is optimistic on the one field, and anything the server had to
  // keep (a قسط already paid) is said out loud instead of left to contradict
  // the mark on the board.
  const [guestPending, setGuestPending] = createSignal(false);

  async function toggleGuest(target: Profile): Promise<void> {
    if (guestPending()) return;
    const next = !target.is_guest;
    setGuestPending(true);
    member.patch({ is_guest: next });
    try {
      const result = await setMemberGuest(target.id, next);
      toast.success(
        next
          ? `${memberNameOf(target)} صار ضيف — ما عليه قسط.`
          : `${memberNameOf(target)} رجع يدفع مثل الربع.`,
        next && result.dropped > 0
          ? `شلنا قسطه من ${toArabicDigits(result.dropped)} شهر مفتوح وهدف الشهر نزل معاه.`
          : undefined,
      );
      if (next && result.kept_paid > 0) {
        toast.show(
          'خلّينا قسط واصل',
          'info',
          `قسطه بـ${toArabicDigits(result.kept_paid)} شهر مدفوع أو مأكّد — ما نمسح فلوس واصلة.`,
        );
      }
    } catch {
      toast.error('ما زبط التغيير، حاول مرة ثانية.');
      void member.refresh();
    } finally {
      setGuestPending(false);
    }
  }

  // Admin: promote/demote قايد. Confirmed in a bottom sheet, then the
  // service-role `set-admin` Edge Function flips the app_metadata claim; a DB
  // trigger mirrors it into profiles.is_admin immediately, so patching the
  // record in place matches server truth (no refetch needed on success).
  const [roleTarget, setRoleTarget] = createSignal<Profile | null>(null);
  const [roleBusy, setRoleBusy] = createSignal(false);

  async function handleConfirmRole(): Promise<void> {
    const target = roleTarget();
    if (!target || roleBusy()) return;
    const next = !target.is_admin;
    setRoleBusy(true);
    try {
      await setMemberAdmin(target.id, next);
      member.patch({ is_admin: next });
      toast.success(
        next
          ? `صار ${memberNameOf(target)} قايد — يفعل عنده من تسجيله الياي.`
          : `شلنا القيادة عن ${memberNameOf(target)} — يفعل عنده من تسجيله الياي.`,
      );
      setRoleTarget(null);
    } catch (err) {
      const code = err instanceof Error ? err.message : '';
      toast.error(
        code === 'cannot_change_self'
          ? 'ما تقدر تغير صلاحياتك بنفسك يا القايد.'
          : 'ما زبطت، جرب مرة ثانية.',
      );
    } finally {
      setRoleBusy(false);
    }
  }

  // Admin: remove the member (شيله) — or, for somebody who never signed in,
  // revoke his invite; it's the same service-role `remove-member` call either
  // way, only the copy differs. Confirmed in a bottom sheet first.
  const [removeTarget, setRemoveTarget] = createSignal<Profile | null>(null);
  const [removeBusy, setRemoveBusy] = createSignal(false);

  async function handleConfirmRemove(): Promise<void> {
    const target = removeTarget();
    if (!target || removeBusy()) return;
    setRemoveBusy(true);
    try {
      await removeMember({ user_id: target.id });
      toast.success(`شلنا ${memberNameOf(target)} من الديوانية.`);
      setRemoveTarget(null);
      // The member this screen is built on no longer exists — refetching would
      // leave القايد staring at a "ما لقينا العضو" shell. Go back to the roster,
      // which re-fetches on mount and comes back without him.
      goBack.back();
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

  // Admin persistence for the edit sheet — writes another member's details via
  // adminUpdateMember (RLS-gated), never the auth store (it's not the current user).
  async function saveMemberDetails(target: Profile, data: ProfileEditData): Promise<void> {
    await adminUpdateMember(target.id, data);
  }

  // Back = where you CAME FROM (this screen opens from several places), falling
  // back to the list when it was opened directly. See lib/navigation.
  const goBack = useGoBack('/members', 'الأعضاء');

  return (
    <>
      <SaduBand />
      <main class="flex flex-col gap-[14px] px-[18px] py-6">
        {/* Back — RTL: chevron points to the inline-end (right). */}
        <button
          type="button"
          onClick={goBack.back}
          class="text-ink-soft inline-flex min-h-[44px] items-center gap-1.5 self-start text-[13px] font-bold"
        >
          <ChevronRight size="1.1em" aria-hidden="true" />
          {goBack.label()}
        </button>

        <member.Section
          skeleton={<SkeletonCard lines={6} />}
          error={(retry) => (
            <EmptyState
              icon={Users}
              title="ما قدرنا نجيب العضو"
              description="صار خطأ بسيط. جرب مرة ثانية."
              action={
                <Button
                  variant="secondary"
                  onClick={() => {
                    retry();
                    void statsActions.refetch();
                  }}
                >
                  حاول مرة ثانية
                </Button>
              }
            />
          )}
        >
          <Show
            when={member.value()}
            fallback={
              <EmptyState
                icon={Users}
                title="ما لقينا العضو"
                description="يمكن انمسح أو الرابط غلط."
                action={
                  <Button variant="secondary" onClick={goBack.back}>
                    رجوع للأعضاء
                  </Button>
                }
              />
            }
          >
            {(m) => (
              <>
                <MemberProfile
                  member={m()}
                  isMe={isMe()}
                  isAdmin={auth.isAdmin()}
                  isMajor={isMajorThisMonth()}
                  stats={stats()}
                  employPending={employPending()}
                  guestPending={guestPending()}
                  onToggleEmployed={() => void toggleEmployed(m())}
                  onToggleGuest={() => void toggleGuest(m())}
                  onEditDetails={() => setEditOpen(true)}
                  onChangeRole={() => setRoleTarget(m())}
                  onRemove={() => setRemoveTarget(m())}
                />
                {/* Admin: edit this member's details. The generalized sheet
                      persists via adminUpdateMember (NOT the auth store) and
                      refetches the member resource on save. */}
                <Show when={auth.isAdmin() && !isMe()}>
                  <EditProfileSheet
                    open={editOpen()}
                    onOpenChange={setEditOpen}
                    profile={m()}
                    save={saveMemberDetails}
                    onSaved={() => void member.refresh()}
                  />
                </Show>
              </>
            )}
          </Show>
        </member.Section>
        {/* الكبار badges — synced here, silently: no skeleton, and a failure just
            leaves the badges off. Renders nothing itself. */}
        <majors.Section skeleton={null} error={() => null}>
          {null}
        </majors.Section>
      </main>

      {/* Promote/demote confirmation — iOS-style bottom sheet. The copy carries
          the JWT-freshness hint: the target's own token only picks up the new
          claim on their next refresh/login. */}
      <Sheet
        open={roleTarget() !== null}
        onOpenChange={(open) => {
          if (!open && !roleBusy()) setRoleTarget(null);
        }}
        title={roleTarget()?.is_admin ? 'تشيل عنه القيادة؟' : 'تخله قايد؟'}
      >
        <Show when={roleTarget()}>
          {(target) => (
            <div class="flex flex-col gap-4 pb-2">
              <Show
                when={target().is_admin}
                fallback={
                  <p class="text-ink text-[14px] leading-relaxed">
                    بيصير <span class="font-bold">{memberNameOf(target())}</span> قايد — يقدر يفتح
                    الشهر، يعزم، ويشيل أعضاء. التغيير يفعل عنده من تسجيله الياي.
                  </p>
                }
              >
                <p class="text-ink text-[14px] leading-relaxed">
                  بنشيل القيادة عن <span class="font-bold">{memberNameOf(target())}</span> — ما
                  بيقدر بعدها يعزم ولا يشيل أعضاء ولا يدير الربع. التغيير يفعل عنده من تسجيله الياي.
                </p>
              </Show>
              <Button
                variant={target().is_admin ? 'primary' : 'gold'}
                fullWidth
                leadingIcon={Crown}
                disabled={roleBusy()}
                onClick={() => void handleConfirmRole()}
              >
                {roleBusy() ? 'لحظة…' : target().is_admin ? 'إي، شِلها عنه' : 'إي، خله قايد'}
              </Button>
              <Button
                variant="secondary"
                fullWidth
                disabled={roleBusy()}
                onClick={() => setRoleTarget(null)}
              >
                لا، خله مثل ما هو
              </Button>
            </div>
          )}
        </Show>
      </Sheet>

      {/* Remove confirmation — iOS-style bottom sheet, destructive per
          semantic.danger. Moved here off the members-list row: the same call
          either way, but the copy has to say whether it's a removal or just a
          revoked invite, or القايد goes looking for a revoke button that does
          not exist. */}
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

/** The loaded member body — split out so the resource read gates a single render. */
function MemberProfile(props: {
  member: Profile;
  isMe: boolean;
  isAdmin: boolean;
  isMajor: boolean;
  stats: { paidMonths: number; totalPaid: number; eventsAttending: number } | undefined;
  /** True while the employment toggle is awaiting the server (disables it). */
  employPending: boolean;
  /** True while the ضيف toggle is awaiting the server (disables it). */
  guestPending: boolean;
  /** القايد flipped employment — caller does the optimistic update + rollback. */
  onToggleEmployed: () => void;
  /** القايد flipped the ضيف mark — caller does the optimistic update + rollback. */
  onToggleGuest: () => void;
  /** القايد tapped "عدّل التفاصيل" — caller opens the edit sheet. */
  onEditDetails: () => void;
  /** القايد tapped promote/demote — caller opens the confirmation sheet. */
  onChangeRole: () => void;
  /** القايد tapped شيله / إلغاء الدعوة — caller opens the destructive sheet. */
  onRemove: () => void;
}): JSX.Element {
  // Admin controls only make sense for *other* members; editing yourself lives
  // on the profile screen, and employment is never self-served.
  const showAdmin = (): boolean => props.isAdmin && !props.isMe;
  const name = (): string => memberNameOf(props.member);
  return (
    <div class="flex flex-col gap-[14px]">
      {/* Hero — avatar + name + subtitle + badges. */}
      <Card>
        <div class="flex items-center gap-3">
          {/* The hero photo is the subject here, so tapping it opens it big.
              (The linking avatar — MemberAvatar — stays on rows and stacks.) */}
          <AvatarPhoto
            size="lg"
            initials={initialOf(name())}
            src={props.member.avatar_url ?? undefined}
            alt={name()}
            ring={props.isMajor ? 'highlight' : 'default'}
          />
          <div class="flex min-w-0 flex-col gap-1">
            <span class="text-ink font-heading truncate text-[20px] font-bold">{name()}</span>

            {/* subtitle: employment + founding-quarter line */}
            <span class="text-ink-soft truncate text-[12px] font-medium">
              <Show when={props.member.is_employed} fallback="من ربع التأسيس">
                موظف · من ربع التأسيس
              </Show>
            </span>

            {/* tags + badges */}
            <div class="flex flex-wrap items-center gap-1.5">
              <Show when={props.isMe}>
                <span class="text-maroon text-[11px] font-bold">أنت</span>
              </Show>
              {/* القايد — profiles.is_admin, the display mirror of the JWT claim. */}
              <Show when={props.member.is_admin}>
                <span class="text-gold inline-flex items-center gap-1 text-[11px] font-bold">
                  <Crown size="1em" aria-hidden="true" />
                  القايد
                </span>
              </Show>
              <Show when={props.isMajor}>
                <Badge variant="warning">من الكبار هالشهر</Badge>
              </Show>
              {/* ضيف — ما عليه قسط، ومو داخل بتوزيع أي شهر. */}
              <Show when={props.member.is_guest}>
                <Badge variant="neutral">ضيف — ما عليه قسط</Badge>
              </Show>
              {/* Invited but never signed in yet. */}
              <Show when={!props.member.has_entered}>
                <Badge variant="warning">معزوم — ما دش بعد</Badge>
              </Show>
            </div>
          </div>
        </div>
      </Card>

      {/* القايد controls — employment toggle + edit this member's details. */}
      <Show when={showAdmin()}>
        <Card>
          <div class="flex flex-col gap-3">
            <span class="text-ink-soft inline-flex items-center gap-1.5 text-[12px] font-bold">
              <Crown size="1em" aria-hidden="true" />
              أدوات القايد
            </span>
            <div class="flex flex-wrap gap-2">
              <Button
                variant={props.member.is_employed ? 'secondary' : 'gold'}
                leadingIcon={Briefcase}
                disabled={props.employPending}
                onClick={() => props.onToggleEmployed()}
              >
                <Show when={props.member.is_employed} fallback="خلّه موظف">
                  شيله من الموظفين
                </Show>
              </Button>
              {/* الضيف — the one tool here that moves money: marking it takes
                  his unpaid قسط off every open month and the target follows. */}
              <Button
                variant={props.member.is_guest ? 'secondary' : 'gold'}
                leadingIcon={Coffee}
                disabled={props.guestPending}
                onClick={() => props.onToggleGuest()}
              >
                <Show when={props.member.is_guest} fallback="خلّه ضيف">
                  شيله من الضيوف
                </Show>
              </Button>
              <Button
                variant="secondary"
                leadingIcon={UserPen}
                onClick={() => props.onEditDetails()}
              >
                عدّل التفاصيل
              </Button>
              {/* Promote/demote قايد — confirmed in a bottom sheet; the real
                  guard is the set-admin Edge Function's JWT admin check. */}
              <Button
                variant={props.member.is_admin ? 'secondary' : 'gold'}
                leadingIcon={Crown}
                onClick={() => props.onChangeRole()}
              >
                <Show when={props.member.is_admin} fallback="خله قايد">
                  شِل عنه القيادة
                </Show>
              </Button>
            </div>
            {/* Remove (شيله) — the destructive one, so it sits on its own row
                under the rest instead of in the same cluster, and confirms in a
                sheet before anything happens. For somebody who has never
                entered this is a REVOKE, not a removal — same call, but the
                label has to say what it does. */}
            <button
              type="button"
              aria-label={
                props.member.has_entered ? `شيل ${name()} من الديوانية` : `ألغِ دعوة ${name()}`
              }
              onClick={() => props.onRemove()}
              class="rounded-button font-body inline-flex min-h-[44px] items-center justify-center gap-1.5 self-start px-3 py-2 text-[12.5px] font-bold transition-transform active:scale-[0.98]"
              style={{
                color: '#a8331f',
                'background-color': 'rgba(168,51,31,0.10)',
                'box-shadow': 'inset 0 0 0 1px rgba(168,51,31,0.30)',
              }}
            >
              <UserMinus size="1.1em" aria-hidden="true" />
              <Show when={props.member.has_entered} fallback="ألغِ الدعوة">
                شيله من الديوانية
              </Show>
            </button>
          </div>
        </Card>
      </Show>

      {/* Stat cards — paid months / total paid / events attending. */}
      <div class="grid grid-cols-3 gap-2">
        <StatCard label="شهر دفعه" value={toArabicDigits(props.stats?.paidMonths ?? 0)} />
        <StatCard label="مجموع دفعه" value={formatBHD(props.stats?.totalPaid ?? 0)} />
        <StatCard label="مناسبة حضرها" value={toArabicDigits(props.stats?.eventsAttending ?? 0)} />
      </div>

      {/* Contact actions — plain anchor links (tel / wa.me), only when there's a phone. */}
      <Show when={props.member.phone}>
        {(phone) => (
          <div class="flex flex-wrap gap-2">
            <a
              href={`tel:${phone()}`}
              aria-label={`اتصل بـ ${name()}`}
              class="rounded-button border-line bg-surface text-maroon inline-flex min-h-[44px] flex-1 items-center justify-center gap-1.5 border px-3 py-2 text-[12.5px] font-bold no-underline transition-transform active:scale-[0.98]"
            >
              <Phone size="1.1em" aria-hidden="true" />
              اتصل
            </a>
            <a
              href={whatsappHref(phone())}
              target="_blank"
              rel="noreferrer"
              aria-label={`واتساب ${name()}`}
              class="rounded-button inline-flex min-h-[44px] flex-1 items-center justify-center gap-1.5 border px-3 py-2 text-[12.5px] font-bold no-underline transition-transform active:scale-[0.98]"
              style={{
                color: WHATSAPP_GREEN,
                'border-color': WHATSAPP_GREEN,
                'background-color': 'rgba(37,211,102,0.10)',
              }}
            >
              <MessageCircle size="1.1em" aria-hidden="true" />
              واتساب
            </a>
          </div>
        )}
      </Show>
    </div>
  );
}

/** One stat card: a big value over a small label. */
function StatCard(props: { label: string; value: string }): JSX.Element {
  return (
    <Card class="!p-[14px_10px]">
      <div class="flex flex-col items-center gap-1 text-center">
        <span class="num text-maroon text-[15px] font-bold">{props.value}</span>
        <span class="text-ink-soft text-[10.5px] leading-tight font-medium">{props.label}</span>
      </div>
    </Card>
  );
}
