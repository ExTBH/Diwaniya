-- Defense in depth: guarantee deny-by-default at the RLS layer.
--
-- Postgres has no global "RLS on" switch — RLS is per-table opt-in, and a table
-- with RLS disabled is governed only by GRANTs. On this Supabase, fresh public
-- tables already grant client roles no data privileges (deny-by-default at the
-- privilege layer), so the residual risk is: someone GRANTs access to a table
-- and forgets `enable row level security`.
--
-- This event trigger closes that gap: it auto-enables RLS on every new base
-- table created in `public`, so a forgotten `enable row level security` cannot
-- silently leave a table ungoverned. Per-table policies + grants are still
-- written explicitly in each migration; this is the backstop, not a substitute.
--
-- NOTE (portability): event triggers traditionally require superuser. The
-- Supabase `postgres` role is not a superuser yet is permitted to create this
-- locally — confirm it also applies on the first `supabase db push` to cloud.

create or replace function public.auto_enable_rls()
returns event_trigger
language plpgsql
set search_path = ''
as $$
declare
  obj record;
begin
  for obj in
    select objid::regclass as ident
    from pg_event_trigger_ddl_commands()
    where command_tag = 'CREATE TABLE'
      and object_type = 'table'
      and schema_name = 'public'
  loop
    execute format('alter table %s enable row level security', obj.ident);
  end loop;
end;
$$;

create event trigger auto_enable_rls_on_create_table
  on ddl_command_end
  when tag in ('CREATE TABLE')
  execute function public.auto_enable_rls();

-- Event-trigger functions can't be called directly, but keep it tidy.
revoke execute on function public.auto_enable_rls() from public;
