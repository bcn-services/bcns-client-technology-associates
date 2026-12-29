/**
 * Preview-then-Send for one finalized bill (billing-output item 5). The page renders an editable preview (loadSend +
 * billEmailDraft) with a per-preview token and the `billsentat` it saw; the action (runSend) re-checks everything on
 * the server — admin, email configured, canSendBill, the recipient-alert tick, addresses — then sends through the
 * shared core (lib/bill-docs/send.ts) guarded by a claim on `billsentat` unchanged since the preview:
 *   claim  = update tblbills set billsentat = <now>, billsentto = <To> where billid and billsentat = <rendered> (and
 *            finalize stamp / PDF / notice as loaded); 0 rows → stale, no provider call (a double submit sends once);
 *   release (provider failed or no answer) = restore both columns, guarded on our own stamp.
 * Idempotency scope = `bill-<id>-<billsentat before this send>`: an unchanged resend after a no-answer (same form, a
 * reload, or "Email this bill") reuses the Resend key, so it can't send twice; the render token only guards staleness.
 *
 * Notice resend (item 6) is the same action with kind "notice": canSendNotice instead of canSendBill, the preview's
 * notice must still be the bill's, the attachment is the stored PDF stamped and saved beside it (lib/bill-docs/notice.ts),
 * and the scope is `notice-<SecondNotice|FinalNotice>-<id>-<billsentat before>`. It claims the same two columns —
 * billsentat / billsentto mean "last emailed" (bill or notice) — and never writes billnotice or the notice dates.
 */
import type { Db } from "@/lib/time/entries";
import type { Session } from "@/lib/auth/session";
import { brokenFinalize, storedLines } from "./finalize";
import { NOTICE_STAMPS, canSendBill, canSendNotice, noticeBlockCode } from "./rules";
import { sendErrorMessage } from "./send-messages";
import { mailtoHref } from "@/lib/contacts/mailto";
import { SendError, checkEmail, emailReady, parseAddresses, sendWithGuard, type EmailConfig } from "@/lib/bill-docs/send";
import { saveNoticePdf } from "@/lib/bill-docs/notice";

// Re-exported for existing importers; screens that must not bundle pdf-lib import these from their own modules.
export { noticeBlockCode } from "./rules";
export { sendErrorMessage } from "./send-messages";

export type SendBill = {
  billid: number; billcaseid: number; billdate: string; billtype: string | null; billhours: number | string;
  billbalance: number | string; billnotice: string; billfinalizedat: string | null; billfilename: string | null;
  billpdfpath: string | null; billsentat: string | null; billsentto: string | null;
};
export type SendData = {
  bill: SendBill;
  casetitle: string | null;
  casecaption: string | null;
  billingalert: boolean;
  billingcc: string | null;
  attyemail: string | null;
  attyLastName: string;
  broken: boolean;
  /** canSendBill: typed, finalized, PDF stored, lines intact, not closed. */
  sendable: boolean;
  /** canSendNotice: at 2nd or Final, typed, finalized, PDF stored. */
  noticeable: boolean;
};
export type EmailDraft = { to: string; cc: string; bcc: string; subject: string; body: string };

export async function loadSend(db: Db, billid: number): Promise<SendData | null> {
  const b = await db.from("tblbills")
    .select("billid, billcaseid, billdate, billtype, billhours, billbalance, billnotice, billfinalizedat, billfilename, billpdfpath, billsentat, billsentto")
    .eq("billid", billid).maybeSingle();
  if (b.error) throw new Error(`tblbills read: ${b.error.message}`);
  if (!b.data) return null;
  const bill = b.data as SendBill;
  const [k, lines] = await Promise.all([
    db.from("tblcase").select("casetitle, casecaption, caseatty, billingalert, billingcc").eq("caseid", bill.billcaseid).maybeSingle(),
    bill.billfinalizedat ? storedLines(db, billid) : [],
  ]);
  if (k.error) throw new Error(`tblcase read: ${k.error.message}`);
  const a = k.data?.caseatty != null
    ? await db.from("tblattorney").select("attyemail, attylastname").eq("attyid", k.data.caseatty).maybeSingle() : null;
  if (a?.error) throw new Error(`tblattorney read: ${a.error.message}`);
  const broken = brokenFinalize(bill, lines);
  return {
    bill,
    casetitle: k.data?.casetitle ?? null,
    casecaption: k.data?.casecaption ?? null,
    billingalert: k.data?.billingalert === true,
    billingcc: k.data?.billingcc ?? null,
    attyemail: a?.data?.attyemail ?? null,
    attyLastName: a?.data?.attylastname ?? "",
    broken,
    sendable: canSendBill(bill, broken),
    noticeable: canSendNotice(bill),
  };
}

