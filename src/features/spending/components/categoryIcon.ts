/**
 * Maps a spending category to its Lucide icon component. Icons are imported by
 * name (named imports — tree-shakeable) and matched against the design-system
 * iconography names in SPENDING_CATEGORY_ICONS. Unknown categories fall back to
 * the neutral Wallet tile so a row with a category outside the known set still
 * renders cleanly.
 */
import { Coffee, Film, Gamepad2, Utensils, Wallet } from 'lucide-solid';
import type { LucideIcon } from 'lucide-solid';

const ICON_BY_CATEGORY: Record<string, LucideIcon> = {
  food: Utensils,
  coffee: Coffee,
  games: Gamepad2,
  movies: Film,
  other: Wallet,
};

/** The Lucide icon for a category, or the neutral Wallet fallback. */
export function categoryIcon(category: string): LucideIcon {
  return ICON_BY_CATEGORY[category] ?? Wallet;
}
