------------------------------------------------------------------------------
-- app_config — per-environment settings for the DB dispatch functions.
--
-- Hosted Supabase denies `alter database/role ... set` for custom GUCs
-- (PG15 parameter privileges, and `postgres` is not superuser there), so the
-- app.send_push_* / app.keepalive_url settings introduced earlier cannot be
-- configured in production. Config moves to a table instead: invisible to
-- clients (RLS enabled, zero grants, no policies), read only by the
-- security-definer dispatch functions below. Values are inserted per
-- environment at deploy time, e.g.:
--
--   insert into public.app_config (key, value) values
--     ('send_push_url',    'https://<ref>.supabase.co/functions/v1/send-push'),
--     ('send_push_secret', '<SEND_PUSH_SECRET>'),
--     ('keepalive_url',    'https://<ref>.supabase.co/functions/v1/keepalive')
--   on conflict (key) do update set value = excluded.value;
------------------------------------------------------------------------------

create table public.app_config (
  key text primary key,
  value text not null
);

comment on table public.app_config is 'Per-environment deploy-time settings (push dispatch URL/secret, keepalive URL). No client access — read only by security-definer functions.';

alter table public.app_config enable row level security;
revoke all on public.app_config from anon, authenticated;

-- Reads one config value; null when unset (fresh local stacks).
create function public.get_app_config(p_key text)
returns text
language sql
security definer
set search_path = ''
stable
as $$
  select value from public.app_config where key = p_key;
$$;

comment on function public.get_app_config(text) is 'Definer-only lookup into app_config; null when the key is unset.';

revoke execute on function public.get_app_config(text) from public, anon, authenticated;

------------------------------------------------------------------------------
-- Re-point the dispatch functions from GUCs to app_config.
------------------------------------------------------------------------------

create or replace function public.on_notification_created()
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
        -- Per-environment URL; falls back to the local functions host.
        url := coalesce(
          public.get_app_config('send_push_url'),
          'http://127.0.0.1:54321/functions/v1/send-push'
        ),
        -- send-push authorizes callers with the shared dispatch secret
        -- (send_push_secret); locally it may be unset (the function is a
        -- no-op anyway without real subscriptions).
        headers := jsonb_build_object(
          'Content-Type', 'application/json',
          'Authorization', 'Bearer ' || coalesce(public.get_app_config('send_push_secret'), '')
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

comment on function public.on_notification_created() is 'AFTER INSERT on notifications: best-effort Web Push dispatch via pg_net to the send-push Edge Function. URL/secret from app_config (local fallback baked in). Fully guarded so it never fails the insert.';

create or replace function public.ping_keepalive()
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform net.http_post(
    url := coalesce(
      public.get_app_config('keepalive_url'),
      'http://127.0.0.1:54321/functions/v1/keepalive'
    ),
    body := '{}'::jsonb,
    headers := jsonb_build_object('Content-Type', 'application/json')
  );
end;
$$;

comment on function public.ping_keepalive() is 'Daily heartbeat: pg_net POST to the keepalive Edge Function so the hosted project registers activity and is not paused for inactivity. URL from app_config (local fallback baked in).';
