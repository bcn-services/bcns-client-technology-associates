"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireSession } from "@/lib/auth/session";
import { createServerClient } from "@/lib/db/client";
import { firmToday } from "@/lib/cases/presets";
import { CaseInputError, type Db } from "@/lib/cases/record";
import { saveSheetRow } from "@/lib/cases/work-sheet";

/** Saves one row and returns to the sheet with the same filter, search and sort (`back`). */
export async function saveWorkStatusAction(id: number, back: string, formData: FormData): Promise<void> {
  await requireSession();
  const q = new URLSearchParams(back);
  try {
    if (!Number.isSafeInteger(id) || id <= 0) throw new CaseInputError("Case not found", "notfound");
    const now = new Date();
    const written = await saveSheetRow(createServerClient() as unknown as Db, id, formData, now, firmToday(now));
    q.set("saved", Object.keys(written).length ? String(id) : "0");
  } catch (e) {
    if (!(e instanceof CaseInputError)) console.error("work status save:", id, e);
    q.set("error", e instanceof CaseInputError ? e.code : "failed");
  }
  q.set("t", String(Date.now()));
  revalidatePath("/cases/lists/work-status");
  redirect(`/cases/lists/work-status?${q}#case-${Number(id)}`);
}
