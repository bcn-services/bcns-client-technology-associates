-- 0019: the bill rate card, edited at /bills/rates (TA ticket 36). Additive: one new table.
-- A rate applies from `effectivefrom` until the next row starts, so periods can't overlap or leave gaps.
create table billing_rates (
  effectivefrom date primary key,
  standard numeric(10,2) not null check (standard > 0),
  testimony numeric(10,2) not null check (testimony > 0)
);

-- Admin-only read; the app reads and writes through the service role and checks the role in code.
alter table billing_rates enable row level security;
create policy billing_rates_select_admin on billing_rates
  for select to authenticated
  using (exists (select 1 from profiles p where p.id = auth.uid() and p.role = 'admin'));
create trigger audit after insert or update or delete on billing_rates
  for each row execute function audit_row();

-- Starting card: the year comments in the legacy modBillingAndServAuth.bas.
insert into billing_rates (effectivefrom, standard, testimony) values
  ('2000-01-01', 350, 400),
  ('2022-01-01', 375, 425),
  ('2023-01-01', 400, 450),
  ('2024-01-01', 415, 470),
  ('2025-01-01', 435, 490),
  ('2026-01-01', 475, 535);
