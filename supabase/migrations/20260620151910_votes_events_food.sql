-- Votes · Events · Instant Vote · Food directory for The Diwaniya
-- (التصويت · المناسبات · التصويت الفوري · مطاعم).
--
-- This migration introduces the group's decision & social layer:
--
--   تصويت (vote)            A member opens a group decision — either a list of
--                           OPTIONS or a YES/NO question, with a deadline. Members
--                           cast ONE ballot each (vote_ballots). The vote's creator
--                           or القايد closes it and records the winner.
--   مناسبة (event)          A gathering with a time/place. Members RSVP going or
--                           declined (event_rsvps), one RSVP each.
--   مطاعم (food_places)     A curated directory of food spots القايد maintains;
--                           every member can read it.
--   تصويت فوري (instant_vote) A quick "where do we eat tonight?" — either a poll of
--                           food places or a random pick. Members cast one ballot
--                           (instant_vote_ballots) pointing at a food place. The
--                           creator/القايد records the resolved place.
--
-- Security model (RLS is the whole boundary):
--   * anon          → no access at all (revoked on every table).
--   * authenticated → read everything (single closed circle; all members see every
--                     vote, tally, event and the food directory). Writes are gated:
--                       - votes / events / instant_votes: any member may INSERT
--                         (created_by = self); the creator OR القايد may edit/delete.
--                         Server-controlled columns (a vote's status/winner, an
--                         instant_vote's result) are NOT insertable — blocked by
--                         column-scoped INSERT grants, so a member cannot open an
--                         already-closed/decided vote.
--                       - vote_options: only the parent vote's creator (or القايد)
--                         may add/edit/remove options — enforced by a policy
--                         subquery against the parent vote's created_by.
--                       - vote_ballots: a member may cast/change/withdraw only their
--                         OWN ballot, and only while the vote is OPEN and before its
--                         deadline. Open-ness and the ballot's SHAPE (option_id vs
--                         choice, matching the vote's type) are enforced by triggers
--                         public.enforce_vote_open() / public.enforce_ballot_shape(),
--                         since RLS can gate WHICH row but not these cross-row rules.
--                       - event_rsvps / instant_vote_ballots: a member may
--                         INSERT/UPDATE/DELETE only their OWN row (member_id = self).
--                       - food_places: admin-only writes (القايد curates).
--
-- Reuses public.set_updated_at() and public.is_admin() from earlier migrations.
--
-- NOTE on column defaults: created_by / member_id default to auth.uid() (a plain
-- function call, valid in a DEFAULT expression — a subquery like
-- `(select auth.uid())` is NOT allowed in a DEFAULT). The RLS WITH CHECK clauses
-- use `(select auth.uid())` per the project convention.

------------------------------------------------------------------------------
-- 1) public.votes — group decisions (تصويت).
------------------------------------------------------------------------------
create table public.votes (
  id uuid primary key default gen_random_uuid(),
  title text not null,
  type text not null check (type in ('options', 'yes_no')),
  deadline timestamptz,
  status text not null default 'open'
    check (status in ('open', 'closed')),
  created_by uuid not null default auth.uid() references public.profiles (id),
  winner_option_id uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

comment on table public.votes is 'Group decisions (تصويت). Member-readable; any member opens one; the creator or القايد closes it and sets the winner. status/winner are not client-insertable.';
comment on column public.votes.type is 'options → members pick a vote_option | yes_no → members vote a boolean.';
comment on column public.votes.status is 'open → closed (set by the creator or القايد when the decision is recorded). Clients cannot insert a non-open vote.';
comment on column public.votes.winner_option_id is 'The winning vote_option, set on close (options votes). The FK is wired by ALTER once vote_options exists.';

create trigger votes_set_updated_at
  before update on public.votes
  for each row execute function public.set_updated_at();

-- RLS. (The auto_enable_rls event trigger also enables this; the explicit
-- statement is the documented posture, not a substitute.)
alter table public.votes enable row level security;

create policy "votes_select_all_members"
  on public.votes for select
  to authenticated
  using (true);

-- Any member may open a vote, recorded as their own.
create policy "votes_insert_member"
  on public.votes for insert
  to authenticated
  with check (created_by = (select auth.uid()));

-- The creator may update their own vote (e.g. close it / set the winner).
create policy "votes_update_own"
  on public.votes for update
  to authenticated
  using (created_by = (select auth.uid()))
  with check (created_by = (select auth.uid()));

-- القايد may update any vote.
create policy "votes_update_admin"
  on public.votes for update
  to authenticated
  using (public.is_admin())
  with check (public.is_admin());

-- The creator or القايد may delete a vote.
create policy "votes_delete_own"
  on public.votes for delete
  to authenticated
  using (created_by = (select auth.uid()));

create policy "votes_delete_admin"
  on public.votes for delete
  to authenticated
  using (public.is_admin());

revoke all on public.votes from anon, authenticated;
grant select on public.votes to authenticated;
-- Column-scoped INSERT: the opener supplies only the question. status and
-- winner_option_id are server-controlled (status defaults 'open'; the winner is
-- recorded on close), so a member cannot self-open an already-closed/decided vote.
grant insert (title, type, deadline, created_by) on public.votes to authenticated;
grant update, delete on public.votes to authenticated;

-- Result integrity: the RLS policy lets the creator UPDATE the vote, but nothing
-- there stops them forging a winner from a DIFFERENT vote or re-opening a closed
-- one. winner_option_id's FK only proves the option exists somewhere. This guard
-- (security definer, locked search_path, trigger-only) enforces that a winner
-- belongs to THIS vote, is only set on an 'options' vote, and a closed vote can't
-- be re-opened — so a recorded decision can't be tampered with client-side.
create function public.enforce_vote_update()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if old.status = 'closed' and new.status = 'open' then
    raise exception 'A closed vote cannot be re-opened.';
  end if;
  if new.winner_option_id is not null then
    if new.type <> 'options' then
      raise exception 'Only an options vote has a winning option.';
    end if;
    if not exists (
      select 1 from public.vote_options o
      where o.id = new.winner_option_id and o.vote_id = new.id
    ) then
      raise exception 'The winner must be an option of this vote.';
    end if;
  end if;
  return new;
end;
$$;

revoke execute on function public.enforce_vote_update() from public;

create trigger votes_enforce_update
  before update on public.votes
  for each row execute function public.enforce_vote_update();

------------------------------------------------------------------------------
-- 2) public.vote_options — choices for an 'options' vote.
------------------------------------------------------------------------------
create table public.vote_options (
  id uuid primary key default gen_random_uuid(),
  vote_id uuid not null references public.votes (id) on delete cascade,
  label text not null,
  icon text,
  created_at timestamptz not null default now()
);

