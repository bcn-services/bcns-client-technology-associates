// Year drop-down on the yearly reports (ticket 7) and the finance gate on the reports page and export.
import test from "node:test";
import assert from "node:assert/strict";
import Module from "node:module";
import exceljs from "exceljs";
import { fileURLToPath } from "node:url";
import { fakeDb } from "./fakedb.mjs";
import dbclient from "./stub-dbclient.cjs";
import { panel, render, session } from "./render.mjs";
import { findPreset, isRange, requestedRange } from "../../lib/reports/presets.ts";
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
  assert.deepEqual(requestedRange(p, { start: "2020-01-01", end: "2020-02-01", year: "2024", month: "" }, "2026-12-28"), { start: "2024-01-01", end: "2024-12-31" });
  assert.deepEqual(requestedRange(p, { start: "2020-01-05", end: "2020-02-01", year: "", month: "" }, "2026-12-28"), { start: "2020-01-01", end: "2020-12-31" });
  assert.deepEqual(requestedRange(p, { start: "", end: "", year: "", month: "" }, "2026-12-28"), { start: "2026-01-01", end: "2026-12-31" });
  assert.deepEqual(requestedRange(findPreset("pnl"), { start: "", end: "", year: "2024", month: "" }, "2026-12-28"), { start: "2024-01-01", end: "2024-12-31" }, "yearly to P&L keeps the year picked");
});

test("requestedRange: monthly reports cover exactly one calendar month", () => {
  const ask = (q, key = "monthly-income") => requestedRange(findPreset(key), { start: "", end: "", year: "", month: "", ...q }, "2026-12-28");
  assert.deepEqual(ask({ year: "2024", month: "2" }), { start: "2024-02-01", end: "2024-02-29" });
  assert.deepEqual(ask({ year: "2025", month: "2" }, "monthly-expense"), { start: "2025-02-01", end: "2025-02-28" });
  assert.deepEqual(ask({ start: "2025-03-10", end: "2025-06-02" }), { start: "2025-03-01", end: "2025-03-31" }, "old link: the month it opens in");
  assert.deepEqual(ask({}), { start: "2026-12-01", end: "2026-12-31" }, "defaults to this month");
  assert.deepEqual(ask({ year: "2025" }), { start: "2025-12-01", end: "2025-12-31" }, "from a yearly report");
  assert.deepEqual(ask({ year: "2025", month: "3" }, "yearly-income"), { start: "2025-01-01", end: "2025-12-31" });
  assert.deepEqual(ask({ year: "2025", month: "3" }, "checkbook"), { start: "2025-03-01", end: "2025-03-31" });
  for (const junk of [{ year: "2025", month: "13" }, { year: "2025", month: "0" }, { year: "x", month: "1" }, { start: "2025-02-31", end: "2025-03-01" }, { start: "2025-03-02", end: "2025-03-01" }])
    assert.equal(isRange(ask(junk)), false, JSON.stringify(junk));
});

test("page and export: a monthly report shows Month and Year lists and exports the same month", async () => {
  const markup = await render(fakeDb(world()), { preset: "monthly-expense", year: "2024", month: "5" });
  assert.match(markup, /<select name="month"[^>]*>.*<option value="5" selected="">May<\/option>/);
  assert.match(markup, /<option value="2024" selected="">2024<\/option>/);
  assert.ok(!markup.includes('type="date"') && markup.includes("2024-05-01 to 2024-05-31"));
  assert.ok(markup.includes('href="/reports/export?month=5&amp;year=2024&amp;preset=monthly-expense"'), "export link");
  dbclient.state.db = fakeDb(world());
  const res = await GET(new Request("http://localhost/reports/export?month=5&year=2024&preset=monthly-expense"));
  assert.match(res.headers.get("content-disposition"), /monthly-expense-2024-05-01-to-2024-05-31\.xlsx/);
});

