/**
 * FoodPlaceSheet — admin curation bottom sheet for the food directory (دليل
 * المطاعم). Used for both create (no `place`) and edit (a `place` passed in). A
 * small form — name (required), category (suggestion chips from FOOD_CATEGORIES
 * plus a free-text field), area, phone, whatsapp, maps_url, note — validated
 * against `foodPlaceInsertSchema` (create) / `foodPlaceUpdateSchema` (edit)
 * before it crosses the boundary, then `createFoodPlace` / `updateFoodPlace` →
 * close + `onSaved` so the host screen refetches.
 *
 * Self-contained: owns its form state + submit call with inline pending/error.
 * The host owns Suspense / ErrorBoundary for the list; curation is a one-shot
 * mutation. RLS gates the write to admins regardless of this UI being shown.
 */
import { Check } from 'lucide-solid';
import type { Component } from 'solid-js';
import { For, Show, createEffect, createMemo, createSignal } from 'solid-js';
import { Button, Sheet } from '~/components/ui';
import { toast } from '~/lib/toast';
import {
  FOOD_CATEGORIES,
  foodPlaceInsertSchema,
  foodPlaceUpdateSchema,
  type FoodPlace,
  type FoodPlaceInsert,
} from '../schema';
import { createFoodPlace, updateFoodPlace } from '../queries';

export interface FoodPlaceSheetProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** When set, the sheet edits this place; otherwise it creates a new one. */
  place?: FoodPlace | null;
  /** Called after a successful create/update so the host can refetch. */
  onSaved?: (place: FoodPlace) => void;
}

const FIELD_CLASS =
  'rounded-card border-line bg-surface text-ink w-full border p-[12px_14px] text-[14px] font-medium focus:outline-none focus:ring-2 focus:ring-[var(--maroon)]';

/** Trim to a value or null (the schema treats empty optionals as absent). */
function orNull(v: string): string | null {
  const t = v.trim();
  return t === '' ? null : t;
}

