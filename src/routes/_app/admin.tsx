/**
 * القايد (admin) — the admin-only section (FEATURES.md §10). Guarded in
 * `beforeLoad` by requireAdmin() (redirects non-admins to home before the route
 * ever renders). Sections, each a Card: دوران الكبار (draw), الإعدادات (split &
 * fund settings), تفاصيل الدفع (benefit details), موقع الديوانية (where it is, with
 * the مجمع/طريق inferred from the coordinates), الشهر (month management),
 * الدعوات (invite a member), تنبيه من القايد (send a manual notification).
 *
 * Data: the group config (fetchDiwaniya) is a createRecordResource and the open
 * month (fetchCurrentFundMonth) a plain resource, both threaded into the section
 * components; the rotation and month-management sections own their own resources
 * internally. Saving a setting REFRESHES the config record in place — it used to
 * refetch, which re-suspended the shared boundary and flashed all five admin
 * cards back to a skeleton. All amounts/numbers render through lib/format.
 */
import { createFileRoute } from '@tanstack/solid-router';
import { Inbox, ShieldCheck } from 'lucide-solid';
import { Show, createResource } from 'solid-js';
import { Badge, EmptyState, SaduBand, SkeletonCard } from '~/components/ui';
import { BenefitSection } from '~/features/admin/components/BenefitSection';
import { InviteSection } from '~/features/admin/components/InviteSection';
import { LocationSection } from '~/features/admin/components/LocationSection';
import { MonthSection } from '~/features/admin/components/MonthSection';
import { NotifySection } from '~/features/admin/components/NotifySection';
import { RotationAdminSection } from '~/features/admin/components/RotationAdminSection';
import { SectionRetry } from '~/features/admin/components/SectionRetry';
import { SettingsSection } from '~/features/admin/components/SettingsSection';
import { fetchCurrentFundMonth, fetchDiwaniya } from '~/features/fund/queries';
import { requireAdmin } from '~/lib/auth';
import { createRecordResource } from '~/lib/data';

export const Route = createFileRoute('/_app/admin')({
  beforeLoad: async () => {
    await requireAdmin();
  },
  component: AdminScreen,
});

function AdminScreen() {
  // The singleton config drives the settings, benefit, rotation and month
  // sections. The open month drives the rotation draw.
  const config = createRecordResource(fetchDiwaniya);
  const [month] = createResource(fetchCurrentFundMonth);
  const openMonth = (): string | null => month()?.month ?? null;

  return (
    <>
      <SaduBand />
      <main class="flex flex-col gap-[14px] px-[18px] py-6">
        <header class="flex items-center justify-between gap-3">
          <h1 class="font-heading text-maroon text-3xl font-bold">القايد</h1>
          <Badge variant="warning">
            <span class="inline-flex items-center gap-1">
              <ShieldCheck size="1em" aria-hidden="true" />
              أنت القايد
            </span>
          </Badge>
        </header>

        {/* Config-backed sections — one Suspense/ErrorBoundary over the shared
            config read; each section is a Card. */}
        <config.Section
          skeleton={<SkeletonCard lines={4} />}
          error={(retry) => <SectionRetry retry={retry} />}
        >
          {/* A resolved-undefined config means the bootstrap migration hasn't
                landed — say so instead of silently hiding every admin section. */}
          <Show
            when={config.value()}
            fallback={
              <Show when={!config.loading()}>
                <EmptyState
                  icon={Inbox}
                  title="إعدادات الديوانية ما هي جاهزة"
                  description="صفّ الإعدادات ما انزرع بقاعدة البيانات بعد — حدّث النسخة وحاول مرة ثانية."
                />
              </Show>
            }
          >
            {(cfg) => (
              <>
                <RotationAdminSection month={openMonth()} config={cfg()} />
                <SettingsSection
                  config={cfg()}
                  onSaved={() => {
                    void config.refresh();
                  }}
                />
                <BenefitSection
                  config={cfg()}
                  onSaved={() => {
                    void config.refresh();
                  }}
                />
                <LocationSection
                  config={cfg()}
                  onSaved={() => {
                    void config.refresh();
                  }}
                />
                <MonthSection config={cfg()} />
              </>
            )}
          </Show>
        </config.Section>

        {/* Manual notification — owns its own roster resource + mutation state. */}
        <NotifySection />

        {/* Invites — no resource read, its own mutation state. */}
        <InviteSection />
      </main>
    </>
  );
}
