/**
 * Live QA of the editable rate card (ticket 36) and Group / Separate (ticket 31) through the running app
 * (BASE_URL, default http://localhost:3150) with Playwright. Skips without the server or SUPABASE_SERVICE_ROLE_KEY.
 * Own rows: invented cases 9937xx, throwaway admin + staff logins, and only the billing_rates dates in MY_DATES
 * (the six seeded rows are never touched). Set QA_SHOTS=<dir> for screenshots.
 */
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { inflateSync } from "node:zlib";
import { chromium } from "@playwright/test";
import { createClient } from "@supabase/supabase-js";
import { loadEnvLocal, seedE2eUser } from "../app-shell/seed-e2e.ts";
import { createServerClient } from "../../lib/db/client.ts";

loadEnvLocal();
const BASE = process.env.BASE_URL ?? "http://localhost:3150";
const SHOTS = process.env.QA_SHOTS;
const up = await fetch(`${BASE}/login`).then((r) => r.ok, () => false);
const skip = up && process.env.SUPABASE_SERVICE_ROLE_KEY ? false : "dev server or Supabase unavailable";
const CASE = 993701;
const MY_DATES = ["2026-01-05", "2026-03-01", "2026-03-02"];
const PW = `pw-${randomUUID()}`;
const tag = randomUUID().slice(0, 8);
const ADMIN_EMAIL = `rates-qa-admin-${tag}@example.test`, STAFF_EMAIL = `rates-qa-staff-${tag}@example.test`;
const DESKTOP = { width: 1280, height: 900 }, PHONE = { width: 390, height: 844 };
let db, browser, admin, staff, adminId, staffId;
const consoleErrors = [];
const ok = ({ data, error }) => { if (error) throw new Error(error.message); return data; };

const rates = async () => ok(await db.from("billing_rates").select("*").order("effectivefrom")).map((r) => [r.effectivefrom, Number(r.standard), Number(r.testimony)]);
const dropMyRates = async () => ok(await db.from("billing_rates").delete().in("effectivefrom", MY_DATES));
const addRate = async (effectivefrom, standard, testimony) => ok(await db.from("billing_rates").insert({ effectivefrom, standard, testimony }));
const bill = async (id) => ok(await db.from("tblbills").select("*").eq("billid", id).single());
const lines = async (id) => ok(await db.from("tblbilllines").select("lineno, kind, description, personid, hours, rate, amount").eq("billid", id).order("lineno"));
const rateLines = (ls) => ls.filter((l) => l.rate !== null).map((l) => [l.personid, Number(l.rate), Number(l.amount)]);

async function cleanup() {
  const bills = ok(await db.from("tblbills").select("billid").eq("billcaseid", CASE)).map((b) => b.billid);
  if (bills.length) ok(await db.from("tblbilllines").delete().in("billid", bills));
  ok(await db.from("tblsrvauth").delete().eq("srvauthcaseid", CASE));
  ok(await db.from("tblactivity").delete().eq("actcaseid", CASE));
  ok(await db.from("tblbills").delete().eq("billcaseid", CASE));
  ok(await db.from("tblcase").delete().eq("caseid", CASE));
  for (const dir of [`service-auths/${CASE}`, `invoices/${CASE}`, `bills/${CASE}`]) {
    const keys = (ok(await db.storage.from("case-documents").list(dir, { limit: 1000 })) ?? []).map((f) => `${dir}/${f.name}`);
    if (keys.length) ok(await db.storage.from("case-documents").remove(keys));
  }
  await dropMyRates();
}

/** The text drawn in a PDF (FlateDecode streams, hex `Tj` strings). */
function pdfText(buf) {
  const s = buf.toString("latin1");
  let text = "";
  for (const m of s.matchAll(/stream\r?\n/g)) {
    const start = m.index + m[0].length;
    let body;
    try { body = inflateSync(Buffer.from(s.slice(start, s.indexOf("endstream", start)), "latin1")); } catch { continue; }
    for (const t of body.toString("latin1").matchAll(/<([0-9A-Fa-f]*)> Tj/g)) text += Buffer.from(t[1], "hex").toString("latin1") + "\n";
  }
  return text;
}
/** A timesheet bill: KJS 2h, JON 1.5h (0.75), KJS 1h on the shared line, TEC 1h billed separately (0.4). $2,152 at $475. */
async function timesheet() {
  const B = ok(await db.from("tblbills").insert({ billcaseid: CASE, billdate: "2026-09-01", billhours: 0, billbalance: 0, billtype: "timesheet", billnotice: "1st" }).select("billid").single()).billid;
  const rows = [["2026-08-10", 2, 1, "Call with counsel"], ["2026-08-11", 1.5, 2, "Site visit"], ["2026-08-12", 1, 1, "Write report"], ["2026-08-13", 1, 3, "Lab work"]];
  ok(await db.from("tblactivity").insert(rows.map(([actdate, acthrs, actwho, actdescription]) => ({ actcaseid: CASE, actdate, actdescription, acthrs, actwho, actbilled: true, actbillid: B }))));
  return B;
}
const depoBill = async () => ok(await db.from("tblbills").insert({ billcaseid: CASE, billdate: "2026-09-01", billhours: 0, billbalance: 0, billtype: "depo", billnotice: "1st" }).select("billid").single()).billid;

