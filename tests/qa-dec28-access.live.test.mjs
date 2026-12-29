// QA live checks for the Dec 28 tickets, against the running app and the LOCAL stack only.
// Direct POSTs replay a server-rendered form under another user's cookies; every refusal has a positive control.
// Creates its own user, case, attorney, person, money rows and documents, and removes them. Needs
// admin@example.test (already seeded); it never re-seeds or edits existing accounts.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { chromium } from "@playwright/test";
import { createClient } from "@supabase/supabase-js";
import { createServerClient } from "../lib/db/client.ts";

const BASE = process.env.BASE_URL ?? "http://localhost:3100";
const url = process.env.NEXT_PUBLIC_SUPABASE_URL ?? "";
const isLocal = /^http:\/\/(127\.0\.0\.1|localhost):/.test(url) && /^http:\/\/localhost:/.test(BASE);
const local = isLocal && (await fetch(`${BASE}/login`).then((r) => r.ok, () => false)); // CI runs no app
const skip = local ? false : "local stack and running app only";
const TAG = `QA28${randomUUID().slice(0, 6)}`;
const NOFIN = `${TAG.toLowerCase()}@example.test`;
const PW = `pw-${randomUUID()}`;

let db, browser, admin, nofin, nofinId, F = {};
const ok = ({ data, error }) => { if (error) throw new Error(error.message); return data; };
const ins = async (table, row, col) => ok(await db.from(table).insert(row).select(col).single())[col];

async function signIn(email, password) {
  const ctx = await browser.newContext({ javaScriptEnabled: true });
  const page = await ctx.newPage();
  await page.goto(`${BASE}/login`);
  await page.getByLabel(/email/i).fill(email);
  await page.getByLabel(/password/i).fill(password);
  await Promise.all([page.waitForURL((u) => u.pathname !== "/login"), page.getByRole("button", { name: /sign in/i }).click()]);
  const cookies = await ctx.cookies();
  await ctx.close();
  // The working context runs no JS, so forms keep their server-rendered $ACTION fields.
  const off = await browser.newContext({ javaScriptEnabled: false });
  await off.addCookies(cookies);
  return off;
}

const get = async (ctx, path) => {
  const r = await ctx.request.get(`${BASE}${path}`, { maxRedirects: 0 });
  return { status: r.status(), location: r.headers().location ?? "", body: await r.text() };
};

/** The [name, value] pairs the form at `selector` would post, after `set` overrides. */
async function formOf(ctx, path, selector, set = {}) {
  const page = await ctx.newPage();
  await page.goto(`${BASE}${path}`);
  const pairs = await page.locator(selector).first().evaluate((el) => [...new FormData(el).entries()].filter(([, v]) => typeof v === "string"));
  await page.close();
  const out = pairs.filter(([k]) => !(k in set));
  for (const [k, v] of Object.entries(set)) if (v !== null) out.push([k, v]);
  return out;
}

async function post(ctx, path, pairs) {
  const fd = new FormData();
  for (const [k, v] of pairs) fd.append(k, v);
  const r = await ctx.request.post(`${BASE}${path}`, { multipart: fd, headers: { origin: BASE }, maxRedirects: 0 });
  return { status: r.status(), location: r.headers().location ?? "" };
}

const alive = async () => assert.equal((await get(nofin, "/bills")).status, 200, "temp user session is signed in");
const count = async (table, col, val) => ok(await db.from(table).select("*").eq(col, val)).length;
const one = async (table, col, val) => ok(await db.from(table).select("*").eq(col, val).single());

before(async () => {
  if (!local) return;
  db = createServerClient();
  const made = await db.auth.admin.createUser({ email: NOFIN, password: PW, email_confirm: true });
  nofinId = ok(made).user.id;
  ok(await db.from("profiles").upsert({ id: nofinId, email: NOFIN, role: "staff", personid: null, financeaccess: false }));
  browser = await chromium.launch();
  admin = await signIn("admin@example.test", process.env.E2E_ADMIN_PASSWORD ?? "password");
  nofin = await signIn(NOFIN, PW);

  const firm = ok(await db.from("tblattorney").select("attyfirmid").eq("attyid", 1).single()).attyfirmid;
  const client = ok(await db.from("tblclient").select("clientid").limit(1).single()).clientid;
  F.like = ok(await db.from("tblcase").select("tabranch, status").eq("caseid", 90001).single());
  F.atty = await ins("tblattorney", { attyfirmid: firm, attyfirstname: "Qa", attylastname: TAG, attyemail: `atty.${TAG}@example.test` }, "attyid");
  // explicit ids: the synthetic seed inserted cases by id, so the identity sequence can lag behind.
  const base = 9_000_000 + Math.floor(Math.random() * 900_000);
  F.base = base;
  F.kase = await ins("tblcase", { caseid: base, casetitle: `${TAG} case`, caseatty: F.atty, caseclient: client, ...F.like, casestartdate: "2026-01-05",
    casestatpriority: "High", casestatdescription: "(1/1/2026) start", casestatduedate: "2026-01-09" }, "caseid");
  F.person = await ins("tblbillingnames", { initials: "QAX", billingfactor: "1.000", billseparately: false }, "personid");
  F.acts = ok(await db.from("tblactivity").insert([["2026-03-01", 0.125], ["2026-03-02", 2.125], ["2026-03-03", 1]].map(([actdate, acthrs]) =>
    ({ actcaseid: F.kase, actdate, acthrs, actwho: F.person, actdescription: `${TAG} work ${actdate}`, actbilled: false }))).select("actid")).map((r) => r.actid);
  F.type = ok(await db.from("tblexptype").select("exptypeid, exptype").eq("active", true).limit(1).single());
  F.typeId = F.type.exptypeid;
  F.exp = await ins("tblexpenses", { expcaseid: F.kase, expdate: "2026-03-04", exptype: F.typeId, expdscr: `${TAG} 401k deposit`, expchecknum: "101", expamount: "77.31" }, "expid");
  F.fnd = await ins("tblfundsrcvd", { fndscaseid: F.kase, fndsdate: "2026-03-05", fndspmt: "88.47", fndspayee: `${TAG} payer`, fndsbranch: F.like.tabranch }, "fndsid");
  F.doc = await ins("tblscanneddocument", { expenseid: F.exp, dateadded: "2026-03-04", type: "application/pdf", description: `${TAG} receipt`, filename: `cases/0/${TAG}` }, "id");
  F.casedoc = await ins("tblscanneddocument", { caseid: F.kase, dateadded: "2026-03-04", type: "application/pdf", description: `${TAG} casefile`, filename: `cases/${F.kase}/${TAG}` }, "id");
});