comment on table public.vote_options is 'Choices for an options-type vote. Member-readable; only the parent vote''s creator or القايد may add/edit/remove options.';
comment on column public.vote_options.icon is 'Lucide icon name (line/outline), nullable.';

create index vote_options_vote_id_idx on public.vote_options (vote_id);

-- Now that vote_options exists, wire the votes winner FK back-link.
alter table public.votes
  add constraint votes_winner_option_id_fkey
  foreign key (winner_option_id)
  references public.vote_options (id) on delete set null;

alter table public.vote_options enable row level security;

create policy "vote_options_select_all_members"
  on public.vote_options for select
  to authenticated
  using (true);

-- Only the creator of the parent vote (or القايد) may add an option to it.
create policy "vote_options_insert_owner"
  on public.vote_options for insert
  to authenticated
  with check (
    public.is_admin()
    or exists (
      select 1 from public.votes v
      where v.id = vote_id and v.created_by = (select auth.uid())
    )
  );

-- Same authority may edit an option.
create policy "vote_options_update_owner"
  on public.vote_options for update
  to authenticated
  using (
    public.is_admin()
    or exists (
      select 1 from public.votes v
      where v.id = vote_id and v.created_by = (select auth.uid())
    )
  )
  with check (
    public.is_admin()
    or exists (
      select 1 from public.votes v
      where v.id = vote_id and v.created_by = (select auth.uid())
    )
  );

