// Ticket 34 (start/stop times fill Hours) and ticket 35 (edit time from the case page).
import { test } from "node:test";
import assert from "node:assert/strict";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { clockHours } from "../../lib/time/timer.ts";
import { caseFrom, caseTimeUrl } from "../../lib/time/entries.ts";
import { TimePanelView } from "../../app/cases/[id]/time-panel.tsx";
import { EntryForm } from "../../app/time/entry-form.tsx";
globalThis.React = React;

test("start and stop times become hours; a stop at or before the start is refused", () => {
  assert.equal(clockHours("09:00", "10:30"), "1.5");
  assert.equal(clockHours("09:00", "09:20"), "0.33");
  assert.equal(clockHours("00:00", "23:59"), "23.98");
  assert.equal(clockHours("09:00", "05:00"), null, "5:00 typed without PM");
  assert.equal(clockHours("09:00", "09:00"), null);
  assert.equal(clockHours("", "09:00"), null);
});

test("the clock boxes are on an editable form only, and are never posted", () => {
  const html = (readOnly) => renderToStaticMarkup(React.createElement(EntryForm, { cases: [], values: {}, action: () => {}, submitLabel: "Save", readOnly }));
  const tag = html(false).match(/<input[^>]*id="t-start"[^>]*>/)[0];
  assert.match(tag, /type="time"/);
  assert.doesNotMatch(tag, /name=/);
  assert.doesNotMatch(html(true), /t-start|t-stop/);
});

test("only a plain case number is accepted as the page to return to", () => {
  assert.equal(caseFrom("2859"), "2859");
  assert.equal(caseTimeUrl("2859"), "/cases/2859#time-panel");
  assert.equal(caseTimeUrl("2859", "saved"), "/cases/2859?time=saved#time-panel");
  for (const bad of ["", "//evil.example", "12/../x", "12 ", "-1", "1234567890", null, undefined, ["2859"], "1\n"]) assert.equal(caseFrom(bad), undefined, String(bad));
});

const row = (actid, actwho, o = {}) => ({ actid, actdate: "2026-09-10", actdescription: "Work", acthrs: "1.500", actwho, actbilled: false, actbillid: null, initials: "X", ...o });
const rows = [row(1, 1), row(2, 2), row(3, 1, { actbilled: true }), row(4, 1, { actbillid: 7 }), row(5, null)];
const edits = (viewer) => [...renderToStaticMarkup(React.createElement(TimePanelView, { caseId: 2859, rows, viewer })).matchAll(/href="\/time\/(\d+)\?from=2859"/g)].map((m) => Number(m[1]));

test("Edit link: admins on every unbilled row, staff on their own, nobody on billed rows", () => {
  assert.deepEqual(edits({ role: "admin", personId: 2 }), [1, 2, 5]);
  assert.deepEqual(edits({ role: "staff", personId: 1 }), [1]);
  assert.deepEqual(edits({ role: "admin", personId: null }), [], "not linked to a billing name: the edit page refuses too");
  assert.deepEqual(edits(undefined), []);
});
