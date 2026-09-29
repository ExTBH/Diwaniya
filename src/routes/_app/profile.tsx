/**
 * Profile (الملف) — design-system §13. Four labelled groups, in the order a
 * member reads them:
 *
 *   1. WHO YOU ARE — avatar + name + the subtitle line ("موظف · من ربع
 *      التأسيس"), القايد for admins, and a «من الكبار هالشهر» badge when this
 *      month's composition marks you one.
 *   2. بياناتك — your جوال and إيميل, each with a copy button, and «عدّل ملفك».
 *      The phone was not on this screen AT ALL before, which is odd for the one
 *      page that is about you — and the number القايد asks you for is the number
 *      you should be able to hand over in one tap.
 *   3. إحصائياتك — the three roll-ups (paid months / total paid / events).
 *   4. الإعدادات — dark mode and push, each a Switch; then logout + version.
 *
 * The page had grown into a flat stack of cards, buttons and rows with no
 * grouping — hero, three tiles, a button, two switches, another button — so this
 * gives each group a heading and puts «عدّل ملفك» next to the data it edits
 * instead of floating between the stats and the settings.
 *
 * The stats read through a record resource with its own `<Section>` (skeleton +
 * retry); the كبير badge keys off the current OPEN month — not the calendar
 * month, which after an early close is not the month anyone is paying. The edit flow saves via
 * updateOwnProfile then refreshProfile so the hero updates in place. All
 * counts/amounts route through lib/format; push is gated via lib/push.
 */
import { createFileRoute, useNavigate } from '@tanstack/solid-router';
import { AtSign, Crown, LogOut, Moon, Phone, Sun, UserPen } from 'lucide-solid';
import type { JSX } from 'solid-js';
import { Show, createMemo, createSignal } from 'solid-js';
import {
  Badge,
  Button,
  Card,
  ConfirmSheet,
  CopyRow,
  IconTile,
  ListRow,
  SaduBand,
  Skeleton,
  Switch,
} from '~/components/ui';
import { AvatarPhoto } from '~/features/members/components/AvatarPhoto';
import { EditProfileSheet } from '~/features/profile/components/EditProfileSheet';
import { PushSettingsRow } from '~/features/profile/components/PushSettingsRow';
import { fetchMyStats } from '~/features/profile/queries';
import { fetchOpenMonthMajors } from '~/features/payments/queries';
import { signOut, useAuth } from '~/lib/auth';
import { createListResource, createRecordResource } from '~/lib/data';
import { formatBHD, toArabicDigits } from '~/lib/format';
import { useTheme } from '~/lib/theme';

// Bumped manually with releases until a build-time define is wired.
const APP_VERSION = '1.0.0';

export const Route = createFileRoute('/_app/profile')({
  component: ProfileScreen,
});