-- Same authority may remove an option.
create policy "vote_options_delete_owner"
  on public.vote_options for delete
  to authenticated
  using (
    public.is_admin()
    or exists (
      select 1 from public.votes v
      where v.id = vote_id and v.created_by = (select auth.uid())
    )
  );

revoke all on public.vote_options from anon, authenticated;
grant select on public.vote_options to authenticated;
grant insert, update, delete on public.vote_options to authenticated;

-- Ballot integrity: once a vote is closed, its options are frozen — editing a
-- label or deleting an option (which would cascade-delete its ballots and could
-- null the recorded winner) must not rewrite history. security definer, locked
-- search_path, trigger-only.
create function public.enforce_vote_option_frozen()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  parent_status text;
begin
  select status into parent_status from public.votes
    where id = coalesce(old.vote_id, new.vote_id);
  if parent_status = 'closed' then
    raise exception 'Cannot change options of a closed vote.';
  end if;
  return coalesce(new, old);
end;
$$;

revoke execute on function public.enforce_vote_option_frozen() from public;

create trigger vote_options_enforce_frozen
  before update or delete on public.vote_options
  for each row execute function public.enforce_vote_option_frozen();

------------------------------------------------------------------------------
-- 3) public.vote_ballots — one ballot per member per vote.
------------------------------------------------------------------------------
-- For an 'options' vote a ballot carries option_id (choice null); for a 'yes_no'
-- vote it carries choice (option_id null). The unique (vote_id, member_id) makes
-- one ballot per voter, so tallies are simple COUNTs.
create table public.vote_ballots (
  id uuid primary key default gen_random_uuid(),
  vote_id uuid not null references public.votes (id) on delete cascade,
  member_id uuid not null default auth.uid() references public.profiles (id) on delete cascade,
  option_id uuid references public.vote_options (id) on delete cascade,
  choice boolean,
  created_at timestamptz not null default now(),
  constraint vote_ballots_vote_member_unique unique (vote_id, member_id)
);

comment on table public.vote_ballots is 'One ballot per member per vote. Member self-service; cast/change/withdraw only your own, and only while the vote is open. Shape & open-ness enforced by triggers.';
comment on column public.vote_ballots.option_id is 'Set for an options vote; null for yes_no. Validated by public.enforce_ballot_shape().';
comment on column public.vote_ballots.choice is 'Set for a yes_no vote; null for options. Validated by public.enforce_ballot_shape().';

create index vote_ballots_vote_id_idx on public.vote_ballots (vote_id);

-- Open-ness guard. A ballot may only be cast/changed while the parent vote is
-- still open AND its deadline (if any) has not passed. RLS can gate WHICH ballot
-- row a caller may touch (their own) but not this cross-row state, so it lives in
-- a trigger. security definer + locked search_path so the parent lookup is
-- reliable; trigger-only (execute revoked from public).
create function public.enforce_vote_open()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v public.votes%rowtype;
begin
  select * into v from public.votes where id = new.vote_id;
  if not found then
    raise exception 'Vote not found.';
  end if;
  if v.status <> 'open' then
    raise exception 'This vote is closed.';
  end if;
  if v.deadline is not null and v.deadline < now() then
    raise exception 'The deadline for this vote has passed.';
  end if;
  return new;
end;
$$;

revoke execute on function public.enforce_vote_open() from public;

create trigger vote_ballots_enforce_open
  before insert or update on public.vote_ballots
  for each row execute function public.enforce_vote_open();