after(async () => {
  if (!local) return;
  await browser?.close();
  if (F.kase) {
    await db.from("tblscanneddocument").delete().in("id", [F.doc, F.casedoc]);
    await db.from("tblexpenses").delete().like("expdscr", `${TAG}%`);
    await db.from("tblfundsrcvd").delete().eq("fndscaseid", F.kase);
    await db.from("tblactivity").delete().eq("actcaseid", F.kase);
    await db.from("tblcase").delete().like("casetitle", `${TAG}%`);
  }
  if (F.person) await db.from("tblbillingnames").delete().eq("personid", F.person);
  if (F.atty) await db.from("tblattorney").delete().eq("attyid", F.atty);
  if (nofinId) {
    await db.from("profiles").delete().eq("id", nofinId);
    await db.auth.admin.deleteUser(nofinId);
  }
});

test("C: no-finance user is turned away from finance pages and the export by typed URL; admin is not", { skip }, async () => {
  const paths = ["/expenses", "/expenses/new", `/expenses/${F.exp}`, "/expenses/types", "/funds", "/funds/new", `/funds/${F.fnd}`,
    "/bank-review", "/bank-review/accounts", "/reports", "/reports/export?preset=pnl&start=2026-01-01&end=2026-12-31"];
  for (const p of paths) {
    const r = await get(nofin, p);
    const refused = (r.status >= 300 && r.status < 400 && r.location.includes("/funds/no-access")) || r.body.includes("NEXT_REDIRECT;replace;/funds/no-access") || r.status === 404;
    assert.ok(refused, `${p} → ${r.status} ${r.location}`);
    assert.ok(!r.body.includes(TAG), `${p} leaked fixture data`);
  }
  assert.ok((await get(admin, `/expenses/${F.exp}`)).body.includes(TAG), "admin control");
});

test("C: case page, documents and waiting-for hide money from the no-finance user; bills stay visible", { skip }, async () => {
  const mine = await get(nofin, `/cases/${F.kase}`);
  assert.equal(mine.status, 200);
  for (const leak of ["77.31", "88.47", `${TAG} 401k`, `${TAG} payer`, `${TAG} receipt`, 'href="/expenses', 'href="/funds', 'href="/reports', 'href="/bank-review']) {
    assert.ok(!mine.body.includes(leak), `case page leaks ${leak}`);
  }
  assert.ok(mine.body.includes(`${TAG} casefile`), "case documents still listed");
  const docs = (await get(nofin, "/documents")).body;
  assert.ok(docs.includes(`${TAG} casefile`) && !docs.includes(`${TAG} receipt`), "documents index");
  const refused = await get(nofin, `/documents/${F.doc}/download`);
  assert.equal(refused.status, 404, `expense doc download → ${refused.status}`);
  assert.equal((await get(nofin, "/bills")).status, 200);
  const a = (await get(admin, `/cases/${F.kase}`)).body;
  assert.ok(a.includes("77.31") && a.includes("88.47"), "admin sees both amounts on the case");
});

test("C: direct POST of expense and funds forms is refused and writes nothing; the same POST as admin writes", { skip }, async () => {
  const cases = [
    { path: "/expenses/new", table: "tblexpenses", col: "expdscr", field: "dscr", set: { dscr: `${TAG} posted`, amount: "5.00", date: "2026-03-06", type: String(F.typeId), case: String(F.kase), checknum: "102" } },
    { path: "/funds/new", table: "tblfundsrcvd", col: "fndsdesc", field: "description", set: { description: `${TAG} posted`, amount: "6.00", date: "2026-03-06", case: String(F.kase), payee: "p" } },
  ];
  for (const c of cases) {
    const pairs = await formOf(admin, c.path, `form:has([name='${c.field}']):has([name='amount'])`, c.set);
    await alive();
    await post(nofin, c.path, pairs);
    assert.equal(await count(c.table, c.col, `${TAG} posted`), 0, `${c.path}: no-finance POST wrote a row`);
    const r = await post(admin, c.path, pairs);
    assert.equal(await count(c.table, c.col, `${TAG} posted`), 1, `${c.path}: admin control → ${r.status} ${r.location}`);
    ok(await db.from(c.table).delete().eq(c.col, `${TAG} posted`));
  }
  const edit = await formOf(admin, `/expenses/${F.exp}`, "form:has([name='amount'])", { amount: "1.00" });
  await alive();
  await post(nofin, `/expenses/${F.exp}`, edit);
  assert.equal(Number((await one("tblexpenses", "expid", F.exp)).expamount), 77.31, "no-finance edit changed the amount");
  await post(admin, `/expenses/${F.exp}`, edit);
  assert.equal(Number((await one("tblexpenses", "expid", F.exp)).expamount), 1, "admin control edit");
  ok(await db.from("tblexpenses").update({ expamount: "77.31" }).eq("expid", F.exp));
});

