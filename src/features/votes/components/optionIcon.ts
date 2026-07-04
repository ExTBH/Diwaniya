/**
 * Minimal Lucide-name → icon lookup for vote options. A vote_option.icon stores a
 * Lucide icon name (line/outline); we resolve a small, hand-picked set and fall
 * back to `Vote` for anything unknown or null. Named imports only — keeps the
 * lookup tree-shakeable.
 */
import { Home, Tent, Vote, Waves, type LucideIcon } from 'lucide-solid';

const ICONS: Record<string, LucideIcon> = {
  Tent,
  Waves,
  Home,
  Vote,
};

/** Resolve a stored Lucide icon name to a component, defaulting to `Vote`. */
export function optionIcon(name: string | null | undefined): LucideIcon {
  if (!name) return Vote;
  return ICONS[name] ?? Vote;
}
