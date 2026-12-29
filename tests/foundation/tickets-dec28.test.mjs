// Edge cases for 0018: finance access per role and verb, the upgrade backfill, case_opens ownership, billseparately.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readdirSync } from "node:fs";
import { join } from "node:path";
import { resetDb, sql, one, errorOf, insertSql, literal, syncSequences, DB_URL } from "./harness.mjs";
import { rows } from "./fixtures/rows.ts";

const ROOT = new URL("../..", import.meta.url).pathname;
const uid = (n) => `00000000-0000-4000-8000-0000000000${n}`;
const STAFF = uid("11"), ADMIN = uid("12"), GRANTED = uid("13"), NOPROFILE = uid("14"), DOOMED = uid("15");
const FINANCE = ["tblexpenses", "tblfundsrcvd", "bank_transactions"];
const PK = { tblexpenses: "expid", tblfundsrcvd: "fndsid", bank_transactions: "id" };
const CASE_ID = rows.find(([t]) => t === "tblcase")[1].caseid;

/** A full, valid new row for a finance table (fixture row minus its id and cross-links). */
let seq = 0;
function newRow(t) {
  const row = { ...rows.find(([name]) => name === t)[1] };
  delete row[PK[t]];
  if (t === "bank_transactions") { delete row.expid; delete row.fndsid; row.description = `qa ${++seq}`; }
  return row;
}

/** Run `q` as a REST caller would: role + jwt sub. Returns q's rows. */
function as(who, q) {
  const role = who === "anon" || who === "service_role" ? who : "authenticated";
  const sub = role === "authenticated" ? who : "";
  return sql(`set role ${role}; select set_config('request.jwt.claim.sub', '${sub}', false); ${q};`).slice(sub ? 1 : 0);
}
const asErr = (who, q) => { try { as(who, q); } catch (e) { return String(e.stderr ?? e.message); } };
const count = (who, t, where = "true") => Number(as(who, `select count(*) from ${t} where ${where}`)[0][0]);
const affected = (who, dml) => Number(as(who, `with x as (${dml} returning 1) select count(*) from x`)[0][0]);

before(() => {
  resetDb();
  sql(rows.map(([t, r]) => insertSql(t, r)).join("\n"));
  syncSequences();
  for (const [id, role, financeaccess] of [[STAFF, "staff", false], [ADMIN, "admin", false], [GRANTED, "staff", true]]) {
    sql(`insert into auth.users (id, email) values ('${id}','${id}@example.test');`);
    sql(insertSql("profiles", { id, email: `${id}@example.test`, role, financeaccess }));
  }
  for (const id of [NOPROFILE, DOOMED]) sql(`insert into auth.users (id, email) values ('${id}','${id}@example.test');`);
});

for (const t of FINANCE) {
  for (const [label, who] of [["anon", "anon"], ["staff without access", STAFF], ["signed-in user with no profile", NOPROFILE]]) {
    test(`${t}: ${label} can select/insert/update/delete nothing`, () => {
      const total = Number(one(`select count(*) from ${t}`));
      assert.ok(total > 0, "there must be a row to hide");
      const row = newRow(t);
      assert.equal(count(who, t), 0);
      assert.match(asErr(who, insertSql(t, row).slice(0, -1)) ?? "", /row-level security/);
      assert.equal(affected(who, `update ${t} set ${PK[t] === "id" ? "description = description" : `${PK[t]} = ${PK[t]}`}`), 0);
      assert.equal(affected(who, `delete from ${t}`), 0);
      assert.equal(Number(one(`select count(*) from ${t}`)), total);
    });
  }
  for (const [label, who] of [["admin (financeaccess=false)", ADMIN], ["staff with access", GRANTED], ["service_role", "service_role"]]) {
    test(`${t}: ${label} can select/insert/update/delete`, () => {
      const row = newRow(t);
      const cols = Object.keys(row);
      assert.ok(count(who, t) > 0);
      const [[id]] = as(who, `insert into ${t} (${cols}) values (${cols.map((c) => literal(row[c]))}) returning ${PK[t]}`);
      const set = `${cols[1]} = ${cols[1]}`;
      assert.equal(affected(who, `update ${t} set ${set} where ${PK[t]} = ${id}`), 1);
      assert.equal(affected(who, `delete from ${t} where ${PK[t]} = ${id}`), 1);
    });
  }
}

test("tblbills stays readable to every signed-in user, profile or not, and not to anon", () => {
  const total = Number(one("select count(*) from tblbills"));
  assert.ok(total > 0);
  for (const who of [STAFF, GRANTED, ADMIN, NOPROFILE]) assert.equal(count(who, "tblbills"), total);
  assert.equal(count("anon", "tblbills"), 0);
});

test("staff cannot get financeaccess by update, upsert, delete+insert or a new profile", () => {
  for (const who of [STAFF, NOPROFILE]) {
    assert.equal(affected(who, `update profiles set financeaccess = true where id = '${who}'`), 0);
    assert.equal(affected(who, `update profiles set role = 'admin' where id = '${who}'`), 0);
    const insert = `insert into profiles (id, email, role, financeaccess) values ('${who}','q@example.test','staff',true)`;
    assert.match(asErr(who, insert) ?? "", /row-level security/);
    assert.match(asErr(who, `${insert} on conflict (id) do update set financeaccess = true`) ?? "", /row-level security/);
    assert.equal(affected(who, `delete from profiles where id = '${who}'`), 0);
  }
  assert.equal(one(`select financeaccess::text || role from profiles where id = '${STAFF}'`), "falsestaff");
  assert.equal(one(`select count(*) from profiles where id = '${NOPROFILE}'`), "0");
});

