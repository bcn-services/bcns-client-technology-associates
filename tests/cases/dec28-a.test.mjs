// Piece A rules: work-sheet dating, sheet search, mailto encoding, bill draft link, recent cases, relink lock, finance links.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";

const require = createRequire(import.meta.url);
globalThis.React = React;
require("react-dom").useFormStatus ??= () => ({ pending: false });

const { dateDescription } = await import("../../lib/cases/work-sheet.ts");
const { searchWorkStatus } = await import("../../lib/cases/presets.ts");
const { diffCase, dropLocked, parseCaseForm, parseOrig } = await import("../../lib/cases/record.ts");
const { mailtoHref } = await import("../../lib/contacts/mailto.ts");
const { billMailto } = await import("../../lib/bills/send.ts");
const { recordCaseOpen, recentCases } = await import("../../lib/cases/recent.ts");
const { LockedForm, Relink } = await import("../../app/cases/[id]/locked-form.tsx");
const { BillsPanelView } = await import("../../app/bills/bills-panel.tsx");

const form = (o) => { const f = new FormData(); for (const [k, v] of Object.entries(o)) f.set(k, v); return f; };
const dated = (value, orig) => {
  const f = form({ casestatdescription: value, casestatdescription__orig: orig });
  dateDescription(f, "2026-03-05");
  return f.get("casestatdescription");
};

test("sheet description is dated only when changed, non-empty and not already starting with (", () => {
  assert.equal(dated("Called client", ""), "(3/5/2026) Called client");
  assert.equal(dated("(1/2/2026) old", ""), "(1/2/2026) old");
  assert.equal(dated("a\r\nb", "a\nb"), "a\r\nb", "newline style alone is not a change");
  assert.equal(dated("  ", "x"), "  ");
});

test("sheet search: every word, any of the searched columns", () => {
  const rows = [{ caseid: 12, casetitle: "Example v. Sample", casestatpointman: "KJS", casestatwaitingfor: "Attorney", casestatduedatedescription: "Trial", casestatdescription: null }];
  for (const q of ["", "12", "example", "kjs trial", "ATTORNEY"]) assert.equal(searchWorkStatus(rows, q).length, 1, q);
  assert.equal(searchWorkStatus(rows, "kjs deposition").length, 0);
});

test("a locked (not submitted) attorney / client is never written", () => {
  const f = form({ casetitle: "New", casetitle__orig: "Old", caseatty__orig: "4", caseclient__orig: "5" });
  assert.deepEqual(diffCase(parseOrig(f), parseCaseForm(f)), { casetitle: "New" });
  // Submitted anyway: dropped unless the form says it was unlocked.
  const sent = (o) => { const g = form({ caseatty: "9", caseatty__orig: "4", ...o }); dropLocked(g); return diffCase(parseOrig(g), parseCaseForm(g)); };
  assert.deepEqual(sent({}), {});
  assert.deepEqual(sent({ relink: "1" }), { caseatty: 9 });
});

test("attorney mailto: blank or malformed is no link; the address is encoded", () => {
  assert.equal(mailtoHref(""), null);
  assert.equal(mailtoHref(null), null);
  assert.equal(mailtoHref("not an address"), null);
  assert.equal(mailtoHref(" a+b@example.com "), "mailto:a%2Bb@example.com");
});

test("draft mailto: %20 for spaces, %0D%0A for newlines, no + signs, empty parts left out", () => {
  assert.equal(
    mailtoHref("a@example.com", { cc: "b@example.com, c@example.com", bcc: "", subject: "Re: A & B", body: "Hi,\n\nBye" }),
    "mailto:a@example.com?cc=b@example.com,c@example.com&subject=Re%3A%20A%20%26%20B&body=Hi%2C%0D%0A%0D%0ABye",
  );
});

test("bill draft link needs a PDF and a bill that isn't cancelled", () => {
  const d = (bill) => ({ bill: { billnotice: null, billpdfpath: null, billfinalizedat: null, ...bill }, casecaption: "C", casetitle: "T", attyemail: "a@example.com", attyLastName: "Doe", billingcc: null, broken: null });
  assert.match(billMailto(d({ billpdfpath: "p", billfinalizedat: "2026-01-01" }), undefined, false), /^mailto:a@example\.com\?/);
  assert.ok(billMailto(d({}), undefined, true));
  assert.equal(billMailto(d({}), undefined, false), null);
  assert.equal(billMailto(d({ billpdfpath: "p" }), undefined, true), null, "unfinalized PDF is not downloadable");
  assert.equal(billMailto(d({ billnotice: "Cancelled" }), undefined, true), null);
});

