// Finance access gate, nav filtering and the /expenses filters (tickets 5, 6, 9).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { listExpenses } from "../../lib/expenses/list.ts";
import { sectionsFor, SECTIONS } from "../../lib/auth/sections.ts";
import { fakeDb } from "../docs-reports/fakedb.mjs";

const app = new URL("../../app/", import.meta.url);

test("every page, route and action file under the finance sections goes through requireFinance", () => {
  let seen = 0;
  for (const dir of ["expenses", "funds", "bank-review", "reports"]) {
    for (const file of readdirSync(new URL(`${dir}/`, app), { recursive: true })) {
      if (!/(^|\/)(page\.tsx|route\.ts|actions\.ts)$/.test(file) || file.startsWith("no-access")) continue;
      const src = readFileSync(new URL(`${dir}/${file}`, app), "utf8");
      assert.match(src, /requireFinance\(\)/, `${dir}/${file}`);
      // requireSession is left only for the admin-only actions (admins always have finance access).
      assert.doesNotMatch(src, /requireSession\((?!"admin"\))/, `${dir}/${file}`);
      seen += 1;
    }
  }
  assert.ok(seen >= 12, `only ${seen} files checked`);
});

test("nav: a signed-in user without access loses the four finance links; everyone else keeps all", () => {
  const hrefs = (s) => sectionsFor(s).map((x) => x.href);
  const hidden = SECTIONS.map((s) => s.href).filter((h) => !hrefs({ financeAccess: false }).includes(h));
  assert.deepEqual(hidden, ["/expenses", "/funds", "/bank-review", "/reports"]);
  assert.equal(sectionsFor({ financeAccess: true }).length, SECTIONS.length);
  assert.equal(sectionsFor(null).length, SECTIONS.length);
});

const exp = (expid, o) => ({ expid, expcaseid: null, expdate: "2026-03-10", exptype: 1, expdscr: "x", expreason: null, expchecknum: 0, expamount: 1, expclearedbank: null, ...o });
const db = () => fakeDb({
  tblexptype: [{ exptypeid: 1, exptype: "Payroll" }, { exptypeid: 2, exptype: "Postage" }],
  tblexpenses: [
    exp(1, { expdscr: "401k match for Jon Doe", expamount: 10 }),
    exp(2, { expdscr: "JON 401K Match", expdate: "2026-06-30", expamount: 20 }),
    exp(3, { expdscr: "401k match", expreason: "Jane", expamount: 40 }),
    exp(4, { expdscr: "stamps 100% cotton", exptype: 2, expchecknum: 5512, expamount: 80 }),
    exp(5, { expdscr: "stamps 1000 count", exptype: 2, expamount: 160 }),
    exp(6, { expdscr: 'a,b."c"(d)', exptype: 2, expamount: 320 }),
  ],
});
const ids = async (f) => (await listExpenses(db(), { caseId: null, month: null, ...f })).rows.map((r) => r.expid).sort();

test("keyword: all words, any order, case-insensitive; reason and check # count", async () => {
  assert.deepEqual(await ids({ q: "match jon" }), [1, 2]);
  assert.deepEqual(await ids({ q: "jane 401K" }), [3]);
  assert.deepEqual(await ids({ q: "5512" }), [4]);
});

test("keyword: LIKE wildcards and PostgREST syntax are literal", async () => {
  assert.deepEqual(await ids({ q: "100%" }), [4]);
  assert.deepEqual(await ids({ q: "_" }), []);
  assert.deepEqual(await ids({ q: 'a,b."c"(d)' }), [6]);
});

test("category and inclusive dates combine; the total is of all matches", async () => {
  assert.deepEqual(await ids({ typeId: 2 }), [4, 5, 6]);
  assert.deepEqual(await ids({ from: "2026-06-30", to: "2026-06-30" }), [2]);
  const r = await listExpenses(db(), { caseId: null, month: null, typeId: 1, from: "2026-03-10", to: "2026-06-30", q: "401k" });
  assert.equal(r.total, "70.00");
});
