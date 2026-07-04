-- Let القايد (admin) edit another member's profile details.
--
-- Until now `profiles` only had `profiles_update_own` (a member edits their own
-- row). The admin needs to fix/fill a member's display_name / phone / avatar from
-- that member's profile page. We add an admin UPDATE policy; the column-level
-- GRANT from the profiles migration (update on display_name, phone, avatar_url)
-- still bounds WHICH columns are writable — so this does NOT let an admin flip
-- is_employed via PostgREST (that stays the audited set_member_employed() RPC).
--
-- is_employed remains non-grantable here by design; admin/JWT model unchanged.

create policy "profiles_update_admin"
  on public.profiles for update
  to authenticated
  using (public.is_admin())
  with check (public.is_admin());
