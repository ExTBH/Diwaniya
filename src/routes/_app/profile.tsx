/**
 * Profile (الملف) — design-system §13.
 *
 * Hero: avatar + name + a subtitle line ("موظف · من ربع التأسيس", a كبير-هالشهر
 * badge when the member is in this month's major-split draw, and القايد/مشرف for
 * admins). Then three roll-up stat cards (paid months / total paid / events
 * attending), an "عدّل ملفك" edit flow, a settings list (dark mode, push, members,
 * reminders, help), and finally logout + version.
 *
 * Each resource-reading section owns its own <Suspense> skeleton + <ErrorBoundary>
 * retry: the stat cards key off the user id, the كبير badge off the current month.
 * The edit flow saves via updateOwnProfile then refreshProfile so the hero updates
 * in place. All counts/amounts route through lib/format; push is gated via lib/push.
 */
import { Link, createFileRoute, useNavigate } from '@tanstack/solid-router';
import { AlarmClock, CircleHelp, Crown, LogOut, Moon, Sun, UserPen, Users } from 'lucide-solid';
import type { JSX } from 'solid-js';
import { ErrorBoundary, Show, Suspense, createMemo, createResource, createSignal } from 'solid-js';
import { Badge, Button, Card, IconTile, ListRow, SaduBand, Skeleton } from '~/components/ui';
import { AvatarPhoto } from '~/features/members/components/AvatarPhoto';
import { EditProfileSheet } from '~/features/profile/components/EditProfileSheet';
import { PushSettingsRow } from '~/features/profile/components/PushSettingsRow';
import { fetchMyStats } from '~/features/profile/queries';
import { fetchMonthRotation } from '~/features/rotation/queries';
import { signOut, useAuth } from '~/lib/auth';
import { formatBHD, toArabicDigits } from '~/lib/format';
import { useTheme } from '~/lib/theme';

// Bumped manually with releases until a build-time define is wired.
const APP_VERSION = '1.0.0';

export const Route = createFileRoute('/_app/profile')({
  component: ProfileScreen,
});

/** Current month as a first-of-month `YYYY-MM-01` key — fund_months/major_rotation
 * store `month` as a date, so the key must be a full date, not just `YYYY-MM`. */
function currentMonth(): string {
  const now = new Date();
  const y = now.getFullYear().toString().padStart(4, '0');
  const m = (now.getMonth() + 1).toString().padStart(2, '0');
  return `${y}-${m}-01`;
}

