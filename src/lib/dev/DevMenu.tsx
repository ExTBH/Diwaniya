/**
 * DevMenu — a floating dev-only control panel. Mounted ONLY behind
 * `import.meta.env.DEV` (see the shell layout's dynamic import), so it never ships
 * to production. A small fixed wrench FAB at the bottom-start corner opens a Sheet
 * with shortcuts and simulation toggles wired to `devState` / theme / the shell
 * sheet stores.
 *
 * Visually distinct from app chrome (it's a tool) but still token-based.
 */
import { useNavigate } from '@tanstack/solid-router';
import { Wrench } from 'lucide-solid';
import type { Component, JSX } from 'solid-js';
import { createSignal, For } from 'solid-js';
import { Button, Sheet } from '~/components/ui';
import { createSheet, locationSheet } from '~/components/shell';
import { useTheme } from '~/lib/theme';
import { toast } from '~/lib/toast';
import { devState, type PaymentState, type PushPermission, type SimulatedRole } from './store';

// All navigable routes for quick jumping.
const ROUTES: { to: string; label: string }[] = [
  { to: '/', label: 'البيت' },
  { to: '/payments', label: 'الدفعات' },
  { to: '/more', label: 'المزيد' },
  { to: '/profile', label: 'الملف' },
  { to: '/install', label: 'التثبيت' },
  { to: '/enable-notifications', label: 'بوابة التنبيهات' },
  { to: '/login', label: 'الدخول' },
];

const ROLES: SimulatedRole[] = [null, 'member', 'admin'];
const PAYMENTS: PaymentState[] = ['unpaid', 'pending', 'paid'];
const PUSH: PushPermission[] = ['default', 'granted', 'denied'];
const FLAGS = ['instantVote', 'foodDirectory', 'badging'];

const Section: Component<{ title: string; children: JSX.Element }> = (props) => (
  <div class="flex flex-col gap-2">
    <span class="text-ink-mute text-[11px] font-bold tracking-wide uppercase">{props.title}</span>
    {props.children}
  </div>
);

/** A row of selectable pill options bound to a current value. */
function OptionRow<T extends string | null>(props: {
  options: readonly T[];
  value: T;
  onSelect: (v: T) => void;
}): JSX.Element {
  return (
    <div class="flex flex-wrap gap-2">
      <For each={props.options as T[]}>
        {(opt) => {
          const active = (): boolean => props.value === opt;
          return (
            <button
              type="button"
              onClick={() => props.onSelect(opt)}
              class="rounded-pill border px-3 py-1.5 text-[12px] font-bold transition-colors"
              style={{
                'border-color': 'var(--line2)',
                'background-color': active() ? 'var(--maroon)' : 'transparent',
                color: active() ? 'var(--on-maroon)' : 'var(--ink)',
              }}
            >
              {opt ?? '—'}
            </button>
          );
        }}
      </For>
    </div>
  );
}