const subjectFor = (d: SendData) => `Re: ${d.casecaption?.trim() || d.casetitle?.trim() || ""}`;

/** The legacy bill email, pre-filled: To attorney, CC BILL_CC_EMAIL + the case's billingcc, "Re: <caption>". */
export function billEmailDraft(d: SendData, billCcEmail: string | undefined): EmailDraft {
  return {
    to: d.attyemail?.trim() ?? "",
    cc: [billCcEmail, d.billingcc?.trim()].filter(Boolean).join(", "),
    bcc: "",
    subject: subjectFor(d),
    body: `Atty. ${d.attyLastName},\n\nPlease see the attached invoice for the recent work on this case. Let me know if you have any questions.  Thank you.`,
  };
}

/**
 * The legacy notice email (Form_frmBillUnpaid Email_Click), pre-filled: To attorney, CC the case's billingcc, BCC
 * NOTICE_BCC_EMAIL, "Re: <caption>"; Final adds the USPS line. Line breaks as the VBA's vbCrLf, in \n.
 */
export function noticeEmailDraft(d: SendData, noticeBccEmail: string | undefined): EmailDraft {
  return {
    to: d.attyemail?.trim() ?? "",
    cc: d.billingcc?.trim() ?? "",
    bcc: noticeBccEmail?.trim() ?? "",
    subject: subjectFor(d),
    body: `Dear Atty. ${d.attyLastName},\n\nAttached is a copy of an invoice that is past due in the subject matter.\n`
      + (d.bill.billnotice === "Final" ? "A copy has also been mailed via USPS.\n" : "")
      + "\nPlease contact us if there are any questions.\n\nThank you,",
  };
}

/**
 * The same draft for the user's own mail program, or null when there is no PDF to attach to it: a cancelled
 * (superseded) bill, broken stored lines, or neither a finalized stored PDF nor a NAS copy (`legacyFile`).
 */
export function billMailto(d: SendData, billCcEmail: string | undefined, legacyFile: boolean): string | null {
  const b = d.bill;
  const pdf = b.billpdfpath ? !!b.billfinalizedat && !d.broken : legacyFile;
  if (!pdf || b.billnotice === "Cancelled") return null;
  const { to, ...parts } = billEmailDraft(d, billCcEmail);
  return mailtoHref(to, parts);
}

/** Why the bill can't be sent (canSendBill false), for the page and the action. */
export function sendBlockCode(d: SendData): string {
  if (d.bill.billtype === null) return "legacy";
  if (!d.bill.billfinalizedat) return "unfinalized";
  if (d.broken) return "broken";
  if (!d.bill.billpdfpath) return "nopdf";
  return "closed";
}


export type SendState = { code: string; message: string } | null;
export type SendDeps = {
  session: () => Promise<Session>;
  db: () => Db;
  now: () => Date;
  config: () => EmailConfig;
  readPdf: (key: string) => Promise<Uint8Array>;
  /** Saves the stamped notice PDF (kind "notice" only). */
  writePdf?: (key: string, bytes: Uint8Array) => Promise<void>;
  fetch?: typeof fetch;
  revalidatePath: (p: string) => void;
  redirect: (url: string) => never;
};

const fail = (code: string, detail?: string): SendState =>
  ({ code, message: detail ? `${sendErrorMessage(code)} (${detail})` : sendErrorMessage(code) });

export type SendKind = "bill" | "notice";

