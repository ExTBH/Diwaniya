-- Web Push: make registering a device subscription ownership-correct.
--
-- THE BUG (why this migration exists)
-- -----------------------------------
-- The client registered a device with a plain PostgREST upsert:
--
--   insert into public.push_subscriptions (endpoint, p256dh, auth, ua)
--   values (...) on conflict (endpoint) do update set endpoint = ..., p256dh = ...,
--                                                     auth = ..., ua = ...;
--
-- `member_id` was deliberately left off the client's column grant (it defaults to
-- auth.uid()), which is right for a fresh INSERT but WRONG for the conflict path:
-- the DO UPDATE branch never touches member_id, so a row created earlier under a
-- DIFFERENT member (same physical device, another account/session — the browser
-- push service happily hands the same endpoint back) keeps the OLD owner. Worse,
-- RLS makes that path a hard failure, not a silent no-op:
--
--   ERROR: new row violates row-level security policy (USING expression)
--          for table "push_subscriptions"
--
-- because push_subscriptions_update_own USING (member_id = auth.uid()) is evaluated
-- against the EXISTING row. Verified locally against this exact schema.
--
-- Net effect: the member ends up with ZERO usable endpoint rows while the browser
-- still reports a live subscription and OS permission stays 'granted' — so the app
-- looked "enabled" and no push ever arrived. send-push also prunes 404/410
-- endpoints, which produces the same shape (browser subscription alive, DB row
-- gone) with nothing to recreate the row.
--
-- THE FIX
-- -------
-- A single security-definer RPC that performs the upsert AND sets ownership from
-- auth.uid() on both branches. Definer is required (not a shortcut around a
-- permission error): the conflict path must legitimately overwrite a row the
-- caller does not own, which RLS can never allow through a policy. The function
-- therefore does its own authorization:
--   * auth.uid() must be present (rejects anon),
--   * member_id is ALWAYS taken from auth.uid(), never from an argument,
--   * inputs are length-bounded,
--   * execute is revoked from public/anon and granted only to authenticated.
--
-- Threat model of the reassign: a caller must present the endpoint AND the
-- device's p256dh/auth keys. Presenting a *victim's* endpoint (which is not a
-- published value) would move that row to the attacker; the push would still be
-- delivered to the victim's device but encrypted with attacker-supplied keys, so
-- the victim's service worker cannot decrypt it — i.e. the worst case is denial of
-- the victim's own notifications, the same outcome the victim can already cause by
-- unsubscribing. No data is disclosed: the function returns only the row id, and
-- reads of push_subscriptions stay behind the unchanged owner-only SELECT policy.
-- The alternative (rotating the browser subscription client-side until the
-- endpoint stops colliding) is not deterministic — the Push API does not promise a
-- fresh endpoint after unsubscribe() — so it cannot be the primary path.
--
-- RLS policies and grants on the table are UNCHANGED: the plain insert/update/
-- delete surface stays owner-only, and this function is the one narrow, audited
-- exception.

create function public.upsert_push_subscription(
  p_endpoint text,
  p_p256dh text,
  p_auth text,
  p_ua text default null
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_member uuid := (select auth.uid());
  v_id uuid;
begin
  -- Authorization: this function is the only writer that may cross ownership, so
  -- it re-derives the owner itself and refuses an unauthenticated caller.
  if v_member is null then
    raise exception 'ما فيه جلسة — لازم تسجل دخول' using errcode = '42501';
  end if;

  -- Defensive bounds: these values come straight off an untrusted client.
  if p_endpoint is null or length(p_endpoint) = 0 or length(p_endpoint) > 2048
     or p_p256dh is null or length(p_p256dh) = 0 or length(p_p256dh) > 255
     or p_auth is null or length(p_auth) = 0 or length(p_auth) > 255 then
    raise exception 'اشتراك غير صالح' using errcode = '22023';
  end if;

  insert into public.push_subscriptions as ps (member_id, endpoint, p256dh, auth, ua)
  values (v_member, p_endpoint, p_p256dh, p_auth, left(p_ua, 512))
  on conflict (endpoint) do update
    set member_id = v_member,
        p256dh = excluded.p256dh,
        auth = excluded.auth,
        ua = excluded.ua
  returning ps.id into v_id;

  return v_id;
end;
$$;

comment on function public.upsert_push_subscription(text, text, text, text) is
  'Register (or re-register) THIS device''s Web Push subscription for the calling member. security definer because the endpoint-conflict path must reclaim a row created under another member/session, which RLS cannot express; member_id is always auth.uid() (never an argument), inputs are bounded, and execute is granted to authenticated only. Returns the row id.';

revoke execute on function public.upsert_push_subscription(text, text, text, text) from public, anon;
grant execute on function public.upsert_push_subscription(text, text, text, text) to authenticated;
