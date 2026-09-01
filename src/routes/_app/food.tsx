/**
 * Food directory (دليل المطاعم) — design-system FEATURES §8.
 *
 * An admin-curated list of places to order from, each with one-tap actions:
 *   • اتصل   — a plain `tel:` link to the phone number
 *   • واتساب — a plain `https://wa.me/<number>` link (WhatsApp green per design system)
 *   • الموقع — a plain link that opens the saved maps_url
 * None of those three are gated Web APIs — they are anchor links. The only gated
 * API is native share (الأكثر), reached through `can.share()` with a no-op
 * fallback when unsupported.
 *
 * Optional category filter chips (the distinct categories present) filter the
 * list client-side. Every member gets the "ضيف مطعم" CTA; admins additionally
 * get the per-card edit/delete controls (delete → confirm sheet →
 * deleteFoodPlace → refetch) — adding is shared, curating is القايد's. The
 * list is wrapped in <Suspense> (skeleton) + <ErrorBoundary> (retry); mutations
 * bump a refetch signal so the resource re-runs.
 */
import { createFileRoute } from '@tanstack/solid-router';
import {
  Inbox,
  MapPin,
  MessageCircle,
  Pencil,
  Phone,
  Plus,
  Share2,
  Trash2,
  Utensils,
} from 'lucide-solid';
import {
  ErrorBoundary,
  For,
  Show,
  Suspense,
  createMemo,
  createResource,
  createSignal,
} from 'solid-js';
import {
  Badge,
  Button,
  Card,
  EmptyState,
  IconTile,
  SaduBand,
  Sheet,
  Skeleton,
} from '~/components/ui';
import { FoodPlaceSheet } from '~/features/food/components/FoodPlaceSheet';
import { foodIcon } from '~/features/food/components/foodIcon';
import { deleteFoodPlace, fetchFoodPlaces } from '~/features/food/queries';
import type { FoodPlace } from '~/features/food/schema';
import { useAuth } from '~/lib/auth';
import { can } from '~/lib/capabilities';

export const Route = createFileRoute('/_app/food')({
  component: FoodScreen,
});

/** WhatsApp brand green — design-system `semantic.whatsapp`, the WA action only. */
const WHATSAPP_GREEN = '#25d366';

/** Strip everything but digits/`+` so a free-typed number forms a valid wa.me link. */
function whatsappHref(raw: string): string {
  const digits = raw.replace(/[^\d]/g, '');
  return `https://wa.me/${digits}`;
}

/** Small inline retry surface for the list section when it fails to load. */
function SectionError(props: { reset: () => void }) {
  return (
    <EmptyState
      icon={Inbox}
      title="ما قدرنا نجيب الدليل"
      description="صار خطأ بسيط — جرّب مرة ثانية."
      action={
        <Button variant="secondary" onClick={() => props.reset()}>
          إعادة المحاولة
        </Button>
      }
    />
  );
}

/**
 * A category filter chip (design-system `chip`). Active = maroon fill; inactive =
 * chip fill. Not the shared <Chip> primitive because it needs an active state and
 * a 44px hit target without important-modifier overrides.
 */
function FilterChip(props: { label: string; active: boolean; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={() => props.onClick()}
      aria-pressed={props.active}
      class={[
        'rounded-pill font-body inline-flex min-h-[44px] shrink-0 items-center justify-center px-[18px] py-[9px] text-[12.5px] leading-none font-bold transition-colors',
        props.active ? 'bg-maroon text-on-maroon' : 'bg-chip text-maroon',
      ].join(' ')}
    >
      {props.label}
    </button>
  );
}