function ProfileScreen() {
  const auth = useAuth();
  const theme = useTheme();
  const navigate = useNavigate();
  const month = currentMonth();

  const [editOpen, setEditOpen] = createSignal(false);

  const onLogout = async (): Promise<void> => {
    await signOut();
    void navigate({ to: '/login' });
  };

  const initials = (): string => {
    const name = auth.profile()?.display_name?.trim();
    return name ? name.slice(0, 1) : '؟';
  };

  // --- كبير هالشهر — is the signed-in member in this month's major-split draw? ---
  const [rotation] = createResource(
    () => month,
    (m) => fetchMonthRotation(m),
  );
  const isMajorThisMonth = createMemo<boolean>(() => {
    const me = auth.user()?.id;
    return !!me && (rotation() ?? []).some((r) => r.member_id === me);
  });

  // --- my roll-up stats — keyed off the user id ---
  const [stats, { refetch: refetchStats }] = createResource(
    () => auth.user()?.id ?? null,
    (id) => fetchMyStats(id),
  );

  return (
    <>
      <SaduBand />
      <main class="flex flex-col gap-[14px] px-[18px] py-6">
        <h1 class="font-heading text-maroon text-3xl font-bold">الملف</h1>

        {/* Hero — avatar + name + subtitle line. */}
        <Card>
          <div class="flex items-center gap-3">
            {/* Your own photo — tap it to see it big (initials-only: not tappable). */}
            <AvatarPhoto
              size="header"
              initials={initials()}
              src={auth.profile()?.avatar_url ?? undefined}
              alt={auth.profile()?.display_name ?? undefined}
              ring={isMajorThisMonth() ? 'highlight' : 'default'}
            />
            <div class="flex min-w-0 flex-col gap-1">
              <span class="text-ink truncate text-[15px] font-bold">
                <Show when={auth.profile()?.display_name} fallback="عضو الديوانية">
                  {auth.profile()?.display_name}
                </Show>
              </span>

              {/* subtitle: employment + founding-quarter line */}
              <span class="text-ink-soft truncate text-[11px] font-medium">
                <Show when={auth.profile()?.is_employed} fallback="من ربع التأسيس">
                  موظف · من ربع التأسيس
                </Show>
              </span>

              {/* role + كبير badges */}
              <div class="flex flex-wrap items-center gap-1.5">
                <Show when={auth.isAdmin()}>
                  <span class="text-gold inline-flex items-center gap-1 text-[11px] font-bold">
                    <Crown size="1em" aria-hidden="true" />
                    القايد
                  </span>
                </Show>
                {/* كبير-هالشهر — its own Suspense so the hero never blocks on it. */}
                <Suspense>
                  <Show when={isMajorThisMonth()}>
                    <Badge variant="warning">من الكبار هالشهر</Badge>
                  </Show>
                </Suspense>
              </div>
            </div>
          </div>
        </Card>

        {/* Stat cards — paid months / total paid / events attending. */}
        <ErrorBoundary
          fallback={(_err, reset) => (
            <Card>
              <div class="flex flex-col items-center gap-2 py-2 text-center">
                <span class="text-ink-soft text-[12px] font-medium">ما قدرنا نجيب إحصائياتك.</span>
                <Button
                  variant="secondary"
                  onClick={() => {
                    reset();
                    void refetchStats();
                  }}
                >
                  جرّب مرة ثانية
                </Button>
              </div>
            </Card>
          )}
        >
          <Suspense fallback={<StatsSkeleton />}>
            <div class="grid grid-cols-3 gap-2">
              <StatCard label="شهر دفعته" value={toArabicDigits(stats()?.paidMonths ?? 0)} />
              <StatCard label="مجموع دفعك" value={formatBHD(stats()?.totalPaid ?? 0)} />
              <StatCard
                label="مناسبة حضرتها"
                value={toArabicDigits(stats()?.eventsAttending ?? 0)}
              />
            </div>
          </Suspense>
        </ErrorBoundary>

        {/* Edit profile */}
        <Button
          variant="secondary"
          fullWidth
          leadingIcon={UserPen}
          onClick={() => setEditOpen(true)}
        >
          عدّل ملفك
        </Button>

        {/* Settings */}
        <div class="flex flex-col gap-[9px] pt-1">
          {/* Dark mode (restyled as a ListRow). */}
          <ListRow
            leading={<IconTile icon={theme.theme() === 'dark' ? Moon : Sun} />}
            title="الوضع الليلي"
            subtitle={theme.theme() === 'dark' ? 'مفعّل' : 'مطفّي'}
            trailing={
              <Button variant="secondary" onClick={() => theme.toggleTheme()}>
                {theme.theme() === 'dark' ? 'نهاري' : 'ليلي'}
              </Button>
            }
          />

          {/* Push notifications — gated via lib/push. */}
          <PushSettingsRow />

          {/* Members. */}
          <Link to="/members" class="block no-underline transition-transform active:scale-[0.99]">
            <ListRow leading={<IconTile icon={Users} />} title="الأعضاء" subtitle="ربع الديوانية" />
          </Link>

          {/* Reminders. */}
          <Link
            to="/notifications"
            class="block no-underline transition-transform active:scale-[0.99]"
          >
            <ListRow
              leading={<IconTile icon={AlarmClock} />}
              title="التذكيرات"
              subtitle="آخر الأخبار والتنبيهات"
            />
          </Link>

          {/* Help — inert info row. */}
          <ListRow
            leading={<IconTile icon={CircleHelp} />}
            title="المساعدة"
            subtitle="الديوانية صندوق الربع — ادفع، صوّت، واحضر المناسبات"
          />
        </div>

        <Button variant="secondary" fullWidth leadingIcon={LogOut} onClick={() => void onLogout()}>
          تسجيل الخروج
        </Button>

        <p class="text-ink-mute num pt-2 text-center text-[11px]">
          الديوانية · إصدار {toArabicDigits(APP_VERSION)}
        </p>
      </main>

      {/* Edit-profile bottom sheet — saves then refreshProfile() updates the hero. */}
      <EditProfileSheet
        open={editOpen()}
        onOpenChange={setEditOpen}
        profile={auth.profile()}
        onSaved={() => void refetchStats()}
      />
    </>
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

/** Skeleton fallback for the three stat cards. */
function StatsSkeleton(): JSX.Element {
  return (
    <div class="grid grid-cols-3 gap-2">
      <Card class="!p-[14px_10px]">
        <div class="flex flex-col items-center gap-2">
          <Skeleton variant="line" width="60%" height={15} />
          <Skeleton variant="line" width="80%" height={10} />
        </div>
      </Card>
      <Card class="!p-[14px_10px]">
        <div class="flex flex-col items-center gap-2">
          <Skeleton variant="line" width="70%" height={15} />
          <Skeleton variant="line" width="80%" height={10} />
        </div>
      </Card>
      <Card class="!p-[14px_10px]">
        <div class="flex flex-col items-center gap-2">
          <Skeleton variant="line" width="60%" height={15} />
          <Skeleton variant="line" width="80%" height={10} />
        </div>
      </Card>
    </div>
  );
}
