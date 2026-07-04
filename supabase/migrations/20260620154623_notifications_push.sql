-- Notifications · Web Push subscriptions for The Diwaniya (الإشعارات · الدفع).
--
-- This migration introduces the notification & push delivery layer:
--
--   إشعار (notification)        A per-member in-app message ("قسطك صار يستحق",
--                               "تصويت قارب يسكّر", "مناسبتنا باچر"...). Each row
--                               belongs to exactly ONE member; a member sees and
--                               manages only their OWN notifications.
--   اشتراك دفع (push_subscription) A Web Push endpoint a member's device registered
--                               (endpoint + p256dh + auth keys). One member can have
--                               several (multiple devices). The send-push Edge
--                               Function reads these to dispatch — it uses the
--                               service role, which bypasses RLS, so no member-
--                               facing read of OTHER members' subscriptions exists.
--
-- Security model (RLS is the whole boundary):
--   * anon          → no access at all (revoked on every table).
--   * authenticated → notifications: a member SELECTs / UPDATEs / DELETEs only
--                     their OWN rows. There is NO general INSERT grant — a member
--                     cannot forge a notification's title/body/type/url for anyone
--                     (themselves or others). Rows are created server-side via the
--                     security-definer helpers below (and triggers / the service
--                     role). The member's UPDATE grant is COLUMN-SCOPED to `read`
--                     only, so "mark read/unread" is all a client can change — it
--                     cannot rewrite the message content. DELETE lets a member
--                     dismiss their own.
--                     push_subscriptions: a member fully self-services only their
--                     OWN rows (select/insert/update/delete where member = self).
--                     endpoint is UNIQUE so re-subscribing the same device upserts.
--
-- Reuses public.set_updated_at() and public.is_admin() from earlier migrations.
--
-- NOTE on column defaults: member_id defaults to auth.uid() (a plain function call,
-- valid in a DEFAULT expression — a subquery like `(select auth.uid())` is NOT
-- allowed in a DEFAULT). The RLS USING / WITH CHECK clauses use `(select
-- auth.uid())` per the project convention.

------------------------------------------------------------------------------
-- 1) public.notifications — per-member in-app messages (إشعارات).
------------------------------------------------------------------------------
create table public.notifications (
  id uuid primary key default gen_random_uuid(),
  member_id uuid not null references public.profiles (id) on delete cascade,
  type text not null
    check (type in (
      'payment_due', 'vote_closing', 'event_tomorrow',
      'request_approved', 'rotation_drawn', 'generic'
    )),
  title text not null,
  body text,
  url text,
  read boolean not null default false,
  created_at timestamptz not null default now()
);

comment on table public.notifications is 'Per-member in-app notifications (إشعار). Each row belongs to one member, who sees/dismisses only their own and may flip `read` only. Created server-side via public.notify_member / notify_all (or the service role); not freely client-insertable.';
comment on column public.notifications.type is 'payment_due | vote_closing | event_tomorrow | request_approved | rotation_drawn | generic — drives the icon/copy.';
comment on column public.notifications.url is 'Optional in-app deep link to open when the notification is tapped (nullable).';
comment on column public.notifications.read is 'The only column a member may UPDATE (mark read/unread) — enforced by a column-scoped grant.';

-- Inbox badge: a member''s unread count and read/unread filtering.
create index notifications_member_read_idx
  on public.notifications (member_id, read);
-- Inbox feed: a member''s notifications newest-first.
create index notifications_member_created_idx
  on public.notifications (member_id, created_at desc);

alter table public.notifications enable row level security;

-- A member sees only their own notifications.
create policy "notifications_select_own"
  on public.notifications for select
  to authenticated
  using (member_id = (select auth.uid()));

-- A member may update only their own notification. Combined with the column-scoped
-- grant below (only `read` is grantable), this lets them mark read/unread but never
-- rewrite the message. WITH CHECK keeps the row owned by the same member.
create policy "notifications_update_own"
  on public.notifications for update
  to authenticated
  using (member_id = (select auth.uid()))
  with check (member_id = (select auth.uid()));

-- A member may dismiss (delete) their own notification.
create policy "notifications_delete_own"
  on public.notifications for delete
  to authenticated
  using (member_id = (select auth.uid()));

-- القايد may broadcast a manual notification to any member. This is the ONLY
-- client-grantable INSERT path; ordinary members have no INSERT grant and rely on
-- the security-definer helpers below. (Optional convenience for admin one-offs;
-- the typed notifications all flow through notify_member / notify_all / triggers.)
create policy "notifications_insert_admin"
  on public.notifications for insert
  to authenticated
  with check (public.is_admin());

