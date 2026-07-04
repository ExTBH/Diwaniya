-- Logging/editing spending is القايد-only now; every member still READS spending
-- and planned items. Marking a planned item "purchased" also creates a spending
-- row, so that path becomes admin-only too.
--
-- Column grants are unchanged (RLS is what gates rows): a non-admin simply has no
-- write policy on these tables anymore, so their inserts/updates are denied.

-- spending: drop member-write policies, keep admin ones, add admin insert.
drop policy if exists "spending_insert_member" on public.spending;
drop policy if exists "spending_update_own" on public.spending;
drop policy if exists "spending_delete_own" on public.spending;

create policy "spending_insert_admin"
  on public.spending for insert
  to authenticated
  with check (public.is_admin());

-- (spending_update_admin / spending_delete_admin from the original migration remain.)

-- planned_spending: marking purchased logs spending, so restrict the update to admin.
drop policy if exists "planned_spending_update_member" on public.planned_spending;

create policy "planned_spending_update_admin"
  on public.planned_spending for update
  to authenticated
  using (public.is_admin())
  with check (public.is_admin());
