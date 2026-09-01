-- القايد sends a notification by hand (تنبيه من القايد).
--
-- The 23-row matrix covers everything the app can DERIVE from a row change. It
-- cannot cover «الديوانية بتتأجل لبكرة» or «لا تنسون مفاتيح المجلس» — the things
-- القايد actually needs to say. This adds the one door for that, and closes the
-- two that were standing open.
--
-- ── THE SECURITY TRADE THIS FINALLY SETTLES ─────────────────────────────────
-- `notify_member()` has been granted to `authenticated` since June. The original
-- migration documented it as a deliberate trusted-group trade-off, and the
-- notifications plan (D1) listed revoking it as the last item once triggers
-- covered the matrix. The matrix is now complete, so the only argument left for
-- keeping it was "القايد might need to send one by hand" — which is exactly what
-- this function is for, except gated on is_admin() instead of on nothing.
--
-- So: `admin_notify()` in, `notify_member()` and `notify_all()` out. A member can
-- no longer forge a notification to anyone, and القايد gains a supported way to
-- do the legitimate version. Neither of the revoked functions has ever had a
-- caller — in the client, the edge functions, or another migration.
--
-- ── WHY NOT JUST KEEP notify_all() ──────────────────────────────────────────
-- It is already admin-gated internally, so it was not a hole. But it can only
-- broadcast to EVERYONE, and the ask was to pick recipients. Two overlapping
-- admin-broadcast doors, one of which cannot do the job, is worse than one that
-- can — so it goes, and admin_notify subsumes it (null targets = everyone).

------------------------------------------------------------------------------
-- 1) public.admin_notify — one manual notification, to some members or all.
------------------------------------------------------------------------------
-- security definer because clients have no general INSERT grant on
-- notifications; the is_admin() check INSIDE is the real gate, and the EXECUTE
-- grant to `authenticated` only makes the function reachable. This mirrors how
-- notify_all() was built (see 20260620154623_notifications_push.sql §3).
--
-- Recipients: null or an empty array means EVERY member. Otherwise the ids are
-- intersected with public.profiles, so a stale id from a client that is holding
-- an old roster is dropped rather than producing a dangling notification — and
-- if that leaves nobody, it raises instead of silently succeeding.
--
-- Type is 'generic' (the existing catch-all, already in the CHECK constraint and
-- already carrying the Bell icon in the client's TYPE_ICON map) and `url` is
-- deliberately NOT settable: an arbitrary admin-typed path would be handed
-- straight to the router's navigate(), and a typo would land the member on a
-- broken route. A manual notification is a message, not a link.
-- Argument ORDER is deliberate: the two optional parameters carry SQL defaults,
-- which is what makes `supabase gen types` emit them as optional TypeScript keys.
-- With `p_member_ids uuid[]` first and no default, the generator types it as a
-- required non-null string[], and "everyone" — the common case — becomes
-- unexpressible without a cast at the call site. Omitting the argument entirely
-- now means everyone, in both languages.
create function public.admin_notify(
  p_title text,
  p_body text default null,
  p_member_ids uuid[] default null
)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_title   text := btrim(coalesce(p_title, ''));
  v_body    text := nullif(btrim(coalesce(p_body, '')), '');
  v_targets uuid[];
begin
  if not public.is_admin() then
    raise exception 'Only القايد may send a manual notification.';
  end if;

  if v_title = '' then
    raise exception 'A notification needs a title.';
  end if;

  -- Caps, so a paste accident cannot write an unrenderable row. The push payload
  -- and the inbox row are the same text, and a push notification is truncated by
  -- the OS long before these limits anyway.
  if length(v_title) > 80 then
    raise exception 'The title is too long (% characters, max 80).', length(v_title);
  end if;

  if v_body is not null and length(v_body) > 300 then
    raise exception 'The message is too long (% characters, max 300).', length(v_body);
  end if;

  if p_member_ids is null or array_length(p_member_ids, 1) is null then
    -- Everyone, القايد included: they chose to send it, and a copy in their own
    -- inbox is the only record that it went out.
    select array_agg(p.id) into v_targets from public.profiles p;
  else
    -- Intersect with the real roster: drop ids the caller no longer has any
    -- business naming (removed members, a stale cached list).
    select array_agg(p.id)
      into v_targets
      from public.profiles p
      where p.id = any (p_member_ids);
  end if;

  if v_targets is null then
    raise exception 'None of the chosen members exist any more — refresh and try again.';
  end if;

  return public.notify_members(
    targets => v_targets,
    p_type  => 'generic',
    p_title => v_title,
    p_body  => v_body
    -- No url, no ref_id, no dedupe: this is a one-off message, and القايد may
    -- legitimately send the same words twice.
  );
end;
$$;

comment on function public.admin_notify(text, text, uuid[]) is 'القايد sends one manual notification (type generic) to the chosen members, or to everyone when p_member_ids is null/empty. Admin-only — raises unless public.is_admin(); the EXECUTE grant only makes it reachable. Ids are intersected with public.profiles so a stale roster cannot target a ghost. No url by design: an admin-typed path would be handed to the router. Returns the number of notifications created.';

revoke execute on function public.admin_notify(text, text, uuid[]) from public;
revoke execute on function public.admin_notify(text, text, uuid[]) from anon;
grant execute on function public.admin_notify(text, text, uuid[]) to authenticated;

------------------------------------------------------------------------------
-- 2) Close the forge-a-notification hole (notifications plan D1, last item).
------------------------------------------------------------------------------
-- Revoking from PUBLIC alone does nothing here — Supabase's default privileges
-- granted EXECUTE directly to anon/authenticated, and a named-role grant is not
-- touched by a revoke aimed at PUBLIC — so the roles are named explicitly. The
-- functions themselves are left in place: they are harmless once unreachable,
-- and dropping them would be a wider change than this migration needs.
revoke execute on function public.notify_member(uuid, text, text, text, text) from public;
revoke execute on function public.notify_member(uuid, text, text, text, text) from anon, authenticated;