test("C: the user's own Supabase session reads and writes no finance rows (RLS), and cannot grant itself access", { skip }, async () => {
  const anon = createClient(url, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY, { auth: { persistSession: false } });
  ok(await anon.auth.signInWithPassword({ email: NOFIN, password: PW }));
  for (const t of ["tblexpenses", "tblfundsrcvd", "bank_transactions", "tbl_scannedbillandcheck", "audit_log"]) {
    assert.deepEqual(ok(await anon.from(t).select("*").limit(5)), [], t);
  }
  const docs = ok(await anon.from("tblscanneddocument").select("id,expenseid,incomeid"));
  assert.ok(docs.every((d) => d.expenseid === null && d.incomeid === null), "expense/income document visible");
  assert.ok(docs.some((d) => d.id === F.casedoc), "control: case document visible");
  assert.ok(ok(await anon.from("tblbills").select("billid").limit(1)).length === 1, "control: bills readable");
  const w = await anon.from("tblexpenses").insert({ expdate: "2026-03-06", exptype: F.typeId, expdscr: `${TAG} rls`, expchecknum: "1", expamount: "1" });
  assert.ok(w.error, "insert refused");
  await anon.from("tblexpenses").update({ expamount: "0.01" }).eq("expid", F.exp);
  await anon.from("tblfundsrcvd").delete().eq("fndsid", F.fnd);
  await anon.from("profiles").update({ financeaccess: true }).eq("id", nofinId);
  assert.equal(Number((await one("tblexpenses", "expid", F.exp)).expamount), 77.31);
  assert.equal(await count("tblfundsrcvd", "fndsid", F.fnd), 1);
  assert.equal((await one("profiles", "id", nofinId)).financeaccess, false);
  await anon.auth.signOut({ scope: "local" });
  await alive();
});

test("C: only an admin can flip the finance flag on /users (direct POST); ticking it restores access", { skip }, async () => {
  const sel = `form:has(input[name='userId'][value='${nofinId}']):has([name='financeaccess'])`;
  const pairs = await formOf(admin, "/users", sel, { financeaccess: "on" });
  await alive();
  await post(nofin, "/users", pairs);
  assert.equal((await one("profiles", "id", nofinId)).financeaccess, false, "non-admin flipped the flag");
  await post(admin, "/users", pairs);
  assert.equal((await one("profiles", "id", nofinId)).financeaccess, true, "admin control");
  assert.equal((await get(nofin, "/expenses")).status, 200, "access follows the flag without a new sign-in");
  ok(await db.from("profiles").update({ financeaccess: false }).eq("id", nofinId));
});

test("A2: a POST with attorney/client/inquiry but no unlock leaves them alone and saves the rest", { skip }, async () => {
  const path = `/cases/${F.kase}`;
  const before = await one("tblcase", "caseid", F.kase);
  const pairs = await formOf(admin, path, "form:has([name='casetitle'])", { casenotes: "edited without unlock", caseatty: "1", caseatty__orig: String(before.caseatty), caseinquiry: "1", caseinquiry__orig: "" });
  await post(nofin, path, pairs);
  const row = await one("tblcase", "caseid", F.kase);
  assert.equal(row.casenotes, "edited without unlock");
  assert.equal(row.caseatty, before.caseatty);
  assert.equal(row.caseinquiry, null);
  await post(nofin, path, [...pairs, ["relink", "1"]]);
  assert.equal((await one("tblcase", "caseid", F.kase)).caseatty, 1, "control: with unlock the attorney changes");
  ok(await db.from("tblcase").update({ caseatty: before.caseatty, caseinquiry: null }).eq("caseid", F.kase));
});

test("A3: a work-status row whose edited field changed meanwhile is refused and nothing is written", { skip }, async () => {
  const path = "/cases/lists/work-status";
  const pairs = await formOf(admin, path, `form#ws-${F.kase}`);
  // formOf posts only the form's descendants; the row's inputs join by form= and FormData includes them.
  assert.ok(pairs.some(([k]) => k === "casestatdescription"), "row inputs are part of the form");
  const edited = pairs.map(([k, v]) => (k === "casestatdescription" ? [k, "mine"] : k === "casestatpriority" ? [k, ""] : [k, v]));
  ok(await db.from("tblcase").update({ casestatdescription: "(2/2/2026) theirs" }).eq("caseid", F.kase));
  const r = await post(admin, path, edited);
  assert.match(r.location, /error=stale/);
  let row = await one("tblcase", "caseid", F.kase);
  assert.equal(row.casestatdescription, "(2/2/2026) theirs");
  assert.equal(row.casestatpriority, "High", "nothing at all was written");
  assert.ok((await get(admin, r.location.split("#")[0])).body.includes("so nothing was saved"), "message shown");
  const fresh = await formOf(admin, path, `form#ws-${F.kase}`, { casestatdescription: "mine" });
  assert.match((await post(admin, path, fresh)).location, /saved=/);
  row = await one("tblcase", "caseid", F.kase);
  assert.match(row.casestatdescription, /^\(\d{1,2}\/\d{1,2}\/\d{4}\) mine$/);
});

test("A3: another user's change to a DIFFERENT field doesn't block the save, and both changes survive", { skip }, async () => {
  const path = "/cases/lists/work-status";
  const pairs = await formOf(admin, path, `form#ws-${F.kase}`, { casestatdescription: "my edit" });
  ok(await db.from("tblcase").update({ casestatpointman: "KJS" }).eq("caseid", F.kase));
  const r = await post(admin, path, pairs);
  const row = await one("tblcase", "caseid", F.kase);
  ok(await db.from("tblcase").update({ casestatpointman: null, casestatpriority: "High" }).eq("caseid", F.kase));
  assert.equal(row.casestatpointman, "KJS", "their change survives");
  assert.match(r.location, /saved=/);
  assert.match(row.casestatdescription, /my edit$/);
});

test("A5: recent cases are the last 10 this user opened, newest first, per user", { skip }, async () => {
  const b = await one("tblcase", "caseid", F.kase);
  const made = ok(await db.from("tblcase").insert(Array.from({ length: 11 }, (_, i) => ({
    caseid: F.base + 1 + i, casetitle: `${TAG} r${i}`, caseatty: b.caseatty, caseclient: b.caseclient, ...F.like, casestartdate: "2026-01-05",
  }))).select("caseid")).map((r) => r.caseid);
  const recent = async (ctx) => {
    const page = await ctx.newPage();
    await page.goto(`${BASE}/cases`);
    const hrefs = await page.locator("section[aria-labelledby='recent-h'] a").evaluateAll((as) => as.map((a) => Number(a.getAttribute("href").split("/").pop())));
    await page.close();
    return hrefs;
  };
  const open = async (id) => {
    assert.equal((await get(nofin, `/cases/${id}`)).status, 200);
    for (let i = 0; i < 50; i++) { // the write is not awaited by the page
      const rows = ok(await db.from("case_opens").select("openedat").eq("userid", nofinId).eq("caseid", id));
      if (rows.length && Date.now() - Date.parse(rows[0].openedat) < 5000) return;
      await new Promise((r) => setTimeout(r, 100));
    }
    assert.fail(`open of ${id} not recorded`);
  };
  for (const id of made) await open(id);
  assert.deepEqual(await recent(nofin), made.slice(1).reverse());
  await open(made[2]);
  assert.equal((await recent(nofin))[0], made[2]);
  assert.equal((await recent(nofin)).length, 10);
  assert.ok((await recent(admin)).every((id) => !made.includes(id)), "another user's list is unaffected");
});

