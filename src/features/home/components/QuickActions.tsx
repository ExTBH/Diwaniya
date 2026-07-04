/**
 * QuickActions — the four Home shortcuts (ادفع · صوّت · اطلب · مناسبة) as a tidy
 * row of icon tiles with labels. ادفع opens /payments; صوّت/اطلب/مناسبة deep-link
 * into their feature screen with `?create=1`, which opens that screen's create
 * sheet on arrival — so each tile lands on its own flow (not the generic FAB menu).
 *
 * Icons are Lucide line/currentColor via IconTile — no emoji in UI chrome.
 */
import { Link } from '@tanstack/solid-router';
import { MessageSquarePlus, PartyPopper, Vote, Wallet } from 'lucide-solid';
import type { LucideIcon } from 'lucide-solid';
import type { Component } from 'solid-js';
import { For } from 'solid-js';
import { IconTile } from '~/components/ui';

interface QuickAction {
  id: string;
  label: string;
  icon: LucideIcon;
  to: string;
  /** When set, opens that screen's create sheet on arrival (deep-link). */
  create?: true;
}

const ACTIONS: QuickAction[] = [
  { id: 'pay', label: 'ادفع', icon: Wallet, to: '/payments' },
  { id: 'vote', label: 'صوّت', icon: Vote, to: '/votes', create: true },
  { id: 'request', label: 'اطلب', icon: MessageSquarePlus, to: '/requests', create: true },
  { id: 'event', label: 'مناسبة', icon: PartyPopper, to: '/events', create: true },
];

const TILE_CLASS =
  'flex min-h-[44px] flex-1 flex-col items-center justify-center gap-2 py-1 transition-transform active:scale-[0.97]';

export const QuickActions: Component = () => {
  return (
    <nav class="flex items-stretch gap-2" aria-label="إجراءات سريعة">
      <For each={ACTIONS}>
        {(action) => (
          <Link to={action.to} search={action.create ? { create: true } : {}} class={TILE_CLASS}>
            <IconTile icon={action.icon} size={46} />
            <span class="text-ink text-[12px] font-bold">{action.label}</span>
          </Link>
        )}
      </For>
    </nav>
  );
};
