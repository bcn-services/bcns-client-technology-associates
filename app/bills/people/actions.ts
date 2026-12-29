"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireSession } from "@/lib/auth/session";
import { createServerClient } from "@/lib/db/client";
import type { Db } from "@/lib/time/entries";
import { runSavePerson } from "@/lib/bills/people";

export async function savePersonAction(formData: FormData): Promise<void> {
  await runSavePerson(formData, {
    session: () => requireSession("admin"),
    db: () => createServerClient() as unknown as Db,
    revalidatePath,
    redirect,
  });
}
