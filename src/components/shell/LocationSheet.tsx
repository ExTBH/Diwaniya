/**
 * LocationSheet — «وين الديوانية؟». The place, its Bahraini address (مجمع / طريق),
 * a maps link, native share (gated via `can.share()` with a clipboard fallback),
 * and a WhatsApp hand-off.
 *
 * Reads the real `diwaniya` config row — it used to be a hardcoded Riffa pin left
 * over from P4, so every member saw the same placeholder regardless of where the
 * majlis actually is.
 *
 * The address is read from STORED columns, never geocoded here. It was inferred
 * once from the coordinates when القايد saved them (see
 * features/admin/components/LocationSection), which is what lets this sheet answer
 * with no network — the state a member is most likely to be in when they open it,
 * standing outside looking for the place.
 *
 * `navigator.share` and `navigator.clipboard` are both reached only through
 * capability gates.
 *
 * Owns its own <Suspense> + <ErrorBoundary>, per the house rule: this is now a
 * resource-reading surface, and without them a failed config read (an expired
 * token, say) would propagate to the ROUTE's boundary and replace the whole page
 * with «صار شي غلط» — for a sheet the member can just close.
 */
import { Check, Copy, Map as MapIcon, MessageCircle, Share2 } from 'lucide-solid';
import type { Component } from 'solid-js';
import { ErrorBoundary, Show, Suspense, createMemo, createResource, createSignal } from 'solid-js';
import { Button, EmptyState, IconTile, ListRow, Sheet, SkeletonCard } from '~/components/ui';
import { fetchDiwaniya } from '~/features/fund/queries';
import { can } from '~/lib/capabilities';
import { formatBahrainAddress } from '~/lib/geo/reverseGeocode';
import { locationSheet } from './locationSheet.store';

export const LocationSheet: Component = () => {
  return (
    <Sheet
      open={locationSheet.isOpen()}
      onOpenChange={locationSheet.setOpen}
      title="وين الديوانية؟"
    >
      <ErrorBoundary fallback={(_err, reset) => <LocationRetry reset={reset} />}>
        <Suspense fallback={<SkeletonCard lines={3} />}>
          <LocationBody />
        </Suspense>
      </ErrorBoundary>
    </Sheet>
  );
};

/** Retry surface for a failed config read — stays inside the sheet. */
const LocationRetry: Component<{ reset: () => void }> = (props) => (
  <EmptyState
    icon={MapIcon}
    title="ما قدرنا نجيب الموقع"
    description="جرّب مرة ثانية."
    action={
      <Button variant="secondary" onClick={() => props.reset()}>
        إعادة المحاولة
      </Button>
    }
  />
);

const LocationBody: Component = () => {
  const [copied, setCopied] = createSignal(false);

  // Fetched only once the sheet has been opened, so the config read never sits in
  // the way of first paint. `diwaniya` is member-readable by RLS.
  const [config] = createResource(
    () => (locationSheet.isOpen() ? 'open' : null),
    () => fetchDiwaniya(),
  );

  const name = (): string => config()?.location_name?.trim() || 'الديوانية';

  /** «مجمع ٩١٣ · طريق ١٣١٥» — null when the address was never filled in. */
  const addressLine = createMemo(() => {
    const cfg = config();
    if (!cfg) return null;
    return formatBahrainAddress({ block: cfg.location_block, road: cfg.location_road });
  });

  /** The area, plus any free-text building detail القايد added. */
  const areaLine = createMemo(() => {
    const cfg = config();
    if (!cfg) return null;
    const parts = [cfg.location_area?.trim(), cfg.location_address?.trim()].filter(
      (part): part is string => Boolean(part),
    );
    return parts.length > 0 ? parts.join(' · ') : null;
  });

  /**
   * The subtitle falls back through what we actually have: the Bahraini address,
   * else the area/building line, else an honest prompt rather than a fake address.
   */
  const subtitle = createMemo(() => addressLine() ?? areaLine() ?? 'الموقع ما انحدّد بعد');

  /**
   * A geo: URI would be more correct but opens nothing on desktop and is
   * inconsistent on iOS, so this stays a maps.google.com query — every platform
   * resolves it, including into the native app when installed.
   */
  const mapsUrl = createMemo<string | null>(() => {
    const cfg = config();
    if (!cfg || cfg.location_lat === null || cfg.location_lng === null) return null;
    return `https://maps.google.com/?q=${cfg.location_lat},${cfg.location_lng}`;
  });

  /** What gets shared: the address for a human, the link for their maps app. */
  const shareText = createMemo(() => {
    const lines = ['موقع الديوانية 📍'];
    const address = addressLine();
    const area = areaLine();
    if (address) lines.push(address);
    if (area) lines.push(area);
    const url = mapsUrl();
    if (url) lines.push(url);
    return lines.join('\n');
  });

  const onCopy = (): void => {
    if (typeof navigator !== 'undefined' && 'clipboard' in navigator) {
      void navigator.clipboard.writeText(shareText()).then(() => {
        setCopied(true);
        window.setTimeout(() => setCopied(false), 1800);
      });
    }
  };

  const onShare = (): void => {
    if (can.share()) {
      const url = mapsUrl();
      void navigator.share({
        title: name(),
        text: shareText(),
        ...(url ? { url } : {}),
      });
    } else {
      onCopy();
    }
  };

  const whatsappHref = (): string => `https://wa.me/?text=${encodeURIComponent(shareText())}`;

  return (
    <div class="flex flex-col gap-[14px]">
      <ListRow
        leading={<IconTile icon={MapIcon} />}
        title={name()}
        subtitle={
          <span class="flex flex-col gap-0.5">
            <span class="num">{subtitle()}</span>
            {/* Only when the address line is what's above it, so the area isn't
                  printed twice. */}
            <Show when={addressLine() ? areaLine() : null}>
              {(area) => <span class="text-ink-soft text-[11px]">{area()}</span>}
            </Show>
          </span>
        }
      />

      {/* No coordinates → no map link. Nothing to open, so don't offer it. */}
      <Show
        when={mapsUrl()}
        fallback={
          <p class="text-ink-mute px-1 text-[11px]">
            القايد ما حدّد الموقع بعد — قوله يضيفه من لوحة القايد.
          </p>
        }
      >
        {(url) => (
          <a
            href={url()}
            target="_blank"
            rel="noreferrer"
            class="block"
            aria-label="افتح الموقع بالخريطة"
          >
            <Button variant="primary" fullWidth leadingIcon={MapIcon}>
              افتح بالخريطة
            </Button>
          </a>
        )}
      </Show>

      <Show when={mapsUrl()}>
        <div class="flex flex-col gap-[9px]">
          <ListRow
            leading={<IconTile icon={copied() ? Check : can.share() ? Share2 : Copy} />}
            title={copied() ? 'تم النسخ ✓' : can.share() ? 'شارك الموقع' : 'انسخ الرابط'}
            subtitle="ودّه للجماعة"
            onClick={onShare}
          />
          <a href={whatsappHref()} target="_blank" rel="noreferrer" class="block">
            <ListRow
              leading={<IconTile icon={MessageCircle} bg="#25d366" color="#ffffff" />}
              title="واتساب"
              subtitle="شاركه بالقروب"
            />
          </a>
        </div>

        <Show when={!can.share()}>
          <p class="text-ink-mute px-1 text-[11px]">
            لو ما اشتغلت المشاركة، الرابط ينحفظ بالحافظة 👍
          </p>
        </Show>
      </Show>
    </div>
  );
};
