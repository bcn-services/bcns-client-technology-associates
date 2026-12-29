"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireFinance, requireSession } from "@/lib/auth/session";
import { createServerClient } from "@/lib/db/client";
import type { Db } from "@/lib/time/entries";
import { runCaseFundsDefaults, runCreateFunds, runUpdateFunds } from "@/lib/funds/save";
import { runPayBill } from "@/lib/funds/pay";
import { runReverseFunds } from "@/lib/funds/reverse";

// Admins and staff with finance access may record/edit funds; the session check lives inside the run* body (lib/funds/save.ts).
const deps = () => ({
  session: () => requireFinance(),
  db: () => createServerClient() as unknown as Db,
  revalidatePath,
  redirect,
});

export async function caseFundsDefaultsAction(caseText: string) {
  return runCaseFundsDefaults(caseText, deps());
}

export async function createFundsAction(formData: FormData): Promise<void> {
  await runCreateFunds(formData, deps());
}

export async function updateFundsAction(fndsid: number, formData: FormData): Promise<void> {
  await runUpdateFunds(fndsid, formData, deps());
}

// Admin only: requireSession("admin") throws ForbiddenError for staff; runPayBill also checks the role itself.
export async function payBillAction(fndsid: number, formData: FormData): Promise<void> {
  await runPayBill(fndsid, formData, { ...deps(), session: () => requireSession("admin") });
}

// Admin only, same double check as payBillAction (runReverseFunds re-checks the role).
export async function reverseFundsAction(fndsid: number, formData: FormData): Promise<void> {
  await runReverseFunds(fndsid, formData, { ...deps(), session: () => requireSession("admin"), now: () => new Date() });
}
