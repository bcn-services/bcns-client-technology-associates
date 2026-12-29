/**
 * Unit checks for the item-6 guards in lib/auth/users.ts: an in-memory fake of the
 * slice of the Supabase query builder they use. No network.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { deactivateUser, setUserRole, setBillingPerson, setFinanceAccess, onlyForbidden } from "../../lib/auth/users.ts";

/**
 * Fake db. `countErrorAt` = set of admin-count call numbers that error; `afterDelete` /
 * `afterUpdate` run right after the mutation (to simulate a concurrent removal).
 */
function fakeDb(rows, { billing = [], countErrorAt = new Set(), afterDelete, afterUpdate, beforeMutate, insertError = null, banError = null } = {}) {
  const tables = { profiles: rows.map((r) => ({ createdat: "t0", personid: null, ...r })), tblbillingnames: billing };
  const calls = { authDelete: 0, bans: [], inserts: [], counts: 0, deletes: 0, updates: 0 };
  const db = {
    auth: { admin: {
      deleteUser: async () => (calls.authDelete++, { error: null }),
      updateUserById: async (id, attrs) => (calls.bans.push([id, attrs.ban_duration]), { error: banError ? { message: banError } : null }),
    } },
    from(table) {
      const filters = [];
      let op = "select", payload, countMode = false;
      // Postgres uuid equality ignores case and {braces}; mirror that for "id".
      const pgId = (x) => String(x).toLowerCase().replace(/[{}]/g, "");
      const match = () => tables[table].filter((r) => filters.every(([k, v]) => (k === "id" ? pgId(r[k]) === pgId(v) : r[k] === v)));
      const run = async (shape) => {
        if (op === "select" && countMode) {
          const n = ++calls.counts;
          if (countErrorAt.has(n)) return { count: null, error: { message: "boom" } };
          return { count: match().length, error: null };
        }
        if (op === "select") {
          const hit = match();
          return shape === "single" ? { data: hit[0] ?? null, error: null } : { data: hit, error: null };
        }
        if (op === "delete" || op === "update") beforeMutate?.(tables, op, payload);
        if (op === "delete") {
          calls.deletes++;
          const hit = match();
          tables[table] = tables[table].filter((r) => !hit.includes(r));
          afterDelete?.(tables);
          return { data: hit.map((r) => ({ id: r.id })), error: null };
        }
        if (op === "update") {
          calls.updates++;
          const hit = match();
          for (const r of hit) Object.assign(r, payload);
          afterUpdate?.(tables, payload);
          return { data: hit.map((r) => ({ id: r.id })), error: null };
        }
      };
      const q = {
        select(_c, opts) { if (opts?.count) countMode = true; return q; },
        eq(k, v) { filters.push([k, v]); return q; },
        delete() { op = "delete"; return q; },
        update(p) { op = "update"; payload = p; return q; },
        insert(row) {
          calls.inserts.push(row);
          if (!insertError) tables[table].push({ ...row });
          return Promise.resolve({ error: insertError ? { message: insertError } : null });
        },
        maybeSingle: () => run("single"),
        then: (res, rej) => run("many").then(res, rej),
      };
      return q;
    },
  };
  return { db, tables, calls };
}

const ids = (t) => t.profiles.map((r) => r.id).sort();

test("deactivate: self refused, row kept", async () => {
  const { db, tables, calls } = fakeDb([{ id: "a", role: "admin" }, { id: "b", role: "admin" }]);
  const r = await deactivateUser(db, "a", "a");
  assert.equal(r.ok, false);
  assert.match(r.error, /own account/);
  assert.deepEqual(ids(tables), ["a", "b"]);
  assert.equal(calls.deletes, 0);
  assert.deepEqual(calls.bans, []);
});

test("deactivate: missing actor or target id refused", async () => {
  const { db, tables } = fakeDb([{ id: "a", role: "admin" }, { id: "b", role: "staff" }]);
  for (const [actor, target] of [[null, "b"], ["a", ""], [undefined, undefined]]) {
    assert.equal((await deactivateUser(db, actor, target)).ok, false);
  }
  assert.deepEqual(ids(tables), ["a", "b"]);
});

test("deactivate: exactly one admin → refused; promote second, then deactivating the first succeeds", async () => {
  const { db, tables, calls } = fakeDb([{ id: "a", role: "admin" }, { id: "b", role: "staff" }]);
  const r = await deactivateUser(db, "b", "a");
  assert.equal(r.ok, false);
  assert.match(r.error, /last remaining admin/);
  assert.deepEqual(ids(tables), ["a", "b"]);
  assert.equal(calls.deletes, 0, "pre-check did not stop the delete");
  assert.deepEqual(calls.bans, [], "last-admin refusal banned the user");

  assert.equal((await setUserRole(db, "b", "admin")).ok, true);
  const r2 = await deactivateUser(db, "b", "a");
  assert.equal(r2.ok, true, JSON.stringify(r2));
  assert.deepEqual(ids(tables), ["b"]);
  assert.equal(calls.authDelete, 0, "auth.users delete was called");
  assert.deepEqual(calls.bans, [["a", "876000h"]]);
});

