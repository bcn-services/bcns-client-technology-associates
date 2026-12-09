/**
 * Funds received (tblfundsrcvd): create, edit, read. No delete — corrections are edits (audit_log records them).
 * `fndspmt` is sent to PostgREST as the normalized decimal string from parseMoney, never a float.
 */
import type { Session } from "../auth/session";
import type { Db } from "../time/entries";
import { firmToday } from "../cases/presets";
import { rolodexName } from "../cases/record";
import { parseMoney } from "./money";

/** Type presets offered in the combo box; the field stays free text. */
export const FUNDS_TYPES: readonly string[] = ["Initial advance", "Subsequent advance", "Bill full payment", "Bill partial payment", "Other (see notes)"];

/** Type preselected on a fresh /funds/new (ticket 15). Exact preset casing: saved rows hold this string. */
export const DEFAULT_FUNDS_TYPE = "Bill full payment";

/** New-funds defaults from the case: Source = its attorney (rolodex name), Description = its title. Blank when missing. */
export async function caseFundsDefaults(db: Db, caseid: number): Promise<{ source: string; description: string }> {
  const { data: kase, error } = await db.from("tblcase").select("casetitle, caseatty").eq("caseid", caseid).maybeSingle();
  if (error) throw new Error(`tblcase read: ${error.message}`);
  if (!kase) return { source: "", description: "" };
  let source = "";
  if (kase.caseatty != null) {
    const { data: atty, error: e2 } = await db.from("tblattorney").select("attyfirstname, attymiddlename, attylastname, attysuffix").eq("attyid", kase.caseatty).maybeSingle();
    if (e2) throw new Error(`tblattorney read: ${e2.message}`);
    source = rolodexName(atty);
  }
  return { source, description: kase.casetitle == null ? "" : String(kase.casetitle) };
}

/** Action body for the Case field's blur: defaults for a typed case number. Signed-in only; bad/unknown case or a read failure gives blanks, never an error. */
export async function runCaseFundsDefaults(caseText: string, deps: { session: () => Promise<unknown>; db: () => Db }): Promise<{ source: string; description: string }> {
  await deps.session();
  const blank = { source: "", description: "" };
  const t = caseText.trim();
  if (!/^\d{1,9}$/.test(t) || Number(t) === 0) return blank;
  return caseFundsDefaults(deps.db(), Number(t)).catch((e) => {
    console.error(`funds case defaults, case ${t}:`, e);
    return blank;
  });
}

export class FundsError extends Error {
  constructor(readonly code: string) {
    super(code);
    this.name = "FundsError";
  }
}

const MESSAGES: Record<string, string> = {
  case: "No case with that number.",
  amount: "Amount must be like 450.00 — at most 2 decimals, not zero.",
  date: "Date must be a valid date.",
  datecleared: "Date cleared must be a valid date (or blank).",
  notfound: "That income record no longer exists.",
  linkedcase: "This check is applied to a bill; its case can't be changed.",
  forbidden: "You can't record income.",
};
export const fundsErrorMessage = (code: string): string => MESSAGES[code] ?? "Save failed; nothing was recorded.";

/** Form field names, shared by the form, the actions and the error-echo query string. */
export const FUNDS_FIELDS = [
  "case", "amount", "date", "payee", "source", "type", "branch",
  "bankaccount", "description", "comment", "cleared", "datecleared", "clearingnotes",
] as const;
export type FundsValues = Record<(typeof FUNDS_FIELDS)[number], string>;

export const DEFAULT_BRANCH = "Stratford";

export type FundsRow = {
  fndsid: number; fndscaseid: number | null; fndsdate: string; fndspmt: number | string;
  fndspayee: string | null; fndssource: string | null; fndsdesc: string | null; fndsbranch: string;
  fndscomment: string | null; fndstype: string | null; fndsclearedbank: boolean | null;
  fndsdatecleared: string | null; fndsbankaccount: string | null; fndsclearingnotes: string | null;
  fndsbillid?: number | null; // written only by lib/funds/pay.ts — never by create/update
};
const COLS = "fndsid, fndscaseid, fndsdate, fndspmt, fndspayee, fndssource, fndsdesc, fndsbranch, fndscomment, fndstype, fndsclearedbank, fndsdatecleared, fndsbankaccount, fndsclearingnotes, fndsbillid";

