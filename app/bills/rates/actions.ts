"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireSession } from "@/lib/auth/session";
import { createServerClient } from "@/lib/db/client";
import type { Db } from "@/lib/time/entries";
import { runSaveRate } from "@/lib/bills/rate-card";

export async function saveRateAction(formData: FormData): Promise<void> {
  await runSaveRate(formData, {
    session: () => requireSession("admin"),
    db: () => createServerClient() as unknown as Db,
    revalidatePath,
    redirect,
  });
}