test("deactivate: admin count error → refused, row kept", async () => {
  const { db, tables } = fakeDb([{ id: "a", role: "admin" }, { id: "b", role: "admin" }], { countErrorAt: new Set([1]) });
  const r = await deactivateUser(db, "a", "b");
  assert.equal(r.ok, false);
  assert.match(r.error, /confirm another admin/, "refused for the wrong reason — null-count check not firing");
  assert.deepEqual(ids(tables), ["a", "b"]);
});

test("deactivate: race — post-delete recount is zero → row restored intact, refused", async () => {
  // Concurrent deactivation removes the other admin between our pre-check and our recount.
  const { db, tables, calls } = fakeDb([{ id: "a", role: "admin", email: "a@x", createdat: "t-a" }, { id: "b", role: "admin" }, { id: "s", role: "staff" }], {
    afterDelete: (t) => { t.profiles = t.profiles.filter((r) => r.id !== "a"); },
  });
  const r = await deactivateUser(db, "s", "b");
  assert.equal(r.ok, false);
  assert.deepEqual(calls.inserts.map((x) => x.id), ["b"], "deleted row not re-inserted");
  assert.deepEqual(calls.bans, [], "recount-undo path banned the user");
  assert.ok(tables.profiles.some((x) => x.id === "b" && x.role === "admin"));
  assert.equal(calls.authDelete, 0);
});

test("deactivate: post-delete recount errors → row restored, refused, never banned", async () => {
  const { db, tables, calls } = fakeDb([{ id: "a", role: "admin" }, { id: "b", role: "admin" }], { countErrorAt: new Set([2]) });
  const r = await deactivateUser(db, "a", "b");
  assert.equal(r.ok, false);
  assert.deepEqual(ids(tables), ["a", "b"]);
  assert.deepEqual(calls.bans, []);
});

test("deactivate: not found / changed-meanwhile / no-op refusals never ban", async () => {
  const missing = fakeDb([{ id: "a", role: "admin" }]);
  assert.equal((await deactivateUser(missing.db, "a", "zzz")).ok, false);
  const promoted = fakeDb([{ id: "a", role: "admin" }, { id: "s", role: "staff" }], { beforeMutate: (t) => { t.profiles.find((r) => r.id === "s").role = "admin"; } });
  assert.equal((await deactivateUser(promoted.db, "a", "s")).ok, false);
  assert.deepEqual([...missing.calls.bans, ...promoted.calls.bans], []);
});

test("deactivate: ban failure keeps the profile deleted and surfaces a warning", async () => {
  const { db, tables, calls } = fakeDb([{ id: "a", role: "admin" }, { id: "s", role: "staff", email: "s@x" }], { banError: "boom" });
  const r = await deactivateUser(db, "a", "s");
  assert.equal(r.ok, true);
  assert.match(r.message, /blocking their login failed/);
  assert.deepEqual(ids(tables), ["a"], "profile must stay deleted after ban failure");
  assert.deepEqual(calls.inserts, []);
  assert.deepEqual(calls.bans, [["s", "876000h"]]);
});

test("deactivate: staff target skips admin guard and never touches auth.users", async () => {
  const { db, tables, calls } = fakeDb([{ id: "a", role: "admin" }, { id: "s", role: "staff" }]);
  assert.equal((await deactivateUser(db, "a", "s")).ok, true);
  assert.deepEqual(ids(tables), ["a"]);
  assert.equal(calls.authDelete, 0);
  assert.deepEqual(calls.bans, [["s", "876000h"]], "target not banned after delete");
});

test("role: only admin|staff accepted", async () => {
  const { db, tables } = fakeDb([{ id: "a", role: "admin" }, { id: "b", role: "staff" }]);
  for (const bad of ["Admin", "owner", "", null, "admin "]) assert.equal((await setUserRole(db, "b", bad)).ok, false);
  assert.equal(tables.profiles.find((r) => r.id === "b").role, "staff");
});

test("role: demoting the last admin refused; count error refused", async () => {
  const one = fakeDb([{ id: "a", role: "admin" }, { id: "b", role: "staff" }]);
  assert.equal((await setUserRole(one.db, "a", "staff")).ok, false);
  assert.equal(one.tables.profiles.find((r) => r.id === "a").role, "admin");
  assert.equal(one.calls.updates, 0, "pre-check did not stop the update");

  const err = fakeDb([{ id: "a", role: "admin" }, { id: "b", role: "admin" }], { countErrorAt: new Set([1]) });
  const e = await setUserRole(err.db, "a", "staff");
  assert.equal(e.ok, false);
  assert.match(e.error, /confirm another admin/);
  assert.equal(err.tables.profiles.find((r) => r.id === "a").role, "admin");
});

