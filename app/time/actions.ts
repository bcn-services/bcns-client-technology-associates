"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireSession } from "@/lib/auth/session";
import { createServerClient } from "@/lib/db/client";
import type { Session } from "@/lib/auth/session";
import { TimeInputError, caseFrom, caseTimeUrl, insertEntry, updateEntry as updateRow, deleteEntry as deleteRow, type Db, type WeekOf } from "@/lib/time/entries";

/** Add one time entry for the signed-in person. `actwho` is the session's personId; no form field sets it. */
export async function addEntry(formData: FormData): Promise<void> {
  const session = await requireSession();
  const get = (k: string) => (typeof formData.get(k) === "string" ? String(formData.get(k)) : "");
  const input = { caseId: get("case"), date: get("date"), hours: get("hours"), description: get("description") };
  let code: string | null = null;
  if (session.personId == null) code = "unlinked"; // refused before any DB call; insertEntry refuses too
  else {
    try {
      await insertEntry(createServerClient() as unknown as Db, session, input);
    } catch (e) {
      if (e instanceof TimeInputError) code = e.code;
      else {
        console.error("addEntry:", e); // raw DB text stays in the server log
        code = "failed";
      }
    }
  }
  revalidatePath("/time");
  if (!code) redirect("/time?added=1");
  const q = new URLSearchParams({ error: code, case: input.caseId, date: input.date, hours: input.hours, description: input.description });
  redirect(`/time?${q}`);
}

/** Week view of the touched row; an admin also keeps that row's person (`who=`), else they land on their own week. */
function weekUrl(session: Session, r: WeekOf, flag: "saved" | "deleted"): string {
  const q = new URLSearchParams({ week: r.actdate });
  if (session.role === "admin" && r.actwho != null) q.set("who", String(r.actwho));
  q.set(flag, "1");
  return `/time?${q}`;
}

/** Maps a lib refusal to its code; anything else is logged and becomes "failed". */
function codeOf(e: unknown, where: string): string {
  if (e instanceof TimeInputError) return e.code;
  console.error(`${where}:`, e);
  return "failed";
}

/** Edit an unbilled row (own, or any if admin). Only case/date/hours/description are read from the form. */
export async function updateEntry(actid: number, formData: FormData): Promise<void> {
  const session = await requireSession();
  const get = (k: string) => (typeof formData.get(k) === "string" ? String(formData.get(k)) : "");
  const input = { caseId: get("case"), date: get("date"), hours: get("hours"), description: get("description") };
  const from = caseFrom(formData.get("from"));
  const orig = { caseId: get("case__orig"), date: get("date__orig"), hours: get("hours__orig"), description: get("description__orig") };
  let code: string | null = null;
  let row: WeekOf | null = null;
  if (session.personId == null) code = "unlinked"; // refused before any DB call; updateRow refuses too
  else if (!Number.isSafeInteger(actid) || actid <= 0) code = "locked";
  else {
    try {
      row = await updateRow(createServerClient() as unknown as Db, session, actid, { ...input, orig });
    } catch (e) {
      code = codeOf(e, "updateEntry");
    }
  }
  revalidatePath("/time");
  revalidatePath(`/time/${actid}`);
  if (from) revalidatePath(`/cases/${from}`);
  if (!code) redirect(from ? caseTimeUrl(from, "saved") : weekUrl(session, row!, "saved")); // no code ⇒ the lib returned the row
  const q = new URLSearchParams({ error: code, case: input.caseId, date: input.date, hours: input.hours, description: input.description });
  if (from) q.set("from", from);
  redirect(`/time/${actid}?${q}`);
}

/** Delete an unbilled row (own, or any if admin). Plain form POST, no confirm step. */
export async function deleteEntry(actid: number, formData?: FormData): Promise<void> {
  const session = await requireSession();
  const from = caseFrom(formData?.get("from"));
  let code: string | null = null;
  let row: WeekOf | null = null;
  if (session.personId == null) code = "unlinked"; // refused before any DB call; deleteRow refuses too
  else if (!Number.isSafeInteger(actid) || actid <= 0) code = "locked";
  else {
    try {
      row = await deleteRow(createServerClient() as unknown as Db, session, actid);
    } catch (e) {
      code = codeOf(e, "deleteEntry");
    }
  }
  revalidatePath("/time");
  if (from) revalidatePath(`/cases/${from}`);
  if (!code) redirect(from ? caseTimeUrl(from, "deleted") : weekUrl(session, row!, "deleted"));
  redirect(`/time/${actid}?error=${code}${from ? `&from=${from}` : ""}`);
}
