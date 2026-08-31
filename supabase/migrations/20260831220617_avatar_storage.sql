-- Member profile photos: from "paste a URL" to a real upload.
--
-- Until now a member's photo was whatever URL they typed into avatar_url — an
-- external link we neither host nor control. This migration adds the storage
-- side so a photo can be picked from the phone and uploaded, while leaving
-- every existing row working untouched (no data migration).
--
-- The bucket: `avatars`, PRIVATE.
--   * public = false → objects are not readable by URL alone; the client mints a
--     long-lived SIGNED url at upload time and stores it in profiles.avatar_url.
--   * file_size_limit = 2MiB → this is the REAL enforcement of the per-photo
--     cap. Any client-side size check is UX politeness; the bucket is the
--     boundary, because all DB/storage calls in this app are client-side.
--   * allowed_mime_types = jpeg/png/webp → same reasoning: server-side, not
--     a file-picker `accept` attribute.
-- The bucket is declared in BOTH supabase/config.toml AND here, idempotently.
-- CI deploys `db push` → `config push`; creating it in both places means the
-- bucket exists whichever runs first, and a re-run only updates the limits.
--
-- Object key layout: `<auth-uid>/<random>.<ext>`.
--   The FIRST path segment is the owner's uid. That is not a convention for
--   readability — it is the thing RLS keys on. Everything a member may write
--   lives under their own uid folder and nowhere else.
--
-- RLS on storage.objects (Supabase already owns the table and has RLS enabled;
-- we only add policies, deny-by-default otherwise):
--   * SELECT  → any authenticated member may read ANY object in `avatars`.
--     Members are meant to see each other's photos, and — importantly —
--     createSignedUrl() is authorized as a SELECT, so without this nobody could
--     even mint a link to their own photo.
--   * INSERT/UPDATE/DELETE → only inside the caller's own uid folder. UPDATE
--     carries both USING and WITH CHECK so a member cannot move an object out of
--     their folder; upsert needs INSERT + SELECT + UPDATE together, which is why
--     all three exist.
--   * anon gets nothing at all — every policy is scoped `to authenticated`.
-- `(select auth.uid())` is wrapped in a subselect on purpose: it makes the call
-- an InitPlan evaluated once per statement rather than once per row, matching
-- every other policy in this repo.
--
-- public.profiles changes:
--   * NEW avatar_path — the storage object key. Kept so the PREVIOUS object can
--     be deleted when a member re-uploads; without it, storage grows forever and
--     the 2MiB-per-member cap becomes 2MiB-per-upload. NULL means "no uploaded
--     object" — i.e. a legacy external avatar_url, or no photo.
--   * avatar_url keeps its name and type but WIDENS in meaning: it now holds
--     either a legacy external URL or the signed download URL minted at upload.
--   * The column-level UPDATE grant gains avatar_path. That single grant bounds
--     both profiles_update_own and profiles_update_admin, so this is also what
--     lets القايد change another member's photo. is_employed / is_admin /
--     has_entered stay deliberately absent — server-managed as before.

------------------------------------------------------------------------------
-- 1. The avatars bucket (idempotent; mirrors [storage.buckets.avatars] in
--    config.toml so local and prod agree regardless of deploy ordering).
------------------------------------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'avatars',
  'avatars',
  false,
  2097152, -- 2 MiB, in bytes
  array['image/jpeg', 'image/png', 'image/webp']
)
on conflict (id) do update
set
  public = excluded.public,
  file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

------------------------------------------------------------------------------
-- 2. RLS policies on storage.objects, scoped to the avatars bucket only.
--    (storage.objects already has RLS enabled and is owned by supabase_storage_admin
--    — we add policies, we do not touch the table.)
------------------------------------------------------------------------------

-- Every member can read every avatar. Also what authorizes createSignedUrl().
create policy "avatars_select_members"
  on storage.objects for select
  to authenticated
  using (bucket_id = 'avatars');

-- A member may upload only into their own <uid>/ folder.
create policy "avatars_insert_own_folder"
  on storage.objects for insert
  to authenticated
  with check (
    bucket_id = 'avatars'
    and (storage.foldername(name))[1] = (select auth.uid())::text
  );

-- ...and may replace only objects already in their own folder, and only with a
-- key that stays there (WITH CHECK blocks moving an object into someone else's).
create policy "avatars_update_own_folder"
  on storage.objects for update
  to authenticated
  using (
    bucket_id = 'avatars'
    and (storage.foldername(name))[1] = (select auth.uid())::text
  )
  with check (
    bucket_id = 'avatars'
    and (storage.foldername(name))[1] = (select auth.uid())::text
  );

-- ...and may delete only their own — this is the re-upload cleanup path.
create policy "avatars_delete_own_folder"
  on storage.objects for delete
  to authenticated
  using (
    bucket_id = 'avatars'
    and (storage.foldername(name))[1] = (select auth.uid())::text
  );

------------------------------------------------------------------------------
-- 3. profiles.avatar_path + the widened avatar_url contract.
------------------------------------------------------------------------------
alter table public.profiles
  add column avatar_path text;

comment on column public.profiles.avatar_path is
  'Storage object key in the private `avatars` bucket (`<auth-uid>/<random>.<ext>`). Kept so the previous object can be deleted on re-upload. NULL when the member has no uploaded photo (no avatar, or a legacy external avatar_url).';

comment on column public.profiles.avatar_url is
  'The member photo to render. Holds EITHER a legacy external URL (typed in before uploads existed, avatar_path is then NULL) OR the long-lived signed download URL minted from the private `avatars` bucket at upload time (avatar_path is then set).';

-- Extend the column-level UPDATE grant. This is the column boundary for BOTH
-- profiles_update_own (a member edits themself) and profiles_update_admin
-- (القايد edits a member) — neither policy enumerates columns.
grant update (display_name, phone, avatar_url, avatar_path) on public.profiles to authenticated;