test("role: race — concurrent demotion leaves zero admins → reverted, refused", async () => {
  const { db, tables } = fakeDb([{ id: "a", role: "admin" }, { id: "b", role: "admin" }], {
    afterUpdate: (t, p) => { if (p.role === "staff") t.profiles.find((r) => r.id === "a").role = "staff"; },
  });
  assert.equal((await setUserRole(db, "b", "staff")).ok, false);
  assert.equal(tables.profiles.find((r) => r.id === "b").role, "admin");
});

test("billing person: valid personid written, empty → null, unknown/garbage refused", async () => {
  const { db, tables } = fakeDb([{ id: "a", role: "admin", personid: null }], { billing: [{ personid: 7, initials: "JD" }] });
  const row = () => tables.profiles.find((r) => r.id === "a");
  assert.equal((await setBillingPerson(db, "a", "7")).ok, true);
  assert.equal(row().personid, 7);
  for (const bad of ["8", "7; drop", "-1", "1e3"]) assert.equal((await setBillingPerson(db, "a", bad)).ok, false, bad);
  assert.equal(row().personid, 7);
  assert.equal((await setBillingPerson(db, "a", "")).ok, true);
  assert.equal(row().personid, null);
});

// ---------------------------------------------------------------------------
// QA additions (item 6): real interleaving, partial state, action auth wiring.
// ---------------------------------------------------------------------------
import { readFileSync } from "node:fs";

test("qa: two concurrent deactivations of the last two admins leave ≥1 admin, auth untouched", async () => {
  const { db, tables, calls } = fakeDb([{ id: "a", role: "admin" }, { id: "b", role: "admin" }]);
  const [r1, r2] = await Promise.all([deactivateUser(db, "a", "b"), deactivateUser(db, "b", "a")]);
  const admins = tables.profiles.filter((r) => r.role === "admin").length;
  assert.ok(admins >= 1, `0 admins left: ${JSON.stringify([r1, r2])}`);
  assert.ok(!(r1.ok && r2.ok), "both deactivations reported success");
  assert.equal(calls.authDelete, 0);
});

test("qa: two concurrent demotions of the last two admins leave ≥1 admin", async () => {
  const { db, tables } = fakeDb([{ id: "a", role: "admin" }, { id: "b", role: "admin" }]);
  await Promise.all([setUserRole(db, "a", "staff"), setUserRole(db, "b", "staff")]);
  assert.ok(tables.profiles.some((r) => r.role === "admin"), "both demoted");
});

test("qa: failed restore after a zero recount is refused loudly, never reported ok", async () => {
  const { db } = fakeDb([{ id: "a", role: "admin" }, { id: "b", role: "admin" }, { id: "s", role: "staff" }], {
    afterDelete: (t) => { t.profiles = t.profiles.filter((r) => r.id !== "a"); },
    insertError: "restore failed",
  });
  const r = await deactivateUser(db, "s", "b");
  assert.equal(r.ok, false);
  assert.match(r.error, /contact support/);
});

test("qa: self-deactivation refused before any DB read", async () => {
  const db = { from() { throw new Error("db touched"); }, auth: { admin: { deleteUser() { throw new Error("auth touched"); } } } };
  const r = await deactivateUser(db, "a", "a");
  assert.equal(r.ok, false);
  assert.match(r.error, /own account/);
});