const isDate = (s: string) => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const d = new Date(`${s}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
};
const text = (v: string) => (v.trim() ? v.trim() : null);

/** Shape checks only (no DB). Order: case, amount, date — the first bad field is the one reported. */
export function parseFunds(get: (k: string) => string) {
  const rawCase = get("case").trim();
  if (!/^\d{1,9}$/.test(rawCase)) throw new FundsError("case");
  const fndspmt = parseMoney(get("amount"));
  if (fndspmt == null) throw new FundsError("amount");
  const fndsdate = get("date").trim();
  if (!isDate(fndsdate)) throw new FundsError("date");
  const dc = get("datecleared").trim();
  if (dc && !isDate(dc)) throw new FundsError("datecleared");
  return {
    fndscaseid: Number(rawCase) || null, // case 0 = non-case income, stored as NULL (ticket 19)
    fndspmt, // decimal string, e.g. "450.00"
    fndsdate,
    fndspayee: text(get("payee")),
    fndssource: text(get("source")),
    fndstype: text(get("type")),
    fndsbranch: text(get("branch")) ?? DEFAULT_BRANCH,
    fndsbankaccount: text(get("bankaccount")),
    fndsdesc: text(get("description")),
    fndscomment: text(get("comment")),
    fndsclearedbank: get("cleared") === "on" || get("cleared") === "true",
    fndsdatecleared: dc || null,
    fndsclearingnotes: text(get("clearingnotes")),
  };
}

/**
 * Rule 16 (frmIncomeEntry `CheckCleared_Click`): ticking Cleared puts today's date in Date cleared, unticking
 * blanks it. Like the Access form it only fills the field; the date stays editable and is saved as submitted.
 * Income only: frmExpenseEntry's same handler has both lines commented out.
 */
export const clearedDateOnToggle = (checked: boolean, now: Date): string => (checked ? firmToday(now) : "");

async function requireCase(db: Db, caseid: number | null): Promise<void> {
  if (caseid == null) return; // non-case income
  const found = await db.from("tblcase").select("caseid").eq("caseid", caseid).maybeSingle();
  if (found.error) throw new Error(`tblcase read: ${found.error.message}`);
  if (!found.data) throw new FundsError("case");
}

/** Validate, check the case exists, insert one row. Returns the new fndsid. */
export async function createFunds(db: Db, get: (k: string) => string): Promise<number> {
  const row = parseFunds(get);
  await requireCase(db, row.fndscaseid);
  const { data, error } = await db.from("tblfundsrcvd").insert(row).select("fndsid").single();
  if (error) throw new Error(`tblfundsrcvd insert: ${error.message}`);
  return data.fndsid;
}

/** Validate, check the case exists, overwrite the editable columns of one row (file-name columns untouched). */
export async function updateFunds(db: Db, fndsid: number, get: (k: string) => string): Promise<void> {
  const row = parseFunds(get);
  await requireCase(db, row.fndscaseid);
  const cur = await loadFunds(db, fndsid);
  if (!cur) throw new FundsError("notfound");
  const moving = cur.fndscaseid !== row.fndscaseid;
  if (moving && cur.fndsbillid != null) throw new FundsError("linkedcase");
  let q = db.from("tblfundsrcvd").update(row).eq("fndsid", fndsid);
  if (moving) q = q.is("fndsbillid", null); // a pay linking it meanwhile wins; the move is refused
  const { data, error } = await q.select("fndsid");
  if (error) throw new Error(`tblfundsrcvd update: ${error.message}`);
  if (!data?.length) throw new FundsError(moving ? "linkedcase" : "notfound");
}

export async function loadFunds(db: Db, fndsid: number): Promise<FundsRow | null> {
  const { data, error } = await db.from("tblfundsrcvd").select(COLS).eq("fndsid", fndsid).maybeSingle();
  if (error) throw new Error(`tblfundsrcvd read: ${error.message}`);
  return data ?? null;
}

export type FundsListRow = Pick<FundsRow, "fndsid" | "fndsdate" | "fndscaseid" | "fndspayee" | "fndspmt">;
// ponytail: fixed newest-N window, no paging — add paging/filters when Kris needs older rows here
export async function listRecentFunds(db: Db, limit = 100): Promise<FundsListRow[]> {
  const { data, error } = await db.from("tblfundsrcvd")
    .select("fndsid, fndsdate, fndscaseid, fndspayee, fndspmt")
    .order("fndsdate", { ascending: false }).order("fndsid", { ascending: false }).limit(limit);
  if (error) throw new Error(`tblfundsrcvd list: ${error.message}`);
  return data ?? [];
}

/** Row → form values (edit page). Amount shown as 2-decimal text. */
export function rowValues(r: FundsRow): FundsValues {
  const s = (v: string | null) => v ?? "";
  const pmt = String(r.fndspmt);
  return {
    case: String(r.fndscaseid ?? 0),
    amount: parseMoney(pmt) ?? pmt,
    date: r.fndsdate, payee: s(r.fndspayee), source: s(r.fndssource), type: s(r.fndstype),
    branch: r.fndsbranch, bankaccount: s(r.fndsbankaccount), description: s(r.fndsdesc),
    comment: s(r.fndscomment), cleared: r.fndsclearedbank ? "on" : "", datecleared: s(r.fndsdatecleared),
    clearingnotes: s(r.fndsclearingnotes),
  };
}

export type FundsDeps = {
  session: () => Promise<Session>;
  db: () => Db;
  revalidatePath: (p: string) => void;
  redirect: (url: string) => void;
};

/** The session call is the auth check (staff and admin may record funds); anything unexpected → "failed". */
async function attempt(where: string, deps: FundsDeps, op: () => Promise<void>): Promise<string | null> {
  try {
    await deps.session(); // its /login redirect (NEXT_REDIRECT) must propagate, so only ForbiddenError is caught
  } catch (e) {
    if (e instanceof Error && e.name === "ForbiddenError") return "forbidden";
    throw e;
  }
  try {
    await op();
    return null;
  } catch (e) {
    if (e instanceof FundsError) return e.code;
    console.error(`${where}:`, e); // raw DB text stays in the server log
    return "failed";
  }
}

const reader = (formData: FormData) => (k: string) => (typeof formData.get(k) === "string" ? String(formData.get(k)) : "");
/** `?error=<code>&<every field as typed>` so the form re-renders with the user's input. */
const echo = (code: string, get: (k: string) => string) =>
  new URLSearchParams([["error", code], ...FUNDS_FIELDS.map((k) => [k, get(k)] as [string, string])]).toString();

/** `bill` (/funds/new → /funds/[id] preselect) passes only as a plain positive integer; anything else is dropped. */
export const billParam = (raw: string): string | undefined => (/^[1-9]\d{0,8}$/.test(raw) ? raw : undefined);

/** /funds/new action body. Success → /funds/<id>?saved=1; refusal → /funds/new?error=<code>&<fields>. */
export async function runCreateFunds(formData: FormData, deps: FundsDeps): Promise<void> {
  const get = reader(formData);
  let id = 0;
  const code = await attempt("createFunds", deps, async () => { id = await createFunds(deps.db(), get); });
  deps.revalidatePath("/funds");
  const bill = billParam(get("bill").trim());
  const tail = bill ? `&bill=${bill}` : "";
  deps.redirect(code ? `/funds/new?${echo(code, get)}${tail}` : `/funds/${id}?saved=1${tail}`);
}

/** /funds/[id] edit action body. Success → /funds/<id>?saved=1; refusal → /funds/<id>?error=<code>&<fields>. */
export async function runUpdateFunds(fndsid: number, formData: FormData, deps: FundsDeps): Promise<void> {
  const get = reader(formData);
  const code = await attempt("updateFunds", deps, async () => {
    if (!Number.isSafeInteger(fndsid) || fndsid <= 0) throw new FundsError("notfound");
    await updateFunds(deps.db(), fndsid, get);
  });
  deps.revalidatePath("/funds");
  deps.revalidatePath(`/funds/${fndsid}`);
  deps.redirect(code ? `/funds/${fndsid}?${echo(code, get)}` : `/funds/${fndsid}?saved=1`);
}