export const FoodPlaceSheet: Component<FoodPlaceSheetProps> = (props) => {
  const isEdit = (): boolean => props.place != null;

  const [name, setName] = createSignal('');
  const [category, setCategory] = createSignal('');
  const [area, setArea] = createSignal('');
  const [phone, setPhone] = createSignal('');
  const [whatsapp, setWhatsapp] = createSignal('');
  const [mapsUrl, setMapsUrl] = createSignal('');
  const [note, setNote] = createSignal('');
  const [submitting, setSubmitting] = createSignal(false);

  /** Seed fields from the edited place (or clear them for create) on open. */
  function seed(): void {
    const p = props.place;
    setName(p?.name ?? '');
    setCategory(p?.category ?? '');
    setArea(p?.area ?? '');
    setPhone(p?.phone ?? '');
    setWhatsapp(p?.whatsapp ?? '');
    setMapsUrl(p?.maps_url ?? '');
    setNote(p?.note ?? '');
  }

  // Re-seed whenever the sheet opens (covers both create and switching targets).
  createEffect(() => {
    if (props.open) seed();
  });

  function handleOpenChange(open: boolean): void {
    if (open) seed();
    props.onOpenChange(open);
  }

  /** The candidate payload from current fields (empty strings → null/absent). */
  const candidate = createMemo<FoodPlaceInsert>(() => ({
    name: name().trim(),
    category: orNull(category()),
    area: orNull(area()),
    phone: orNull(phone()),
    whatsapp: orNull(whatsapp()),
    maps_url: orNull(mapsUrl()),
    note: orNull(note()),
  }));

  // Validate against the matching schema (insert for create, update for edit).
  const parsed = createMemo(() =>
    isEdit()
      ? foodPlaceUpdateSchema.safeParse(candidate())
      : foodPlaceInsertSchema.safeParse(candidate()),
  );

  const canSubmit = createMemo(() => name().trim().length > 0 && parsed().success && !submitting());

  async function handleSubmit(e: Event): Promise<void> {
    e.preventDefault();
    const result = parsed();
    if (!result.success) {
      toast.error('عبّي الاسم عدل، ولو حطيت رابط خريطة خلّه رابط صحيح.');
      return;
    }
    setSubmitting(true);
    try {
      const saved = isEdit()
        ? await updateFoodPlace(props.place!.id, result.data)
        : await createFoodPlace(result.data as FoodPlaceInsert);
      props.onSaved?.(saved);
      toast.success(isEdit() ? 'حدّثنا المطعم' : 'أضفنا المطعم');
      props.onOpenChange(false);
    } catch {
      toast.error('ما زبطت، حاول مرة ثانية.');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <Sheet
      open={props.open}
      onOpenChange={handleOpenChange}
      title={isEdit() ? 'عدّل المطعم' : 'ضيف مطعم'}
    >
      <form class="flex flex-col gap-4" onSubmit={(e) => void handleSubmit(e)}>
        {/* Name (required) */}
        <label class="flex flex-col gap-1.5">
          <span class="text-ink-soft text-[12px] font-bold">اسم المطعم</span>
          <input
            type="text"
            value={name()}
            onInput={(e) => setName(e.currentTarget.value)}
            placeholder="مثال: مطعم الساحل"
            maxLength={120}
            class={FIELD_CLASS}
            required
          />
        </label>

        {/* Category — suggestion chips + free-text */}
        <div class="flex flex-col gap-1.5">
          <span class="text-ink-soft text-[12px] font-bold">التصنيف</span>
          <div class="flex flex-wrap gap-2">
            <For each={FOOD_CATEGORIES}>
              {(cat) => {
                const active = (): boolean => category().trim() === cat;
                return (
                  <button
                    type="button"
                    onClick={() => setCategory(active() ? '' : cat)}
                    aria-pressed={active()}
                    class={[
                      'rounded-pill font-body inline-flex min-h-[44px] items-center justify-center px-[18px] py-[9px] text-[12.5px] leading-none font-bold transition-colors',
                      active() ? 'bg-maroon text-on-maroon' : 'bg-chip text-maroon',
                    ].join(' ')}
                  >
                    {cat}
                  </button>
                );
              }}
            </For>
          </div>
          <input
            type="text"
            value={category()}
            onInput={(e) => setCategory(e.currentTarget.value)}
            placeholder="أو اكتب تصنيف ثاني..."
            maxLength={60}
            class={FIELD_CLASS}
          />
        </div>

        {/* Area */}
        <label class="flex flex-col gap-1.5">
          <span class="text-ink-soft text-[12px] font-bold">المنطقة (اختياري)</span>
          <input
            type="text"
            value={area()}
            onInput={(e) => setArea(e.currentTarget.value)}
            placeholder="مثال: الرفاع"
            maxLength={120}
            class={FIELD_CLASS}
          />
        </label>

        {/* Phone */}
        <label class="flex flex-col gap-1.5">
          <span class="text-ink-soft text-[12px] font-bold">الهاتف (اختياري)</span>
          <input
            type="tel"
            inputmode="tel"
            value={phone()}
            onInput={(e) => setPhone(e.currentTarget.value)}
            placeholder="+973…"
            dir="ltr"
            maxLength={40}
            class={`${FIELD_CLASS} num text-start`}
          />
        </label>

        {/* WhatsApp */}
        <label class="flex flex-col gap-1.5">
          <span class="text-ink-soft text-[12px] font-bold">واتساب (اختياري)</span>
          <input
            type="tel"
            inputmode="tel"
            value={whatsapp()}
            onInput={(e) => setWhatsapp(e.currentTarget.value)}
            placeholder="973…"
            dir="ltr"
            maxLength={40}
            class={`${FIELD_CLASS} num text-start`}
          />
        </label>

        {/* Maps URL */}
        <label class="flex flex-col gap-1.5">
          <span class="text-ink-soft text-[12px] font-bold">رابط الموقع (اختياري)</span>
          <input
            type="url"
            inputmode="url"
            value={mapsUrl()}
            onInput={(e) => setMapsUrl(e.currentTarget.value)}
            placeholder="https://maps.google.com/…"
            dir="ltr"
            maxLength={2000}
            class={`${FIELD_CLASS} text-start`}
          />
        </label>

        {/* Note */}
        <label class="flex flex-col gap-1.5">
          <span class="text-ink-soft text-[12px] font-bold">ملاحظة (اختياري)</span>
          <textarea
            value={note()}
            onInput={(e) => setNote(e.currentTarget.value)}
            placeholder="مثال: أحلى مشاوي بالمنطقة 🔥"
            maxLength={500}
            rows={2}
            class={`${FIELD_CLASS} resize-none`}
          />
        </label>

        <Button variant="gold" type="submit" fullWidth leadingIcon={Check} disabled={!canSubmit()}>
          <Show when={!submitting()} fallback="نحفظ…">
            {isEdit() ? 'احفظ التعديل' : 'ضيف للدليل'}
          </Show>
        </Button>
      </form>
    </Sheet>
  );
};
