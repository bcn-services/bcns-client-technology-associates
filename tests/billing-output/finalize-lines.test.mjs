// Ticket 3 on the finalize path: the typed "Invoice line" numbers, the group refusal and the revision rate prefill.
import { test } from "node:test";
import assert from "node:assert/strict";

const { finalLines, initialValues } = await import("../../lib/bills/finalize-model.ts");

const activity = [
  { id: 1, date: "2026-08-10", description: "Call", hours: 1000, personid: 1 },
  { id: 2, date: "2026-08-11", description: "Scene visit", hours: 3000, personid: 2 },
  { id: 3, date: "2026-08-12", description: "Lab test", hours: 2000, personid: 3 },
];
const base = {
  billType: "timesheet", model: { groups: [], flats: [] },
  input: { billType: "timesheet", billDate: "2026-09-01", caseStartDate: "2026-01-10", activity,
    factors: { 1: 1000, 2: 500, 3: 800 }, separate: [3], funds: [] },
};
const lines = (form) => finalLines(base, (k) => ({ "rate.none": "400.00", "rate.3": "300.00", "line.1": "1", "line.2": "2", "line.3": "3", ...form })[k] ?? "");
const code = (c) => (e) => e.code === c;

test("own numbers by default; typed rates price the shared and separate totals", () => {
  assert.deepEqual(initialValues(base, new Map()), { "rate.none": "435.00", "rate.3": "348.00", "line.1": "1", "line.2": "2", "line.3": "3" });
  assert.deepEqual(lines().map((l) => [l.description, l.hours, l.amount]), [
    ["Call", 1000, 0], ["Scene visit", 1500, 0], ["2.5 hrs x $400/hr", 2500, 100_000],
    ["Lab test", 2000, 0], ["2 hrs x $300/hr", 2000, 60_000],
  ]);
});

test("same number merges; every record appears exactly once; a missing or non-integer number is an error", () => {
  const merged = lines({ "line.2": "1" });
  assert.deepEqual(merged.map((l) => [l.description, l.hours]).slice(0, 2), [["Call; Scene visit", 2500], ["2.5 hrs x $400/hr", 2500]]);
  for (const bad of ["", "1.5", "-1", "x"]) assert.throws(() => lines({ "line.2": bad }), code("line"), bad);
});

test("a separately billed person can't share an invoice line", () => {
  assert.throws(() => lines({ "line.3": "1" }), code("group"));
});

test("revision prefill: a new-style bill's no-person rate; an old-style bill's 1.000 person, else the default", () => {
  const rate = (prior) => initialValues(base, new Map(prior))["rate.none"];
  assert.equal(rate([[null, 41_000], [3, 30_000]]), "410.00");
  assert.equal(rate([[1, 39_000], [2, 19_500], [null, 41_000]]), "390.00");
  assert.equal(rate([[2, 19_500], [null, 41_000]]), "435.00");
});
