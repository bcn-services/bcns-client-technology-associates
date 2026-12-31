// Ticket 36: the editable rate card (lib/bills/rate-card.ts, lib/bills/rates.ts) and ticket 31's grouping numbers.
import { test } from "node:test";
import assert from "node:assert/strict";
import { defaultRates, rateOn, testimonyFor } from "../../lib/bills/rates.ts";
import { loadRateCard, listRates, parseRate, periodText, rateErrorMessage, runSaveRate } from "../../lib/bills/rate-card.ts";
import { initialValues, renumber, finalLines, testimonyText } from "../../lib/bills/finalize-model.ts";
import { priceBill } from "../../lib/bills/lines.ts";
import { CARD, RATE_ROWS } from "./rate-card-fixture.mjs";

const usd = (bill, start, card = CARD) => { const r = defaultRates(bill, start, card); return [r.standard / 100, r.testimony / 100]; };

test("the case start year sets the rate until the case is over 2 years old; then the bill date does", () => {
  assert.deepEqual(usd("2026-09-01", "2026-07-14"), [475, 535], "2026 start: the reported bug charged 435");
  assert.deepEqual(usd("2026-12-31", "2025-06-01"), [435, 490], "2025 start keeps 435 while under 2 years");
  assert.deepEqual(usd("2026-09-01", "2023-05-01"), [475, 535], "2023 start is over 2 years old: current rate");
  assert.deepEqual(usd("2026-05-01", "2024-05-01"), [415, 470], "exactly 2 years: still the start rate");
  assert.deepEqual(usd("2026-05-02", "2024-05-01"), [475, 535], "one day over: the bill date's rate");
});

test("a rate starts on its own date; dates outside the card use the nearest row", () => {
  assert.equal(rateOn(CARD, "2024-12-31").standard, 41_500);
  assert.equal(rateOn(CARD, "2025-01-01").standard, 43_500);
  assert.equal(rateOn(CARD, "2025-01-01T00:00:00Z").standard, 43_500);
  assert.equal(rateOn(CARD, "1998-04-01").standard, 35_000);
  assert.equal(rateOn(CARD, "2031-04-01").standard, 47_500);
  assert.throws(() => rateOn([], "2026-01-01"), /empty/);
});

test("adding a 2027 rate changes 2027 starts and old cases billed in 2027, and nothing else", () => {
  const next = [...CARD, { from: "2027-01-01", standard: 49_500, testimony: 56_000 }];
  assert.deepEqual(usd("2027-02-01", "2027-01-15", next), [495, 560]);
  assert.deepEqual(usd("2027-02-01", "2024-01-15", next), [495, 560]);
  assert.deepEqual(usd("2027-02-01", "2026-01-15", next), [475, 535]);
  assert.equal(testimonyFor(next, 49_500), 56_000);
  assert.equal(testimonyText(next, "495.00"), "560.00");
  assert.equal(testimonyText(CARD, "495.00"), "", "no pair on the card: must be typed");
});

test("two periods with the same standard rate: testimony comes from the newer one", () => {
  assert.equal(testimonyFor([...CARD, { from: "2027-01-01", standard: 47_500, testimony: 60_000 }], 47_500), 60_000);
});

/** A one-table fake that applies eq filters, enforces the primary key, and stores what it is given. */
function rateDb(rows = RATE_ROWS) {
  const db = { rows: rows.map((r) => ({ ...r })), calls: 0, from() {
    db.calls++;
    let op = "select", val; const eqs = [];
    const run = () => {
      const hit = (r) => eqs.every(([k, v]) => (k === "effectivefrom" ? r[k] === v : Number(r[k]) === Number(v)));
      if (op === "insert" || op === "update") {
        const others = op === "insert" ? db.rows : db.rows.filter((r) => !hit(r));
        if (others.some((r) => r.effectivefrom === val.effectivefrom)) return { data: null, error: { code: "23505", message: "dup" } };
      }
      if (op === "insert") { db.rows.push({ ...val }); return { data: [val], error: null }; }
      const got = db.rows.filter(hit);
      if (op === "update") got.forEach((r) => Object.assign(r, val));
      if (op === "delete") db.rows = db.rows.filter((r) => !hit(r));
      return { data: [...got].sort((a, b) => (a.effectivefrom < b.effectivefrom ? -1 : 1)), error: null };
    };
    const b = { select: () => b, order: () => b, eq: (k, v) => { eqs.push([k, v]); return b; },
      insert: (v) => { op = "insert"; val = v; return b; }, update: (v) => { op = "update"; val = v; return b; }, delete: () => { op = "delete"; return b; },
      then: (res, rej) => Promise.resolve().then(run).then(res, rej) };
    return b;
  } };
  return db;
}
const form = (o) => { const f = new FormData(); for (const [k, v] of Object.entries(o)) f.set(k, v); return f; };
const orig = (from, standard, testimony) => ({ effectivefrom__orig: from, standard__orig: standard, testimony__orig: testimony });
async function save(db, fields, session = async () => ({ role: "admin" })) {
  let url;
  await runSaveRate(form(fields), { session, db: () => db, revalidatePath: () => {}, redirect: (u) => { url = u; } });
  return url.replace("/bills/rates?", "");
}

test("rates page: add, change and delete a period", async () => {
  const db = rateDb();
  assert.equal(await save(db, { effectivefrom: "2027-01-01", standard: "$495", testimony: "560.00" }), "saved=1");
  assert.deepEqual((await loadRateCard(db)).at(-1), { from: "2027-01-01", standard: 49_500, testimony: 56_000 });
  assert.equal(await save(db, { effectivefrom: "2027-02-01", standard: "500", testimony: "565", ...orig("2027-01-01", "495.00", "560.00") }), "saved=1");
  assert.deepEqual((await loadRateCard(db)).at(-1), { from: "2027-02-01", standard: 50_000, testimony: 56_500 });
  assert.equal(await save(db, { intent: "delete", ...orig("2027-02-01", "500.00", "565.00") }), "saved=1");
  assert.deepEqual(await loadRateCard(db), CARD);
});

