-- Reopening a rejected طلب — the decision stops being one-way.
--
-- «رفض» was final in practice. Not in the database: `enforce_request_update`
-- has always let القايد move a request off 'rejected' (only ENTERING 'approved'
-- by hand is blocked, because that must come from the approval threshold), and
-- both the RLS policy and the column grant on `status` allow it. It was final in
-- the UI, where every control on RequestCard sits inside `<Show when={isOpen()}>`
-- — so a rejected card has no affordance at all and the decision cannot be
-- taken back. The client change lifts that; this migration handles the two
-- server-side consequences.
--
-- ── 1. THE INBOX WOULD LIE ──────────────────────────────────────────────────
-- Rejecting notified the proposer «طلبك ما مشى». Reopening leaves that sitting
-- in their inbox as a statement about a request that is, right now, open and
-- collecting approvals. Same for «طلبك تمشّى» / «صار في الخطة» if the request
-- had been approved earlier in its life. So a reopen DELETES the stale decision
-- notifications for that request.
--
-- ── 2. A SECOND REJECTION WOULD BE SILENT ───────────────────────────────────
-- Which is the more subtle half. Those notifications are deduped per request
-- (`request_rejected:<id>:{member}`), so once a row exists, reject → reopen →
-- reject again inserts nothing: the proposer would never hear the second
-- decision. Deleting the rows deletes their dedupe keys too, which restores the
-- guarantee to what it was always meant to be — at most one notification per
-- DECISION, not one per request for all time.
--
-- ── WHAT IS DELIBERATELY NOT ALLOWED ────────────────────────────────────────
-- Only rejected → open. An APPROVED request has already written a
-- `planned_spending` row (see `promote_request_on_approval`), and reopening it
-- would strand that row in the plan with nothing backing it. Un-approving is a
-- real feature with a real question attached — does the planned purchase
-- disappear, and what if it was already bought? — and it is not this one.

------------------------------------------------------------------------------
-- 1) A type for it.
------------------------------------------------------------------------------
alter table public.notifications
  drop constraint notifications_type_check;

alter table public.notifications
  add constraint notifications_type_check
  check (type in (
    'payment_due', 'vote_created', 'vote_closing', 'event_tomorrow',
    'request_approved', 'rotation_drawn', 'chore_assigned', 'generic',
    'instant_vote_created', 'request_created', 'request_rejected',
    'month_opened', 'payment_confirmed', 'event_created',
    'payment_claim_pending', 'chore_overdue',
    'vote_closed', 'instant_vote_result', 'request_promoted', 'month_closed',
    'event_updated', 'spending_added', 'member_joined', 'admin_granted',
    -- A rejected طلب put back to the group.
    'request_reopened'
  ));

comment on column public.notifications.type is 'Closed set of 25, mirrored 1:1 by the client''s notificationTypeSchema and its exhaustive TYPE_ICON Record. Adding a value here without adding its icon is a client typecheck failure, which is the point of the constraint.';

------------------------------------------------------------------------------
-- 2) rejected → open: clear the stale verdict, then tell everyone.
------------------------------------------------------------------------------
-- Everyone EXCEPT القايد who reopened it — they know. That deliberately
-- includes the proposer, who is the person most owed the news, having been told
-- their طلب was dead.
create function public.on_request_reopened()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  -- Both halves of §1 and §2 in the header: the rows are wrong now, and their
  -- dedupe keys would gag the next decision.
  delete from public.notifications
  where ref_id = new.id
    and type in ('request_approved', 'request_rejected', 'request_promoted');

  perform public.notify_all_except(
    actor    => (select auth.uid()),
    p_type   => 'request_reopened',
    p_title  => 'رجع الطلب',
    p_body   => '«' || new.title || '» رجع للتصويت — وافق أو لا',
    p_url    => '/requests/' || new.id::text,
    p_ref_id => new.id
  );

  return new;
end;
$$;

comment on function public.on_request_reopened() is 'AFTER UPDATE OF status on requests, rejected → open: deletes the now-false decision notifications for that request (which also frees their dedupe keys, so a SECOND rejection can notify) and tells every member except whoever reopened it that the طلب is votable again. security definer; trigger-only.';

revoke execute on function public.on_request_reopened() from public;
revoke execute on function public.on_request_reopened() from anon, authenticated;

create trigger requests_notify_reopened
  after update of status on public.requests
  for each row
  when (old.status = 'rejected' and new.status = 'open')
  execute function public.on_request_reopened();
