import { test, before } from "node:test";
import assert from "node:assert/strict";
import { resetDb, sql, one, errorOf, insertSql, syncSequences } from "./harness.mjs";
import { rows } from "./fixtures/rows.ts";

const STAFF_ID = "00000000-0000-4000-8000-000000000001";
const ADMIN_ID = "00000000-0000-4000-8000-000000000002";

before(() => {
  resetDb();
  sql(rows.map(([t, r]) => insertSql(t, r)).join("\n"));
  syncSequences();
  sql(`insert into auth.users (id, email) values ('${STAFF_ID}','staff@example.test'), ('${ADMIN_ID}','admin@example.test');`);
  sql(insertSql("profiles", { id: STAFF_ID, email: "staff@example.test", role: "staff" }));
  sql(insertSql("profiles", { id: ADMIN_ID, email: "admin@example.test", role: "admin" }));
});

test("authenticated_all sits on all 19 tables that are not profiles, audit_log, case_opens, documents or finance; RLS is on everywhere", () => {
  const withPolicy = sql("select tablename from pg_policies where schemaname='public' and policyname='authenticated_all' order by 1").map((r) => r[0]);
  assert.equal(withPolicy.length, 19); // 21 + tblbilllines (0009) + tickets (0013) + ticket_messages (0014) - 4 finance tables and documents (0018)
  assert.ok(!withPolicy.includes("profiles"));
  assert.ok(!withPolicy.includes("audit_log"));

  const tables = sql("select tablename from pg_tables where schemaname='public'").map((r) => r[0]);
  for (const t of tables) {
    assert.equal(one(`select relrowsecurity from pg_class where oid = '${t}'::regclass`), "t", `${t} rls not enabled`);
  }
});

test("role check rejects 'owner'; personid may be null", () => {
  const err = errorOf(`
    insert into auth.users (id, email) values ('00000000-0000-4000-8000-000000000099','bad@example.test');
    insert into profiles (id, email, role) values ('00000000-0000-4000-8000-000000000099','bad@example.test','owner');
  `);
  assert.match(err ?? "", /violates check constraint/);
  assert.equal(one(`select count(*) from profiles where id = '${STAFF_ID}' and personid is null`), "1");
});

test("as anon, tblcase reads return 0 rows or permission denied", () => {
  try {
    const result = sql("set role anon; select count(*) from tblcase; reset role;");
    assert.equal(result[0][0], "0");
  } catch (e) {
    assert.match(String(e.stderr ?? e.message), /permission denied/);
  }
});

test("profiles: staff cannot insert a profile, admin can", () => {
  // set_config(...,false) so the session-scoped GUC survives past the SELECT's own
  // implicit transaction, into the following INSERT within the same psql session/call.
  const asStaff = `
    set role authenticated;
    select set_config('request.jwt.claim.sub', '${STAFF_ID}', false);
    insert into profiles (id, email, role) values ('00000000-0000-4000-8000-000000000003','x@example.test','staff');
    reset role;
  `;
  assert.match(errorOf(asStaff) ?? "", /row-level security/);

  const asAdmin = `
    insert into auth.users (id, email) values ('00000000-0000-4000-8000-000000000004','y@example.test');
    set role authenticated;
    select set_config('request.jwt.claim.sub', '${ADMIN_ID}', false);
    insert into profiles (id, email, role) values ('00000000-0000-4000-8000-000000000004','y@example.test','staff');
    reset role;
  `;
  assert.equal(errorOf(asAdmin), undefined);
});

test("income, expense and bank rows need finance access; bills do not (0018)", () => {
  const as = (id, q) => sql(`set role authenticated; select set_config('request.jwt.claim.sub', '${id}', false); ${q}; reset role;`).at(-1)[0];
  const FINANCE = ["tblexpenses", "tblfundsrcvd", "bank_transactions", "tbl_scannedbillandcheck"];
  assert.equal(one(`select financeaccess from profiles where id = '${STAFF_ID}'`), "f", "a new account starts without it");
  for (const t of FINANCE) {
    assert.equal(as(STAFF_ID, `select count(*) from ${t}`), "0", `${t} hidden from staff`);
    assert.notEqual(as(ADMIN_ID, `select count(*) from ${t}`), "0", `${t} open to admin`);
  }
  assert.notEqual(as(STAFF_ID, "select count(*) from tblbills"), "0", "bills stay visible");
  // Staff cannot switch it on for themselves (profiles_update_admin): the update matches no row.
  as(STAFF_ID, `update profiles set financeaccess = true where id = '${STAFF_ID}'; select 1`);
  assert.equal(one(`select financeaccess from profiles where id = '${STAFF_ID}'`), "f");
  sql(`update profiles set financeaccess = true where id = '${STAFF_ID}'`);
  for (const t of FINANCE) assert.notEqual(as(STAFF_ID, `select count(*) from ${t}`), "0", `${t} open once granted`);
  sql(`update profiles set financeaccess = false where id = '${STAFF_ID}'`);
});

test("scans tied to income or expenses need finance access; other documents do not (0018)", () => {
  const exp = one("select min(expid) from tblexpenses"), inc = one("select min(fndsid) from tblfundsrcvd");
  sql(`insert into tblscanneddocument (id, expenseid, incomeid, description) values
    (9901, ${exp}, null, 'exp scan'), (9902, null, ${inc}, 'inc scan'), (9903, null, null, 'case scan')`);
  const as = (id, q) => `set role authenticated; select set_config('request.jwt.claim.sub', '${id}', false); ${q}; reset role;`;
  const seen = (id) => sql(as(id, "select coalesce(string_agg(id::text, ',' order by id), '') from tblscanneddocument where id > 9900")).at(-1)[0];
  assert.equal(seen(STAFF_ID), "9903");
  assert.equal(seen(ADMIN_ID), "9901,9902,9903");
  assert.match(errorOf(as(STAFF_ID, `update tblscanneddocument set expenseid = ${exp} where id = 9903`)) ?? "", /row-level security/);
});