test("B4: saving a person from a stale page does not revert another admin's change; non-admin POST refused", { skip }, async () => {
  const sel = `form:has(input[name='personid'][value='${F.person}'])`;
  const stale = await formOf(admin, "/bills/people", sel, { initials: "QAY" });
  await alive();
  await post(nofin, "/bills/people", stale);
  assert.equal((await one("tblbillingnames", "personid", F.person)).initials, "QAX", "non-admin changed a billing name");
  ok(await db.from("tblbillingnames").update({ billingfactor: "0.600", billseparately: true }).eq("personid", F.person));
  await post(admin, "/bills/people", stale);
  const p = await one("tblbillingnames", "personid", F.person);
  ok(await db.from("tblbillingnames").update({ initials: "QAX", billingfactor: "1.000", billseparately: false }).eq("personid", F.person));
  assert.deepEqual([p.initials, Number(p.billingfactor), p.billseparately], ["QAY", 0.6, true]);
});

test("B5/B1: /time/hours totals one person's hours for any range, with whose it is", { skip }, async () => {
  const text = async (q) => (await get(admin, `/time/hours?${q}`)).body.replace(/<!-- -->/g, "").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
  const all = await text(`who=${F.person}&from=2026-01-01&to=2026-12-31`);
  assert.match(all, /Total for QAX ?: 3\.25 hours/);
  assert.match(await text(`who=${F.person}&from=2026-03-02&to=2026-03-02`), /Total for QAX ?: 2\.125 hours/);
  assert.match(await text(`who=${F.person}&from=2026-03-03&to=2026-03-01`), /From on or before To/);
  assert.ok((await get(admin, `/cases/${F.kase}`)).body.includes("QAX"), "case time panel names the person");
  ok(await db.from("profiles").update({ personid: F.person }).eq("id", nofinId));
  const entry = (await get(nofin, `/time/${F.acts[0]}`)).body.replace(/<!-- -->/g, "");
  ok(await db.from("profiles").update({ personid: null }).eq("id", nofinId));
  assert.match(entry, /Person: QAX/, "entry page names the person");
  const staffSide = (await get(nofin, `/time/hours?who=${F.person}&from=2026-01-01&to=2026-12-31`)).body;
  assert.ok(!staffSide.includes(`${TAG} work`), "a user with no billing name sees no one else's hours");
});

test("A4: attorney email is a mailto link; Email bill is admin only and not offered once cancelled", { skip }, async () => {
  F.bill = await ins("tblbills", { billcaseid: F.kase, billdate: "2026-03-10", billhours: 0, billbalance: 0, billnotice: "1st", billtype: "blank", billpdfpath: `bills/${TAG}.pdf`, billfinalizedat: "2026-03-10T00:00:00Z" }, "billid");
  try {
    const a = (await get(admin, `/cases/${F.kase}`)).body;
    assert.ok(a.includes(`href="mailto:atty.${TAG}@example.test"`), "attorney mailto");
    assert.match(a, new RegExp(`href="mailto:atty\\.${TAG}@example\\.test\\?[^"]*subject=`), "email bill draft");
    assert.ok(a.includes(`/bills/${F.bill}/pdf`), "PDF to attach");
    const s = (await get(nofin, `/cases/${F.kase}`)).body;
    assert.ok(!/href="mailto:[^"]*subject=/.test(s), "staff is not offered Email bill");
    ok(await db.from("tblbills").update({ billnotice: "Cancelled" }).eq("billid", F.bill));
    assert.ok(!/href="mailto:[^"]*subject=/.test((await get(admin, `/cases/${F.kase}`)).body), "cancelled bill offered");
  } finally {
    ok(await db.from("tblbills").delete().eq("billid", F.bill));
  }
});

test("C2/C3: expenses filter by category, range and keyword; yearly report is a calendar-year drop-down", { skip }, async () => {
  const rows = async (q) => (await get(admin, `/expenses?${q}`)).body.includes(`${TAG} 401k`);
  assert.equal(await rows(`q=401k&from=2026-03-01&to=2026-03-31&type=${F.typeId}`), true);
  assert.equal(await rows(`q=401k&from=2026-04-01&to=2026-04-30`), false);
  assert.equal(await rows(`q=nomatch${TAG}&from=2026-03-01&to=2026-03-31`), false);
  const page = await admin.newPage();
  await page.goto(`${BASE}/reports?preset=yearly-expense&year=2026`);
  const years = await page.locator("select[name='year']").first().locator("option").allTextContents();
  await page.close();
  assert.ok(years.includes("2026"), `year options: ${years}`);
  assert.ok(years.every((y) => /^\d{4}$/.test(y.trim())), `year options: ${years}`);
});