function ProfileScreen() {
  const auth = useAuth();
  const theme = useTheme();
  const navigate = useNavigate();

  const [editOpen, setEditOpen] = createSignal(false);

  // Sign-out confirms. It is a full-width button sitting directly under the
  // settings list — one stray thumb and getting back in costs an OTP email.
  const [logoutOpen, setLogoutOpen] = createSignal(false);

  const onLogout = async (): Promise<void> => {
    await signOut();
    void navigate({ to: '/login' });
  };

  const initials = (): string => {
    const name = auth.profile()?.display_name?.trim();
    return name ? name.slice(0, 1) : '؟';
  };

  // --- كبير هالشهر — is the signed-in member marked كبير on the OPEN month? ---
  // A list resource: `rows()` is a store, so the avatar ring can read it from
  // outside the badge's Section without ever suspending the route. The read
  // itself happens in `<majors.Section>` around the badge.
  const majors = createListResource(fetchOpenMonthMajors);
  const isMajorThisMonth = createMemo<boolean>(() => {
    const me = auth.user()?.id;
    return !!me && majors.rows().some((row) => row.member_id === me);
  });

  // --- my roll-up stats — keyed off the user id. A record resource, so saving
  // the profile refreshes the numbers in place instead of flashing the tiles ---
  const stats = createRecordResource(
    () => auth.user()?.id ?? null,
    // The stats roll-up carries no id — reconcile finds none on either side and
    // merges the numbers into the record we hold, which is what we want: there
    // is only ever one of them.
    (id: string) => fetchMyStats(id),
  );

  return (
    <>
      <SaduBand />
      <main class="flex flex-col gap-[14px] px-[18px] py-6">
        <h1 class="font-heading text-maroon text-3xl font-bold">الملف</h1>

        {/* 1) Who you are. */}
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
                {/* كبير-هالشهر — its own Section so the hero never blocks on it. A
                    badge is decoration: no skeleton, and a failure just omits it. */}
                <majors.Section skeleton={null} error={() => null}>
                  <Show when={isMajorThisMonth()}>
                    <Badge variant="warning">من الكبار هالشهر</Badge>
                  </Show>
                </majors.Section>
              </div>
            </div>
          </div>
        </Card>

        {/* 2) بياناتك — the details other members ask you for, copyable. */}
        <section class="flex flex-col gap-2.5" aria-label="بياناتك">
          <h2 class="text-ink-soft px-1 text-[12px] font-bold">بياناتك</h2>
          <Card>
            <div class="flex flex-col gap-3">
              <Show
                when={auth.profile()?.phone}
                fallback={
                  <p class="text-ink-soft text-[12px] leading-relaxed">
                    ما دخّلت رقمك بعد — ضيفه عشان الربع يوصلك.
                  </p>
                }
              >
                {(phone) => (
                  <CopyRow
                    icon={Phone}
                    label="الجوال"
                    value={phone()}
                    href={`tel:${phone()}`}
                    tone="maroon"
                    copyAriaLabel="انسخ رقم الجوال"
                  />
                )}
              </Show>

              {/* The email is the login identity — read-only here, but copyable
                  because it is what القايد needs to re-invite or fix an account. */}
              <Show when={auth.user()?.email}>
                {(email) => (
                  <>
                    <div class="bg-line h-px" aria-hidden="true" />
                    <CopyRow
                      icon={AtSign}
                      label="الإيميل"
                      value={email()}
                      copyAriaLabel="انسخ الإيميل"
                    />
                  </>
                )}
              </Show>

              <Button
                variant="secondary"
                fullWidth
                leadingIcon={UserPen}
                onClick={() => setEditOpen(true)}
              >
                عدّل ملفك
              </Button>
            </div>
          </Card>
        </section>

        {/* 3) إحصائياتك — paid months / total paid / events attending. */}
        <section class="flex flex-col gap-2.5" aria-label="إحصائياتك">
          <h2 class="text-ink-soft px-1 text-[12px] font-bold">إحصائياتك</h2>
          <stats.Section
            skeleton={<StatsSkeleton />}
            error={(retry) => (
              <Card>
                <div class="flex flex-col items-center gap-2 py-2 text-center">
                  <span class="text-ink-soft text-[12px] font-medium">
                    ما قدرنا نجيب إحصائياتك.
                  </span>
                  <Button variant="secondary" onClick={() => retry()}>
                    جرّب مرة ثانية
                  </Button>
                </div>
              </Card>
            )}
          >
            <div class="grid grid-cols-3 gap-2">
              <StatCard label="شهر دفعته" value={toArabicDigits(stats.value()?.paidMonths ?? 0)} />
              <StatCard label="مجموع دفعك" value={formatBHD(stats.value()?.totalPaid ?? 0)} />
              <StatCard
                label="مناسبة حضرتها"
                value={toArabicDigits(stats.value()?.eventsAttending ?? 0)}
              />
            </div>
          </stats.Section>
        </section>

        {/* 4) الإعدادات — then the way out. */}
        <section class="flex flex-col gap-2.5" aria-label="الإعدادات">
          <h2 class="text-ink-soft px-1 text-[12px] font-bold">الإعدادات</h2>
          <div class="flex flex-col gap-[9px]">
            {/* Dark mode — a switch, not a button: it's a boolean, and the row
                already says which way it's set. */}
            <ListRow
              leading={<IconTile icon={theme.theme() === 'dark' ? Moon : Sun} />}
              title="الوضع الليلي"
              subtitle={theme.theme() === 'dark' ? 'مفعّل' : 'مطفّي'}
              trailing={
                <Switch
                  checked={theme.theme() === 'dark'}
                  onChange={() => theme.toggleTheme()}
                  ariaLabel="الوضع الليلي"
                />
              }
            />

            {/* Push notifications — gated via lib/push. */}
            <PushSettingsRow />
          </div>
        </section>

        <Button variant="danger" fullWidth leadingIcon={LogOut} onClick={() => setLogoutOpen(true)}>
          تسجيل الخروج
        </Button>

        <p class="text-ink-mute num pt-2 text-center text-[11px]">
          الديوانية · إصدار {toArabicDigits(APP_VERSION)}
        </p>
      </main>

      {/* Sign-out confirm. Nothing is destroyed — but getting back in needs a
          code by email, which is a lot for a mis-tap. */}
      <ConfirmSheet
        open={logoutOpen()}
        onOpenChange={setLogoutOpen}
        title="تطلع من حسابك؟"
        body="بترجع لصفحة الدخول، وبتحتاج كود يديد على إيميلك عشان ترجع."
        confirmLabel="اطلع"
        pendingLabel="نطلّعك…"
        confirmIcon={LogOut}
        errorMessage="ما قدرنا نطلّعك. حاول مرة ثانية."
        onConfirm={onLogout}
      />

      {/* Edit-profile bottom sheet — saves then refreshProfile() updates the hero. */}
      <EditProfileSheet
        open={editOpen()}
        onOpenChange={setEditOpen}
        profile={auth.profile()}
        onSaved={() => void stats.refresh()}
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