function FoodScreen() {
  const auth = useAuth();

  // A monotonic version that mutations bump to force the resource to refetch.
  const [version, setVersion] = createSignal(0);
  const refetch = (): void => {
    setVersion((v) => v + 1);
  };

  const [places] = createResource(version, () => fetchFoodPlaces());

  // Client-side category filter (UX only). null = show all.
  const [activeCategory, setActiveCategory] = createSignal<string | null>(null);

  // Distinct categories present in the data, for the filter chips.
  const categories = createMemo(() => {
    const set = new Set<string>();
    for (const p of places() ?? []) {
      if (p.category && p.category.trim()) set.add(p.category.trim());
    }
    return Array.from(set);
  });

  const filtered = createMemo(() => {
    const cat = activeCategory();
    const all = places() ?? [];
    if (!cat) return all;
    return all.filter((p) => (p.category?.trim() ?? '') === cat);
  });

  // --- admin curation sheets ---
  const [editTarget, setEditTarget] = createSignal<FoodPlace | null>(null);
  const [sheetOpen, setSheetOpen] = createSignal(false);
  const [deleteTarget, setDeleteTarget] = createSignal<FoodPlace | null>(null);
  const [deleting, setDeleting] = createSignal(false);

  function openCreate(): void {
    setEditTarget(null);
    setSheetOpen(true);
  }

  function openEdit(place: FoodPlace): void {
    setEditTarget(place);
    setSheetOpen(true);
  }

  async function confirmDelete(): Promise<void> {
    const target = deleteTarget();
    if (!target) return;
    setDeleting(true);
    try {
      await deleteFoodPlace(target.id);
      setDeleteTarget(null);
      refetch();
    } finally {
      setDeleting(false);
    }
  }

  /** Native-share a place — gated through can.share(); no-op when unsupported. */
  function sharePlace(place: FoodPlace): void {
    if (!can.share()) return;
    const text = [place.name, place.area].filter(Boolean).join(' · ');
    const data: ShareData = place.maps_url
      ? { title: place.name, text, url: place.maps_url }
      : { title: place.name, text };
    void navigator.share(data);
  }

  return (
    <>
      <SaduBand />
      <main class="flex flex-col gap-[18px] px-[18px] py-6">
        <h1 class="font-heading text-maroon text-3xl font-bold">دليل المطاعم</h1>

        {/* Category filter chips (only when there's more than one category). */}
        <Show when={categories().length > 1}>
          <div class="-mx-[18px] flex gap-2 overflow-x-auto px-[18px] pb-1">
            <FilterChip
              label="الكل"
              active={activeCategory() === null}
              onClick={() => setActiveCategory(null)}
            />
            <For each={categories()}>
              {(cat) => (
                <FilterChip
                  label={cat}
                  active={activeCategory() === cat}
                  onClick={() => setActiveCategory(activeCategory() === cat ? null : cat)}
                />
              )}
            </For>
          </div>
        </Show>

        {/* Any member may add a place — whoever just ordered from it has the
            number in their hand. Editing/removing stays القايد's (no created_by
            column, so no per-row ownership to scope an edit to). */}
        <Button variant="primary" fullWidth leadingIcon={Plus} onClick={openCreate}>
          ضيف مطعم
        </Button>

        {/* The directory list. */}
        <ErrorBoundary fallback={(_err, reset) => <SectionError reset={reset} />}>
          <Suspense
            fallback={
              <div class="flex flex-col gap-[14px]">
                <For each={[0, 1, 2]}>
                  {() => <Skeleton height={132} radius="var(--radius-card)" />}
                </For>
              </div>
            }
          >
            <Show
              when={filtered().length > 0}
              fallback={
                <EmptyState
                  icon={Utensils}
                  title={activeCategory() ? 'ما فيه مطاعم بهالتصنيف' : 'ما فيه مطاعم بالدليل بعد'}
                  description="ضيف أول مطعم عشان الجماعة يطلبون منه 🍽️"
                  action={
                    <Show when={!activeCategory()}>
                      <Button variant="secondary" leadingIcon={Plus} onClick={openCreate}>
                        ضيف مطعم
                      </Button>
                    </Show>
                  }
                />
              }
            >
              <div class="flex flex-col gap-[14px]">
                <For each={filtered()}>
                  {(place) => (
                    <FoodCard
                      place={place}
                      isAdmin={auth.isAdmin()}
                      onEdit={() => openEdit(place)}
                      onDelete={() => setDeleteTarget(place)}
                      onShare={() => sharePlace(place)}
                    />
                  )}
                </For>
              </div>
            </Show>
          </Suspense>
        </ErrorBoundary>
      </main>

      {/* Create/edit sheet — open to everyone, because adding is. It only ever
          opens in EDIT mode from the per-card pencil, which is still admin-only,
          and the update policy would reject a non-admin edit regardless. */}
      <FoodPlaceSheet
        open={sheetOpen()}
        onOpenChange={setSheetOpen}
        place={editTarget()}
        onSaved={() => refetch()}
      />

      {/* Admin: delete confirm sheet. */}
      <Show when={auth.isAdmin()}>
        <Sheet
          open={deleteTarget() !== null}
          onOpenChange={(open) => {
            if (!open) setDeleteTarget(null);
          }}
          title="تشيل المطعم؟"
        >
          <div class="flex flex-col gap-4">
            <p class="text-ink-soft text-[14px] leading-relaxed">
              بتشيل <span class="text-ink font-bold">{deleteTarget()?.name}</span> من الدليل. ما
              يصير تراجع.
            </p>
            <button
              type="button"
              disabled={deleting()}
              onClick={() => void confirmDelete()}
              class="rounded-button text-terra inline-flex min-h-[44px] w-full items-center justify-center gap-2 border px-[26px] py-[13px] text-[13.5px] leading-none font-bold transition-transform active:scale-[0.985] disabled:pointer-events-none disabled:opacity-50"
              style={{ 'border-color': 'rgba(168,51,31,0.40)' }}
            >
              <Trash2 size="1.15em" aria-hidden="true" />
              <Show when={!deleting()} fallback="نشيله…">
                شيله من الدليل
              </Show>
            </button>
            <Button variant="secondary" fullWidth onClick={() => setDeleteTarget(null)}>
              لا، خلّه
            </Button>
          </div>
        </Sheet>
      </Show>
    </>
  );
}