test("B2/B3: finalize in the browser, print the PDF, keep stored lines after a factor change, revise from the old rates", { skip }, async () => {
  const shots = process.env.QA_SHOTS;
  const p2 = await ins("tblbillingnames", { initials: "QAS", billingfactor: "0.600", billseparately: false }, "personid");
  const p3 = await ins("tblbillingnames", { initials: "QAZ", billingfactor: "0.750", billseparately: true }, "personid");
  const b = await one("tblcase", "caseid", F.kase);
  const kase = await ins("tblcase", { caseid: F.base + 50, casetitle: `${TAG} bill`, caseatty: b.caseatty, caseclient: b.caseclient, ...F.like, casestartdate: "2026-01-05" }, "caseid");
  ok(await db.from("tblactivity").insert([[F.person, 0.125], [F.person, 2.125], [p2, 1], [p3, 0.5]].map(([actwho, acthrs], i) =>
    ({ actcaseid: kase, actdate: `2026-03-0${i + 1}`, acthrs, actwho, actdescription: `${TAG} bill work ${i + 1}`, actbilled: false }))));
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  await ctx.addCookies(await admin.cookies());
  const page = await ctx.newPage();
  const errors = [];
  page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
  const snap = async (name) => shots && page.screenshot({ path: `${shots}/${name}.png`, fullPage: true });
  const lines = async (billid) => ok(await db.from("tblbilllines").select("*").eq("billid", billid).order("lineno"));
  const bills = async () => ok(await db.from("tblbills").select("*").eq("billcaseid", kase).order("billid"));
  try {
    await page.goto(`${BASE}/bills/new?case=${kase}`);
    await page.getByRole("button", { name: /create|save/i }).first().click();
    await page.waitForURL(/\/bills\/\d+/);
    const [bill] = await bills();
    await page.goto(`${BASE}/bills/${bill.billid}/finalize`);
    await page.getByTestId("finalize-records").waitFor();
    const records = await page.getByTestId("finalize-records").locator("tbody tr").allInnerTexts();
    console.log("# records:", JSON.stringify(records.map((r) => r.replace(/\s+/g, " "))));
    assert.equal(records.length, 4);
    await page.getByLabel("Standard rate (shared line)").fill("400");
    await page.getByLabel("Rate for QAZ").fill("200");
    console.log("# preview:", (await page.getByTestId("finalize-preview").innerText()).replace(/\s+/g, " "));
    await snap("admin-finalize");
    await page.getByRole("button", { name: "Finalize bill" }).click();
    await page.getByTestId("finalize-locked").or(page.getByTestId("bill-create-pdf")).first().waitFor({ timeout: 20000 }).catch(() => {});
    await page.waitForTimeout(1500);
    const stored = await lines(bill.billid);
    console.log("# stored:", JSON.stringify(stored));
    const done = (await bills())[0];
    console.log("# bill:", done.billhours, done.billbalance, done.billpdfpath, "url", page.url());
    assert.ok(done.billfinalizedat, "finalized");
    // shared line: 0.125 + 2.125 (as entered) + 1.00 x 0.6 = 2.85 h at 400 = 1140; separate: 0.5 h at 200 = 100
    assert.equal(Number(done.billbalance), 1240);
    await page.goto(`${BASE}/bills/${bill.billid}`);
    await snap("admin-bill");
    if (!(await bills())[0].billpdfpath) {
      await page.getByRole("button", { name: /create pdf/i }).click();
      await page.waitForTimeout(3000);
    }
    const pdf = await ctx.request.get(`${BASE}/bills/${bill.billid}/pdf`);
    assert.equal(pdf.status(), 200, "pdf");
    const file = `${shots ?? "/tmp"}/bill-${bill.billid}.pdf`;
    writeFileSync(file, await pdf.body());
    const text = execFileSync("pdftotext", ["-layout", file, "-"]).toString();
    console.log("# pdf:\n" + text.split("\n").filter((l) => l.trim()).map((l) => "#   " + l).join("\n"));
    F.pdfText = text;

    ok(await db.from("tblbillingnames").update({ billingfactor: "0.500" }).eq("personid", p2));
    await page.goto(`${BASE}/bills/${bill.billid}/finalize`);
    await page.getByTestId("finalize-stored").waitFor();
    assert.deepEqual(await lines(bill.billid), stored, "stored lines unchanged after a factor change");

    ok(await db.from("tblbillingnames").update({ billseparately: true }).eq("personid", p2));
    await page.goto(`${BASE}/bills/${bill.billid}`);
    await page.getByRole("button", { name: "Revise" }).click();
    await page.waitForURL((u) => !u.pathname.endsWith(`/bills/${bill.billid}`), { timeout: 20000 });
    const rev = (await bills()).at(-1);
    assert.equal(rev.supersedesbillid, bill.billid);
    await page.goto(`${BASE}/bills/${rev.billid}/finalize`);
    await page.getByTestId("finalize-form").waitFor();
    assert.equal(Number((await page.getByLabel("Standard rate (shared line)").inputValue()).replace(/,/g, "")), 400);
    assert.equal(Number(await page.getByLabel("Rate for QAZ").inputValue()), 200);
    const warning = await page.getByTestId("finalize-rate-warning").innerText();
    console.log("# warning:", warning, "| old balance:", await page.getByTestId("finalize-superseded").innerText(), "| QAS rate", await page.getByLabel("Rate for QAS").inputValue());
    assert.match(warning, /QAS/);
    assert.match(await page.getByTestId("finalize-superseded").innerText(), /\$1,240\.00/);
    await snap("admin-finalize-revise");
    assert.deepEqual(await lines(bill.billid), stored, "old bill keeps its lines through revise");
    console.log("# console errors:", JSON.stringify(errors));
  } finally {
    await ctx.close();
    const ids = (await bills()).map((x) => x.billid).reverse();
    ok(await db.from("tblactivity").delete().eq("actcaseid", kase));
    const pdfs = (await bills()).map((x) => x.billpdfpath).filter(Boolean);
    if (pdfs.length) ok(await db.storage.from("case-documents").remove(pdfs));
    for (const id of ids) {
      await db.from("tblbilllines").delete().eq("billid", id);
      ok(await db.from("tblbills").delete().eq("billid", id));
    }
    ok(await db.from("tblcase").delete().eq("caseid", kase));
    ok(await db.from("tblbillingnames").delete().in("personid", [p2, p3]));
  }
});

test("B2: a factor-1.000 person's 0.125 and 2.125 hours are PRINTED on the invoice as entered", { skip }, async () => {
  assert.ok(F.pdfText, "needs the PDF from the finalize test");
  assert.match(F.pdfText, /\b0\.125 hrs/);
  assert.match(F.pdfText, /\b2\.125 hrs/);
});