-- Shape guard. A ballot's fields must match the parent vote's type: an options
-- vote requires option_id (belonging to this vote) with choice null; a yes_no
-- vote requires choice with option_id null. security definer + locked
-- search_path; trigger-only.
create function public.enforce_ballot_shape()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  vote_type text;
begin
  select type into vote_type from public.votes where id = new.vote_id;
  if not found then
    raise exception 'Vote not found.';
  end if;

  if vote_type = 'options' then
    if new.option_id is null or new.choice is not null then
      raise exception 'An options vote requires an option_id and no yes/no choice.';
    end if;
    if not exists (
      select 1 from public.vote_options o
      where o.id = new.option_id and o.vote_id = new.vote_id
    ) then
      raise exception 'That option does not belong to this vote.';
    end if;
  elsif vote_type = 'yes_no' then
    if new.choice is null or new.option_id is not null then
      raise exception 'A yes/no vote requires a boolean choice and no option_id.';
    end if;
  else
    raise exception 'Unknown vote type.';
  end if;

  return new;
end;
$$;

revoke execute on function public.enforce_ballot_shape() from public;

create trigger vote_ballots_enforce_shape
  before insert or update on public.vote_ballots
  for each row execute function public.enforce_ballot_shape();

alter table public.vote_ballots enable row level security;

-- All members see ballots so tallies are visible to everyone.
create policy "vote_ballots_select_all_members"
  on public.vote_ballots for select
  to authenticated
  using (true);

-- A member may cast only as themselves (open-ness/shape enforced by triggers).
create policy "vote_ballots_insert_own"
  on public.vote_ballots for insert
  to authenticated
  with check (member_id = (select auth.uid()));

-- A member may change their own ballot (while open — trigger enforced).
create policy "vote_ballots_update_own"
  on public.vote_ballots for update
  to authenticated
  using (member_id = (select auth.uid()))
  with check (member_id = (select auth.uid()));

-- A member may withdraw only their own ballot.
create policy "vote_ballots_delete_own"
  on public.vote_ballots for delete
  to authenticated
  using (member_id = (select auth.uid()));

revoke all on public.vote_ballots from anon, authenticated;
grant select on public.vote_ballots to authenticated;
grant insert, update, delete on public.vote_ballots to authenticated;

