/** Ticket 16: the four free-text fields render as inputs with a datalist, never a select. */
import { test } from "node:test";
import assert from "node:assert/strict";
import React, { createElement } from "react";
globalThis.React = React; // tsx compiles app JSX with the classic runtime
import { renderToStaticMarkup } from "react-dom/server";
import { InquiryFields } from "../../app/inquiries/inquiry-form.tsx";
import { CALLER_TITLES, HOW_HEARD, CLIENT_ROLES } from "../../lib/inquiries/inquiries.ts";

const options = { branches: ["Stamford"], attorneys: [{ id: 7, name: "Smith, Pat" }, { id: 9, name: "Jones, Lee" }] };
const html = renderToStaticMarkup(createElement(InquiryFields, { v: { inqcallertitle: "Office manager" }, options }));

test("ticket 16: caller title, attorney, how heard, client role are text inputs bound to a datalist", () => {
  const lists = { inqcallertitle: ["inq-caller-titles", CALLER_TITLES.length], inqattyname: ["inq-attorneys", 2], inqhowheardaboutus: ["inq-how-heard", HOW_HEARD.length], inqclient: ["inq-client-roles", CLIENT_ROLES.length] };
  for (const [name, [id, n]] of Object.entries(lists)) {
    assert.match(html, new RegExp(`<input[^>]*name="${name}"[^>]*>`));
    const tag = html.match(new RegExp(`<input[^>]*name="${name}"[^>]*>`))[0];
    assert.match(tag, new RegExp(`list="${id}"`));
    assert.match(tag, /autoComplete="off"|autocomplete="off"/);
    const dl = html.match(new RegExp(`<datalist id="${id}">(.*?)</datalist>`))[1];
    assert.equal(dl.match(/<option /g).length, n, `${id} option count`);
    assert.doesNotMatch(html, new RegExp(`<select[^>]*name="${name}"`));
  }
  assert.doesNotMatch(html, /name="inqattyid"/);
  assert.match(html, /<option value="Smith, Pat"/);
});

test("ticket 16: a typed value outside every list is shown as-is", () => {
  assert.match(html, /name="inqcallertitle"[^>]*value="Office manager"|value="Office manager"[^>]*name="inqcallertitle"/);
});
