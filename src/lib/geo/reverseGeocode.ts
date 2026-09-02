import { z } from 'zod';
import { toArabicDigits } from '~/lib/format';

/**
 * Turn coordinates into a Bahraini address (مجمع / طريق / منطقة).
 *
 * ## Why the block is the postcode
 *
 * Bahrain writes an address as «مبنى ١٢٣، طريق ٤٥٦، مجمع ٧٨٩», and that block
 * number IS the country's postal code — Bahrain never adopted a separate postcode
 * series. So a geocoder that reports no "block" field still reports the block: it
 * calls it `postcode`. That is not a guess; it was verified against seven Bahraini
 * points while designing this, whose postcodes came back 913 / 923 / 902 / 973
 * (Riffa), 321 / 306 (Manama) and 335 (Umm Al Hassam) — each the real block for its
 * area. Reading `postcode` as المجمع is the whole trick that makes this feature
 * possible without a paid provider or a licensed national dataset.
 *
 * ## Nominatim, and its terms
 *
 * OpenStreetMap's Nominatim is used because it needs no API key (a key would have
 * to ship in a static client bundle, where it is not a secret) and its Bahrain road
 * data is good. Its usage policy is a real constraint, not a footnote: at most one
 * request per second, no bulk work, and results should be cached rather than
 * re-fetched. This app honours that by design rather than by throttling — a lookup
 * happens ONCE, when القايد saves the location, and the answer is persisted to
 * `diwaniya.location_block/road/area`. Members never call this; they read the
 * stored columns, which is also what keeps «وين الديوانية؟» working offline.
 *
 * Attribution for the data lives in the UI next to the inferred address.
 *
 * ## What it promises
 *
 * Very little, deliberately. Every field is optional, because the data genuinely is:
 * of the seven points sampled, one returned a block and NO road. Callers must treat
 * a missing road as normal and let القايد type it. On any failure — offline, a 500,
 * a rate-limit, a shape that doesn't parse, the request taking too long — this
 * returns `null` rather than throwing, because the coordinates are the thing that
 * matters and a failed lookup must never block saving them.
 */

/** Where a lookup came from — the UI attributes OSM and says when it guessed. */
export const GEOCODER_ATTRIBUTION = 'بيانات المواقع من OpenStreetMap';

/** The address fields we can infer. Every one is optional; see the docstring. */
export interface InferredAddress {
  /** المجمع — Bahrain's block number, read from the postcode. */
  block: string | null;
  /** الطريق — the road number, digits only where we can isolate them. */
  road: string | null;
  /** المنطقة — town/area, e.g. «الرفاع». */
  area: string | null;
}

/**
 * The slice of Nominatim's `jsonv2` response we rely on. Parsed rather than trusted:
 * this is a third-party payload crossing into app state, which is the same rule
 * every Supabase read follows. Unknown keys are ignored, and each field is
 * independently optional so one missing value never fails the whole parse.
 */
const nominatimAddressSchema = z
  .object({
    road: z.string().optional(),
    /** Bahrain's block number. See the module docstring. */
    postcode: z.string().optional(),
    /** Area, in rough order of how specific it is. */
    suburb: z.string().optional(),
    neighbourhood: z.string().optional(),
    village: z.string().optional(),
    town: z.string().optional(),
    city: z.string().optional(),
  })
  .loose();

const nominatimResponseSchema = z.object({
  address: nominatimAddressSchema.optional(),
});

/**
 * Pull the number out of a road name. Nominatim returns «طريق 1315» (and in English
 * «Road 1315»), but the app renders «طريق ١٣١٥» from its own label plus the number,
 * so carrying the word through would produce «طريق طريق ١٣١٥». A road with a real
 * name and no number (rare in Bahrain's numbered grid, common on a highway) keeps
 * its name as-is, since dropping it would lose the only useful thing about it.
 */
function roadNumber(road: string | undefined): string | null {
  if (!road) return null;
  const digits = road.match(/\d+/);
  return digits ? digits[0] : road.trim() || null;
}

/** The most specific area label available, since Nominatim's fields vary by point. */
function areaName(address: z.infer<typeof nominatimAddressSchema>): string | null {
  return (
    address.suburb ??
    address.neighbourhood ??
    address.village ??
    address.town ??
    address.city ??
    null
  );
}

/** A block must look like a block: Bahrain's are 3–4 digits, nothing else. */
function blockNumber(postcode: string | undefined): string | null {
  if (!postcode) return null;
  const digits = postcode.match(/\d{3,4}/);
  return digits ? digits[0] : null;
}

/** How long to wait before giving up. A save must not hang on a third party. */
const TIMEOUT_MS = 8000;

/**
 * Look up `lat`/`lng`. Returns the inferred address, or `null` when the lookup
 * failed or produced nothing usable — never throws.
 *
 * `zoom=18` is building/road level: coarser and the road is missing, finer and it
 * starts returning individual shops (whose own name is not an address).
 */
export async function reverseGeocode(lat: number, lng: number): Promise<InferredAddress | null> {
  const url = new URL('https://nominatim.openstreetmap.org/reverse');
  url.searchParams.set('format', 'jsonv2');
  url.searchParams.set('lat', String(lat));
  url.searchParams.set('lon', String(lng));
  url.searchParams.set('zoom', '18');
  url.searchParams.set('addressdetails', '1');
  // Arabic names where OSM has them, so «الرفاع» doesn't come back as "Ar Rifa'".
  url.searchParams.set('accept-language', 'ar');

  // AbortSignal.timeout is iOS 16 / Chrome 103+, inside the browserslist target,
  // but a manual controller keeps this working if that ever loosens — and reads
  // the same in both cases.
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);

  try {
    const res = await fetch(url, {
      signal: controller.signal,
      headers: { Accept: 'application/json' },
    });
    if (!res.ok) return null;

    const parsed = nominatimResponseSchema.safeParse(await res.json());
    if (!parsed.success || !parsed.data.address) return null;

    const address = parsed.data.address;
    const inferred: InferredAddress = {
      block: blockNumber(address.postcode),
      road: roadNumber(address.road),
      area: areaName(address),
    };

    // Nothing usable is the same as a failed lookup, as far as the caller cares.
    if (!inferred.block && !inferred.road && !inferred.area) return null;
    return inferred;
  } catch {
    // Offline, aborted, CORS, malformed JSON — all the same answer. The caller
    // saves the coordinates regardless and lets القايد fill the rest by hand.
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * The one-line Bahraini address for display: «مجمع ٩١٣ · طريق ١٣١٥».
 *
 * Digits go through toArabicDigits because block and road are stored as ASCII (they
 * arrive that way from the geocoder and are typed that way on a keyboard), and no
 * screen in this app renders a raw Western numeral. Parts that are missing are
 * simply left out, so a block with no road reads «مجمع ٩١٣» rather than «مجمع ٩١٣ ·».
 * Returns null when there is nothing to show at all.
 */
export function formatBahrainAddress(parts: {
  block?: string | null;
  road?: string | null;
}): string | null {
  const segments: string[] = [];
  if (parts.block) segments.push(`مجمع ${toArabicDigits(parts.block)}`);
  if (parts.road) segments.push(`طريق ${toArabicDigits(parts.road)}`);
  return segments.length > 0 ? segments.join(' · ') : null;
}
