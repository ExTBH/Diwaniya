/**
 * SettingsSection — القايد editing of the split & fund settings: base_split,
 * member_target, vote_majority (shown/edited as a
 * percent), approval_threshold.
 *
 * NOTE what base_split and member_target now mean: NOTHING is derived from them.
 * The month's أقساط and its target are composed per member (see
 * ComposeMonthSheet / set_month_composition), so base_split is only the number
 * that sheet pre-fills each row with and member_target is only the roster size
 * the group is sizing for. The hints say exactly that, because the old ones
 * («يدخل بحساب هدف الشهر») described the arithmetic that was removed. Bound to controlled signals seeded from the
 * loaded config; on save we diff against the original and PATCH only the changed
 * fields via updateDiwaniya, then ask the parent to refetch. Numbers are
 * validated (parsed) before save; success/error shown inline in warm Arabic.
 *
 * The raw <input> stays Western-digit for editing; display stats elsewhere go
 * through lib/format.
 */
import { type Component, createSignal } from 'solid-js';
import { Button, Card } from '~/components/ui';
import { updateDiwaniya } from '~/features/fund/queries';
import type { Diwaniya, DiwaniyaUpdate } from '~/features/fund/schema';
import { toast } from '~/lib/toast';
import { AdminField } from './AdminField';

export interface SettingsSectionProps {
  config: Diwaniya;
  /** Refetch the config resource after a successful save. */
  onSaved: () => void | Promise<unknown>;
}

/** Parse a numeric field; returns null when blank or not a finite number. */
function num(value: string): number | null {
  const trimmed = value.trim();
  if (trimmed === '') return null;
  const n = Number(trimmed);
  return Number.isFinite(n) ? n : null;
}

export const SettingsSection: Component<SettingsSectionProps> = (props) => {
  // Seed from the loaded config (Western digits for editing). vote_majority is a
  // 0–1 fraction in the DB; we edit it as a whole-number percent.
  const [baseSplit, setBaseSplit] = createSignal(String(props.config.base_split));
  const [memberTarget, setMemberTarget] = createSignal(String(props.config.member_target));
  const [votePct, setVotePct] = createSignal(String(Math.round(props.config.vote_majority * 100)));
  const [approval, setApproval] = createSignal(String(props.config.approval_threshold));

  const [busy, setBusy] = createSignal(false);

  async function onSubmit(e: Event) {
    e.preventDefault();

    const base = num(baseSplit());
    const target = num(memberTarget());
    const pct = num(votePct());
    const appr = num(approval());

    if (base === null || target === null || pct === null || appr === null) {
      toast.error('عبّي الأرقام بشكل صحيح.');
      return;
    }
    if (base <= 0 || target <= 0 || appr <= 0 || pct <= 0 || pct > 100) {
      toast.error('الأرقام مو منطقية — راجعها مرة ثانية.');
      return;
    }

    // Diff against the original; PATCH only changed fields.
    const majority = pct / 100;
    const next: DiwaniyaUpdate = {};
    if (base !== props.config.base_split) next.base_split = base;
    if (target !== props.config.member_target) next.member_target = target;
    if (majority !== props.config.vote_majority) next.vote_majority = majority;
    if (appr !== props.config.approval_threshold) next.approval_threshold = appr;

    if (Object.keys(next).length === 0) {
      toast.success('حفظنا الإعدادات');
      return;
    }

    setBusy(true);
    try {
      await updateDiwaniya(next);
      await props.onSaved();
      toast.success('حفظنا الإعدادات');
    } catch {
      toast.error('ما قدرنا نحفظ الإعدادات. جرّب مرة ثانية.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card>
      <form class="flex flex-col gap-4" onSubmit={(e) => void onSubmit(e)}>
        <h2 class="text-ink font-heading text-[18px] font-bold">الإعدادات</h2>

        <AdminField
          label="القسط الأساسي (د.ب)"
          value={baseSplit()}
          onInput={(v) => setBaseSplit(v)}
          hint="الرقم اللي نعبّي به أقساط الشهر أول ما تفتحه — تقدر تغيّر أي قسط وقتها."
          inputmode="decimal"
          ltr
          disabled={busy()}
        />
        <AdminField
          label="عدد الأعضاء المستهدف"
          value={memberTarget()}
          onInput={(v) => setMemberTarget(v)}
          hint="كم عضو يتحمّله الصندوق — للعلم بس؛ هدف الشهر يطلع من مجموع الأقساط."
          inputmode="numeric"
          ltr
          disabled={busy()}
        />
        {/* الكبار is deliberately absent from settings: it is a MARK set per
            month, next to the أقساط it explains, in «الشهر» above — there is no
            count and no cut to configure. */}
        <AdminField
          label="نسبة الأغلبية للتصويت (٪)"
          hint="مثال: ٦٠ يعني تنجح بأغلبية ٦٠٪"
          value={votePct()}
          onInput={(v) => setVotePct(v)}
          inputmode="numeric"
          ltr
          disabled={busy()}
        />
        <AdminField
          label="عدد الموافقات لتمرير طلب"
          value={approval()}
          onInput={(v) => setApproval(v)}
          inputmode="numeric"
          ltr
          disabled={busy()}
        />

        <Button type="submit" variant="primary" fullWidth disabled={busy()}>
          {busy() ? 'نحفظ…' : 'احفظ الإعدادات'}
        </Button>
      </form>
    </Card>
  );
};
