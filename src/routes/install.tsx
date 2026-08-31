/**
 * /install — the enforced install gate. The app is standalone-only (iOS push needs
 * it, and it's the intended "majlis" experience), so unless we're already running
 * standalone the ROOT route's guard sends people here — ahead of auth, so this is
 * the first and only screen an uninstalled visitor can reach. Signing in happens
 * afterwards, from inside the installed app.
 *
 * Two platforms:
 *  - iOS Safari: no programmatic install — we explain the Share → "أضف إلى الشاشة
 *    الرئيسية" flow.
 *  - Android/Chrome: we capture `beforeinstallprompt` and offer a real install
 *    button that calls prompt().
 *
 * `beforeinstallprompt` / `BeforeInstallPromptEvent` are optional Web APIs not in the
 * baseline target — referenced ONLY behind a `typeof window`/event-presence guard.
 * Orchestrator: add `beforeinstallprompt` to eslint-plugin-compat
 * `settings.polyfills` allowlist.
 */
import { createFileRoute, redirect, useNavigate } from '@tanstack/solid-router';
import { Share, Plus, Download, RotateCcw, Ellipsis } from 'lucide-solid';
import { createSignal, For, onCleanup, onMount, Show } from 'solid-js';
import { Button, Card, IconTile, SaduBand } from '~/components/ui';
import { can } from '~/lib/capabilities';
import { toArabicDigits } from '~/lib/format';
import type { LucideIcon } from 'lucide-solid';

/**
 * iOS Safari's "Add to Home Screen" entry point moved in iOS 26: it used to live
 * directly under the Share button; now it's behind the "•••" (more) menu first.
 * Detect the major iOS/Safari version so we show the right steps.
 *
 * UA-based (there's no Web API for this): iPhone/iPad report `OS 26_0` / `Version/26`;
 * iPadOS reports as "Macintosh" + touch, so we fall back to the Safari `Version/`.
 */
function detectIos(): { isIOS: boolean; major: number | null } {
  if (typeof navigator === 'undefined') return { isIOS: false, major: null };
  const ua = navigator.userAgent;
  const iPadOS = /Macintosh/.test(ua) && navigator.maxTouchPoints > 1;
  const isIOS = /iPad|iPhone|iPod/.test(ua) || iPadOS;
  const m = /OS (\d+)_/.exec(ua) ?? /Version\/(\d+)/.exec(ua);
  return { isIOS, major: m ? Number(m[1]) : null };
}

interface InstallStep {
  icon: LucideIcon;
  text: string;
  bold: string;
}

/** Minimal shape of the non-baseline beforeinstallprompt event. */
interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

export const Route = createFileRoute('/install')({
  // No auth requirement: this gate is now the first thing an uninstalled visitor
  // meets, so it must render for signed-out people too. Already standalone → there
  // is no reason to be here; '/' then applies the auth guard and routes on to
  // /login if needed.
  beforeLoad: () => {
    if (can.standalone()) {
      throw redirect({ to: '/' });
    }
  },
  component: InstallScreen,
});

