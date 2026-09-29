import { createFileRoute, useNavigate } from '@tanstack/solid-router';
import {
  Coins,
  Wallet,
  ClipboardList,
  PartyPopper,
  MessageSquarePlus,
  Vote,
  Zap,
  Utensils,
  PieChart,
  AlarmClock,
  Users,
  MapPin,
  ShieldCheck,
  ChevronLeft,
} from 'lucide-solid';
import type { LucideIcon } from 'lucide-solid';
import { For, Show } from 'solid-js';
import { Dynamic } from 'solid-js/web';
import { IconTile, SaduBand } from '~/components/ui';
import { locationSheet } from '~/components/shell';
import { useAuth } from '~/lib/auth';

interface HubItem {
  id: string;
  ar: string;
  icon: LucideIcon;
  to?: string;
  /** Custom action (e.g. open the location sheet) instead of navigation. */
  action?: () => void;
}

interface HubSection {
  title: string;
  items: HubItem[];
  /** Only shown to القايد (admin). */
  adminOnly?: boolean;
}

// Grouped like FEATURES §9. The admin section sits at the top (for القايد), then
// money, the diwaniya, and other.
const SECTIONS: HubSection[] = [
  {
    title: 'القايد',
    adminOnly: true,
    items: [{ id: 'admin', ar: 'لوحة القايد', icon: ShieldCheck, to: '/admin' }],
  },
  {
    title: 'الفلوس',
    items: [
      // No 'الإنفاق المخطط' row: it pointed at /spending, which is the same
      // screen as 'المصاريف' — مخطط is a tab inside it, not a destination.
      // No 'دوران الكبار' row either: it pointed at /admin, which 'لوحة القايد'
      // above already is, and for a non-admin it was a link into a guard that
      // bounces them straight back home.
      { id: 'money', ar: 'كم في الصندوق', icon: Coins, to: '/money' },
      { id: 'spending', ar: 'المصاريف', icon: Wallet, to: '/spending' },
      { id: 'budget', ar: 'الميزانية', icon: PieChart, to: '/budget' },
    ],
  },
  {
    title: 'الديوانية',
    items: [
      { id: 'events', ar: 'المناسبات', icon: PartyPopper, to: '/events' },
      { id: 'requests', ar: 'الطلبات', icon: MessageSquarePlus, to: '/requests' },
      { id: 'votes', ar: 'التصاويت', icon: Vote, to: '/votes' },
      { id: 'instant-vote', ar: 'تصويت سريع', icon: Zap, to: '/instant-vote' },
      { id: 'food', ar: 'دليل المطاعم', icon: Utensils, to: '/food' },
      { id: 'members', ar: 'الأعضاء', icon: Users, to: '/members' },
      { id: 'chores', ar: 'المهام', icon: ClipboardList, to: '/chores' },
      { id: 'electricity', ar: 'الكهرباء', icon: Zap, to: '/electricity' },
    ],
  },
  {
    title: 'أخرى',
    items: [
      { id: 'reminders', ar: 'التذكيرات', icon: AlarmClock, to: '/notifications' },
      { id: 'location', ar: 'الموقع', icon: MapPin, action: () => locationSheet.open() },
    ],
  },
];

export const Route = createFileRoute('/_app/more')({
  component: MoreScreen,
});

function MoreScreen() {
  const navigate = useNavigate();
  const auth = useAuth();

  const onItem = (item: HubItem): void => {
    if (item.action) item.action();
    else if (item.to) void navigate({ to: item.to });
  };

  return (
    <>
      <SaduBand />
      <main class="flex flex-col gap-[22px] px-[18px] py-6">
        <h1 class="font-heading text-maroon text-3xl font-bold">المزيد</h1>

        <For each={SECTIONS}>
          {(section) => (
            <Show when={!section.adminOnly || auth.isAdmin()}>
              <section class="flex flex-col gap-2">
                <h2 class="text-ink-soft ps-1.5 text-[12px] font-bold">{section.title}</h2>
                {/* Grouped table card: rows share one rounded surface with inset
                    hairline dividers, iOS-settings style. */}
                <div class="rounded-card border-line bg-surface overflow-hidden border">
                  <For each={section.items}>
                    {(item, i) => (
                      <>
                        <Show when={i() > 0}>
                          <div class="border-line ms-[56px] border-t" />
                        </Show>
                        <button
                          type="button"
                          onClick={() => onItem(item)}
                          class="flex min-h-[52px] w-full items-center gap-3 px-[13px] py-2.5 text-start transition-colors active:bg-black/5"
                        >
                          <IconTile icon={item.icon} />
                          <span class="text-ink flex-1 text-[14px] font-bold">{item.ar}</span>
                          <Dynamic
                            component={ChevronLeft}
                            class="text-ink-mute shrink-0"
                            size="1.15em"
                            aria-hidden="true"
                          />
                        </button>
                      </>
                    )}
                  </For>
                </div>
              </section>
            </Show>
          )}
        </For>
      </main>
    </>
  );
}
