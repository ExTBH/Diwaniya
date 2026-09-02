-- The diwaniya's address, the way Bahrain actually writes one (مجمع / طريق).
--
-- public.diwaniya has carried location_lat / location_lng since the first
-- migration, but nothing has ever read them: the location sheet shipped with a
-- hardcoded Riffa pin as a P4 placeholder, and there has never been a way for
-- القايد to set the real thing. This migration adds the columns an address needs;
-- the client fills them by reverse-geocoding the coordinates once, at save time.
--
-- WHY THESE COLUMNS EXIST AT ALL, rather than geocoding at render time:
--
--   * This is an offline-capable PWA. «وين الديوانية؟» has to answer while the
--     member is standing outside with no signal, which is exactly when they need
--     it. A render-time lookup makes the one screen that matters offline the one
--     screen that needs the network.
--   * The geocoder is a third-party service with a rate limit (see
--     src/lib/geo/reverseGeocode.ts). Ten members opening a sheet is ten lookups
--     of an answer that has not changed since the diwaniya was built.
--   * A derived value that is expensive and never changes is a value you store.
--     The coordinates are the input of record; these are a cache of what they mean.
--
-- Because they are a cache and not a source of truth, they are PLAIN TEXT and
-- CLIENT-WRITABLE: القايد may correct anything the geocoder got wrong (OSM's road
-- coverage in Bahrain is good but not total — one in seven of the points sampled
-- while designing this came back with a block and no road). A wrong «مجمع» that
-- nobody can fix would be worse than no «مجمع» at all.
--
-- ON «مجمع» = THE POSTCODE. Bahrain's postal codes ARE its block numbers — an
-- address reads «مبنى ١٢٣، طريق ٤٥٦، مجمع ٧٨٩», and that 789 is what a postal
-- lookup returns. Verified against seven Bahraini coordinates during design (Riffa
-- 913/923/902/973, Manama 321/306, Umm Al Hassam 335 — all real blocks for their
-- areas). The client therefore reads `postcode` as the block, which is why
-- location_block is text and not an int: it is an identifier, not a quantity, and
-- Arabic-Indic rendering happens in the UI.

alter table public.diwaniya
  add column location_block text,
  add column location_road text,
  add column location_area text;

comment on column public.diwaniya.location_block is 'Bahraini block number (المجمع), e.g. ''913''. TEXT because it is an identifier, not a quantity — never do arithmetic on it. Derived from the coordinates by the client at save time (Bahrain''s postal code IS the block number) and correctable by hand.';
comment on column public.diwaniya.location_road is 'Road number (الطريق), e.g. ''1315''. Derived like location_block; NULL when the geocoder has no road for the point, which happens.';
comment on column public.diwaniya.location_area is 'Town/area (المنطقة), e.g. ''الرفاع''. The human-readable half of the address, and the part a member actually navigates by.';

-- location_address NARROWS in meaning rather than changing type. It was a free-text
-- "full address" line that nothing ever read (the location sheet was a hardcoded
-- placeholder), and it now holds only what a geocoder CANNOT know: the building
-- number, the family name on the door, "the one behind the mosque". Anything
-- already in it stays put and shows up pre-filled in القايد's form, where it can be
-- trimmed — a visible leftover, not a silent one.
comment on column public.diwaniya.location_address is 'Free-text detail a geocoder cannot supply — building number, landmark, "behind the mosque". NARROWED from its original "full address" meaning now that block/road/area are their own columns; pre-existing values survive and are editable by القايد.';

comment on column public.diwaniya.location_lat is 'Latitude of the diwaniya. The INPUT OF RECORD for the address: location_block/road/area are derived from this pair and are a cache of what it means.';
comment on column public.diwaniya.location_lng is 'Longitude of the diwaniya. See location_lat.';

-- NO GRANT CHANGE IS NEEDED, and that is worth stating rather than leaving the
-- reader to check. public.diwaniya carries a TABLE-WIDE `grant insert, update,
-- delete` (20260620142024) — the config row is admin-only by RLS
-- (diwaniya_update_admin), so it never needed the column-scoped grants that tables
-- with member-writable columns use. New columns are therefore already writable by
-- القايد and by nobody else. Adding a column-scoped `grant update (...)` here would
-- not narrow that table-level privilege — it would just sit alongside it, implying
-- a boundary that isn't real.
