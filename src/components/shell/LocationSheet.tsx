/**
 * LocationSheet — bottom sheet for sharing the Diwaniya's location. Shows the place,
 * a "open in maps" link, a native-share action (gated via `can.share()` with a
 * copy-link fallback), and a WhatsApp share. Placeholder location for P4.
 *
 * `navigator.share` is reached only through the `can.share()` capability gate; the
 * fallback copies the link to the clipboard (also feature-detected).
 */
import { Map as MapIcon, Share2, MessageCircle, Copy, Check } from 'lucide-solid';
import type { Component } from 'solid-js';
import { createSignal, Show } from 'solid-js';
import { Button, IconTile, ListRow, Sheet } from '~/components/ui';
import { can } from '~/lib/capabilities';
import { locationSheet } from './locationSheet.store';

// Placeholder location for P4 — real value comes from settings later.
const PLACE = {
  name: 'الديوانية',
  area: 'الرفاع · البحرين',
  mapsUrl: 'https://maps.google.com/?q=26.1300,50.5550',
};

const shareText = `موقع الديوانية 📍\n${PLACE.mapsUrl}`;

export const LocationSheet: Component = () => {
  const [copied, setCopied] = createSignal(false);

  const onShare = (): void => {
    if (can.share()) {
      void navigator.share({ title: PLACE.name, text: 'موقع الديوانية', url: PLACE.mapsUrl });
    } else {
      onCopy();
    }
  };

  const onCopy = (): void => {
    if (typeof navigator !== 'undefined' && 'clipboard' in navigator) {
      void navigator.clipboard.writeText(PLACE.mapsUrl).then(() => {
        setCopied(true);
        window.setTimeout(() => setCopied(false), 1800);
      });
    }
  };

  const whatsappHref = (): string => `https://wa.me/?text=${encodeURIComponent(shareText)}`;

  return (
    <Sheet
      open={locationSheet.isOpen()}
      onOpenChange={locationSheet.setOpen}
      title="وين الديوانية؟"
    >
      <div class="flex flex-col gap-[14px]">
        <ListRow leading={<IconTile icon={MapIcon} />} title={PLACE.name} subtitle={PLACE.area} />

        <a
          href={PLACE.mapsUrl}
          target="_blank"
          rel="noreferrer"
          class="block"
          aria-label="افتح الموقع بالخريطة"
        >
          <Button variant="primary" fullWidth leadingIcon={MapIcon}>
            افتح بالخريطة
          </Button>
        </a>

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
      </div>
    </Sheet>
  );
};
