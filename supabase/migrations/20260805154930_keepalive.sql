------------------------------------------------------------------------------
-- keepalive — daily heartbeat so the hosted project is never paused.
--
-- Supabase pauses free-tier projects after ~a week without activity, and
-- activity is measured at the platform layer (API / edge invocations), not by
-- SQL running inside Postgres. So a cron job alone isn't enough: this wires
--   pg_cron (daily) → pg_net → `keepalive` Edge Function → one throwaway
--   Data-API SELECT
-- which resets the inactivity timer end to end. Nothing is logged or stored.
--
-- URL comes from the `app.keepalive_url` DB setting (set per environment via
-- `alter database … set app.keepalive_url = 'https://<ref>.supabase.co/functions/v1/keepalive'`),
-- with the local dev URL as fallback. The function is unauthenticated — it
-- exposes nothing and mutates nothing.
------------------------------------------------------------------------------

------------------------------------------------------------------------------
-- 0) service_role grants — this database's default ACLs deliberately strip
--    service_role's DML (deny-by-default applies to the server too), so each
--    Edge-Function read is granted explicitly here:
--    * keepalive's throwaway SELECT reads the diwaniya singleton;
--    * send-push (latent bug until now) reads a member's push_subscriptions
--      for fan-out and deletes stale endpoints on 404/410 — without these
--      grants every push dispatch fails with 42501 permission denied.
------------------------------------------------------------------------------

grant select on public.diwaniya to service_role;
grant select, delete on public.push_subscriptions to service_role;

create function public.ping_keepalive()
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform net.http_post(
    url := coalesce(
      current_setting('app.keepalive_url', true),
      'http://127.0.0.1:54321/functions/v1/keepalive'
    ),
    body := '{}'::jsonb,
    headers := jsonb_build_object('Content-Type', 'application/json')
  );
end;
$$;

comment on function public.ping_keepalive() is 'Daily heartbeat: pg_net POST to the keepalive Edge Function so the hosted project registers activity and is not paused for inactivity. URL from the app.keepalive_url DB setting (local fallback baked in).';

revoke execute on function public.ping_keepalive() from public;

-- 01:00 UTC = 04:00 Asia/Bahrain — clear of the 03:30 UTC chores job.
select cron.schedule('keepalive-daily', '0 1 * * *', 'select public.ping_keepalive();');