test("revoking financeaccess closes the tables again; financeaccess is not null", () => {
  sql(`update profiles set financeaccess = false where id = '${GRANTED}'`);
  for (const t of FINANCE) assert.equal(count(GRANTED, t), 0);
  sql(`update profiles set financeaccess = true where id = '${GRANTED}'`);
  assert.match(errorOf(`update profiles set financeaccess = null where id = '${STAFF}'`) ?? "", /not-null/);
});

test("case_opens: own rows only, for every verb; anon nothing; service_role all", () => {
  const open = (u) => `insert into case_opens (userid, caseid) values ('${u}', ${CASE_ID})`;
  as(STAFF, open(STAFF));
  as(ADMIN, open(ADMIN));
  for (const [me, other] of [[STAFF, ADMIN], [ADMIN, STAFF]]) {
    assert.deepEqual(as(me, "select userid from case_opens"), [[me]]);
    assert.equal(affected(me, `update case_opens set openedat = now() where userid = '${other}'`), 0);
    assert.equal(affected(me, `delete from case_opens where userid = '${other}'`), 0);
    assert.match(asErr(me, open(other)) ?? "", /row-level security/);
    assert.match(asErr(me, `${open(other)} on conflict (userid, caseid) do update set openedat = now()`) ?? "", /row-level security/);
    assert.match(asErr(me, `update case_opens set userid = '${GRANTED}' where userid = '${me}'`) ?? "", /row-level security/);
  }
  // Re-opening is an upsert on the primary key.
  assert.equal(affected(STAFF, `${open(STAFF)} on conflict (userid, caseid) do update set openedat = now()`), 1);
  assert.equal(count("anon", "case_opens"), 0);
  assert.match(asErr("anon", open(STAFF)) ?? "", /row-level security/);
  assert.equal(affected("anon", "delete from case_opens"), 0);
  assert.equal(count("service_role", "case_opens"), 2);
  assert.equal(affected(STAFF, "delete from case_opens"), 1);
  assert.equal(count("service_role", "case_opens"), 1);
  sql("delete from case_opens");
});

test("case_opens rows go away with the case or the user", () => {
  const NEW_CASE = 987654;
  sql(insertSql("tblcase", { ...rows.find(([t]) => t === "tblcase")[1], caseid: NEW_CASE }));
  sql(`insert into case_opens (userid, caseid) values ('${DOOMED}', ${CASE_ID}), ('${DOOMED}', ${NEW_CASE}), ('${STAFF}', ${NEW_CASE}), ('${STAFF}', ${CASE_ID})`);
  sql(`delete from tblcase where caseid = ${NEW_CASE}`);
  assert.equal(one(`select count(*) from case_opens where caseid = ${NEW_CASE}`), "0");
  assert.equal(one("select count(*) from case_opens"), "2");
  sql(`delete from auth.users where id = '${DOOMED}'`);
  assert.deepEqual(sql("select userid from case_opens"), [[STAFF]]);
});

test("tblbillingnames.billseparately defaults false and is not null", () => {
  assert.equal(one("select count(*) from tblbillingnames where billseparately"), "0");
  sql(insertSql("tblbillingnames", { personid: 77, initials: "QA", billingfactor: 0.5 }));
  assert.equal(one("select billseparately from tblbillingnames where personid = 77"), "f");
  assert.match(errorOf("update tblbillingnames set billseparately = null where personid = 77") ?? "", /not-null/);
});

// --- upgrade path: a database that already has logins when 0018 arrives ---
const UP_URL = `${DB_URL}_upgrade`;
const ADMIN_URL = DB_URL.replace(/\/[^/]*$/, "/postgres");
const UP_NAME = UP_URL.slice(UP_URL.lastIndexOf("/") + 1);
const psql = (url, args, input) => execFileSync("psql", ["-X", "-q", "-v", "ON_ERROR_STOP=1", "-d", url, ...args], { input, encoding: "utf8", stdio: ["pipe", "pipe", "pipe"] });
after(() => psql(ADMIN_URL, [], `drop database if exists ${UP_NAME};`));

test("applying 0018 over existing profiles grants them all access; later profiles default to false", () => {
  psql(ADMIN_URL, [], `drop database if exists ${UP_NAME}; create database ${UP_NAME};`);
  psql(UP_URL, ["-f", join(ROOT, "tests/foundation/local-supabase-stub.sql")]);
  const dir = join(ROOT, "supabase/migrations");
  const files = readdirSync(dir).filter((f) => f.endsWith(".sql")).sort();
  const apply = (keep) => files.filter(keep).forEach((f) => psql(UP_URL, ["-f", join(dir, f)]));
  apply((f) => f < "0018");
  psql(UP_URL, [], `
    insert into auth.users (id) values ('${STAFF}'), ('${ADMIN}'), ('${GRANTED}');
    insert into profiles (id, email, role) values ('${STAFF}','s@example.test','staff'), ('${ADMIN}','a@example.test','admin');
    insert into tblbillingnames (personid, initials, billingfactor) values (1, 'KJS', 1.0);`);
  apply((f) => f >= "0018");
  psql(UP_URL, [], `insert into profiles (id, email, role) values ('${GRANTED}','n@example.test','staff');`);
  const q = (s) => psql(UP_URL, ["-At"], s).trim();
  assert.equal(q(`select string_agg(financeaccess::text, ',' order by id) from profiles`), "true,true,false");
  assert.equal(q("select billseparately from tblbillingnames where personid = 1"), "f");
});
