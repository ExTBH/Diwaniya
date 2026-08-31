-- Vote-created notifications (تصويت يديد).
--
-- Opening a vote previously wrote NOTHING to public.notifications — the only
-- writers were the notify_member / notify_all definer helpers and nothing called
-- them for votes, so a new تصويت produced no in-app notification and no Web Push,
-- and the other members had no signal to go look at it. This migration wires it:
--
--   1. Extends the notifications `type` CHECK with 'vote_created' (keeping every
--      existing value, incl. 'chore_assigned').
--   2. Adds an AFTER INSERT trigger on public.votes that inserts one notification
--      per member EXCEPT the creator — «تصويت يديد» / «<الاسم> فتح تصويت: '<العنوان>'
--      — شارك برايك», deep-linking to /votes.
--
-- The existing AFTER INSERT push-dispatch trigger on public.notifications
-- (notifications_dispatch_push → send-push Edge Function) fans each of these out
-- as a Web Push automatically — no extra wiring here.
--
-- House style matches 20260620154623_notifications_push.sql: security definer +
-- locked search_path (the trigger writes rows no client has an INSERT grant for),
-- execute revoked from public (trigger-only).

------------------------------------------------------------------------------
-- 1) Allow the new notification type.
------------------------------------------------------------------------------
alter table public.notifications
  drop constraint notifications_type_check;

alter table public.notifications
  add constraint notifications_type_check
  check (type in (
    'payment_due', 'vote_created', 'vote_closing', 'event_tomorrow',
    'request_approved', 'rotation_drawn', 'chore_assigned', 'generic'
  ));

comment on column public.notifications.type is 'payment_due | vote_created | vote_closing | event_tomorrow | request_approved | rotation_drawn | chore_assigned | generic — drives the icon/copy.';

------------------------------------------------------------------------------
-- 2) AFTER INSERT on votes → one notification per member except the creator.
------------------------------------------------------------------------------
create function public.on_vote_created()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.notifications (member_id, type, title, body, url)
  select
    p.id,
    'vote_created',
    'تصويت يديد',
    coalesce(
      (select c.display_name from public.profiles c where c.id = new.created_by),
      'واحد من الربع'
    ) || ' فتح تصويت: ''' || new.title || ''' — شارك برايك',
    '/votes'
  from public.profiles p
  where p.id <> new.created_by;

  return new;
end;
$$;

comment on function public.on_vote_created() is 'AFTER INSERT on votes: notify every member except the creator that a new تصويت is open (type vote_created, deep link /votes). security definer (clients have no general INSERT grant on notifications); trigger-only.';

revoke execute on function public.on_vote_created() from public;

create trigger votes_notify_created
  after insert on public.votes
  for each row execute function public.on_vote_created();