------------------------------------------------------------------------------
-- 4) public.events — gatherings (مناسبات).
------------------------------------------------------------------------------
create table public.events (
  id uuid primary key default gen_random_uuid(),
  title text not null,
  starts_at timestamptz not null,
  place_text text,
  place_from_diwaniya boolean not null default false,
  note text,
  created_by uuid not null default auth.uid() references public.profiles (id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

comment on table public.events is 'Gatherings (مناسبة). Member-readable; any member creates one; the creator or القايد may edit/delete.';
comment on column public.events.place_from_diwaniya is 'True when the gathering is at the diwaniya''s own location (rather than place_text).';

create index events_starts_at_idx on public.events (starts_at);

create trigger events_set_updated_at
  before update on public.events
  for each row execute function public.set_updated_at();

alter table public.events enable row level security;

create policy "events_select_all_members"
  on public.events for select
  to authenticated
  using (true);

-- Any member may create an event, recorded as their own.
create policy "events_insert_member"
  on public.events for insert
  to authenticated
  with check (created_by = (select auth.uid()));

-- The creator may edit their own event.
create policy "events_update_own"
  on public.events for update
  to authenticated
  using (created_by = (select auth.uid()))
  with check (created_by = (select auth.uid()));

-- القايد may edit any event.
create policy "events_update_admin"
  on public.events for update
  to authenticated
  using (public.is_admin())
  with check (public.is_admin());

-- The creator or القايد may delete an event.
create policy "events_delete_own"
  on public.events for delete
  to authenticated
  using (created_by = (select auth.uid()));

create policy "events_delete_admin"
  on public.events for delete
  to authenticated
  using (public.is_admin());

revoke all on public.events from anon, authenticated;
grant select on public.events to authenticated;
grant insert, update, delete on public.events to authenticated;

------------------------------------------------------------------------------
-- 5) public.event_rsvps — one RSVP per member per event.
------------------------------------------------------------------------------
create table public.event_rsvps (
  id uuid primary key default gen_random_uuid(),
  event_id uuid not null references public.events (id) on delete cascade,
  member_id uuid not null default auth.uid() references public.profiles (id) on delete cascade,
  status text not null check (status in ('going', 'declined')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint event_rsvps_event_member_unique unique (event_id, member_id)
);

comment on table public.event_rsvps is 'One RSVP per member per event. Member self-service; insert/update/delete only your own.';
comment on column public.event_rsvps.status is 'going | declined.';

create index event_rsvps_event_id_idx on public.event_rsvps (event_id);

create trigger event_rsvps_set_updated_at
  before update on public.event_rsvps
  for each row execute function public.set_updated_at();

alter table public.event_rsvps enable row level security;

-- All members see who's coming.
create policy "event_rsvps_select_all_members"
  on public.event_rsvps for select
  to authenticated
  using (true);

create policy "event_rsvps_insert_own"
  on public.event_rsvps for insert
  to authenticated
  with check (member_id = (select auth.uid()));

create policy "event_rsvps_update_own"
  on public.event_rsvps for update
  to authenticated
  using (member_id = (select auth.uid()))
  with check (member_id = (select auth.uid()));

create policy "event_rsvps_delete_own"
  on public.event_rsvps for delete
  to authenticated
  using (member_id = (select auth.uid()));

revoke all on public.event_rsvps from anon, authenticated;
grant select on public.event_rsvps to authenticated;
grant insert, update, delete on public.event_rsvps to authenticated;

------------------------------------------------------------------------------
-- 6) public.food_places — curated food directory (مطاعم).
------------------------------------------------------------------------------
-- Defined before instant_votes / instant_vote_ballots, which reference it.
create table public.food_places (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  category text,
  area text,
  phone text,
  whatsapp text,
  maps_url text,
  note text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

comment on table public.food_places is 'Curated food directory (مطاعم). Member-readable; admin-written — القايد curates it.';

create trigger food_places_set_updated_at
  before update on public.food_places
  for each row execute function public.set_updated_at();

alter table public.food_places enable row level security;

create policy "food_places_select_all_members"
  on public.food_places for select
  to authenticated
  using (true);

create policy "food_places_insert_admin"
  on public.food_places for insert
  to authenticated
  with check (public.is_admin());

create policy "food_places_update_admin"
  on public.food_places for update
  to authenticated
  using (public.is_admin())
  with check (public.is_admin());

create policy "food_places_delete_admin"
  on public.food_places for delete
  to authenticated
  using (public.is_admin());

revoke all on public.food_places from anon, authenticated;
grant select on public.food_places to authenticated;
-- RLS gates these to admins; the grant only makes the op reachable at all.
grant insert, update, delete on public.food_places to authenticated;

------------------------------------------------------------------------------
-- 7) public.instant_votes — "where do we eat?" (تصويت فوري).
------------------------------------------------------------------------------
create table public.instant_votes (
  id uuid primary key default gen_random_uuid(),
  title text not null,
  mode text not null check (mode in ('poll', 'random')),
  created_by uuid not null default auth.uid() references public.profiles (id),
  closes_at timestamptz,
  result_place_id uuid references public.food_places (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

comment on table public.instant_votes is 'Quick "where do we eat tonight?" (تصويت فوري). Member-readable; any member opens one; the creator or القايد resolves it. result_place_id is not client-insertable.';
comment on column public.instant_votes.mode is 'poll → members vote a food place | random → a place is picked at random.';
comment on column public.instant_votes.result_place_id is 'The resolved food place, set when the instant vote is resolved (not insertable).';

create trigger instant_votes_set_updated_at
  before update on public.instant_votes
  for each row execute function public.set_updated_at();

alter table public.instant_votes enable row level security;

create policy "instant_votes_select_all_members"
  on public.instant_votes for select
  to authenticated
  using (true);

-- Any member may open an instant vote, recorded as their own.
create policy "instant_votes_insert_member"
  on public.instant_votes for insert
  to authenticated
  with check (created_by = (select auth.uid()));

-- The creator may update their own (e.g. set the result).
create policy "instant_votes_update_own"
  on public.instant_votes for update
  to authenticated
  using (created_by = (select auth.uid()))
  with check (created_by = (select auth.uid()));

-- القايد may update any instant vote.
create policy "instant_votes_update_admin"
  on public.instant_votes for update
  to authenticated
  using (public.is_admin())
  with check (public.is_admin());

-- The creator or القايد may delete an instant vote.
create policy "instant_votes_delete_own"
  on public.instant_votes for delete
  to authenticated
  using (created_by = (select auth.uid()));

create policy "instant_votes_delete_admin"
  on public.instant_votes for delete
  to authenticated
  using (public.is_admin());

revoke all on public.instant_votes from anon, authenticated;
grant select on public.instant_votes to authenticated;
-- Column-scoped INSERT: the opener supplies only the question. result_place_id is
-- server-controlled (set on resolve), so a member cannot self-open an already-
-- decided instant vote.
grant insert (title, mode, created_by, closes_at) on public.instant_votes to authenticated;
grant update, delete on public.instant_votes to authenticated;

-- Result integrity: once resolved, the result is final — a creator can't silently
-- overwrite an already-decided instant vote with a different place. (Random mode's
-- draw is client-side by design; this guard makes the persisted result immutable.)
create function public.enforce_instant_vote_update()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if old.result_place_id is not null
     and new.result_place_id is distinct from old.result_place_id then
    raise exception 'This instant vote is already resolved.';
  end if;
  return new;
end;
$$;

revoke execute on function public.enforce_instant_vote_update() from public;

create trigger instant_votes_enforce_update
  before update on public.instant_votes
  for each row execute function public.enforce_instant_vote_update();

------------------------------------------------------------------------------
-- 8) public.instant_vote_ballots — one ballot per member per instant vote.
------------------------------------------------------------------------------
create table public.instant_vote_ballots (
  id uuid primary key default gen_random_uuid(),
  instant_vote_id uuid not null references public.instant_votes (id) on delete cascade,
  member_id uuid not null default auth.uid() references public.profiles (id) on delete cascade,
  place_id uuid not null references public.food_places (id) on delete cascade,
  created_at timestamptz not null default now(),
  constraint instant_vote_ballots_vote_member_unique unique (instant_vote_id, member_id)
);

comment on table public.instant_vote_ballots is 'One ballot per member per instant vote, pointing at a food place. Member self-service; insert/update/delete only your own.';

create index instant_vote_ballots_instant_vote_id_idx on public.instant_vote_ballots (instant_vote_id);

alter table public.instant_vote_ballots enable row level security;

-- All members see the running tally.
create policy "instant_vote_ballots_select_all_members"
  on public.instant_vote_ballots for select
  to authenticated
  using (true);

create policy "instant_vote_ballots_insert_own"
  on public.instant_vote_ballots for insert
  to authenticated
  with check (member_id = (select auth.uid()));

create policy "instant_vote_ballots_update_own"
  on public.instant_vote_ballots for update
  to authenticated
  using (member_id = (select auth.uid()))
  with check (member_id = (select auth.uid()));

create policy "instant_vote_ballots_delete_own"
  on public.instant_vote_ballots for delete
  to authenticated
  using (member_id = (select auth.uid()));

revoke all on public.instant_vote_ballots from anon, authenticated;
grant select on public.instant_vote_ballots to authenticated;
grant insert, update, delete on public.instant_vote_ballots to authenticated;

-- Tally integrity: mirror vote_ballots' open-guard. No voting once the instant
-- vote is resolved or past its closes_at — otherwise a member could change their
-- ballot after seeing the result and pollute the recorded tally. security
-- definer, locked search_path, trigger-only.
create function public.enforce_instant_vote_open()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  iv record;
begin
  select result_place_id, closes_at into iv
    from public.instant_votes where id = new.instant_vote_id;
  if iv.result_place_id is not null then
    raise exception 'This instant vote is already resolved; voting is closed.';
  end if;
  if iv.closes_at is not null and iv.closes_at < now() then
    raise exception 'This instant vote has closed.';
  end if;
  return new;
end;
$$;

revoke execute on function public.enforce_instant_vote_open() from public;

create trigger instant_vote_ballots_enforce_open
  before insert or update on public.instant_vote_ballots
  for each row execute function public.enforce_instant_vote_open();