test("C: a payment applied to a bill (an income row) is not shown to the no-finance user", { skip }, async () => {
  const bill = await ins("tblbills", { billcaseid: F.kase, billdate: "2026-03-10", billhours: 1, billbalance: 400, billnotice: "1st", billtype: "blank" }, "billid");
  try {
    ok(await db.from("tblfundsrcvd").update({ fndsbillid: bill }).eq("fndsid", F.fnd));
    assert.ok((await get(admin, `/cases/${F.kase}`)).body.includes("88.47"), "admin control");
    const page = await nofin.newPage();
    await page.goto(`${BASE}/cases/${F.kase}`);
    const shown = await page.getByTestId("bill-check").allInnerTexts();
    await page.close();
    assert.deepEqual(shown, [], "payment date and amount shown to a user without finance access");
  } finally {
    ok(await db.from("tblfundsrcvd").update({ fndsbillid: null }).eq("fndsid", F.fnd));
    ok(await db.from("tblbills").delete().eq("billid", bill));
  }
});

test("C: waiting-for shows income received only to users with finance access", { skip }, async () => {
  const was = (await one("tblcase", "caseid", F.kase)).casestatwaitingfor;
  const had = await count("tblcasewaitingfor", "waitingfor", "Initial Advance");
  if (!had) ok(await db.from("tblcasewaitingfor").insert({ waitingfor: "Initial Advance" }));
  ok(await db.from("tblcase").update({ casestatwaitingfor: "Initial Advance" }).eq("caseid", F.kase));
  const mine = (await get(nofin, "/cases/lists/waiting-for")).body;
  const theirs = (await get(admin, "/cases/lists/waiting-for")).body;
  ok(await db.from("tblcase").update({ casestatwaitingfor: was }).eq("caseid", F.kase));
  if (!had) ok(await db.from("tblcasewaitingfor").delete().eq("waitingfor", "Initial Advance"));
  assert.ok(mine.includes(`${TAG} case`) && !mine.includes("88.47") && !mine.includes("Income received"), "no-finance view");
  assert.ok(theirs.includes("88.47"), "admin control");
});

// ---- Dec 28 re-verification: invoice hours (B) and payments hidden without finance access (C) ----

const made = async (fn) => {
  const undo = [];
  try { await fn(undo); } finally { for (const u of undo.reverse()) await u(); }
};

/** A throwaway case with time records, plus cleanup of everything billed on it. */
async function billCase(undo, offset, entries) {
  const b = await one("tblcase", "caseid", F.kase);
  const kase = await ins("tblcase", { caseid: F.base + offset, casetitle: `${TAG} inv${offset}`, caseatty: b.caseatty, caseclient: b.caseclient, ...F.like, casestartdate: "2026-01-05" }, "caseid");
  undo.push(async () => {
    const rows = ok(await db.from("tblbills").select("billid, billpdfpath").eq("billcaseid", kase).order("billid", { ascending: false }));
    ok(await db.from("tblfundsrcvd").delete().eq("fndscaseid", kase));
    ok(await db.from("tblactivity").delete().eq("actcaseid", kase));
    const pdfs = rows.map((r) => r.billpdfpath).filter(Boolean);
    if (pdfs.length) ok(await db.storage.from("case-documents").remove(pdfs));
    for (const r of rows) { ok(await db.from("tblbilllines").delete().eq("billid", r.billid)); ok(await db.from("tblbills").delete().eq("billid", r.billid)); }
    ok(await db.from("tblcase").delete().eq("caseid", kase));
  });
  ok(await db.from("tblactivity").insert(entries.map(([actwho, acthrs, desc], i) => ({
    actcaseid: kase, actdate: `2026-03-${String(1 + (i % 28)).padStart(2, "0")}`, acthrs, actwho, actdescription: desc ?? `${TAG} w${i + 1}`, actbilled: false,
  }))));
  return kase;
}

async function adminPage() {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  await ctx.addCookies(await admin.cookies());
  return { ctx, page: await ctx.newPage() };
}

async function newBill(page, kase) {
  await page.goto(`${BASE}/bills/new?case=${kase}`);
  await page.getByRole("button", { name: /create|save/i }).first().click();
  await page.waitForURL(/\/bills\/\d+/);
  return ok(await db.from("tblbills").select("billid").eq("billcaseid", kase).single()).billid;
}

async function finalize(page, billid, { rates = {}, merge = [] } = {}) {
  await page.goto(`${BASE}/bills/${billid}/finalize`);
  await page.getByTestId("finalize-form").waitFor();
  for (const [label, v] of Object.entries(rates)) await page.getByLabel(label).fill(v);
  // merge: 0-based record rows that should print as one invoice line.
  if (merge.length) {
    const boxes = page.getByTestId("finalize-records").locator("tbody tr input");
    const n = await boxes.nth(merge[0]).inputValue();
    for (const i of merge.slice(1)) await boxes.nth(i).fill(n);
  }
  await page.getByRole("button", { name: "Finalize bill" }).click();
  for (let i = 0; i < 100; i++) {
    if ((await one("tblbills", "billid", billid)).billfinalizedat) return;
    await page.waitForTimeout(100);
  }
  assert.fail(`bill ${billid} not finalized`);
}

/** Printed detail hours and printed totals, in thousandths, section by section. */
function printed(text) {
  const sections = [];
  let details = [];
  for (const line of text.split("\n")) {
    const total = /([\d.]+) hrs x \$/.exec(line);
    if (total) { sections.push({ details, total: Math.round(Number(total[1]) * 1000) }); details = []; continue; }
    const d = /\s(\d+\.\d+) hrs\b/.exec(line);
    if (d) details.push(d[1]);
  }
  assert.equal(details.length, 0, "detail rows after the last total");
  return sections;
}
const addsUp = (s) => assert.equal(s.details.reduce((t, h) => t + Math.round(Number(h) * 1000), 0), s.total, `details ${s.details} != total ${s.total / 1000}`);