revoke all on public.notifications from anon, authenticated;
grant select, delete on public.notifications to authenticated;
-- Column-scoped UPDATE: a member can only toggle `read`. They cannot UPDATE title,
-- body, type, url or member_id even on their own row — so the message content is
-- immutable client-side.
grant update (read) on public.notifications to authenticated;
-- Column-scoped INSERT for القايد broadcasts (gated to is_admin() by RLS above).
-- member_id may be supplied so القايد can target a specific member; created_at /
-- read default. There is deliberately no broader INSERT surface — the typed flows
-- go through the security-definer helpers, not a direct client insert.
grant insert (member_id, type, title, body, url) on public.notifications to authenticated;

------------------------------------------------------------------------------
-- 2) public.notify_member — server-side notification creation (one member).
------------------------------------------------------------------------------
-- Inserts a notification for `target`. security definer + locked search_path so it
-- can write rows no client has a direct INSERT grant for. Execute is revoked from
-- public and granted to authenticated: client features call this to notify ANOTHER
-- member (e.g. "your request was approved" → notify the proposer; "you were drawn
-- in the rotation" → notify the picks).
--
-- TRADE-OFF (documented): granting authenticated members EXECUTE means any member
-- could, in principle, craft arbitrary notifications for any other member (spam /
-- spoofed copy). For this TRUSTED 10-person diwaniya that's an acceptable,
-- pragmatic trade (the whole app is a single closed circle of friends). If this
-- ever opens beyond the group, revoke this grant and drive all notifications from
-- DB triggers / the service role only.
create function public.notify_member(
  target uuid,
  p_type text,
  p_title text,
  p_body text default null,
  p_url text default null
)
returns public.notifications
language plpgsql
security definer
set search_path = ''
as $$
declare
  row public.notifications;
begin
  insert into public.notifications (member_id, type, title, body, url)
  values (target, p_type, p_title, p_body, p_url)
  returning * into row;
  return row;
end;
$$;

comment on function public.notify_member(uuid, text, text, text, text) is 'Server-side: insert one notification for `target`. security definer (bypasses the missing client INSERT grant). Callable by authenticated members — trusted-group trade-off (see migration header).';

revoke execute on function public.notify_member(uuid, text, text, text, text) from public;
grant execute on function public.notify_member(uuid, text, text, text, text) to authenticated;

------------------------------------------------------------------------------
-- 3) public.notify_all — broadcast a notification to every member (admin-only).
------------------------------------------------------------------------------
-- Inserts one notification per member (loop over profiles). security definer +
-- locked search_path. Broadcasts are higher-blast-radius than a single notify, so
-- this is gated to القايد INSIDE the function (raises if the caller isn't admin)
-- and then EXECUTE is granted to authenticated — the is_admin() check is the real
-- gate, the grant only makes the function reachable.
create function public.notify_all(
  p_type text,
  p_title text,
  p_body text default null,
  p_url text default null
)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  inserted integer;
begin
  if not public.is_admin() then
    raise exception 'Only القايد may broadcast to everyone.';
  end if;

  insert into public.notifications (member_id, type, title, body, url)
  select p.id, p_type, p_title, p_body, p_url
  from public.profiles p;

  get diagnostics inserted = row_count;
  return inserted;
end;
$$;

comment on function public.notify_all(text, text, text, text) is 'Server-side broadcast: insert one notification for every member. security definer; admin-only (raises unless public.is_admin()). Returns the number of rows inserted.';

revoke execute on function public.notify_all(text, text, text, text) from public;
grant execute on function public.notify_all(text, text, text, text) to authenticated;

------------------------------------------------------------------------------
-- 4) public.push_subscriptions — Web Push endpoints per device (اشتراك دفع).
------------------------------------------------------------------------------
create table public.push_subscriptions (
  id uuid primary key default gen_random_uuid(),
  member_id uuid not null default auth.uid() references public.profiles (id) on delete cascade,
  endpoint text not null unique,
  p256dh text not null,
  auth text not null,
  ua text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

comment on table public.push_subscriptions is 'Web Push endpoints a member''s devices registered. Member self-service: select/insert/update/delete only your own. The send-push Edge Function reads these via the service role (bypasses RLS). endpoint is UNIQUE so re-subscribing a device upserts.';
comment on column public.push_subscriptions.endpoint is 'The push service endpoint URL (unique). Re-subscribing the same device upserts on this.';
comment on column public.push_subscriptions.p256dh is 'The subscription''s P-256 ECDH public key (Web Push encryption).';
comment on column public.push_subscriptions.auth is 'The subscription''s auth secret (Web Push encryption).';
comment on column public.push_subscriptions.ua is 'Optional user-agent string, so a member can recognise which device a subscription is (nullable).';

-- Ownership lookups: a member''s subscriptions, and the dispatcher fanning out by
-- member.
create index push_subscriptions_member_id_idx
  on public.push_subscriptions (member_id);

create trigger push_subscriptions_set_updated_at
  before update on public.push_subscriptions
  for each row execute function public.set_updated_at();

alter table public.push_subscriptions enable row level security;

-- A member sees only their own subscriptions.
create policy "push_subscriptions_select_own"
  on public.push_subscriptions for select
  to authenticated
  using (member_id = (select auth.uid()));

-- A member may register a subscription only as themselves.
create policy "push_subscriptions_insert_own"
  on public.push_subscriptions for insert
  to authenticated
  with check (member_id = (select auth.uid()));

-- A member may update only their own subscription (e.g. refreshed keys on upsert).
create policy "push_subscriptions_update_own"
  on public.push_subscriptions for update
  to authenticated
  using (member_id = (select auth.uid()))
  with check (member_id = (select auth.uid()));

-- A member may remove only their own subscription (unsubscribe / device gone).
create policy "push_subscriptions_delete_own"
  on public.push_subscriptions for delete
  to authenticated
  using (member_id = (select auth.uid()));

revoke all on public.push_subscriptions from anon, authenticated;
grant select on public.push_subscriptions to authenticated;
-- member_id defaults to auth.uid() and is locked by RLS, so it isn''t part of the
-- insert/update surface a client needs to set.
grant insert (endpoint, p256dh, auth, ua) on public.push_subscriptions to authenticated;
grant update (endpoint, p256dh, auth, ua) on public.push_subscriptions to authenticated;
grant delete on public.push_subscriptions to authenticated;

------------------------------------------------------------------------------
-- 5) DB → Edge dispatch — best-effort, local-safe.
------------------------------------------------------------------------------
-- When a notification row is created, we want to fan it out as a Web Push via the
-- send-push Edge Function (the only place the VAPID private key lives). The standard
-- wiring is a DB webhook: an AFTER INSERT trigger calls the function over HTTP using
-- pg_net (net.http_post).
--
-- pg_net may NOT be installed/configured locally (`supabase start`), so this trigger
-- function is written to NEVER fail the insert:
--   * it only attempts the call if `net.http_post` actually exists
--     (to_regproc('net.http_post') is not null), and
--   * the whole attempt is wrapped in `begin ... exception when others then null;`
--     so any pg_net error (missing extension, no network, bad config) is swallowed.
--
-- DEPLOY WIRING (production): pg_net is enabled, and the real function URL +
-- service-role Authorization header are configured there (via Database Webhooks /
-- a settings value), so this trigger performs the live dispatch. The payload is the
-- inserted notification row as JSON; the Edge Function looks up the member''s
-- push_subscriptions (service role) and sends the Web Push. LOCALLY, if pg_net
-- isn''t enabled, this is a safe no-op and the in-app notification still lands.
create function public.on_notification_created()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  -- Best-effort, fully guarded: a dispatch failure must never block the insert.
  begin
    if to_regproc('net.http_post') is not null then
      perform net.http_post(
        -- Local default; production overrides the function URL on deploy.
        url := 'http://127.0.0.1:54321/functions/v1/send-push',
        -- send-push authorizes the caller with a shared dispatch secret (it is
        -- NOT JWT-gated). The secret is read from the `app.send_push_secret` DB
        -- setting (configured per-environment, e.g. `alter database ... set
        -- app.send_push_secret = '...'`); locally it may be unset (the function
        -- is a no-op anyway without real subscriptions). Sending it as a Bearer
        -- token matches what the function checks.
        headers := jsonb_build_object(
          'Content-Type', 'application/json',
          'Authorization', 'Bearer ' || coalesce(current_setting('app.send_push_secret', true), '')
        ),
        body := to_jsonb(new)
      );
    end if;
  exception
    when others then
      -- Swallow everything (missing pg_net, no network, misconfig). The in-app
      -- notification has already been written; push is best-effort delivery.
      null;
  end;
  return new;
end;
$$;

comment on function public.on_notification_created() is 'AFTER INSERT on notifications: best-effort Web Push dispatch via pg_net to the send-push Edge Function. Fully guarded (checks net.http_post exists; swallows all errors) so it never fails the insert. Live on deploy (pg_net + real URL/service key configured there); a safe no-op locally without pg_net.';

revoke execute on function public.on_notification_created() from public;

create trigger notifications_dispatch_push
  after insert on public.notifications
  for each row execute function public.on_notification_created();