test("page and export: a month is exactly its first to last day (leap February, December)", async () => {
  // Newest first. Each amount is its own power of two, so a total names exactly which days it holds.
  const days = ["2025-01-01", "2024-12-31", "2024-12-01", "2024-11-30", "2024-03-01", "2024-02-29", "2024-02-01", "2024-01-31"];
  const data = () => ({
    ...world(),
    tblexpenses: days.map((expdate, i) => ({ expid: i + 1, expdate, expamount: 2 ** i, exptype: 1 })),
    tblfundsrcvd: days.map((fndsdate, i) => ({ fndsid: i + 1, fndsdate, fndspmt: 2 ** i, fndsbranch: "N" })),
  });
  for (const preset of ["monthly-expense", "monthly-income"]) {
    for (const [month, first, last, total] of [["2", "2024-02-01", "2024-02-29", 96], ["12", "2024-12-01", "2024-12-31", 6]]) {
      const body = panel(await render(fakeDb(data()), { preset, year: "2024", month }));
      assert.ok(body.includes(`${first} to ${last}`), `${preset} ${month}: heading`);
      assert.ok(body.includes(`data-testid="report-total">${total}.00<`), `${preset} ${month}: page total`);
      dbclient.state.db = fakeDb(data());
      const res = await GET(new Request(`http://localhost/reports/export?month=${month}&year=2024&preset=${preset}`));
      const wb = new exceljs.Workbook();
      await wb.xlsx.load(await res.arrayBuffer());
      const rows = wb.worksheets[0].getSheetValues().filter(Boolean).map((r) => r.slice(1));
      assert.deepEqual(rows.map((r) => r[0]).filter((v) => /^\d{4}-/.test(v)), [first, last], `${preset} ${month}: workbook days`);
      assert.equal(rows.find((r) => String(r[0]).startsWith("Total ("))[6], total, `${preset} ${month}: workbook total`);
    }
  }
});

test("page and export: junk shows a message and no figures, and the export answers 400", async () => {
  const junk = [
    { year: "2024", month: "13" }, { year: "x", month: "5" },
    { start: "2024-05-31", end: "2024-05-01" }, { start: "2024-02-30", end: "2024-03-01" },
  ];
  for (const preset of ["monthly-expense", "monthly-income", "yearly-expense", "pnl", "checkbook"]) {
    // Control: a real month is accepted, so the refusals below are about the junk.
    dbclient.state.db = fakeDb(world());
    assert.equal((await GET(new Request(`http://localhost/reports/export?month=5&year=2024&preset=${preset}`))).status, 200, preset);
    for (const q of junk) {
      // A yearly report has no month to be wrong about.
      if (preset === "yearly-expense" && q.month === "13") continue;
      const label = `${preset} ${JSON.stringify(q)}`;
      const body = panel(await render(fakeDb(world()), { preset, ...q }));
      assert.match(body, /Enter a real start and end date/, label);
      assert.ok(!body.includes("<table") && !body.includes("report-export"), label);
      dbclient.state.db = fakeDb(world());
      const res = await GET(new Request(`http://localhost/reports/export?${new URLSearchParams({ preset, ...q })}`));
      assert.equal(res.status, 400, label);
    }
  }
});

test("page: a yearly report shows a Year select, not date inputs, and exports the same year", async () => {
  const markup = await render(fakeDb(world()), { preset: "yearly-expense", year: "2024" });
  assert.match(markup, /<select name="year"[^>]*>.*<option value="2024" selected="">2024<\/option>/);
  assert.ok(!markup.includes('type="date"'));
  assert.ok(markup.includes('href="/reports/export?year=2024&amp;preset=yearly-expense"'), "export link");
  assert.ok((await render(fakeDb(world()), { preset: "yearly-income" })).includes(`year=${year}&amp;preset=yearly-income`));
});

test("page: other presets keep the date range", async () => {
  const markup = await render(fakeDb(world()), { preset: "checkbook", start: "2024-01-01", end: "2024-12-31" });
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
