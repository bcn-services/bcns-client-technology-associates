-- 0018: TA tickets of Dec 26-28. Additive.

-- 1. Who may see income and expenses. New accounts start without it (an admin ticks it on /users);
--    everyone who already has a login keeps the access they have today. Admins always have it.
alter table profiles add column financeaccess boolean not null default false;
update profiles set financeaccess = true;

-- The app reads through the service role and checks in code (lib/auth/session.ts). These policies close the
-- direct route: a signed-in user calling the REST API with their own token.
do $$
declare t text;
begin
  foreach t in array array['tblexpenses', 'tblfundsrcvd', 'bank_transactions', 'tbl_scannedbillandcheck'] loop
    execute format('drop policy authenticated_all on %I', t);
    execute format($p$create policy finance_all on %I for all to authenticated
      using (exists (select 1 from profiles p where p.id = auth.uid() and (p.role = 'admin' or p.financeaccess)))
      with check (exists (select 1 from profiles p where p.id = auth.uid() and (p.role = 'admin' or p.financeaccess)))$p$, t);
  end loop;
end $$;

-- Same rule for scans attached to an income or expense row; every other document stays open to staff.
drop policy authenticated_all on tblscanneddocument;
create policy documents_finance on tblscanneddocument for all to authenticated
  using ((expenseid is null and incomeid is null)
    or exists (select 1 from profiles p where p.id = auth.uid() and (p.role = 'admin' or p.financeaccess)))
  with check ((expenseid is null and incomeid is null)
    or exists (select 1 from profiles p where p.id = auth.uid() and (p.role = 'admin' or p.financeaccess)));

-- 2. Last time each user opened each case, for the "Recent cases" list. No audit trigger: view history, not firm data.
create table case_opens (
  userid uuid not null references auth.users(id) on delete cascade,
  caseid integer not null references tblcase(caseid) on delete cascade,
  openedat timestamptz not null default now(),
  primary key (userid, caseid)
);
create index case_opens_recent_idx on case_opens (userid, openedat desc);
alter table case_opens enable row level security;
create policy case_opens_own on case_opens for all to authenticated
  using (userid = auth.uid()) with check (userid = auth.uid());

-- 3. A person whose hours are billed at their own rate on their own invoice line (the coming technician).
--    Everyone else's hours are scaled by billingfactor and billed together at the standard rate.
alter table tblbillingnames add column billseparately boolean not null default false;