export const DevMenu: Component = () => {
  const [open, setOpen] = createSignal(false);
  const navigate = useNavigate();
  const theme = useTheme();

  const go = (to: string): void => {
    setOpen(false);
    void navigate({ to });
  };

  return (
    <>
      {/* trigger: bottom-start, above the nav */}
      <button
        type="button"
        aria-label="أدوات المطور"
        onClick={() => setOpen(true)}
        class="fixed bottom-[88px] z-[60] inline-flex items-center justify-center rounded-full text-[#0f0]"
        style={{
          'inset-inline-start': '14px',
          width: '40px',
          height: '40px',
          'background-color': '#111',
          border: '1.5px dashed #0f0',
          'box-shadow': '0 4px 12px rgba(0,0,0,0.4)',
          'font-size': '18px',
        }}
      >
        <Wrench size="1em" />
      </button>

      <Sheet open={open()} onOpenChange={setOpen} title="🛠 أدوات المطور (DEV)">
        <div class="flex flex-col gap-5">
          <Section title="انتقل">
            <div class="flex flex-wrap gap-2">
              <For each={ROUTES}>
                {(r) => (
                  <button
                    type="button"
                    onClick={() => go(r.to)}
                    class="rounded-pill border-line2 text-ink border px-3 py-1.5 text-[12px] font-bold"
                  >
                    {r.label}
                  </button>
                )}
              </For>
            </div>
          </Section>

          <Section title="افتح">
            <div class="flex flex-wrap gap-2">
              <Button
                variant="secondary"
                onClick={() => {
                  setOpen(false);
                  createSheet.open();
                }}
              >
                إنشاء
              </Button>
              <Button
                variant="secondary"
                onClick={() => {
                  setOpen(false);
                  locationSheet.open();
                }}
              >
                الموقع
              </Button>
              <Button variant="secondary" onClick={() => go('/install')}>
                التثبيت
              </Button>
            </div>
          </Section>

          <Section title="بوابة التثبيت">
            <OptionRow
              options={['off', 'on'] as const}
              value={devState.installBypassed() ? 'on' : 'off'}
              onSelect={(v) => devState.setInstallBypassed(v === 'on')}
            />
            <span class="text-ink-mute text-[11px]">
              تجاوز شرط التثبيت (يخلّيك تدخل بدون standalone)
            </span>
          </Section>

          <Section title="بوابة التنبيهات">
            <OptionRow
              options={['off', 'on'] as const}
              value={devState.notificationsBypassed() ? 'on' : 'off'}
              onSelect={(v) => devState.setNotificationsBypassed(v === 'on')}
            />
            <span class="text-ink-mute text-[11px]">
              تجاوز شرط تفعيل التنبيهات (لازم في dev — ما في service worker)
            </span>
          </Section>

          <Section title="الدور">
            <OptionRow
              options={ROLES}
              value={devState.simulatedRole()}
              onSelect={(v) => devState.setSimulatedRole(v)}
            />
          </Section>

          <Section title="حالة الدفع">
            <OptionRow
              options={PAYMENTS}
              value={devState.paymentState()}
              onSelect={(v) => devState.setPaymentState(v)}
            />
          </Section>

          <Section title="إذن الإشعارات">
            <OptionRow
              options={PUSH}
              value={devState.pushPermission()}
              onSelect={(v) => devState.setPushPermission(v)}
            />
          </Section>

          <Section title="الثيم">
            <OptionRow
              options={['light', 'dark'] as const}
              value={theme.theme()}
              onSelect={(v) => theme.setTheme(v)}
            />
          </Section>

          <Section title="تنبيهات (toasts)">
            <div class="flex flex-wrap gap-2">
              {/* Close the dev sheet first so the toast is actually visible. */}
              <Button
                variant="secondary"
                onClick={() => {
                  setOpen(false);
                  toast.success('تم الدفع 🎉', 'نصيبك لشهر يونيو وصل الصندوق · ٦٠ د.ب');
                }}
              >
                نجاح
              </Button>
              <Button
                variant="secondary"
                onClick={() => {
                  setOpen(false);
                  toast.error('ما زبط الدفع', 'تأكد من البطاقة وحاول مرة ثانية');
                }}
              >
                خطأ
              </Button>
              <Button
                variant="secondary"
                onClick={() => {
                  setOpen(false);
                  toast.show(
                    'تذكير من الديوانية',
                    'info',
                    'باقي يومين على تصويت «وين نطلع الخميس؟»',
                  );
                }}
              >
                معلومة
              </Button>
            </div>
          </Section>

          <Section title="ميزات (flags)">
            <div class="flex flex-wrap gap-2">
              <For each={FLAGS}>
                {(f) => {
                  const on = (): boolean => devState.flag(f);
                  return (
                    <button
                      type="button"
                      onClick={() => devState.toggleFlag(f)}
                      class="rounded-pill border px-3 py-1.5 text-[12px] font-bold"
                      style={{
                        'border-color': 'var(--line2)',
                        'background-color': on() ? 'var(--teal)' : 'transparent',
                        color: on() ? '#fff' : 'var(--ink)',
                      }}
                    >
                      {f}
                    </button>
                  );
                }}
              </For>
            </div>
          </Section>
        </div>
      </Sheet>
    </>
  );
};

export default DevMenu;
