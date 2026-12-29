"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireSession } from "@/lib/auth/session";
import { createServerClient } from "@/lib/db/client";
import { CaseInputError, dropLocked, saveCase, type Db } from "@/lib/cases/record";
import { SaInputError, saveServiceAuth } from "@/lib/cases/service-auths";
import { firmToday } from "@/lib/cases/presets";
import { docConfig } from "@/lib/bill-docs/invoice";
import { runCreateSa, saStore } from "@/lib/bill-docs/service-auth";

/** Create SA (any signed-in user): render the case's service authorization PDF, store it, add its "Awaiting Approval" row. */
export async function createServiceAuthAction(caseId: number): Promise<void> {
  await runCreateSa(caseId, {
    session: () => requireSession(),
    db: () => createServerClient() as unknown as Db,
    store: saStore,
    config: docConfig,
    now: () => new Date(),
    revalidatePath,
    redirect,
  });
}

/** Add or edit one service authorization on the case. Only changed columns are written; no delete. */
export async function saveServiceAuthAction(caseId: number, formData: FormData): Promise<void> {
  await requireSession();
  if (!Number.isInteger(caseId) || caseId <= 0) throw new Error("invalid case id");
  let q: string;
  try {
    const { written } = await saveServiceAuth(createServerClient() as unknown as Db, caseId, formData, firmToday(new Date()));
    q = `sa=${Object.keys(written).length ? "1" : "0"}`;
  } catch (e) {
    if (e instanceof SaInputError) q = `sa_error=${encodeURIComponent(e.code)}`;
    else {
      console.error(`saveServiceAuth ${caseId}:`, e);
      q = "sa_error=failed";
    }
  }
  revalidatePath(`/cases/${caseId}`);
  redirect(`/cases/${caseId}?${q}&t=${Date.now()}#service-auths`);
}

/** Save the case record (admin and staff alike). Writes only changed columns; there is no delete action. */
export async function saveCaseAction(id: number, formData: FormData): Promise<void> {
  await requireSession();
  if (!Number.isInteger(id) || id <= 0) throw new Error("invalid case id");
  let q: string;
  try {
    dropLocked(formData);
    const written = await saveCase(createServerClient() as unknown as Db, id, formData, new Date());
    q = `saved=${Object.keys(written).length ? "1" : "0"}`;
  } catch (e) {
    if (e instanceof CaseInputError) q = `error=${encodeURIComponent(e.code)}`;
    else {
      // Raw DB errors stay in the server log, never on screen.
      console.error(`saveCase ${id}:`, e);
      q = "error=failed";
    }
  }
  revalidatePath(`/cases/${id}`);
  redirect(`/cases/${id}?${q}&t=${Date.now()}`);
}
