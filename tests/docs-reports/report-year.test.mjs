// Year drop-down on the yearly reports (ticket 7) and the finance gate on the reports page and export.
import test from "node:test";
import assert from "node:assert/strict";
import Module from "node:module";
import { fileURLToPath } from "node:url";
import { fakeDb } from "./fakedb.mjs";
import dbclient from "./stub-dbclient.cjs";
import { render, session } from "./render.mjs";
import { findPreset, requestedRange } from "../../lib/reports/presets.ts";
import { reportYears } from "../../lib/reports/years.ts";

const here = (f) => fileURLToPath(new URL(f, import.meta.url));
const STUBS = { "@/lib/auth/session": here("./stub-session.cjs"), "@/lib/db/client": here("./stub-dbclient.cjs") };
const realResolve = Module._resolveFilename;
Module._resolveFilename = function (request, ...rest) { return STUBS[request] ?? realResolve.call(this, request, ...rest); };
const mod = await import("../../app/reports/export/route.ts");
const GET = (mod.default?.GET ? mod.default : mod).GET;

// Seeded newest first: this fake's order() is a no-op.
const world = () => ({
  tblexpenses: [{ expid: 1, expdate: "2024-05-01", expamount: 5, exptype: 1 }, { expid: 2, expdate: "2024-01-01", expamount: 5, exptype: 1 }, { expid: 3, expdate: "2019-12-31", expamount: 5, exptype: 1 }],
  tblfundsrcvd: [{ fndsid: 1, fndsdate: "2022-02-02", fndspmt: 1 }], tblexptype: [{ exptypeid: 1, exptype: "Postage" }],
  tblbillingnames: [], tblcase: [], tblattorney: [],
});
const year = String(new Date().getFullYear());

test("years: those with data (no gap years) plus the current one, newest first", async () => {
  assert.deepEqual(await reportYears(fakeDb(world()), "2026-12-28"), [2026, 2024, 2022, 2019]);
});

test("requestedRange: ?year, an old start/end link, the current-year default, junk", () => {
  const p = findPreset("yearly-income");
  assert.deepEqual(requestedRange(p, { start: "2020-01-01", end: "2020-02-01", year: "2024" }, "2026-12-28"), { start: "2024-01-01", end: "2024-12-31" });
  assert.deepEqual(requestedRange(p, { start: "2020-01-05", end: "2020-02-01", year: "" }, "2026-12-28"), { start: "2020-01-05", end: "2020-02-01" });
  assert.deepEqual(requestedRange(p, { start: "", end: "", year: "" }, "2026-12-28"), { start: "2026-01-01", end: "2026-12-31" });
  assert.deepEqual(requestedRange(findPreset("pnl"), { start: "", end: "", year: "2024" }, "2026-12-28"), { start: "", end: "" });
});

test("page: a yearly report shows a Year select, not date inputs, and exports the same year", async () => {
  const markup = await render(fakeDb(world()), { preset: "yearly-expense", year: "2024" });
  assert.match(markup, /<select name="year"[^>]*>.*<option value="2024" selected="">2024<\/option>/);
  assert.ok(!markup.includes('type="date"'));
  assert.ok(markup.includes('href="/reports/export?year=2024&amp;preset=yearly-expense"'), "export link");
  assert.ok((await render(fakeDb(world()), { preset: "yearly-income" })).includes(`year=${year}&amp;preset=yearly-income`));
});

test("page: other presets keep the date range", async () => {
  const markup = await render(fakeDb(world()), { preset: "monthly-income", start: "2024-01-01", end: "2024-12-31" });
  assert.ok(markup.includes('type="date"') && !markup.includes('name="year"'));
});

test("export: ?year names that year's workbook", async () => {
  dbclient.state.db = fakeDb(world());
  const res = await GET(new Request("http://localhost/reports/export?year=2024&preset=yearly-expense"));
  assert.equal(res.status, 200);
  assert.match(res.headers.get("content-disposition"), /yearly-expense-2024\.xlsx/);
});

test("no finance access: page and export redirect before any read", async () => {
  session.state.financeAccess = false;
  try {
    const db = fakeDb(world());
    await assert.rejects(render(db, { preset: "pnl", start: "2024-01-01", end: "2024-12-31" }), /no-access/);
    await assert.rejects(GET(new Request("http://localhost/reports/export?year=2024&preset=yearly-expense")), /no-access/);
    assert.equal(db.reads, 0);
  } finally {
    session.state.financeAccess = true;
  }
});
