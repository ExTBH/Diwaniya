/**
 * LocationSection — القايد setting where the diwaniya actually is (موقع الديوانية).
 *
 * The coordinates are the input of record; the Bahraini address (مجمع / طريق /
 * منطقة) is INFERRED from them by one reverse-geocode lookup and saved alongside,
 * so every member's «وين الديوانية؟» sheet renders offline from stored columns
 * instead of calling a third party on open. See lib/geo/reverseGeocode.
 *
 * Two ways in: «استخدم موقعي الحالي» (the common case — القايد is standing in the
 * majlis) or typing the pair, which stays available because geolocation can be
 * refused, switched off, or unavailable over the plain-http dev server.
 *
 * The inference is a SUGGESTION, always overridable. OSM's Bahrain road coverage is
 * good but not total — one of the seven points sampled while building this returned
 * a block and no road — so the three fields are shown filled-in and editable rather
 * than applied invisibly. A wrong «مجمع» nobody can correct would be worse than
 * none, and «مبنى» is not in OSM at all, so it stays a free-text line.
 */
import { Check, MapPin, Navigation, RefreshCw } from 'lucide-solid';
import { type Component, Show, createMemo, createSignal } from 'solid-js';
import { Button, Card } from '~/components/ui';
import { updateDiwaniya } from '~/features/fund/queries';
import type { Diwaniya, DiwaniyaUpdate } from '~/features/fund/schema';
import { can, getCurrentCoords } from '~/lib/capabilities';
import {
  GEOCODER_ATTRIBUTION,
  formatBahrainAddress,
  reverseGeocode,
} from '~/lib/geo/reverseGeocode';
import { toast } from '~/lib/toast';
import { AdminField } from './AdminField';

export interface LocationSectionProps {
  config: Diwaniya;
  onSaved: () => void | Promise<unknown>;
}

/** Trimmed string or null when blank — matches the nullable DB columns. */
function orNull(value: string): string | null {
  const trimmed = value.trim();
  return trimmed === '' ? null : trimmed;
}

/** A finite number, or null. Rejects '' and 'abc' without turning them into 0. */
function orNullNumber(value: string): number | null {
  const trimmed = value.trim();
  if (trimmed === '') return null;
  const parsed = Number(trimmed);
  return Number.isFinite(parsed) ? parsed : null;
}

