/**
 * PushSettingsRow — the التنبيهات (Web Push) settings row. A ListRow that shows
 * the HONEST state of push on this device and a toggle Switch, driven entirely
 * through the `~/lib/push` API (`getPushStatus` / `subscribeToPush` /
 * `unsubscribeFromPush`). No raw `Notification` / `PushManager` is touched here —
 * the capability gate lives behind lib/push, per the `#available` discipline.
 *
 * STATE MODEL — deliberately NOT `Notification.permission`.
 * OS permission cannot be revoked from a web page, so a permission-derived toggle
 * can never turn off: that was the «طفّيها ما يسوي شي» bug. `getPushStatus()`
 * reports the state that actually decides whether a push arrives — a live browser
 * subscription AND a `push_subscriptions` row for this member:
 *   • unsupported → device can't do Web Push (on iOS: not installed); switch disabled.
 *   • denied      → the OS blocked it; we can't re-prompt, so the switch is
 *                   disabled and we explain why instead of springing it back.
 *   • on          → subscribed and recorded; the toggle unsubscribes this device.
 *   • off         → not subscribed (even if the OS permission is still granted —
 *                   the subtitle says so); the toggle runs the subscribe flow.
 *   • unknown     → we couldn't check (offline / service worker not ready yet);
 *                   we say so instead of guessing, and the toggle retries.
 *
 * Failures are surfaced (toast + inline line), never swallowed.
 */
import { Bell, BellOff } from 'lucide-solid';
import type { Component, JSX } from 'solid-js';
import { Show, Suspense, createResource, createSignal } from 'solid-js';
import { IconTile, ListRow, Skeleton, Switch } from '~/components/ui';
import { getPushStatus, subscribeToPush, unsubscribeFromPush, type PushStatus } from '~/lib/push';
import { toast } from '~/lib/toast';

/** Warm copy for each failure reason — no dead ends, always a next step. */
const ENABLE_FAILURE: Record<string, string> = {
  denied: 'رفضت الإذن — فعّلها من إعدادات جهازك إذا غيّرت رايك.',
  'no-service-worker': 'التطبيق ما خلّص تحضير — سكّره وافتحه مرة ثانية وجرّب.',
  unsupported: 'جهازك ما يدعم التنبيهات — لازم تثبّت التطبيق على الشاشة الرئيسية.',
  failed: 'ما زبطت، حاول مرة ثانية.',
};

export const PushSettingsRow: Component = () => {
  // Fetched state (browser subscription + DB row), not a permission read — so it
  // is a resource, refetched after every (un)subscribe.
  const [status, { refetch, mutate }] = createResource<PushStatus>(getPushStatus);
  const [busy, setBusy] = createSignal(false);
  const [hint, setHint] = createSignal<string | null>(null);

  const state = (): PushStatus['state'] => status()?.state ?? 'unknown';
  const isOn = (): boolean => state() === 'on';

  const subtitle = (): string => {
    const s = status();
    if (!s) return 'لحظة…';
    switch (s.state) {
      case 'unsupported':
        return 'ما تشتغل على هذا الجهاز';
      case 'denied':
        return 'مرفوضة من إعدادات جهازك';
      case 'on':
        return 'مفعّلة على هذا الجهاز';
      case 'unknown':
        return 'ما قدرنا نتأكد — جرّب مرة ثانية';
      default:
        return 'مطفّية على هذا الجهاز';
    }
  };

  /**
   * The line under the row: the result of the last action if there is one, else a
   * standing explanation when the state needs one. The 'off + granted' case MUST
   * be explained — otherwise the member sees «مطفّية» here while their phone
   * settings say the app is allowed to notify, and thinks one of them is lying.
   */
  const note = (): string | null => {
    const h = hint();
    if (h) return h;
    const s = status();
    if (!s) return null;
    if (s.state === 'off' && s.permission === 'granted') {
      return 'إذن التنبيهات معطى من نظام جهازك، بس ما في اشتراك على هذا الجهاز — شغّل المفتاح ونرجّعها.';
    }
    if (s.state === 'denied') {
      return 'التنبيهات مرفوضة من إعدادات جهازك — سمّح لنا من الإعدادات وبعدين شغّل المفتاح من هني.';
    }
    return null;
  };

  async function enable(): Promise<void> {
    setBusy(true);
    setHint(null);
    try {
      const res = await subscribeToPush();
      if (res.ok) {
        mutate({ state: 'on', permission: 'granted' });
        toast.success('فعّلناها 🎉', 'من الحين توصلك التنبيهات على هذا الجهاز.');
      } else {
        const msg = ENABLE_FAILURE[res.reason ?? 'failed'] ?? ENABLE_FAILURE['failed'];
        setHint(msg ?? null);
        toast.error('ما قدرنا نفعّل التنبيهات', msg);
      }
    } finally {
      void refetch();
      setBusy(false);
    }
  }

  async function disable(): Promise<void> {
    setBusy(true);
    setHint(null);
    try {
      const res = await unsubscribeFromPush();
      if (res.ok) {
        setHint(
          'طفّيناها على هذا الجهاز. إذن التنبيهات باقي معطى من نظام جهازك — إذا تبى تشيله بالمرّة شيله من الإعدادات.',
        );
      } else {
        const msg =
          res.reason === 'unsupported'
            ? 'جهازك ما يدعم التنبيهات.'
            : 'ما قدرنا نطفّيها — التنبيهات باقية مفعّلة. جرّب مرة ثانية.';
        setHint(msg);
        toast.error('ما قدرنا نطفّي التنبيهات', msg);
      }
    } finally {
      void refetch();
      setBusy(false);
    }
  }

  /**
   * A Switch, but a DISABLED one for denied/unsupported rather than a hidden or
   * freely-flippable one. Those two states can't be changed from a web page at
   * all, and a switch that springs back would be the «طفّيها ما يسوي شي» bug in
   * a new shape. Disabled + the subtitle saying why is the honest rendering.
   *
   * `checked` stays bound to the real status, never to a local optimistic
   * signal: the whole point of the state model above is that this control shows
   * what the server and browser actually agree on, so it only moves once
   * (un)subscribing has really happened.
   */
  const trailing = (): JSX.Element => (
    <Switch
      checked={isOn()}
      disabled={busy() || state() === 'unsupported' || state() === 'denied'}
      onChange={() => void (isOn() ? disable() : enable())}
      ariaLabel="التنبيهات"
    />
  );

  return (
    <div class="flex flex-col gap-1">
      <Suspense
        fallback={
          <ListRow
            leading={<IconTile icon={BellOff} />}
            title="التنبيهات"
            subtitle={<Skeleton variant="line" width="45%" height={11} />}
            trailing={
              <Switch checked={false} disabled onChange={() => undefined} ariaLabel="التنبيهات" />
            }
          />
        }
      >
        <ListRow
          leading={<IconTile icon={isOn() ? Bell : BellOff} />}
          title="التنبيهات"
          subtitle={subtitle()}
          trailing={trailing()}
        />
      </Suspense>
      <Show when={note()}>
        {(msg) => <p class="text-ink-soft px-1 text-[11px] leading-relaxed font-medium">{msg()}</p>}
      </Show>
    </div>
  );
};