async function signIn(email, viewport = DESKTOP) {
  const ctx = await browser.newContext({ baseURL: BASE, viewport });
  const page = await ctx.newPage();
  watch(page);
  for (let i = 0; ; i++) {
    await page.goto("/login");
    await page.getByLabel(/email/i).fill(email);
    await page.getByLabel(/password/i).fill(PW);
    await page.getByRole("button", { name: /sign in/i }).click();
    try { await page.waitForURL((u) => u.pathname !== "/login", { timeout: 20_000 }); break; } catch (e) { if (i >= 4) throw e; await page.waitForTimeout(3000 * (i + 1)); }
  }
  return page;
}
const watch = (page) => page.on("console", (m) => { if (m.type() === "error") consoleErrors.push(`${new URL(page.url()).pathname}: ${m.text()}`); });
const newTab = async (page) => { const p = await page.context().newPage(); watch(p); return p; };
async function shot(page, name) {
  if (!SHOTS) return;
  await page.setViewportSize(DESKTOP);
  await page.screenshot({ path: `${SHOTS}/${name}-desktop.png`, fullPage: true });
  await page.setViewportSize(PHONE);
  await page.screenshot({ path: `${SHOTS}/${name}-phone.png`, fullPage: true });
  const [scroll, width] = await page.evaluate(() => [document.documentElement.scrollWidth, window.innerWidth]);
  console.log(`  ${name}: phone page scrollWidth ${scroll} / ${width}`);
  await page.setViewportSize(DESKTOP);
}

