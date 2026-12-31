// QA edge cases for the Dec 28 billing tickets: every time record is billed exactly once under any mix of
// factors / separate people / invoice line numbers, and factor-1.000 hours reach the invoice as entered.
import { test } from "node:test";
import { CARD } from "./rate-card-fixture.mjs";
import assert from "node:assert/strict";

const { priceBill, timeRows, lineAmount } = await import("../../lib/bills/lines.ts");
const { finalLines, initialValues, lineKey } = await import("../../lib/bills/finalize-model.ts");
const { invoiceRows } = await import("../../lib/bill-docs/invoice.ts");

// Deterministic PRNG, so a failure reproduces.
let seed = 20261228;
const rnd = (n) => { seed = (seed * 48271) % 2147483647; return seed % n; };

const input = (activity, extra = {}) => ({
  billType: "timesheet", billDate: "2026-12-01", caseStartDate: "2025-01-01", card: CARD,
  factors: { 1: 1000, 2: 750, 3: 500, 4: 1333 }, funds: [], separate: [3, 4], activity, ...extra,
});

test("random bills: each record lands on exactly one line, totals are the sum of details, amount = hours x rate", () => {
  for (let run = 0; run < 500; run++) {
    const people = [1, 2, 3, 4, null, 99]; // 99 has no billing name
    const activity = Array.from({ length: 1 + rnd(12) }, (_, i) => ({
      id: 100 + i, date: `2026-11-${String(1 + rnd(28)).padStart(2, "0")}`, description: `rec${100 + i}`,
      hours: 1 + rnd(9000), personid: people[rnd(people.length)],
    }));
    const base = input(activity);
    const rows = timeRows(base);
    assert.deepEqual(rows.map((r) => r.key).sort((a, b) => a - b), activity.map((a) => a.id), "record set");
    // Same-group records may share a number; groups never share.
    const lineNo = Object.fromEntries(rows.map((r) => [r.key, (r.group ?? 0) * 100 + 1 + rnd(3)]));
    const { lines } = priceBill({ ...base, lineNo });
    const detail = lines.filter((l) => l.rate === null && l.hours !== null);
    const totals = lines.filter((l) => l.rate !== null);
    const sum = (xs) => xs.reduce((s, x) => s + x.hours, 0);
    assert.equal(sum(detail), rows.reduce((s, r) => s + r.billed, 0), `run ${run}: detail hours`);
    assert.equal(sum(totals), sum(detail), `run ${run}: total hours`);
    assert.equal(detail.length, new Set(Object.values(lineNo)).size, `run ${run}: line count`);
    const printed = detail.flatMap((l) => l.description.split("; ")).sort();
    assert.deepEqual(printed, activity.map((a) => a.description).sort(), `run ${run}: each description once`);
    for (const t of totals) assert.equal(t.amount, lineAmount(t.hours, t.rate), `run ${run}: amount`);
    for (const r of rows) {
      const want = r.group === null && r.factor !== null && r.factor !== 1000 ? Math.round(r.worked * r.factor / 10_000) * 10 : r.worked;
      assert.equal(r.billed, want, `run ${run}: billed hours of ${r.key} (worked ${r.worked}, factor ${r.factor})`);
    }
  }
});

test("merging lines through the form: a missing, fractional or cross-group number is refused, never a dropped record", () => {
  const i = input([
    { id: 1, date: "2026-11-01", description: "a", hours: 1000, personid: 1 },
    { id: 2, date: "2026-11-02", description: "b", hours: 1000, personid: 3 },
  ]);
  const base = { billType: "timesheet", input: i, model: { groups: [], flats: [] } };
  const values = initialValues(base, new Map());
  const run = (patch) => finalLines(base, (k) => ({ ...values, ...patch })[k] ?? "");
  assert.equal(run({}).filter((l) => l.rate === null && l.hours !== null).length, 2);
  for (const bad of ["", "1.5", "-1", "x"]) assert.throws(() => run({ [lineKey(1)]: bad }), (e) => e.code === "line", `"${bad}"`);
  assert.throws(() => run({ [lineKey(1)]: "7", [lineKey(2)]: "7" }), (e) => e.code === "group");
  assert.throws(() => run({ [lineKey(1)]: "07", [lineKey(2)]: "7" }), (e) => e.code === "group", "07 and 7 are the same line");
});

test("factor 1.000: 0.125 and 2.125 are billed as entered", () => {
  const p = priceBill(input([
    { id: 1, date: "2026-11-01", description: "a", hours: 125, personid: 1 },
    { id: 2, date: "2026-11-02", description: "b", hours: 2125, personid: 1 },
  ]));
  assert.deepEqual(p.lines.map((l) => l.hours), [125, 2125, 2250]);
  assert.equal(p.lines[2].amount, lineAmount(2250, 43_500));
});

test("factor 1.000: 0.125 and 2.125 are PRINTED on the invoice as entered", () => {
  const p = priceBill(input([
    { id: 1, date: "2026-11-01", description: "a", hours: 125, personid: 1 },
    { id: 2, date: "2026-11-02", description: "b", hours: 2125, personid: 1 },
  ]));
  assert.deepEqual(invoiceRows(p.lines, false).filter((r) => r.hrs).map((r) => r.hrs), ["0.125 hrs", "2.125 hrs"]);
});

test("printed detail hours add up to each printed total line, over random factors / merges / separate people", async () => {
  const { fmtHours } = await import("../../lib/time/week.ts");
  for (let t = 0; t <= 200_000; t++) assert.equal(Math.round(Number(fmtHours(t)) * 1000), t, `fmtHours(${t})`);
  for (let run = 0; run < 500; run++) {
    const activity = Array.from({ length: 1 + rnd(14) }, (_, i) => ({
      id: 500 + i, date: "2026-11-01", description: `r${i}`, hours: rnd(3) ? 125 * (1 + rnd(40)) : 1 + rnd(9000), personid: [1, 2, 3, 4, null][rnd(5)],
    }));
    const base = input(activity);
    const lineNo = Object.fromEntries(timeRows(base).map((r) => [r.key, (r.group ?? 0) * 100 + 1 + rnd(4)]));
    let details = 0;
    for (const r of invoiceRows(priceBill({ ...base, lineNo }).lines, false)) {
      if (r.hrs) { assert.match(r.hrs, /^\d+\.\d{2,3} hrs$/); details += Math.round(parseFloat(r.hrs) * 1000); }
      const m = /^([\d.]+) hrs x /.exec(r.total ?? "");
      if (m) { assert.equal(details, Math.round(Number(m[1]) * 1000), `run ${run}`); details = 0; }
    }
    assert.equal(details, 0, `run ${run}: rows after the last total`);
  }
});