function InstallScreen() {
  const navigate = useNavigate();
  const [deferred, setDeferred] = createSignal<BeforeInstallPromptEvent | null>(null);

  // iOS install steps, version-aware (UA is fixed for the session, compute once).
  const ios = detectIos();
  const iosSteps = (): InstallStep[] =>
    ios.isIOS && ios.major !== null && ios.major >= 26
      ? [
          { icon: Ellipsis, text: 'دوس على زر القائمة', bold: '(•••)' },
          { icon: Share, text: 'اختر', bold: 'المشاركة' },
          { icon: Plus, text: 'اختر', bold: '«أضف إلى الشاشة الرئيسية»' },
        ]
      : [
          { icon: Share, text: 'دوس على زر', bold: 'المشاركة' },
          { icon: Plus, text: 'اختر', bold: '«أضف إلى الشاشة الرئيسية»' },
        ];

  onMount(() => {
    // Guarded: only Chromium fires this. Capture it so we can prompt on tap.
    const onPrompt = (e: Event): void => {
      e.preventDefault();
      setDeferred(e as BeforeInstallPromptEvent);
    };
    window.addEventListener('beforeinstallprompt', onPrompt);

    // If the user installs while on this screen, move them along.
    const mql = window.matchMedia('(display-mode: standalone)');
    const onDisplay = (ev: MediaQueryListEvent): void => {
      if (ev.matches) void navigate({ to: '/' });
    };
    mql.addEventListener('change', onDisplay);

    onCleanup(() => {
      window.removeEventListener('beforeinstallprompt', onPrompt);
      mql.removeEventListener('change', onDisplay);
    });
  });

  const onInstall = (): void => {
    const ev = deferred();
    if (!ev) return;
    void ev.prompt();
    void ev.userChoice.then(() => setDeferred(null));
  };

  return (
    <main class="bg-bg text-ink mx-auto flex min-h-dvh w-full max-w-md flex-col">
      <SaduBand secondary />

      <div class="flex flex-1 flex-col gap-[18px] px-[18px] py-8">
        {/* wordmark / icon */}
        <div class="flex flex-col items-center gap-3 pt-4 text-center">
          <img
            src="/apple-touch-icon.png"
            alt="الديوانية"
            width="84"
            height="84"
            class="rounded-[22px]"
          />
          <h1 class="font-heading text-maroon text-3xl font-bold">الديوانية</h1>
          <p class="text-ink-soft max-w-[30ch] text-[13px] leading-relaxed">
            عشان تشتغل عدل وتجيك التنبيهات، لازم تضيف الديوانية على شاشتك الرئيسية وتفتحها من هناك
            📲
          </p>
        </div>

        {/* Android / Chrome — real install button when available */}
        <Show when={deferred()}>
          <Card>
            <div class="flex flex-col gap-3">
              <p class="text-ink text-[13px] font-bold">جاهز للتثبيت 🎉</p>
              <Button variant="gold" fullWidth leadingIcon={Download} onClick={onInstall}>
                ثبّت التطبيق
              </Button>
            </div>
          </Card>
        </Show>

        {/* iOS Safari — manual instructions (no programmatic install). The steps
            differ by iOS version: iOS 26+ tucks Share under the "•••" menu. */}
        <Card>
          <div class="flex flex-col gap-3">
            <p class="text-ink text-[13px] font-bold">على الآيفون (Safari)</p>
            <For each={iosSteps()}>
              {(step, i) => (
                <div class="flex items-center gap-3">
                  <IconTile icon={step.icon} />
                  <p class="text-ink-soft text-[13px]">
                    <span class="text-ink-mute me-1 font-bold">{toArabicDigits(i() + 1)}.</span>
                    {step.text} <span class="text-ink font-bold">{step.bold}</span>
                  </p>
                </div>
              )}
            </For>
          </div>
        </Card>

        {/* Android fallback instructions when no prompt captured yet */}
        <Show when={!deferred()}>
          <Card>
            <div class="flex flex-col gap-3">
              <p class="text-ink text-[13px] font-bold">على الأندرويد (Chrome)</p>
              <div class="flex items-center gap-3">
                <IconTile icon={Plus} />
                <p class="text-ink-soft text-[13px]">
                  من قائمة المتصفح اختر <span class="text-ink font-bold">«تثبيت التطبيق»</span>
                </p>
              </div>
            </div>
          </Card>
        </Show>

        <div class="mt-auto flex flex-col items-center gap-2 pt-4 text-center">
          <p class="text-ink-mute max-w-[28ch] text-[11px] leading-relaxed">
            بعد ما تضيفه، سكّر هالصفحة وافتح الديوانية من أيقونتها على الشاشة الرئيسية 🙏
          </p>
          <Button variant="secondary" leadingIcon={RotateCcw} onClick={() => location.reload()}>
            ثبّت؟ حدّث الصفحة
          </Button>
        </div>
      </div>
    </main>
  );
}
