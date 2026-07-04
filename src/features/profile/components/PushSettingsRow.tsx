/**
 * PushSettingsRow — the التنبيهات (Web Push) settings row. A ListRow that shows
 * the current notification state and a toggle Button, driven entirely through the
 * `~/lib/push` API (`pushSupported` / `getPermission` / `subscribeToPush` /
 * `unsubscribeFromPush`). No raw `Notification` / `PushManager` is touched here —
 * the capability gate lives behind lib/push, per the `#available` discipline.
 *
 * State model (a small signal, not a resource — it's permission + a one-shot
 * mutation, not fetched data):
 *   • unsupported → device can't do Web Push; toggle is disabled.
 *   • denied      → the OS blocked it; we can't re-prompt, so we explain.
 *   • granted     → subscribed; the toggle unsubscribes this device.
 *   • default     → not asked yet; the toggle runs the subscribe flow.
 */
import { Bell, BellOff } from 'lucide-solid';
import type { Component, JSX } from 'solid-js';
import { Show, createMemo, createSignal } from 'solid-js';
import { Button, IconTile, ListRow } from '~/components/ui';
import { getPermission, pushSupported, subscribeToPush, unsubscribeFromPush } from '~/lib/push';

export const PushSettingsRow: Component = () => {
  // `permission` mirrors Notification.permission via the lib/push gate; bump it
  // after every (un)subscribe so the row re-renders its state.
  const [permission, setPermission] = createSignal<NotificationPermission>(getPermission());
  const [busy, setBusy] = createSignal(false);
  const [hint, setHint] = createSignal<string | null>(null);

  const supported = pushSupported();

  const subtitle = createMemo<string>(() => {
    if (!supported) return 'غير مدعومة على جهازك';
    switch (permission()) {
      case 'granted':
        return 'مفعّلة';
      case 'denied':
        return 'مرفوضة من إعدادات جهازك';
      default:
        return 'مطفّية';
    }
  });

  async function enable(): Promise<void> {
    setBusy(true);
    setHint(null);
    try {
      const res = await subscribeToPush();
      setPermission(getPermission());
      if (!res.ok) {
        setHint(
          res.reason === 'denied'
            ? 'رفضت الإذن — فعّلها من إعدادات جهازك إذا غيّرت رايك.'
            : 'ما زبطت، حاول مرة ثانية.',
        );
      }
    } finally {
      setBusy(false);
    }
  }

  async function disable(): Promise<void> {
    setBusy(true);
    setHint(null);
    try {
      await unsubscribeFromPush();
      setPermission(getPermission());
    } finally {
      setBusy(false);
    }
  }

  const isOn = (): boolean => supported && permission() === 'granted';

  const trailing = (): JSX.Element => {
    // Denied / unsupported can't be toggled from here.
    if (!supported || permission() === 'denied') {
      return (
        <Button variant="secondary" disabled>
          —
        </Button>
      );
    }
    return (
      <Button
        variant="secondary"
        disabled={busy()}
        onClick={() => void (isOn() ? disable() : enable())}
      >
        <Show when={!busy()} fallback="لحظة…">
          {isOn() ? 'طفّيها' : 'فعّلها'}
        </Show>
      </Button>
    );
  };

  return (
    <div class="flex flex-col gap-1">
      <ListRow
        leading={<IconTile icon={isOn() ? Bell : BellOff} />}
        title="التنبيهات"
        subtitle={subtitle()}
        trailing={trailing()}
      />
      <Show when={hint()}>
        {(msg) => <p class="text-ink-soft px-1 text-[11px] font-medium">{msg()}</p>}
      </Show>
    </div>
  );
};