/** A single directory entry: identity, meta chips, note, and the action row. */
function FoodCard(props: {
  place: FoodPlace;
  isAdmin: boolean;
  onEdit: () => void;
  onDelete: () => void;
  onShare: () => void;
}) {
  const place = (): FoodPlace => props.place;

  const actionBtn =
    'rounded-button inline-flex min-h-[44px] flex-1 items-center justify-center gap-1.5 border px-3 py-2 text-[12.5px] font-bold transition-transform active:scale-[0.98]';

  return (
    <Card class="flex flex-col gap-3">
      {/* Header: icon tile + name + category/area chips, with admin controls. */}
      <div class="flex items-start gap-3">
        <IconTile icon={foodIcon(place().category)} />
        <div class="flex min-w-0 flex-1 flex-col gap-1.5">
          <span class="text-ink truncate text-[15px] font-bold">{place().name}</span>
          <div class="flex flex-wrap items-center gap-1.5">
            <Show when={place().category}>{(cat) => <Badge variant="neutral">{cat()}</Badge>}</Show>
            <Show when={place().area}>
              {(area) => <span class="text-ink-soft text-[11px] font-medium">{area()}</span>}
            </Show>
          </div>
        </div>

        <Show when={props.isAdmin}>
          <div class="flex shrink-0 items-center gap-1">
            <button
              type="button"
              onClick={() => props.onEdit()}
              aria-label="عدّل المطعم"
              class="text-ink-soft inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-[11px] text-[18px] active:scale-[0.95]"
            >
              <Pencil size="1em" />
            </button>
            <button
              type="button"
              onClick={() => props.onDelete()}
              aria-label="شيل المطعم"
              class="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-[11px] text-[18px] text-[var(--terra)] active:scale-[0.95]"
            >
              <Trash2 size="1em" />
            </button>
          </div>
        </Show>
      </div>

      {/* Note (optional, user-authored — emoji allowed here). */}
      <Show when={place().note}>
        {(note) => <p class="text-ink-soft text-[13px] leading-relaxed">{note()}</p>}
      </Show>

      {/* One-tap actions — plain anchor links (tel / wa.me / maps), no gating. */}
      <Show
        when={place().phone || place().whatsapp || place().maps_url || can.share()}
        fallback={null}
      >
        <div class="flex flex-wrap gap-2">
          <Show when={place().phone}>
            {(phone) => (
              <a
                href={`tel:${phone()}`}
                aria-label={`اتصل على ${place().name}`}
                class={`${actionBtn} border-line bg-surface text-maroon no-underline`}
              >
                <Phone size="1.1em" aria-hidden="true" />
                اتصل
              </a>
            )}
          </Show>

          <Show when={place().whatsapp}>
            {(wa) => (
              <a
                href={whatsappHref(wa())}
                target="_blank"
                rel="noreferrer"
                aria-label={`واتساب ${place().name}`}
                class={`${actionBtn} no-underline`}
                style={{
                  color: WHATSAPP_GREEN,
                  'border-color': WHATSAPP_GREEN,
                  'background-color': 'rgba(37,211,102,0.10)',
                }}
              >
                <MessageCircle size="1.1em" aria-hidden="true" />
                واتساب
              </a>
            )}
          </Show>

          <Show when={place().maps_url}>
            {(maps) => (
              <a
                href={maps()}
                target="_blank"
                rel="noreferrer"
                aria-label={`موقع ${place().name}`}
                class={`${actionBtn} border-line bg-surface text-maroon no-underline`}
              >
                <MapPin size="1.1em" aria-hidden="true" />
                الموقع
              </a>
            )}
          </Show>

          {/* Native share — gated; only rendered when supported. */}
          <Show when={can.share()}>
            <button
              type="button"
              onClick={() => props.onShare()}
              aria-label={`شارك ${place().name}`}
              class={`${actionBtn} border-line bg-surface text-maroon`}
            >
              <Share2 size="1.1em" aria-hidden="true" />
              شارك
            </button>
          </Show>
        </div>
      </Show>
    </Card>
  );
}