async function printInvoice(entries, offset, opts, name) {
  let out;
  await made(async (undo) => {
    const kase = await billCase(undo, offset, entries);
    const { ctx, page } = await adminPage();
    undo.push(() => ctx.close());
    const billid = await newBill(page, kase);
    await finalize(page, billid, opts);
    await page.goto(`${BASE}/bills/${billid}`);
    if (!(await one("tblbills", "billid", billid)).billpdfpath) {
      await page.getByRole("button", { name: /create pdf/i }).click();
      for (let i = 0; i < 100 && !(await one("tblbills", "billid", billid)).billpdfpath; i++) await page.waitForTimeout(100);
    }
    const pdf = await ctx.request.get(`${BASE}/bills/${billid}/pdf`);
    assert.equal(pdf.status(), 200, "pdf");
    const file = `${process.env.QA_SHOTS ?? "/tmp"}/${name}.pdf`;
    writeFileSync(file, await pdf.body());
    out = execFileSync("pdftotext", ["-layout", file, "-"]).toString();
    console.log(`# ${name}:\n` + out.split("\n").filter((l) => /hrs|Balance|\$/.test(l)).map((l) => "#   " + l.trim().replace(/\s{2,}/g, "  ")).join("\n"));
  });
  return out;
}

test("B: one person's printed hours are as entered and add up to the printed total", { skip }, async () => {
  const text = await printInvoice([0.125, 2.125, 1.12, 2, 0.375, 0.125].map((h) => [F.person, h]), 60,
    { rates: { "Standard rate (shared line)": "400" }, merge: [4, 5] }, "inv-one-person");
  const s = printed(text);
  assert.equal(s.length, 1);
  assert.deepEqual(s[0].details, ["0.125", "2.125", "1.12", "2.00", "0.50"]);
  assert.equal(s[0].total, 5870);
  addsUp(s[0]);
});

test("B: shared line + separately billed person: each section's printed hours add up to its total", { skip }, async () => {
  await made(async (undo) => {
    const p2 = await ins("tblbillingnames", { initials: "QAS", billingfactor: "0.600", billseparately: false }, "personid");
    const p3 = await ins("tblbillingnames", { initials: "QAZ", billingfactor: "0.750", billseparately: true }, "personid");
    undo.push(async () => ok(await db.from("tblbillingnames").delete().in("personid", [p2, p3])));
    const text = await printInvoice([[F.person, 0.125], [F.person, 2.125], [p2, 1.33], [p3, 0.125], [p3, 1.125], [p3, 2]], 61,
      { rates: { "Standard rate (shared line)": "400", "Rate for QAZ": "200" } }, "inv-mixed");
    const s = printed(text);
    assert.deepEqual(s.map((x) => x.details), [["0.125", "2.125", "0.80"], ["0.125", "1.125", "2.00"]]);
    assert.deepEqual(s.map((x) => x.total), [3050, 3250]);
    s.forEach(addsUp);
  });
});

test("B: a multi-page invoice with long descriptions and 3-decimal hours still adds up", { skip }, async () => {
  const long = (i) => `${TAG} item ${i} review of deposition transcripts, medical records and correspondence with counsel regarding damages`;
  const text = await printInvoice(Array.from({ length: 30 }, (_, i) => [F.person, i % 2 ? 10.125 : 0.125, long(i)]), 62,
    { rates: { "Standard rate (shared line)": "400" } }, "inv-long");
  const s = printed(text);
  assert.equal(s.length, 1);
  assert.equal(s[0].details.length, 30);
  assert.equal(s[0].total, 153_750);
  addsUp(s[0]);
});

test("SA: the service-authorization PDF prints 0.125, 2.125 and 2.00 as entered, over one page and several", { skip }, async () => {
  const long = (i) => `${TAG} row${i} review of deposition transcripts, medical records and correspondence with counsel regarding the claimed damages`;
  for (const [offset, n, name] of [[80, 3, "sa-short"], [81, 45, "sa-long"]]) {
    await made(async (undo) => {
      const hrs = Array.from({ length: n }, (_, i) => [0.125, 2.125, 2][i % 3]);
      const kase = await billCase(undo, offset, hrs.map((h, i) => [F.person, h, n > 3 ? long(i) : `${TAG} row${i} work`]));
      undo.push(async () => {
        const rows = ok(await db.from("tblsrvauth").select("srvauthfile").eq("srvauthcaseid", kase));
        if (rows.length) ok(await db.storage.from("case-documents").remove(rows.map((r) => `service-auths/${kase}/${r.srvauthfile}.pdf`)));
        ok(await db.from("tblsrvauth").delete().eq("srvauthcaseid", kase));
      });
      const { ctx, page } = await adminPage();
      undo.push(() => ctx.close());
      await page.goto(`${BASE}/cases/${kase}`);
      await page.getByRole("button", { name: "Create SA" }).click();
      await page.waitForURL(/sa_new=\d+/);
      const id = new URL(page.url()).searchParams.get("sa_new");
      const pdf = await ctx.request.get(`${BASE}/cases/service-auths/pdf/${id}`);
      assert.equal(pdf.status(), 200, "pdf");
      const file = `${process.env.QA_SHOTS ?? "/tmp"}/${name}.pdf`;
      writeFileSync(file, await pdf.body());
      // pdftotext -layout: a row's first line is "date  description  hours".
      const printed = [...execFileSync("pdftotext", ["-layout", file, "-"]).toString().matchAll(/row(\d+) .*?\s(\d+\.\d+)\s*$/gm)].map((m) => [Number(m[1]), m[2]]);
      printed.sort((a, b) => a[0] - b[0]);
      assert.deepEqual(printed, hrs.map((h, i) => [i, h === 2 ? "2.00" : String(h)]), name);
      const total = hrs.reduce((t, h) => t + h * 1000, 0) / 1000;
      assert.equal(Number((await one("tblsrvauth", "srvauthid", id)).srvauthhours), total, "requested hours on the SA row");
    });
  }
});

/** HTML and RSC payload of a path as one user. */
const both = async (ctx, path) => {
  const html = await get(ctx, path);
  const r = await ctx.request.get(`${BASE}${path}`, { headers: { RSC: "1" }, maxRedirects: 0 });
  assert.equal(html.status, 200, path);
  assert.match(r.headers()["content-type"], /text\/x-component/, `${path} RSC`);
  return { html: html.body, rsc: await r.text() };
};
const found = (pages, needles) => Object.entries(pages).flatMap(([path, v]) =>
  Object.entries(v).flatMap(([kind, body]) => needles.filter((n) => body.includes(n)).map((n) => `${path} [${kind}] ${n}`)));

