/**
 * CategoryBreakdown — this month's spending split by category (design-system
 * FEATURES §3 budget). Each known category renders as a ListRow: an IconTile
 * with the category's Lucide icon, the Arabic label, the total (Arabic-Indic,
 * BHD), and a thin ProgressBar showing that category's share of the month total.
 *
 * `data` arrives already sorted by total descending (from fetchCategoryBreakdown).
 * The component is presentational — the parent owns the resource/Suspense/error
 * boundary; an EmptyState for "no spend this month" is handled by the parent's
 * <Show>.
 */
import { For } from 'solid-js';
import { ListRow, IconTile, ProgressBar } from '~/components/ui';
import { categoryIcon } from '~/features/spending/components/categoryIcon';
import { SPENDING_CATEGORY_LABELS } from '~/features/spending/schema';
import type { CategorySpend } from '../schema';
import { formatBHD } from '~/lib/format';

export interface CategoryBreakdownProps {
  /** Per-category totals for the month, sorted by total descending. */
  data: readonly CategorySpend[];
}

/** Arabic label for a category, falling back to the raw value if unknown. */
function categoryLabel(category: string): string {
  return SPENDING_CATEGORY_LABELS[category as keyof typeof SPENDING_CATEGORY_LABELS] ?? category;
}

export function CategoryBreakdown(props: CategoryBreakdownProps) {
  // Sum of all categories — the denominator for each share bar.
  const total = (): number => props.data.reduce((sum, c) => sum + c.total, 0);

  return (
    <div class="flex flex-col gap-2.5">
      <For each={props.data}>
        {(c) => (
          <ListRow
            leading={<IconTile icon={categoryIcon(c.category)} />}
            title={categoryLabel(c.category)}
            subtitle={
              <ProgressBar
                value={c.total}
                max={total()}
                label={`نسبة ${categoryLabel(c.category)}`}
                class="mt-1"
              />
            }
            trailing={
              <span class="num text-maroon text-[14px] font-bold">{formatBHD(c.total)}</span>
            }
          />
        )}
      </For>
    </div>
  );
}