test("qa: every item-6 server action calls requireSession('admin') as its first statement", () => {
  const src = readFileSync(new URL("../../app/(auth)/users/actions.ts", import.meta.url), "utf8");
  for (const name of ["setRoleAction", "setBillingPersonAction", "setFinanceAccessAction", "deactivateAction"]) {
    const body = src.split(`export async function ${name}(`)[1]?.split("\n}")[0] ?? "";
    const first = body.split("{").slice(1).join("{").trim().split("\n")[0];
    // Forbidden → clean refusal; the check itself is still the first statement.
    assert.match(first, /^(if \(!\(|const session = )await requireSession\("admin"\)\.catch\(onlyForbidden\)/, `${name} first statement: ${first}`);
  }
});

// ---------------------------------------------------------------------------
// Attempt-2 review fixes.
// ---------------------------------------------------------------------------

test("fix1: own id in a different case/braces is refused as self, row kept", async () => {
  for (const variant of ["A", "{a}", " A "]) {
    const { db, tables, calls } = fakeDb([{ id: "a", role: "admin" }, { id: "b", role: "admin" }]);
    const r = await deactivateUser(db, "a", variant);
    assert.equal(r.ok, false, variant);
    assert.match(r.error, /own account/, variant);
    assert.deepEqual(ids(tables), ["a", "b"]);
    assert.equal(calls.deletes, 0);
  }
});

test("fix1: post-load check refuses when the DB row is the actor even if strings differ", async () => {
  // e.g. hyphen-less uuid form: string canon misses it, only the loaded row.id catches it.
  const { db, tables, calls } = fakeDb([{ id: "a", role: "admin" }, { id: "b", role: "admin" }]);
  const realFrom = db.from.bind(db);
  db.from = (t) => { const q = realFrom(t); const eq = q.eq; q.eq = (k, v) => eq(k, k === "id" && v === "alias-of-a" ? "a" : v); return q; };
  const r = await deactivateUser(db, "a", "alias-of-a");
  assert.equal(r.ok, false);
  assert.match(r.error, /own account/);
  assert.deepEqual(ids(tables), ["a", "b"]);
  assert.equal(calls.deletes, 0);
});

test("fix2: target promoted between read and delete is not deleted; refused as changed", async () => {
  const { db, tables } = fakeDb([{ id: "a", role: "admin" }, { id: "b", role: "staff" }], {
    beforeMutate: (t, op) => { if (op === "delete") t.profiles.find((r) => r.id === "b").role = "admin"; },
  });
  const r = await deactivateUser(db, "a", "b");
  assert.equal(r.ok, false);
  assert.match(r.error, /changed meanwhile/);
  assert.ok(tables.profiles.some((r) => r.id === "b" && r.role === "admin"), "promoted target was deleted");
});

test("fix3+4: demotion revert matching 0 rows is reported as a failed undo, not a clean refusal", async () => {
  const { db } = fakeDb([{ id: "a", role: "admin" }, { id: "b", role: "admin" }], {
    // Concurrently: a is demoted and b's row is deleted, so recount = 0 and the revert hits nothing.
    afterUpdate: (t, p) => {
      if (p.role !== "staff") return;
      t.profiles.find((r) => r.id === "a").role = "staff";
      t.profiles = t.profiles.filter((r) => r.id !== "b");
    },
  });
  const r = await setUserRole(db, "b", "staff");
  assert.equal(r.ok, false);
  assert.match(r.error, /went through, but undoing it failed.*[Cc]ontact support/);
});

test("fix4: failed deactivation restore says the change stands and the undo failed", async () => {
  const { db } = fakeDb([{ id: "a", role: "admin" }, { id: "b", role: "admin" }, { id: "s", role: "staff" }], {
    afterDelete: (t) => { t.profiles = t.profiles.filter((r) => r.id !== "a"); },
    insertError: "restore failed",
  });
  const r = await deactivateUser(db, "s", "b");
  assert.match(r.error, /went through, but undoing it failed/);
  assert.doesNotMatch(r.error, /was undone/);
});

test("fix6: onlyForbidden maps ForbiddenError to null and rethrows everything else (redirect)", () => {
  const forbidden = Object.assign(new Error("admin required"), { name: "ForbiddenError" });
  assert.equal(onlyForbidden(forbidden), null);
  const redirect = Object.assign(new Error("NEXT_REDIRECT"), { digest: "NEXT_REDIRECT;replace;/login;307;" });
  assert.throws(() => onlyForbidden(redirect), (e) => e === redirect);
  assert.throws(() => onlyForbidden("x"));
});

test("fix7: /users page degrades to an empty billing list instead of throwing", () => {
  const src = readFileSync(new URL("../../app/(auth)/users/page.tsx", import.meta.url), "utf8");
  assert.doesNotMatch(src, /throw new Error\(`tblbillingnames/);
  assert.match(src, /billingError \? \[\]/);
});

test("finance access: written for a staff row (conditional on the role read), refused for an admin", async () => {
  const { db, tables, calls } = fakeDb([{ id: "a", role: "admin", email: "a@x" }, { id: "s", role: "staff", email: "s@x", financeaccess: false }]);
  assert.deepEqual(await setFinanceAccess(db, "s", true), { ok: true, message: "s@x can now see income and expenses." });
  assert.equal(tables.profiles[1].financeaccess, true);
  assert.equal((await setFinanceAccess(db, "s", false)).ok, true);
  assert.equal(tables.profiles[1].financeaccess, false);
  const admin = await setFinanceAccess(db, "a", false);
  assert.match(admin.error, /Admins can always/);
  assert.equal(calls.updates, 2);
});

test("finance access: a role that changes meanwhile is not overwritten", async () => {
  const { db, tables } = fakeDb([{ id: "s", role: "staff", email: "s@x", financeaccess: false }], { beforeMutate: (t) => (t.profiles[0].role = "admin") });
  const r = await setFinanceAccess(db, "s", true);
  assert.match(r.error, /changed meanwhile/);
  assert.equal(tables.profiles[0].financeaccess, false);
});