export const LocationSection: Component<LocationSectionProps> = (props) => {
  const [name, setName] = createSignal(props.config.location_name ?? '');
  const [lat, setLat] = createSignal(
    props.config.location_lat === null ? '' : String(props.config.location_lat),
  );
  const [lng, setLng] = createSignal(
    props.config.location_lng === null ? '' : String(props.config.location_lng),
  );
  const [block, setBlock] = createSignal(props.config.location_block ?? '');
  const [road, setRoad] = createSignal(props.config.location_road ?? '');
  const [area, setArea] = createSignal(props.config.location_area ?? '');
  const [building, setBuilding] = createSignal(props.config.location_address ?? '');

  const [busy, setBusy] = createSignal(false);
  const [locating, setLocating] = createSignal(false);
  const [inferring, setInferring] = createSignal(false);

  const coords = createMemo(() => {
    const parsedLat = orNullNumber(lat());
    const parsedLng = orNullNumber(lng());
    return parsedLat !== null && parsedLng !== null ? { lat: parsedLat, lng: parsedLng } : null;
  });

  /** The address as it currently stands in the form — what members will read. */
  const preview = createMemo(() =>
    formatBahrainAddress({ block: orNull(block()), road: orNull(road()) }),
  );

  /** Fill lat/lng from the device, then infer the address from them. */
  async function useMyLocation(): Promise<void> {
    setLocating(true);
    try {
      const found = await getCurrentCoords();
      if (!found) {
        // Refusing is an ordinary answer — say what to do instead of erroring out.
        toast.error('ما قدرنا نجيب موقعك — دخّل الإحداثيات بنفسك.');
        return;
      }
      // Six decimals is ~11cm; more is noise and makes the field unreadable.
      setLat(found.lat.toFixed(6));
      setLng(found.lng.toFixed(6));
      await infer(found.lat, found.lng);
    } finally {
      setLocating(false);
    }
  }

  /** One geocoder lookup → fill the three address fields, keeping what it can't. */
  async function infer(atLat: number, atLng: number): Promise<void> {
    setInferring(true);
    try {
      const inferred = await reverseGeocode(atLat, atLng);
      if (!inferred) {
        toast.error('ما قدرنا نستنتج العنوان — عبّيه بنفسك.');
        return;
      }
      // Only overwrite what came back: a field the geocoder had nothing for keeps
      // whatever القايد already typed, instead of being blanked by a partial answer.
      if (inferred.block) setBlock(inferred.block);
      if (inferred.road) setRoad(inferred.road);
      if (inferred.area) setArea(inferred.area);

      toast.success(
        'استنتجنا العنوان',
        inferred.road ? undefined : 'ما لقينا رقم الطريق — ضيفه بنفسك.',
      );
    } finally {
      setInferring(false);
    }
  }

  async function onSubmit(e: Event): Promise<void> {
    e.preventDefault();

    const nextName = orNull(name());
    const nextLat = orNullNumber(lat());
    const nextLng = orNullNumber(lng());
    const nextBlock = orNull(block());
    const nextRoad = orNull(road());
    const nextArea = orNull(area());
    const nextBuilding = orNull(building());

    // A half-entered pair would put a pin in the Gulf of Guinea (0,0) or refuse to
    // render at all, so require both or neither.
    if ((nextLat === null) !== (nextLng === null)) {
      toast.error('نبي الإحداثيتين مع بعض — خط العرض وخط الطول.');
      return;
    }
    if (lat().trim() !== '' && nextLat === null) {
      toast.error('الإحداثيات لازم تكون أرقام.');
      return;
    }

    const next: DiwaniyaUpdate = {};
    if (nextName !== props.config.location_name) next.location_name = nextName;
    if (nextLat !== props.config.location_lat) next.location_lat = nextLat;
    if (nextLng !== props.config.location_lng) next.location_lng = nextLng;
    if (nextBlock !== props.config.location_block) next.location_block = nextBlock;
    if (nextRoad !== props.config.location_road) next.location_road = nextRoad;
    if (nextArea !== props.config.location_area) next.location_area = nextArea;
    if (nextBuilding !== props.config.location_address) next.location_address = nextBuilding;

    if (Object.keys(next).length === 0) {
      toast.success('حفظنا موقع الديوانية');
      return;
    }

    setBusy(true);
    try {
      await updateDiwaniya(next);
      await props.onSaved();
      toast.success('حفظنا موقع الديوانية');
    } catch {
      toast.error('ما قدرنا نحفظ الموقع. جرّب مرة ثانية.');
    } finally {
      setBusy(false);
    }
  }

  const anyBusy = (): boolean => busy() || locating() || inferring();

  return (
    <Card>
      <form class="flex flex-col gap-4" onSubmit={(e) => void onSubmit(e)}>
        <header class="flex flex-col gap-1">
          <h2 class="text-ink font-heading text-[18px] font-bold">موقع الديوانية</h2>
          <p class="text-ink-soft text-[11px]">
            حدّد الإحداثيات وإحنا نستنتج المجمع والطريق — يطلعون للجماعة بـ«وين الديوانية؟».
          </p>
        </header>

        <AdminField
          label="اسم المكان"
          value={name()}
          onInput={setName}
          placeholder="مثال: ديوانية أبو محمد"
          disabled={anyBusy()}
        />

        {/* Coordinates — the input of record. */}
        <div class="flex gap-2">
          <div class="flex-1">
            <AdminField
              label="خط العرض"
              value={lat()}
              onInput={setLat}
              inputmode="decimal"
              placeholder="26.130000"
              ltr
              disabled={anyBusy()}
            />
          </div>
          <div class="flex-1">
            <AdminField
              label="خط الطول"
              value={lng()}
              onInput={setLng}
              inputmode="decimal"
              placeholder="50.555000"
              ltr
              disabled={anyBusy()}
            />
          </div>
        </div>

        <div class="flex gap-2">
          {/* Offered only when the API exists; manual entry above always works. */}
          <Show when={can.geolocation()}>
            <Button
              type="button"
              variant="secondary"
              class="flex-1"
              leadingIcon={Navigation}
              disabled={anyBusy()}
              onClick={() => void useMyLocation()}
            >
              {locating() ? 'ندوّر عليك…' : 'استخدم موقعي الحالي'}
            </Button>
          </Show>
          <Button
            type="button"
            variant="secondary"
            class="flex-1"
            leadingIcon={RefreshCw}
            disabled={anyBusy() || coords() === null}
            onClick={() => {
              const at = coords();
              if (at) void infer(at.lat, at.lng);
            }}
          >
            {inferring() ? 'نستنتج…' : 'استنتج العنوان'}
          </Button>
        </div>

        {/* What members will read, exactly as they'll read it. */}
        <Show when={preview()}>
          {(line) => (
            <div class="rounded-card border-line bg-chip/40 flex flex-col gap-1 border p-[12px_14px]">
              <span class="text-ink-soft text-[11px] font-bold">بيطلع للجماعة كذا</span>
              <span class="text-ink num text-[14px] font-bold">{line()}</span>
              <Show when={orNull(area())}>
                {(a) => <span class="text-ink-soft text-[12px] font-medium">{a()}</span>}
              </Show>
            </div>
          )}
        </Show>

        {/* The inferred fields, editable — the geocoder suggests, القايد decides. */}
        <AdminField
          label="المجمع"
          hint="رقم المجمع — نستنتجه من الإحداثيات، وتقدر تعدّله."
          value={block()}
          onInput={setBlock}
          inputmode="numeric"
          placeholder="٩١٣"
          ltr
          disabled={anyBusy()}
        />
        <AdminField
          label="الطريق"
          value={road()}
          onInput={setRoad}
          inputmode="numeric"
          placeholder="١٣١٥"
          ltr
          disabled={anyBusy()}
        />
        <AdminField
          label="المنطقة"
          value={area()}
          onInput={setArea}
          placeholder="مثال: الرفاع"
          disabled={anyBusy()}
        />
        <AdminField
          label="المبنى / تفاصيل زيادة"
          hint="اختياري — الخرايط ما تعرف رقم المبنى، فاكتبه بنفسك."
          value={building()}
          onInput={setBuilding}
          placeholder="مثال: مبنى ١٢، بيت القرمزي"
          disabled={anyBusy()}
        />

        <Button
          type="submit"
          variant="primary"
          fullWidth
          leadingIcon={busy() ? undefined : Check}
          disabled={anyBusy()}
        >
          {busy() ? 'نحفظ…' : 'احفظ الموقع'}
        </Button>

        <p class="text-ink-mute flex items-center gap-1.5 px-1 text-[10.5px]">
          <MapPin size="1em" aria-hidden="true" />
          {GEOCODER_ATTRIBUTION}
        </p>
      </form>
    </Card>
  );
};
