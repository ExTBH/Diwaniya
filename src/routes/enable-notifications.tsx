/**
 * /enable-notifications — the enforced notifications gate, sibling of /install.
 *
 * A signed-in member who hasn't enabled Web Push on this device lands here from
 * `_app`'s `beforeLoad` (see `requireNotifications`), keeping their intended
 * destination in `?redirect=`. There is no skip: the group runs on these pings.
 *
 * Two screens, one route — the difference matters enormously:
 *
 *  • 'enable'  → permission is still askable. One tap runs the full subscribe flow
 *                and the gate releases.
 *  • 'recover' → permission is DENIED. No web page can ever re-prompt after that,
 *                so an enable button here would be a dead end that locks the member
 *                out of the app permanently. Instead: platform-specific OS
 *                instructions plus a re-check button they press after fixing it.
 *
 * Deliberately outside the `_app` layout, exactly like /install — so the gate can
 * never gate itself. The root install gate still applies (not exempted), which is
 * correct: on iOS, Web Push doesn't exist until the PWA is installed, so install
 * must clear first.
 *
 * No raw Web API here: every notification/push call goes through `~/lib/push`,
 * which owns the `can.webPush()` guard.
 */
import { createFileRoute, redirect, useNavigate } from '@tanstack/solid-router';
import {
  Bell,
  BellRing,
  CalendarCheck,
  Globe,
  LayoutGrid,
  Lock,
  RotateCcw,
  Settings,
  ToggleRight,
  Vote,
  Wallet,
} from 'lucide-solid';
import { For, Show, createSignal } from 'solid-js';
import { Button, Card, IconTile, SaduBand } from '~/components/ui';
import { requireAuth } from '~/lib/auth';
import { toArabicDigits } from '~/lib/format';
import { detectIos, isAndroid } from '~/lib/platform';
import { safeRedirect } from '~/lib/redirect';
import { toast } from '~/lib/toast';
import type { LucideIcon } from 'lucide-solid';
import type { SubscribeResult } from '~/lib/push';
import type { GateDecision } from '~/lib/push/gate';

/**
 * `~/lib/push` and its gate policy are reached through `import()` here, never a
 * static import — a static one would pull them into THIS route's chunk and, because
 * `requireNotifications` dynamic-imports the same module, collapse the guard's
 * code-splitting so every member downloaded this gate screen just to be told they
 * pass (rolldown reports it as INEFFECTIVE_DYNAMIC_IMPORT). Both call sites below
 * are already async, so this costs nothing.
 */
async function recheck(): Promise<GateDecision> {
  const { recheckNotificationGate } = await import('~/lib/push/gate');
  return recheckNotificationGate();
}

async function subscribe(): Promise<SubscribeResult> {
  const { subscribeToPush } = await import('~/lib/push');
  return subscribeToPush();
}

interface GateSearch {
  redirect?: string;
}

/** Why the tap didn't end with a live subscription — warm copy, always a next step. */
const ENABLE_FAILURE: Record<string, string> = {
  denied: 'رفضت الإذن. من الحين لازم تسمّح لنا من إعدادات جهازك — تحت شرحناها لك.',
  'no-service-worker': 'التطبيق ما خلّص تحضير. سكّره وافتحه مرة ثانية وجرّب.',
  unsupported: 'جهازك ما يدعم التنبيهات — تأكد إنك مثبّت الديوانية على الشاشة الرئيسية.',
  failed: 'ما زبطت. جرّب مرة ثانية بعد شوي.',
};

interface RecoveryStep {
  icon: LucideIcon;
  text: string;
}

/** The three reasons we ask — concrete, not "to improve your experience". */
const REASONS: { icon: LucideIcon; text: string }[] = [
  { icon: Vote, text: 'تصويت جديد أو قرب ينتهي وما صوّتت' },
  { icon: Wallet, text: 'قسط الشهر ودورك في دوران الكبار' },
  { icon: CalendarCheck, text: 'مناسبة أو دورك في المشترى' },
];

