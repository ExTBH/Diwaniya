/**
 * Dev-only state singleton — drives the floating DevMenu so flows can be exercised
 * without a real backend/device (install gate, role, payment state, push permission,
 * feature flags).
 *
 * IMPORTANT: every *consumer* must guard reads with `import.meta.env.DEV && …` so
 * this whole module is dead-code-eliminated from the production bundle. The object
 * is intentionally cheap (a few signals) and side-effect-free at import. The
 * `installBypassed` flag is the one value the auth guard reads (already wrapped in
 * `import.meta.env.DEV &&` at the call site).
 */
import { createRoot, createSignal } from 'solid-js';

export type SimulatedRole = 'member' | 'admin' | null;
export type PaymentState = 'unpaid' | 'pending' | 'paid';
export type PushPermission = 'default' | 'granted' | 'denied';

const BYPASS_KEY = 'dwn-dev-bypass-install';
/**
 * Notifications-gate bypass. Local dev registers NO service worker (see
 * vite.config.ts), so `getPushStatus()` can never report a real subscription and
 * the gate would otherwise make the app untestable on localhost.
 */
const BYPASS_NOTIF_KEY = 'dwn-dev-bypass-notifications';

function readFlag(key: string): boolean {
  if (typeof localStorage === 'undefined') return false;
  return localStorage.getItem(key) === '1';
}

function writeFlag(key: string, on: boolean): void {
  if (typeof localStorage === 'undefined') return;
  if (on) localStorage.setItem(key, '1');
  else localStorage.removeItem(key);
}

const dev = createRoot(() => {
  const [bypass, setBypass] = createSignal<boolean>(readFlag(BYPASS_KEY));
  const [notifBypass, setNotifBypass] = createSignal<boolean>(readFlag(BYPASS_NOTIF_KEY));
  const [role, setRole] = createSignal<SimulatedRole>(null);
  const [payment, setPayment] = createSignal<PaymentState>('unpaid');
  const [push, setPush] = createSignal<PushPermission>('default');
  // Generic feature-flag map. Reactive via an equals:false signal over a plain object.
  const [flags, setFlags] = createSignal<Record<string, boolean>>({}, { equals: false });

  return {
    // --- accessors ---
    installBypassed: bypass,
    notificationsBypassed: notifBypass,
    simulatedRole: role,
    paymentState: payment,
    pushPermission: push,
    featureFlags: flags,
    flag: (key: string): boolean => flags()[key] === true,

    // --- setters ---
    setInstallBypassed(next: boolean): void {
      setBypass(next);
      writeFlag(BYPASS_KEY, next);
    },
    toggleInstallBypass(): void {
      this.setInstallBypassed(!bypass());
    },
    setNotificationsBypassed(next: boolean): void {
      setNotifBypass(next);
      writeFlag(BYPASS_NOTIF_KEY, next);
    },
    toggleNotificationsBypass(): void {
      this.setNotificationsBypassed(!notifBypass());
    },
    setSimulatedRole: setRole,
    setPaymentState: setPayment,
    setPushPermission: setPush,
    setFlag(key: string, value: boolean): void {
      setFlags((prev) => ({ ...prev, [key]: value }));
    },
    toggleFlag(key: string): void {
      this.setFlag(key, !this.flag(key));
    },
  };
});

export const devState = dev;