test("recent cases: upsert per user and case; failures never escape", async () => {
  let call;
  const db = { from: (t) => ({ upsert: async (row, opts) => { call = [t, row, opts]; return { error: null }; } }) };
  await recordCaseOpen(db, "u1", 7, new Date("2026-12-28T12:00:00Z"));
  assert.deepEqual(call, ["case_opens", { userid: "u1", caseid: 7, openedat: "2026-12-28T12:00:00.000Z" }, { onConflict: "userid,caseid" }]);
  const log = console.error;
  console.error = () => {};
  try {
    const bad = { from: () => { throw new Error("down"); } };
    await recordCaseOpen(bad, "u1", 7, new Date());
    assert.deepEqual(await recentCases(bad, "u1"), []);
  } finally { console.error = log; }
});

test("record form: Save always offered; only Relink fields are disabled", () => {
  const h = React.createElement;
  const html = renderToStaticMarkup(h(LockedForm, { action: "/x" }, h("input", { name: "casetitle" }), h(Relink, null, h("select", { name: "caseatty" }))));
  assert.match(html, />Save</);
  assert.match(html, /Unlock attorney \/ client/);
  assert.equal(html.match(/<fieldset[^>]*disabled/g).length, 1);
  assert.match(html, /<input name="casetitle"\/><fieldset disabled=""/);
});

test("bills panel: payments received and /funds links only with finance access", () => {
  const bills = [{ billid: 11, billdate: "2026-01-02", billtype: "Retainer", billbalance: 100, billnotice: "1st" }];
  const checks = [{ fndsid: 5, fndsbillid: 11, fndsdate: "2026-01-03", amount: "50.00" }];
  const html = (financeAccess) => renderToStaticMarkup(BillsPanelView({ caseId: 1, bills, admin: true, checks, financeAccess }));
  assert.match(html(true), /href="\/funds\/5"/);
  assert.match(html(true), /Record payment/);
  for (const off of [html(false), html(undefined)]) {
    assert.doesNotMatch(off, /href="\/funds|Record payment|2026-01-03|50\.00/);
  }
});

test("work sheet: a row renders with its originals, overdue in text; Save writes only the changed, dated description", async () => {
  const { WorkStatusSheet } = await import("../../app/cases/lists/work-status/sheet.tsx");
  const { saveSheetRow } = await import("../../lib/cases/work-sheet.ts");
  const row = { caseid: 7, casetitle: "Example v. Sample", casestatpriority: "1", casestatpointman: "KJS", casestatduedate: "2026-03-01", casestatduedatedescription: "Trial", casestatdescription: "(1/1/2026) old", casestatwaitingfor: null };
  const html = renderToStaticMarkup(React.createElement(WorkStatusSheet, { rows: [row], priorities: ["1"], waitingFor: [], today: "2026-03-05", action: () => "/x" }));
  assert.match(html, /Overdue/);
  assert.match(html, /name="casestatdescription__orig" value="\(1\/1\/2026\) old"/);
  assert.match(html, /aria-label="[^"]+, case 7"/);

  let written, stored = "(1/1/2026) old";
  const db = { from: () => ({
    select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: { caseid: 7, casestatdescription: stored }, error: null }) }) }),
    update: (v) => ({ eq: async () => { written = v; return { error: null }; } }),
  }) };
  const f = form({ casestatdescription: "new", casestatdescription__orig: "(1/1/2026) old", casestatpointman: "KJS", casestatpointman__orig: "KJS" });
  await saveSheetRow(db, 7, f, new Date("2026-03-05T12:00:00Z"), "2026-03-05");
  assert.deepEqual(written, { casestatdescription: "(3/5/2026) new", casestatlastupdated: "2026-03-05T12:00:00.000Z" });

  // A colleague changed the same field since the sheet opened: refused, nothing written.
  written = undefined; stored = "(3/4/2026) theirs";
  await assert.rejects(saveSheetRow(db, 7, form({ casestatdescription: "new", casestatdescription__orig: "(1/1/2026) old" }), new Date(), "2026-03-05"), (e) => e.code === "stale");
  assert.equal(written, undefined);
});
