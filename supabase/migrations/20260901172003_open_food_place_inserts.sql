-- دليل المطاعم stops being القايد's alone — anyone may add a place.
--
-- The directory was built admin-curated: `food_places_insert_admin` gated INSERT
-- behind `public.is_admin()`, same as UPDATE and DELETE. In practice that is the
-- wrong shape for the one table where every member knows something القايد
-- doesn't. Whoever just ordered from a place has its number in their hand; the
-- old rule made them send it to القايد and wait for someone else to type it in.
--
-- So INSERT opens to any authenticated member. UPDATE and DELETE deliberately
-- do NOT: the directory is shared, and `food_places` has no `created_by` column,
-- so there is no ownership to scope an edit to — an open UPDATE would be "any
-- member may rewrite any entry", with nothing recording who did. Curation stays
-- القايد's; contribution doesn't. A member who mistypes a number asks القايد to
-- fix it, which is the same conversation they used to have to add it at all.
--
-- Adding `created_by` (and with it self-service edit, the way public.spending
-- works) is the natural next step if that ask becomes common. It is a schema
-- change with a backfill question attached — what owns the rows that already
-- exist? — and it is not this one.
--
-- Note there is nothing to grant: the table-level `grant insert ... to
-- authenticated` has been there since `votes_events_food` (the grant makes the
-- op reachable; RLS decides who). This migration moves exactly one policy.

drop policy "food_places_insert_admin" on public.food_places;

create policy "food_places_insert_member"
  on public.food_places for insert
  to authenticated
  with check (true);

comment on table public.food_places is 'Shared food directory (مطاعم). Member-readable and member-written: any member may add a place. Editing and removing stay admin-only (القايد curates) — there is no created_by column, so there is no per-row ownership to scope them to.';