test("C: payments applied through the app are hidden from no-finance staff; finance staff and admin keep them", { skip }, async (t) => {
  await made(async (undo) => {
    const kase = await billCase(undo, 70, [[F.person, 1]]);
    const { ctx, page } = await adminPage();
    undo.push(() => ctx.close());
    const billid = await newBill(page, kase);
    const check = async (date, amt, kind, notice) => {
      const id = await ins("tblfundsrcvd", { fndscaseid: kase, fndsdate: date, fndspmt: amt, fndspayee: `${TAG} payer`, fndsbranch: F.like.tabranch }, "fndsid");
      await page.goto(`${BASE}/funds/${id}`);
      await page.locator("#pay-bill").selectOption(`${billid}:${notice}`);
      await page.getByRole("button", { name: kind }).click();
      await page.waitForURL(/paid=/);
      return id;
    };
    // 1: partial payment, then finalize (the check becomes a credit line). 2: a second check marks the bill Paid.
    const first = await check("2026-04-17", "61.23", "Record partial payment", "1st");
    await finalize(page, billid, { rates: { "Standard rate (shared line)": "400" } });
    // 3: a partial payment after finalize is on no credit line and sets no paid date: only the income record holds it.
    const later = await check("2026-04-29", "55.67", "Record partial payment", "Partial Payment");
    const second = await check("2026-04-23", "72.19", "Mark bill paid", "Partial Payment");
    // Never applied to a bill, and an expense: both only for finance users.
    await ins("tblfundsrcvd", { fndscaseid: kase, fndsdate: "2026-05-07", fndspmt: "44.31", fndspayee: `${TAG} payer`, fndsbranch: F.like.tabranch }, "fndsid");
    const exp = await ins("tblexpenses", { expcaseid: kase, expdate: "2026-05-13", exptype: F.typeId, expdscr: `${TAG} only-expense`, expchecknum: "102", expamount: "33.17" }, "expid");
    undo.push(async () => ok(await db.from("tblexpenses").delete().eq("expid", exp)));
    const incomeOnly = ["2026-04-29", "55.67", "72.19", "2026-05-07", "44.31", `${TAG} payer`, "2026-05-13", "33.17", `${TAG} only-expense`];
    const paths = [`/cases/${kase}`, `/bills/${billid}`, `/bills/${billid}/finalize`];
    const read = async (who) => Object.fromEntries(await Promise.all(paths.map(async (p) => [p.replace(String(kase), ":case").replace(String(billid), ":bill"), await both(who, p)])));
    const mine = await read(nofin);
    const list = { "/bills": await both(nofin, "/bills") };
    const theirs = await read(admin);
    const shots = process.env.QA_SHOTS;
    const staff = await signIn("staff@example.test", process.env.E2E_STAFF_PASSWORD ?? process.env.E2E_ADMIN_PASSWORD ?? "password");
    undo.push(() => staff.close());
    for (const [who, c] of [["nofin", nofin], ["staff", staff], ["admin", admin]]) {
      const v = await browser.newContext({ viewport: { width: 1280, height: 900 } });
      await v.addCookies(await c.cookies());
      const pg = await v.newPage();
      const errors = [];
      pg.on("console", (m) => m.type() === "error" && errors.push(m.text()));
      for (const [i, p] of paths.entries()) {
        await pg.goto(`${BASE}${p}`);
        if (shots) await pg.screenshot({ path: `${shots}/c-${who}-${["case", "bill", "lines"][i]}.png`, fullPage: true });
      }
      await pg.goto(`${BASE}/cases/${kase}`);
      assert.equal(await pg.getByTestId("case-bill").count(), 1, `${who}: bill still listed`);
      if (who === "nofin") {
        assert.equal(await pg.getByTestId("bill-checks").count(), 0);
        assert.equal(await pg.locator("a[href^='/funds'], a[href^='/expenses']").count(), 0);
        assert.equal((await pg.getByTestId("bill-paid-date").innerText()).trim(), "2026-04-23");
        assert.equal(await pg.getByText("Applied checks could not be loaded").count(), 0);
      } else {
        const links = pg.getByTestId("bill-checks").locator("a");
        assert.deepEqual((await links.evaluateAll((as) => as.map((a) => a.getAttribute("href")))).sort(), [first, later, second].map((id) => `/funds/${id}`).sort(), `${who} links`);
        await pg.locator(`[data-testid='bill-checks'] a[href='/funds/${first}']`).click();
        await pg.waitForURL(`${BASE}/funds/${first}`);
        assert.equal(await pg.locator("input[name='amount']").inputValue().catch(async () => (await pg.locator("main").innerText()).includes("61.23") ? "61.23" : "?"), "61.23", `${who}: link opens the check`);
      }
      console.log(`# ${who} console errors: ${JSON.stringify(errors)}`);
      await v.close();
    }
    const pdf = await nofin.request.get(`${BASE}/bills/${billid}/pdf`);
    console.log(`# nofin invoice PDF download: ${pdf.status()}`);

    await t.test("no Applied checks, income-only or expense amount or date, or /funds or /expenses link (HTML and RSC)", () => {
      const all = found(theirs, incomeOnly).join("\n");
      for (const n of incomeOnly) assert.ok(all.includes(n), `admin control: ${n} is on no page, so its absence proves nothing`);
      assert.deepEqual(found({ ...mine, ...list }, [...incomeOnly, "/funds", "/expenses", "bill-checks", "Applied checks"]), []);
    });
    // Ticket: "let them see bills but not income & expenses". A bill's own status, paid date and credit lines are part of the bill.
    await t.test("the bill keeps its status, paid date and credit line (HTML and RSC)", () => {
      for (const kind of ["html", "rsc"]) {
        for (const p of ["/cases/:case", "/bills/:bill"]) for (const n of ["Paid", "2026-04-23"]) assert.ok(mine[p][kind].includes(n), `${p} [${kind}] ${n}`);
        for (const n of ["2026-04-17", "61.23"]) assert.ok(mine["/bills/:bill/finalize"][kind].includes(n), `saved lines [${kind}] ${n}`);
      }
    });
  });
});