const addForm = (p) => p.getByTestId("rate-add");
const rowForm = (p, from) => p.locator(`form[data-testid="rate-form"]:has(input[name="effectivefrom__orig"][value="${from}"])`);
const delButton = (p, from) => p.locator(`form[aria-label^="Delete rate"]:has(input[name="effectivefrom__orig"][value="${from}"]) button`);
async function fill(form, from, standard, testimony) {
  if (from !== null) await form.getByLabel("Starts").fill(from);
  await form.getByLabel("Standard $/hr").fill(standard);
  await form.getByLabel("Testimony $/hr").fill(testimony);
}
/** Click a server-action button; return the captured POST and the URL query it redirected to. */
async function act(page, button) {
  const reqP = page.waitForRequest((r) => r.method() === "POST" && !!r.headers()["next-action"]);
  const resP = page.waitForResponse((r) => r.request().method() === "POST" && !!r.request().headers()["next-action"]);
  const onRates = new URL(page.url()).pathname === "/bills/rates" ? await page.getByTestId("rate-add").elementHandle() : null;
  await button.click();
  const [req, res] = await Promise.all([reqP, resP]);
  const to = (await res.allHeaders())["x-action-redirect"] ?? "";
  if (to) await page.waitForURL((u) => u.pathname + u.search === to.split(/[;#]/)[0]);
  // /bills/rates remounts its forms on every render; typing before that would be wiped.
  if (onRates) await page.waitForFunction((el) => !el.isConnected, onRates);
  await page.waitForLoadState("networkidle");
  return { url: req.url(), headers: { ...req.headers() }, body: req.postDataBuffer(), to };
}
async function replay(ctx, cap) {
  const res = await ctx.request.post(cap.url, { headers: cap.headers, data: cap.body, maxRedirects: 0 });
  return res.headers()["x-action-redirect"] ?? res.headers()["location"] ?? `(status ${res.status()})`;
}
const saveBtn = (p) => p.getByRole("button", { name: "Finalize bill" });
const total = (p) => p.getByTestId("finalize-preview-total").innerText();
const tick = (p, n) => p.getByRole("checkbox", { name: new RegExp(`^Tick record ${n}:`) });
const lineBoxes = async (p) => Promise.all([1, 2, 3, 4].map((n) => p.getByRole("textbox", { name: new RegExp(`^Invoice line for record ${n}:`) }).inputValue()));

before(async () => {
  if (skip) return;
  db = createServerClient();
  await cleanup();
  const src = ok(await db.from("tblcase").select("*").eq("caseid", 90001).single());
  ok(await db.from("tblcase").insert({ ...src, caseid: CASE, casestartdate: "2026-01-10", billingalert: false }));
  adminId = (await seedE2eUser(db, ADMIN_EMAIL, PW)).id;
  ok(await db.from("profiles").update({ role: "admin" }).eq("id", adminId));
  staffId = (await seedE2eUser(db, STAFF_EMAIL, PW)).id;
  browser = await chromium.launch();
  admin = await signIn(ADMIN_EMAIL);
  staff = await signIn(STAFF_EMAIL);
});
after(async () => {
  if (consoleErrors.length) console.log("console errors:\n" + consoleErrors.join("\n"));
  await browser?.close();
  if (!db) return;
  await cleanup();
  for (const id of [adminId, staffId]) if (id) { await db.from("profiles").delete().eq("id", id); await db.auth.admin.deleteUser(id); }
});

test("rates page: admin adds, edits, is refused bad input, deletes; audit rows name the admin; staff and signed-out replays write nothing", { skip }, async () => {
  const seeded = await rates();
  await admin.goto("/bills/rates");
  assert.equal(await admin.getByTestId("rate-row").count(), 6);
  await shot(admin, "rates-admin");

  await fill(addForm(admin), "2026-03-01", "476", "$536.00");
  const add = await act(admin, addForm(admin).getByRole("button", { name: "Add rate" }));
  assert.match(add.to, /saved=1/);
  assert.deepEqual((await rates()).at(-1), ["2026-03-01", 476, 536]);
  assert.equal(await addForm(admin).getByLabel("Starts").inputValue(), "", "add form resets");
  assert.match(await admin.getByTestId("rate-row").nth(1).locator("h3").innerText(), /Jan 1, 2026 to Feb 28, 2026/);

  for (const [from, s, t, msg] of [
    ["2026-03-01", "500", "600", /already a rate starting on that date/i],
    ["2026-03-02", "0", "600", /above zero/i],
    ["2026-03-02", "500", "-1", /above zero/i],
    ["2026-03-02", "abc", "600", /above zero/i],
  ]) {
    await fill(addForm(admin), from, s, t);
    await act(admin, addForm(admin).getByRole("button", { name: "Add rate" }));
    assert.match(await admin.locator("main [role=alert]").innerText(), msg, `${from} ${s} ${t}`);
  }
  await shot(admin, "rates-error");
  assert.equal((await rates()).length, 7);

  await rowForm(admin, "2026-03-01").getByLabel("Standard $/hr").fill("477");
  const edit = await act(admin, rowForm(admin, "2026-03-01").getByRole("button", { name: "Save" }));
  assert.match(edit.to, /saved=1/);
  assert.deepEqual((await rates()).at(-1), ["2026-03-01", 477, 536]);
  assert.equal(await rowForm(admin, "2026-03-01").getByLabel("Standard $/hr").inputValue(), "477.00");

  // Staff: notice only; the same three POSTs replayed with a staff cookie are refused.
  await staff.goto("/bills/rates");
  assert.match(await staff.locator("main").innerText(), /Only admins can change rates/);
  assert.equal(await staff.locator("main form, main input, main button").count(), 0);
  await shot(staff, "rates-staff");
  const before = JSON.stringify(await rates());
  assert.match(await replay(staff.context(), edit), /error=forbidden/, "staff replay edit");
  const del = await act(admin, delButton(admin, "2026-03-01"));
  assert.match(del.to, /saved=1/);
  assert.deepEqual(await rates(), seeded);
  assert.match(await replay(staff.context(), add), /error=forbidden/, "staff replay add");
  assert.deepEqual(await rates(), seeded);
  await addRate("2026-03-01", 477, 536);
  assert.match(await replay(staff.context(), del), /error=forbidden/, "staff replay delete");
  assert.equal((await rates()).length, 7);
  const anon = await browser.newContext({ baseURL: BASE });
  assert.doesNotMatch(await replay(anon, del), /saved=1/, "signed-out replay");
  assert.equal(JSON.stringify(await rates()), before);
  await anon.close();
  assert.match(await replay(admin.context(), del), /saved=1/, "control: the same POST works for an admin");
  assert.deepEqual(await rates(), seeded);

  const audit = ok(await db.from("audit_log").select("op, actor, rowid").eq("tablename", "billing_rates").eq("actor", adminId));
  assert.deepEqual([...new Set(audit.map((a) => a.op))].sort(), ["DELETE", "INSERT", "UPDATE"]);
});

test("rates page: a stale second tab cannot overwrite or delete another admin's edit", { skip }, async () => {
  await dropMyRates();
  await addRate("2026-03-01", 476, 536);
  const other = await newTab(admin);
  await admin.goto("/bills/rates");
  await other.goto("/bills/rates");
  await rowForm(admin, "2026-03-01").getByLabel("Standard $/hr").fill("482");
  assert.match((await act(admin, rowForm(admin, "2026-03-01").getByRole("button", { name: "Save" }))).to, /saved=1/);

  await rowForm(other, "2026-03-01").getByLabel("Testimony $/hr").fill("599");
  assert.match((await act(other, rowForm(other, "2026-03-01").getByRole("button", { name: "Save" }))).to, /error=stale/);
  assert.match(await other.locator("main [role=alert]").innerText(), /changed or deleted meanwhile/);
  assert.deepEqual((await rates()).at(-1), ["2026-03-01", 482, 536]);
  assert.equal(await rowForm(other, "2026-03-01").getByLabel("Standard $/hr").inputValue(), "482.00", "refused tab shows the stored values");

  await admin.goto("/bills/rates");
  await other.goto("/bills/rates");
  await rowForm(admin, "2026-03-01").getByLabel("Standard $/hr").fill("483");
  await act(admin, rowForm(admin, "2026-03-01").getByRole("button", { name: "Save" }));
  assert.match((await act(other, delButton(other, "2026-03-01"))).to, /error=stale/);
  assert.deepEqual((await rates()).at(-1), ["2026-03-01", 483, 536]);
  await other.close();
  await dropMyRates();
});

test("RLS: anon and staff read nothing, admin reads; no signed-in role can write past the app", { skip }, async () => {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL, key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  const client = async (email) => {
    const c = createClient(url, key, { auth: { persistSession: false } });
    if (email) ok(await c.auth.signInWithPassword({ email, password: PW }));
    return c;
  };
  const before = JSON.stringify(await rates());
  for (const [who, email, sees] of [["anon", null, 0], ["staff", STAFF_EMAIL, 0], ["admin", ADMIN_EMAIL, 6]]) {
    const c = await client(email);
    assert.equal(((await c.from("billing_rates").select("*")).data ?? []).length, sees, who);
    assert.ok((await c.from("billing_rates").insert({ effectivefrom: "2026-03-02", standard: 1, testimony: 1 })).error, `${who} insert`);
    assert.equal(((await c.from("billing_rates").update({ standard: 1 }).eq("effectivefrom", "2026-01-01").select()).data ?? []).length, 0, `${who} update`);
    assert.equal(((await c.from("billing_rates").delete().eq("effectivefrom", "2026-01-01").select()).data ?? []).length, 0, `${who} delete`);
  }
  assert.equal(JSON.stringify(await rates()), before);
});

/** Open finalize, let another admin tab add a rate that changes this bill's price, then click Finalize. */
async function rateChangesUnderFinalize(B, box) {
  await dropMyRates();
  await admin.goto(`/bills/${B}/finalize`);
  const first = await admin.getByLabel(box).inputValue();
  const other = await newTab(admin);
  await other.goto("/bills/rates");
  await fill(addForm(other), "2026-01-05", "481", "541");
  assert.match((await act(other, addForm(other).getByRole("button", { name: "Add rate" }))).to, /saved=1/);
  await other.close();
  const res = await act(admin, saveBtn(admin));
  assert.match(res.to, /error=stale/, "save refused");
  assert.equal((await bill(B)).billfinalizedat, null);
  assert.equal((await lines(B)).length, 0);
  return first;
}

test("finalize: a rate changed while the page is open refuses the save, and the page then offers the NEW rate (timesheet)", { skip }, async () => {
  const B = await timesheet();
  assert.equal(await rateChangesUnderFinalize(B, "Standard rate (shared line)"), "475.00");
  await shot(admin, "finalize-stale");
  const shown = await admin.getByLabel("Standard rate (shared line)").inputValue();
  console.log(`  after refusal: rate box ${shown}; hint "${await admin.locator("#fin-rate-none-hint").innerText()}"`);
  assert.equal(shown, "481.00", "the box still holds the rate from before the change");
});

test("finalize: pressing Finalize again on the refused page never saves the old rate (timesheet)", { skip }, async () => {
  const B = await timesheet();
  await rateChangesUnderFinalize(B, "Standard rate (shared line)");
  if (await saveBtn(admin).isEnabled()) await act(admin, saveBtn(admin));
  const saved = rateLines(await lines(B));
  console.log(`  second click stored: ${JSON.stringify(saved)}, balance ${(await bill(B)).billbalance}, url ${admin.url().replace(BASE, "")}`);
  assert.ok(!saved.some((l) => l[1] === 475), "bill finalized at the replaced $475 rate");
});

test("finalize: pressing Finalize again on the refused page never saves the old rate (deposition estimate)", { skip }, async () => {
  const B = await depoBill();
  assert.equal(await rateChangesUnderFinalize(B, "Estimate 1 rate"), "535.00");
  if (await saveBtn(admin).isEnabled()) await act(admin, saveBtn(admin));
  const saved = rateLines(await lines(B));
  console.log(`  second click stored: ${JSON.stringify(saved)}`);
  assert.ok(!saved.some((l) => l[1] === 535), "bill finalized at the replaced $535 testimony rate");
});

test("a finalized bill (lines, balance, PDF) does not move when its rate is edited or deleted; Create SA prices from the table", { skip }, async () => {
  await dropMyRates();
  await addRate("2026-01-05", 481, 541);
  const B = await timesheet();
  await admin.goto(`/bills/${B}/finalize`);
  assert.equal(await admin.getByLabel("Standard rate (shared line)").inputValue(), "481.00");
  assert.match((await act(admin, saveBtn(admin))).to, /saved=1/);
  const pdf = async () => { const r = await admin.request.get(`/bills/${B}/pdf`); assert.equal(r.status(), 200); return (await r.body()).toString("base64"); };
  const snap = async () => JSON.stringify([await bill(B), await lines(B), await pdf()]);
  const was = await snap();
  ok(await db.from("billing_rates").update({ standard: 999, testimony: 999 }).eq("effectivefrom", "2026-01-05"));
  await admin.goto(`/bills/${B}/finalize`);
  assert.match(await admin.getByTestId("finalize-stored").innerText(), /x \$481\/hr/);
  assert.equal(await saveBtn(admin).count(), 0);
  assert.equal(await snap(), was, "after edit");
  await dropMyRates();
  assert.equal(await snap(), was, "after delete");

  // Service authorization: the printed rate is the card's rate for the case start date.
  await addRate("2026-01-05", 481, 541);
  ok(await db.from("tblactivity").insert({ actcaseid: CASE, actdate: "2026-08-20", actdescription: "unbilled for SA", acthrs: 2, actwho: 1, actbilled: false }));
  await admin.goto(`/cases/${CASE}`);
  const made = await act(admin, admin.getByRole("button", { name: "Create SA" }));
  assert.match(made.to, /sa_new=/);
  const href = await admin.getByTestId("sa-created").getByRole("link").getAttribute("href");
  const buf = await (await admin.request.get(href)).body();
  assert.ok(pdfText(buf).includes("$481/hr"), "SA rate comes from the table");
  await dropMyRates();
});

test("Group / Separate in the browser: only line numbers change, people billed separately can't be grouped, total unchanged, saved lines match", { skip }, async () => {
  await dropMyRates();
  const B = await timesheet();
  await admin.goto(`/bills/${B}/finalize`);
  const start = await total(admin);
  assert.match(start, /\$2,152\.00/);
  const group = admin.getByRole("button", { name: "Group into one line" }), separate = admin.getByRole("button", { name: "Separate" });
  assert.deepEqual(await lineBoxes(admin), ["1", "2", "3", "4"]);
  assert.equal(await group.isDisabled(), true);
  assert.equal(await separate.isDisabled(), true);
  await tick(admin, 1).check();
  assert.equal(await group.isDisabled(), true, "one record can't be grouped");
  await tick(admin, 4).check();
  assert.equal(await group.isDisabled(), true, "shared + separately billed");
  assert.match(await admin.locator("#fin-group-hint").innerText(), /billed separately/);
  await shot(admin, "finalize-mixed");
  await tick(admin, 4).uncheck();
  await tick(admin, 3).check();
  await group.click();
  assert.deepEqual(await lineBoxes(admin), ["1", "2", "1", "4"]);
  assert.equal(await total(admin), start);
  assert.equal(await tick(admin, 1).isChecked(), false, "ticks clear");
  assert.equal((await bill(B)).billfinalizedat, null, "the buttons do not submit");
  // Group 2 + 3: record 1 stays on line 1 alone.
  await tick(admin, 2).check(); await tick(admin, 3).check(); await group.click();
  assert.deepEqual(await lineBoxes(admin), ["1", "2", "2", "4"]);
  await tick(admin, 2).check(); await tick(admin, 3).check(); await separate.click();
  assert.deepEqual(await lineBoxes(admin), ["1", "2", "3", "4"]);
  assert.equal(await total(admin), start);
  await tick(admin, 1).check(); await tick(admin, 3).check(); await group.click();
  await shot(admin, "finalize-grouped");
  assert.match((await act(admin, saveBtn(admin))).to, /saved=1/);
  assert.equal(Number((await bill(B)).billbalance), 2152);
  const stored = await lines(B);
  assert.deepEqual(stored.filter((l) => l.rate === null).map((l) => [l.description, Number(l.hours)]),
    [["Call with counsel; Write report", 3], ["Site visit", 1.13], ["Lab work", 1]]);
});

test("keyboard: Enter on a record's tick box does not finalize the bill", { skip }, async () => {
  const B = await timesheet();
  await admin.goto(`/bills/${B}/finalize`);
  await tick(admin, 1).focus();
  await admin.keyboard.press("Space");
  assert.equal(await tick(admin, 1).isChecked(), true, "Space ticks");
  await admin.keyboard.press("Enter");
  await admin.waitForTimeout(1500);
  assert.equal((await bill(B)).billfinalizedat, null);
});

test("staff get no finalize form; staff Create SA still prices from the admin-only table", { skip }, async () => {
  await dropMyRates();
  const B = await timesheet();
  await staff.goto(`/bills/${B}/finalize`);
  assert.match(await staff.locator("main").innerText(), /Only admins can finalize bills/);
  assert.equal(await staff.getByTestId("finalize-form").count(), 0);
  assert.equal(await staff.getByRole("link", { name: "Hourly rates" }).count(), 0, "no rates link for staff");
  await shot(staff, "finalize-staff");

  await addRate("2026-01-05", 481, 541);
  ok(await db.from("tblactivity").insert({ actcaseid: CASE, actdate: "2026-08-21", actdescription: "unbilled for SA", acthrs: 2, actwho: 1, actbilled: false }));
  await staff.goto(`/cases/${CASE}`);
  assert.match((await act(staff, staff.getByRole("button", { name: "Create SA" }))).to, /sa_new=/);
  const href = await staff.getByTestId("sa-created").getByRole("link").getAttribute("href");
  const res = await staff.request.get(href);
  assert.equal(res.status(), 200);
  assert.ok(pdfText(await res.body()).includes("$481/hr"), "staff SA uses the table rate");
  await shot(staff, "case-sa-staff");
  await dropMyRates();
});

test("reloading a refused finalize page shows the new rate and saves at it", { skip }, async () => {
  const B = await timesheet();
  await rateChangesUnderFinalize(B, "Standard rate (shared line)");
  await admin.reload();
  assert.equal(await admin.getByLabel("Standard rate (shared line)").inputValue(), "481.00");
  assert.match((await act(admin, saveBtn(admin))).to, /saved=1/);
  assert.equal(rateLines(await lines(B))[0][1], 481);
  await shot(admin, "finalize-finalized");
  await dropMyRates();
});

test("remaining views: users link, estimate finalize, case SA panel, rates link, no sideways scroll on a phone", { skip }, async () => {
  await admin.goto("/users");
  await shot(admin, "users-admin");
  await admin.getByRole("link", { name: "Hourly rates" }).click();
  await admin.waitForURL("**/bills/rates");

  const D = await depoBill();
  await admin.goto(`/bills/${D}/finalize`);
  await shot(admin, "finalize-estimate");
  await admin.getByRole("link", { name: "Hourly rates" }).click();
  await admin.waitForURL("**/bills/rates");
  await admin.goto(`/cases/${CASE}`);
  await shot(admin, "case-admin");

  const B = await timesheet();
  await admin.goto(`/bills/${B}/finalize`);
  await admin.setViewportSize(PHONE);
  assert.ok(await admin.evaluate(() => document.documentElement.scrollWidth) <= PHONE.width, "page fits the phone");
  await admin.setViewportSize(DESKTOP);
});
