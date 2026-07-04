/**
 * Maps a food place's (free-text) category to a Lucide icon. Categories are not
 * an enum (the curator can type anything), so we match a few known Arabic labels
 * and fall back to the neutral Utensils tile — design-system iconography (food =
 * utensils). Icons are named imports (tree-shakeable), line/outline, currentColor.
 */
import { Beef, Coffee, Pizza, Utensils } from 'lucide-solid';
import type { LucideIcon } from 'lucide-solid';

const ICON_BY_CATEGORY: Record<string, LucideIcon> = {
  مشاوي: Beef,
  كرك: Coffee,
  برجر: Beef,
  بيتزا: Pizza,
};

/** The Lucide icon for a food category, or the neutral Utensils fallback. */
export function foodIcon(category: string | null): LucideIcon {
  if (!category) return Utensils;
  return ICON_BY_CATEGORY[category.trim()] ?? Utensils;
}