export const Route = createFileRoute('/enable-notifications')({
  validateSearch: (search: Record<string, unknown>): GateSearch => ({
    redirect: typeof search.redirect === 'string' ? search.redirect : undefined,
  }),
  // Auth first: this is per-member state, so a signed-out visitor belongs on
  // /login, not here. Then ask the gate — if it says 'pass' there is no reason to
  // be on this screen (already enabled, unsupported device, or we can't tell), so
  // move them straight along to wherever they were going.
  beforeLoad: async ({ search }) => {
    await requireAuth();
    const decision = await recheck();
    if (decision === 'pass') {
      throw redirect({ to: safeRedirect(search.redirect) });
    }
    return { decision };
  },
  component: EnableNotificationsScreen,
});

function EnableNotificationsScreen() {
  const navigate = useNavigate();
  const search = Route.useSearch();
  const context = Route.useRouteContext();

  // The decision the guard already computed, kept in a signal so a re-check can
  // move the member between the 'enable' and 'recover' screens without a reload.
  const [decision, setDecision] = createSignal<GateDecision>(context().decision);
  const [busy, setBusy] = createSignal(false);
  const [hint, setHint] = createSignal<string | null>(null);

  // UA is fixed for the session — compute once, and only for choosing copy.
  const ios = detectIos();
  const android = isAndroid();

  const leave = (): void => {
    void navigate({ to: safeRedirect(search().redirect) });
  };

  /** The happy path: one tap → real permission prompt → subscribe → gate releases. */
  async function onEnable(): Promise<void> {
    setBusy(true);
    setHint(null);
    try {
      const res = await subscribe();
      if (res.ok) {
        toast.success('فعّلناها 🎉', 'من الحين توصلك تنبيهات الديوانية على هذا الجهاز.');
        // Re-read rather than assume: the gate is the authority on whether we pass.
        if ((await recheck()) === 'pass') {
          leave();
          return;
        }
        setHint('فعّلناها بس ما قدرنا نتأكد. جرّب «تحقّق مرة ثانية».');
        return;
      }

      const msg = ENABLE_FAILURE[res.reason ?? 'failed'] ?? ENABLE_FAILURE['failed'] ?? null;
      setHint(msg);
      toast.error('ما قدرنا نفعّل التنبيهات', msg ?? undefined);
      // A denial flips this screen into recovery mode — the enable button is dead
      // from here on, so stop showing it.
      setDecision(await recheck());
    } finally {
      setBusy(false);
    }
  }

  /** Recovery path: they changed OS settings, now re-read the real status. */
  async function onRecheck(): Promise<void> {
    setBusy(true);
    setHint(null);
    try {
      const next = await recheck();
      if (next === 'pass') {
        leave();
        return;
      }
      setDecision(next);
      setHint(
        next === 'recover'
          ? 'التنبيهات باقية مرفوضة من إعدادات جهازك. سوّها من الإعدادات وبعدين ارجع دوس هني.'
          : 'الإذن رجع! دوس «فعّل التنبيهات».',
      );
    } finally {
      setBusy(false);
    }
  }

  /**
   * OS-level steps for un-blocking us, per platform. Each step carries its own
   * icon and a numbered prefix, matching /install's step rhythm — a column of
   * four identical icons reads as decoration rather than instructions.
   */
  const recoverySteps = (): RecoveryStep[] => {
    if (ios.isIOS) {
      return [
        { icon: Settings, text: 'افتح «الإعدادات» في جهازك' },
        { icon: Bell, text: 'انزل على «الإشعارات»' },
        { icon: LayoutGrid, text: 'اختر «الديوانية» من قائمة التطبيقات' },
        { icon: ToggleRight, text: 'شغّل «السماح بالإشعارات»' },
      ];
    }
    if (android) {
      return [
        { icon: Settings, text: 'افتح «الإعدادات» في جهازك' },
        { icon: LayoutGrid, text: 'اختر «التطبيقات» ← «الديوانية»' },
        { icon: ToggleRight, text: 'اختر «الإشعارات» وشغّلها' },
        { icon: Globe, text: 'أو من Chrome: القائمة ← معلومات الموقع ← الإشعارات ← السماح' },
      ];
    }
    return [
      { icon: Lock, text: 'افتح إعدادات المتصفح للموقع (أيقونة القفل جنب العنوان)' },
      { icon: Bell, text: 'دوّر على «الإشعارات» وحوّلها إلى «السماح»' },
      { icon: RotateCcw, text: 'حدّث الصفحة' },
    ];
  };

  return (
    <main class="bg-bg text-ink mx-auto flex min-h-dvh w-full max-w-md flex-col">
      <SaduBand secondary />

      <div class="flex flex-1 flex-col gap-[18px] px-[18px] py-8">
        {/* header — mirrors /install's structure so the two gates read as one flow */}
        <div class="flex flex-col items-center gap-3 pt-4 text-center">
          <IconTile icon={decision() === 'recover' ? Settings : BellRing} size={84} />
          <h1 class="font-heading text-maroon text-3xl font-bold">
            {decision() === 'recover' ? 'التنبيهات مسدودة' : 'شغّل التنبيهات'}
          </h1>
          <p class="text-ink-soft max-w-[30ch] text-[13px] leading-relaxed">
            <Show
              when={decision() === 'recover'}
              fallback="الديوانية كلها تمشي على التنبيهات — بدونها بتفوتك أمور والربع بينطرونك 🙏"
            >
              رفضت الإذن قبل، والمتصفح ما يخلّينا نسألك مرة ثانية. لازم تسمّح لنا من إعدادات جهازك.
            </Show>
          </p>
        </div>

        {/* why we're asking — concrete, not a demand */}
        <Show when={decision() === 'enable'}>
          <Card>
            <div class="flex flex-col gap-3">
              <p class="text-ink text-[13px] font-bold">شو اللي بنخبرك عنه؟</p>
              <For each={REASONS}>
                {(reason) => (
                  <div class="flex items-center gap-3">
                    <IconTile icon={reason.icon} />
                    <p class="text-ink-soft text-[13px]">{reason.text}</p>
                  </div>
                )}
              </For>
            </div>
          </Card>

          <Card>
            <div class="flex flex-col gap-3">
              <p class="text-ink-soft text-[13px] leading-relaxed">
                دوس الزر وبيطلع لك سؤال من جهازك — اختر «السماح».
              </p>
              <Button
                variant="gold"
                fullWidth
                leadingIcon={Bell}
                disabled={busy()}
                onClick={() => void onEnable()}
              >
                {busy() ? 'لحظة…' : 'فعّل التنبيهات'}
              </Button>
            </div>
          </Card>
        </Show>

        {/* recovery — the only way back once permission is denied */}
        <Show when={decision() === 'recover'}>
          <Card>
            <div class="flex flex-col gap-3">
              <p class="text-ink text-[13px] font-bold">
                {ios.isIOS ? 'على الآيفون' : android ? 'على الأندرويد' : 'من المتصفح'}
              </p>
              <For each={recoverySteps()}>
                {(step, i) => (
                  <div class="flex items-center gap-3">
                    <IconTile icon={step.icon} />
                    <p class="text-ink-soft text-[13px]">
                      <span class="text-ink-mute me-1 font-bold">{toArabicDigits(i() + 1)}.</span>
                      {step.text}
                    </p>
                  </div>
                )}
              </For>
            </div>
          </Card>
        </Show>

        <Show when={hint()}>
          {(msg) => (
            <p class="text-ink-soft px-1 text-[12px] leading-relaxed font-medium">{msg()}</p>
          )}
        </Show>

        <div class="mt-auto flex flex-col items-center gap-2 pt-4 text-center">
          <p class="text-ink-mute max-w-[28ch] text-[11px] leading-relaxed">
            سمّحت من الإعدادات؟ دوس تحت وبنتأكد.
          </p>
          <Button
            variant="secondary"
            leadingIcon={RotateCcw}
            disabled={busy()}
            onClick={() => void onRecheck()}
          >
            {busy() ? 'نتأكد…' : 'تحقّق مرة ثانية'}
          </Button>
        </div>
      </div>
    </main>
  );
}