revoke execute on function public.notify_all(text, text, text, text) from public;
revoke execute on function public.notify_all(text, text, text, text) from anon, authenticated;

comment on function public.notify_member(uuid, text, text, text, text) is 'Server-side: insert one notification for `target`. security definer. NO LONGER CLIENT-CALLABLE — revoked from authenticated once the trigger matrix was complete and admin_notify() covered the one legitimate manual case. Kept for definer/trigger use.';

comment on function public.notify_all(text, text, text, text) is 'Server-side broadcast to every member. security definer, admin-gated internally. NO LONGER CLIENT-CALLABLE — superseded by admin_notify(), which can target a subset. Kept for definer use.';

------------------------------------------------------------------------------
-- 3) Assert it, rather than trusting the revoke.
------------------------------------------------------------------------------
-- Gotcha 1 of HANDOFF.md exists because a revoke that looks right can leave a
-- named-role grant behind. Fail the migration rather than deploy a hole.
do $$
declare
  leaked text;
begin
  select string_agg(distinct r.routine_name || ' → ' || r.grantee, ', ')
    into leaked
    from information_schema.role_routine_grants r
    where r.specific_schema = 'public'
      and r.grantee in ('anon', 'authenticated', 'PUBLIC')
      and r.routine_name in ('notify_member', 'notify_all', 'notify_members');

  if leaked is not null then
    raise exception 'Expected no client grants on the notify_* helpers, found: %', leaked;
  end if;

  if not exists (
    select 1
    from information_schema.role_routine_grants r
    where r.specific_schema = 'public'
      and r.grantee = 'authenticated'
      and r.routine_name = 'admin_notify'
  ) then
    raise exception 'admin_notify must be executable by authenticated (is_admin() is the gate).';
  end if;
end $$;
