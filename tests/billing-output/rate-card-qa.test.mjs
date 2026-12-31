// QA edge cases for ticket 36 (rate card) and ticket 31 (Group / Separate). Pure: no DB.
import { test } from "node:test";
import assert from "node:assert/strict";
import { defaultRates, rateOn, testimonyFor } from "../../lib/bills/rates.ts";
import { parseRate, saveRate } from "../../lib/bills/rate-card.ts";
import { initialValues, renumber, finalLines, rateKey } from "../../lib/bills/finalize-model.ts";
import { summarize, timeRows } from "../../lib/bills/lines.ts";
import { CARD } from "./rate-card-fixture.mjs";

test("Feb 29 case start: 2 years ends on Feb 28 (legacy DateAdd), the next day takes the bill date's rate", () => {
  assert.equal(defaultRates("2026-02-28", "2024-02-29", CARD).standard, 41_500);
  assert.equal(defaultRates("2026-03-01", "2024-02-29", CARD).standard, 47_500);
});

test("old case billed before the card starts, and a case start after the bill date", () => {
  assert.equal(defaultRates("1999-06-01", "1990-01-01", CARD).standard, 35_000);
  assert.equal(defaultRates("2025-12-31", "2026-01-01", CARD).standard, 47_500, "start date rate, even if after the bill date");
  assert.equal(rateOn(CARD, "1999-12-31").testimony, 40_000);
  assert.equal(testimonyFor([], 47_500), null);
});

test("rate text: $ and commas accepted; exponent, NaN, 3 decimals and negatives refused", () => {
  const get = (standard) => (k) => ({ effectivefrom: "2027-01-01", standard, testimony: "500" })[k];
  assert.equal(parseRate(get(" $1,000 ")).standard, "1000.00");
  assert.equal(parseRate(get("99999999.99")).standard, "99999999.99");
  for (const bad of ["1e3", "NaN", "Infinity", "495.001", "-495", " ", "0x10"]) assert.throws(() => parseRate(get(bad)), /rate/, bad);
});

test("a forged delete with no original row writes nothing", async () => {
  let deleted = 0;
  const q = (result) => { const b = { select: () => b, order: () => b, eq: () => b, then: (r) => Promise.resolve(result).then(r) }; return b; };
  const rows = [{ effectivefrom: "2025-01-01", standard: 1, testimony: 1 }, { effectivefrom: "2026-01-01", standard: 1, testimony: 1 }];
  const db = { from: () => ({ select: () => q({ data: rows, error: null }), delete: () => { deleted++; return q({ data: [], error: null }); } }) };
  const f = new FormData();
  f.set("intent", "delete");
  await assert.rejects(saveRate(db, f), /stale/);
  assert.equal(deleted, 1, "the delete is filtered by the empty originals, so it matches no row");
});

/** Seeded pseudo-random numbers, so a failure reproduces. */
const rng = (seed) => () => (seed = (seed * 48271) % 2147483647) / 2147483647;

test("random group/separate presses: unticked numbers never move or gain members; the total never changes", () => {
  const rand = rng(7);
  const pick = (n) => Math.floor(rand() * n);
  for (let round = 0; round < 400; round++) {
    const activity = Array.from({ length: 2 + pick(6) }, (_, i) => ({ id: 100 + i, date: `2026-08-0${1 + pick(9)}`, description: `task ${i}`, hours: 100 + pick(8000), personid: 1 + pick(3) }));
    const input = { billType: "timesheet", billDate: "2026-09-01", caseStartDate: "2026-01-10", card: CARD, factors: { 1: 1000, 2: 750, 3: 400 }, separate: [3], funds: [], activity };
    const base = { billType: "timesheet", input, model: { groups: [], flats: [] } };
    let v = initialValues(base, new Map());
    const rows = timeRows(input);
    const total = summarize(finalLines(base, (k) => v[k] ?? "")).balance;
    for (let press = 0; press < 6; press++) {
      const how = rand() < 0.6 ? "group" : "separate";
      // Group is only enabled for 2+ ticked records of one total line.
      const section = rows[pick(rows.length)].group;
      const ticked = new Set(rows.filter((r) => (how === "group" ? r.group === section : true) && rand() < 0.55).map((r) => r.key));
      if (!ticked.size || (how === "group" && ticked.size < 2)) continue;
      const out = renumber(input, v, ticked, how);
      assert.deepEqual(Object.keys(out).map((k) => Number(k.slice(5))).sort(), [...ticked].sort(), "only ticked boxes change");
      v = { ...v, ...out };
      const outside = new Set(rows.filter((r) => !ticked.has(r.key)).map((r) => v[`line.${r.key}`]));
      const inside = [...ticked].map((k) => v[`line.${k}`]);
      for (const n of inside) assert.ok(!outside.has(n), `round ${round}: joined an unticked record on line ${n}`);
      assert.equal(new Set(inside).size, how === "group" ? 1 : ticked.size, `round ${round} ${how}`);
      // The server accepts it (no cross-total share) and the money is the same.
      assert.equal(summarize(finalLines(base, (k) => v[k] ?? "")).balance, total, `round ${round}`);
    }
    assert.ok(rows.every((r) => v[rateKey(r.group)] !== undefined));
  }
});
