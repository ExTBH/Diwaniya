-- Deleting a طلب — the inbox has to go with it.
--
-- القايد can now delete a request outright from the UI, at any status: open,
-- rejected, and approved. The database already allowed it — `requests_delete_admin`
-- (via `public.is_admin()`) plus the `delete` grant have been there since
-- `spending_requests`, so this migration adds no policy and no grant. What it
-- adds is the cleanup that the schema does not do for us.
--
-- ── WHAT ALREADY CLEANS ITSELF ──────────────────────────────────────────────
-- `request_approvals.request_id` is `on delete cascade` — the موافقات go with the
-- row. `planned_spending.source_request_id` is `on delete set null`, which is
-- deliberate and stays: an APPROVED طلب has already become a planned purchase,
-- and that purchase is a real thing the group is counting on. Deleting the طلب
-- removes the paperwork, not the plan; the planned row survives and merely
-- forgets where it came from.
--
-- ── WHAT DOES NOT ───────────────────────────────────────────────────────────
-- `notifications.ref_id` is a bare uuid with no foreign key — it is a soft
-- pointer into whichever table the `type` implies, so Postgres cannot cascade it.
-- Every stage of a طلب's life writes one: 'request_created' to the group,
-- 'request_approved' / 'request_rejected' to the proposer, 'request_promoted' to
-- everybody else, 'request_reopened' when القايد takes a rejection back. Four of
-- the five deep-link to '/requests/<id>'. Delete the request and those rows stay
-- in ten members' inboxes as taps that land on a 404 — the app telling people
-- about a طلب that does not exist, and refusing to explain where it went.
--
-- So the delete takes them with it.
--
-- ── WHY 'request_promoted' GOES TOO ─────────────────────────────────────────
-- It is the one whose link still works: it points at '/spending', and per the
-- FK note above the planned purchase is still sitting there. But its body quotes
-- the title of a deleted طلب and its `ref_id` dangles, and leaving it as the sole
-- survivor of five is worse than removing it — the plan row is its own record in
-- '/spending', which is where the group looks for planned purchases anyway.
-- Consistent with `on_request_reopened()`, which also clears it.
--
-- BEFORE rather than AFTER delete, because the notifications are being removed
-- on the strength of `old.id`, and a BEFORE trigger cannot leave them orphaned
-- by a delete that then fails a constraint. `security definer` because these
-- rows belong to other members and the deleting القايد's RLS cannot touch them.
-- No index on `ref_id`: the seq scan is over a ten-member group's notification
-- table, on an action القايد takes by hand, and an index earns nothing there.

create function public.on_request_deleted()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  delete from public.notifications
  where ref_id = old.id
    and type in (
      'request_created',
      'request_approved',
      'request_rejected',
      'request_promoted',
      'request_reopened'
    );

  return old;
end;
$$;

comment on function public.on_request_deleted() is 'BEFORE DELETE on requests: removes every notification that pointed at that طلب (the five request_* types), so القايد deleting a request does not leave members with inbox rows deep-linking to a /requests/{id} that 404s. Approvals cascade on their own and the planned_spending row deliberately survives. security definer; trigger-only.';

revoke execute on function public.on_request_deleted() from public;
revoke execute on function public.on_request_deleted() from anon, authenticated;

create trigger requests_cleanup_notifications
  before delete on public.requests
  for each row
  execute function public.on_request_deleted();