/**
 * Body of the send and send-notice server actions (useFormState). Every refusal returns a state and calls nothing
 * external; success revalidates and redirects to /bills/<id>/send?sent=1 (notice: /notice?sent=1), outside the try so
 * NEXT_REDIRECT is never swallowed.
 */
export async function runSend(billid: number, formData: FormData, deps: SendDeps, kind: SendKind = "bill"): Promise<SendState> {
  try {
    await deps.session();
  } catch (e) {
    if (e instanceof Error && e.name === "ForbiddenError") return fail("forbidden");
    throw e;
  }
  if (!Number.isSafeInteger(billid) || billid <= 0) return fail("notfound");
  const cfg = deps.config();
  if (!emailReady(cfg)) return fail("email-off");
  const get = (k: string) => (typeof formData.get(k) === "string" ? String(formData.get(k)) : "");
  try {
    const db = deps.db();
    const d = await loadSend(db, billid);
    if (!d) return fail("notfound");
    const notice = kind === "notice";
    if (notice ? !d.noticeable : !d.sendable) return fail(notice ? noticeBlockCode(d.bill) : sendBlockCode(d));
    const { bill } = d;
    if (d.billingalert && get("alertok") !== "1") return fail("alert");
    const token = get("token");
    if (!/^[0-9a-f-]{36}$/.test(token) || get("sentat") !== (bill.billsentat ?? "")) return fail("stale");
    if (notice && get("notice") !== bill.billnotice) return fail("stale"); // advanced since the preview: other stamp and body
    const to = parseAddresses(get("to")), cc = parseAddresses(get("cc")), bcc = parseAddresses(get("bcc"));
    if (!to?.length) return fail("to");
    if (!cc) return fail("cc");
    if (!bcc) return fail("bcc");
    const msg = checkEmail({ to, cc, bcc, subject: get("subject"), text: get("body") }); // refuses before the PDF read

    const attachment = notice
      ? await saveNoticePdf(db, { billid, billcaseid: bill.billcaseid, billpdfpath: bill.billpdfpath!, billnotice: bill.billnotice }, deps.readPdf,
        deps.writePdf ?? (() => Promise.reject(new SendError("storage"))))
      : { filename: bill.billpdfpath!.slice(bill.billpdfpath!.lastIndexOf("/") + 1), content: await deps.readPdf(bill.billpdfpath!) };
    const stamp = deps.now().toISOString();
    const sentto = to.join(", ");
    const claimQ = db.from("tblbills").update({ billsentat: stamp, billsentto: sentto })
      .eq("billid", billid).eq("billfinalizedat", bill.billfinalizedat!).eq("billpdfpath", bill.billpdfpath!).eq("billnotice", bill.billnotice);
    const release = async () => {
      const r = await db.from("tblbills").update({ billsentat: bill.billsentat, billsentto: bill.billsentto })
        .eq("billid", billid).eq("billsentat", stamp).select("billid");
      if (r.error) throw new Error(`tblbills send release: ${r.error.message}`);
    };
    await sendWithGuard(cfg, { ...msg, attachment }, {
      claim: async () => {
        const c = await (bill.billsentat === null ? claimQ.is("billsentat", null) : claimQ.eq("billsentat", bill.billsentat)).select("billid");
        if (c.error) {
          // The reply can be lost after the claim committed: undo it (a no-op if it never landed), then refuse.
          try {
            await release();
          } catch (e) {
            console.error("send claim-error release failed:", billid, e);
            throw new SendError("release", c.error.message); // the claim may have stuck: "reload and check", not "nothing recorded"
          }
          throw new Error(`tblbills send claim: ${c.error.message}`);
        }
        return (c.data ?? []).length === 1;
      },
      release,
    }, `${notice ? `notice-${NOTICE_STAMPS[bill.billnotice]}` : "bill"}-${billid}-${bill.billsentat ?? "none"}`, deps.fetch);
  } catch (e) {
    if (e instanceof SendError) return fail(e.code, e.detail);
    console.error("sendBill:", billid, e);
    return fail("failed");
  }
  deps.revalidatePath(`/bills/${billid}`);
  deps.redirect(`/bills/${billid}/${kind === "notice" ? "notice" : "send"}?sent=1`);
}