test("rates page refuses: bad date, zero or bad rate, a taken date, a stale form, the last row", async () => {
  const db = rateDb(), before = JSON.stringify(db.rows), ok = { effectivefrom: "2027-01-01", standard: "495", testimony: "560" };
  for (const d of ["", "2027-02-30", "01/01/2027", "0202-01-01"]) assert.equal(await save(db, { ...ok, effectivefrom: d }), "error=date", d);
  for (const r of ["", "0", "0.00", "-5", "abc", "1.005", "100000000"]) {
    assert.equal(await save(db, { ...ok, standard: r }), "error=rate", r);
    assert.equal(await save(db, { ...ok, testimony: r }), "error=rate", r);
  }
  assert.equal(await save(db, { ...ok, effectivefrom: "2026-01-01" }), "error=duplicate");
  assert.equal(await save(db, { ...ok, effectivefrom: "2025-01-01", ...orig("2026-01-01", "475.00", "535.00") }), "error=duplicate");
  assert.equal(await save(db, { ...ok, ...orig("2026-01-01", "470.00", "535.00") }), "error=stale", "another admin changed it first");
  assert.equal(await save(db, { intent: "delete", ...orig("2026-01-01", "470.00", "535.00") }), "error=stale");
  assert.equal(JSON.stringify(db.rows), before, "nothing was written");
  const one = rateDb(RATE_ROWS.slice(-1));
  assert.equal(await save(one, { intent: "delete", ...orig("2026-01-01", "475.00", "535.00") }), "error=last");
  assert.equal(one.rows.length, 1);
  for (const c of ["date", "rate", "duplicate", "last", "stale", "forbidden"]) assert.notEqual(rateErrorMessage(c), rateErrorMessage("nope"));
});

test("staff can't change rates: refused before any database call", async () => {
  const db = rateDb(), no = async () => { throw Object.assign(new Error("no"), { name: "ForbiddenError" }); };
  assert.equal(await save(db, { effectivefrom: "2027-01-01", standard: "1", testimony: "1" }, no), "error=forbidden");
  assert.equal(db.calls, 0);
});

test("an empty table refuses to price instead of guessing; the rates page can still list it", async () => {
  await assert.rejects(loadRateCard(rateDb([])), /empty/);
  assert.deepEqual(await listRates(rateDb([])), []);
});

test("period text: to the day before the next rate; the newest runs onward", () => {
  assert.equal(periodText(CARD, 4), "Jan 1, 2025 to Dec 31, 2025");
  assert.equal(periodText(CARD, 5), "Jan 1, 2026 onward");
  assert.deepEqual(parseRate((k) => ({ effectivefrom: "2027-01-01", standard: "495", testimony: "560.5" })[k]), { effectivefrom: "2027-01-01", standard: "495.00", testimony: "560.50" });
});

// ---- ticket 31: Group / Separate ----
const act = (id, date, description, hours, personid) => ({ id, date, description, hours, personid });
const input = {
  billType: "timesheet", billDate: "2026-09-01", caseStartDate: "2026-01-10", card: CARD, factors: { 1: 1000, 2: 1000 }, separate: [2], funds: [],
  activity: [act(31, "2026-08-01", "Call", 1000, 1), act(32, "2026-08-02", "Site visit", 2000, 1), act(33, "2026-08-03", "Report", 1500, 1), act(34, "2026-08-04", "Lab", 500, 2)],
};
const base = { billType: "timesheet", input, model: { groups: [], flats: [] } };
const start = initialValues(base, new Map());
const nums = (v) => [31, 32, 33, 34].map((id) => v[`line.${id}`]).join();
const press = (v, ids, how) => ({ ...v, ...renumber(input, v, new Set(ids), how) });

test("group: ticked records share one number; the others keep theirs", () => {
  assert.equal(nums(start), "1,2,3,4");
  assert.equal(nums(press(start, [31, 33], "group")), "1,2,1,4");
  assert.deepEqual(renumber(input, start, new Set(), "group"), {});
});

test("group never joins an unticked record that already uses the number", () => {
  const all = press(start, [31, 32, 33], "group");
  assert.equal(nums(all), "1,1,1,4");
  const regrouped = press(all, [32, 33], "group"); // 31 keeps line 1
  assert.equal(nums(regrouped), "1,2,2,4");
});

test("separate: every ticked record gets its own unused number, also from blank or bad boxes", () => {
  const all = press(start, [31, 32, 33], "group");
  assert.equal(nums(press(all, [31, 32, 33], "separate")), "1,2,3,4");
  assert.equal(nums(press(all, [33], "separate")), "1,1,2,4");
  assert.equal(nums(press({ ...start, "line.31": "", "line.32": "x", "line.33": "4" }, [31, 32, 33], "separate")), "1,2,3,4");
});

test("grouping changes the printed lines, never the hours or the total", () => {
  const plain = finalLines(base, (k) => start[k] ?? "");
  const v = press(start, [31, 33], "group");
  const grouped = finalLines(base, (k) => v[k] ?? "");
  const total = (ls) => ls.reduce((t, l) => t + (l.kind === "credit" ? -l.amount : l.amount), 0);
  assert.equal(total(grouped), total(plain));
  assert.equal(total(plain), priceBill(input).balance);
  assert.equal(grouped.length, plain.length - 1);
  assert.deepEqual(grouped.filter((l) => l.description === "Call; Report").map((l) => [l.linedate, l.hours]), [["2026-08-01", 2500]]);
});
