// Tickets 4 and 10 and the /bills/people action: range and paging for the hours report, the common-item list,
// and the admin guard and validation on billing names.
import { test } from "node:test";
import assert from "node:assert/strict";

const { hoursRange, listHours, BAD_RANGE } = await import("../../lib/time/hours.ts");
const { commonItems, FIRM_ITEMS } = await import("../../lib/time/common.ts");
const { appendItem } = await import("../../lib/time/append.ts");
const { changedOnly, parsePerson, runSavePerson, savePerson } = await import("../../lib/bills/people.ts");
const { resolveWho } = await import("../../lib/time/week.ts");
const React = (await import("react")).default;
const { renderToStaticMarkup } = await import("react-dom/server");
globalThis.React = React;
const { HoursSection } = await import("../../app/time/hours/hours-view.tsx");

/** Records every builder call; awaiting the chain answers with `answer(calls)`. */
function fake(answer) {
  const calls = [];
  const from = () => {
    const mine = [];
    const b = new Proxy({}, {
      get: (_, k) => (k === "then"
        ? (res, rej) => Promise.resolve(answer(mine)).then(res, rej)
        : (...a) => { mine.push([k, ...a]); calls.push([k, ...a]); return b; }),
    });
    return b;
  };
  return { from, calls };
}

test("hours range: defaults to Jan 1 → today (firm-local), inclusive single day ok, bad or reversed refused", () => {
  const now = new Date("2027-01-01T03:00:00Z"); // still Dec 31 2026 in New York
  assert.deepEqual(hoursRange("", undefined, now), { from: "2026-01-01", to: "2026-12-31" });
  assert.equal(hoursRange("2026-02-01", "2026-02-01", now).error, undefined);
  assert.equal(hoursRange("2026-02-02", "2026-02-01", now).error, BAD_RANGE);
  assert.equal(hoursRange("2026-02-30", "2026-03-01", now).error, BAD_RANGE);
});

test("hours report: one person, inclusive bounds, pages past 1000 rows; staff only ever see themselves", async () => {
  const db = fake((q) => {
    const [, at] = q.find((c) => c[0] === "range");
    return { data: Array.from({ length: at === 0 ? 1000 : 3 }, (_, i) => ({ actid: at + i })), error: null };
  });
  assert.equal((await listHours(db, 2, "2026-01-01", "2026-12-28")).length, 1003);
  assert.deepEqual(db.calls.filter((c) => ["eq", "gte", "lte"].includes(c[0])).slice(0, 3),
    [["eq", "actwho", 2], ["gte", "actdate", "2026-01-01"], ["lte", "actdate", "2026-12-28"]]);
  assert.equal(resolveWho({ role: "staff", personId: 1 }, "2"), 1);
  assert.equal(resolveWho({ role: "admin", personId: 1 }, "2"), 2);
});

test("common items: the client's seven first, then repeated descriptions by use, without duplicates of the seven", async () => {
  assert.deepEqual(FIRM_ITEMS, ["file review & research", "telecom w/ atty.", "inspection", "inspection travel", "analysis", "simulation", "analysis & report"]);
  const rows = ["Inspection", "Inspection", "Inspection", "photo review", " Photo Review ", "used once", "", null, "depo prep", "depo prep", "depo prep"]
    .map((actdescription) => ({ actdescription }));
  assert.deepEqual(await commonItems(fake(() => ({ data: rows, error: null }))), [...FIRM_ITEMS, "depo prep", "photo review"]);
  const logged = console.error;
  console.error = () => {};
  try { assert.deepEqual(await commonItems(fake(() => ({ data: null, error: { message: "boom" } }))), FIRM_ITEMS); }
  finally { console.error = logged; }
  assert.deepEqual([appendItem("", "analysis"), appendItem(" site ", "analysis")], ["analysis", "site; analysis"]);
});

const form = (o) => { const f = new FormData(); for (const [k, v] of Object.entries(o)) f.set(k, v); return f; };
const OK = { initials: "TECH", billingfactor: "0.500", billseparately: "on" };

test("billing names: factor 0.001 to 9.999 with 3 decimals, initials required", () => {
  assert.deepEqual(parsePerson(form(OK)), { personid: null, initials: "TECH", billingfactor: "0.500", billseparately: true });
  for (const billingfactor of ["0", "10", "1.2345", "-1", "", "x"]) assert.throws(() => parsePerson(form({ ...OK, billingfactor })), (e) => e.code === "factor", billingfactor);
  assert.throws(() => parsePerson(form({ ...OK, initials: " " })), (e) => e.code === "initials");
});

test("billing names action: staff are refused with no DB call; an admin insert sends no personid", async () => {
  const run = async (session, db) => {
    let url;
    await assert.rejects(runSavePerson(form(OK), { session, db: () => db, revalidatePath: () => {}, redirect: (u) => { url = u; throw new Error("R"); } }), /R/);
    return url;
  };
  const db = fake(() => ({ data: [{ personid: 3 }], error: null }));
  const forbidden = Object.assign(new Error("no"), { name: "ForbiddenError" });
  assert.equal(await run(async () => { throw forbidden; }, db), "/bills/people?error=forbidden");
  assert.deepEqual(db.calls, []);
  assert.equal(await run(async () => ({ role: "admin" }), db), "/bills/people?saved=1");
  assert.deepEqual(db.calls[0], ["insert", { initials: "TECH", billingfactor: "0.500", billseparately: true }]);
});

test("hours page: total first, then the rows with initials; a reversed range shows a message and no rows", async () => {
  const data = [
    { personid: 1, initials: "KJS", actid: 1, actcaseid: 90001, actdate: "2026-02-01", actdescription: "Call", acthrs: "2.125", tblcase: { casetitle: "Invented" } },
    { actid: 2, actcaseid: 90001, actdate: "2026-02-02", actdescription: "Visit", acthrs: 0.5, tblcase: null },
  ];
  const render = async (from, to) => renderToStaticMarkup(await HoursSection({
    session: { role: "staff", personId: 1 }, who: "2", from, to, db: fake(() => ({ data, error: null })), now: new Date("2026-12-28T15:00:00Z"),
  }));
  const html = await render("", "");
  assert.match(html, /Total for (<!-- -->)?KJS(<!-- -->)?: (<!-- -->)?2\.625(<!-- -->)? hours[\s\S]*<table/);
  assert.match(html, /value="2026-01-01"[\s\S]*value="2026-12-28"/);
  assert.doesNotMatch(html, /hours-who/);
  const bad = await render("2026-03-01", "2026-02-01");
  assert.match(bad, /role="alert"/);
  assert.doesNotMatch(bad, /<table/);
});

test("saving a billing name writes only what changed, so a stale page can't revert another admin's edit", async () => {
  const f = new FormData();
  for (const [k, v] of Object.entries({ personid: "2", initials: "JSH", initials__orig: "JSH", billingfactor: "0.750", billingfactor__orig: "0.75", billseparately: "on", billseparately__orig: "false" })) f.set(k, v);
  const p = parsePerson(f);
  assert.deepEqual(changedOnly(p, f), { billseparately: true });
  const db = fake(() => ({ data: [{ personid: 2 }], error: null }));
  await savePerson(db, p, changedOnly(p, f));
  assert.deepEqual(db.calls.find((c) => c[0] === "update"), ["update", { billseparately: true }]);
  db.calls.length = 0;
  f.set("billseparately__orig", "true");
  await savePerson(db, p, changedOnly(p, f));
  assert.deepEqual(db.calls, [], "nothing changed, nothing written");
});
