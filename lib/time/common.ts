/** Reads behind the time forms: the "Common items" list and a person's initials. */
import type { Db } from "./entries";

/** The client's own list, in their order and wording. */
export const FIRM_ITEMS = [
  "file review & research", "telecom w/ atty.", "inspection", "inspection travel", "analysis", "simulation", "analysis & report",
];

/**
 * The firm's items, then the most used descriptions in the last 1000 time rows (trimmed, case-insensitive, used at
 * least twice, top 15; newest spelling) that aren't already listed. A failed read gives the firm's items alone.
 */
export async function commonItems(db: Db): Promise<string[]> {
  const { data, error } = await db.from("tblactivity").select("actdescription").order("actid", { ascending: false }).limit(1000);
  if (error) console.error("common items read:", error.message);
  const seen = new Map<string, { text: string; n: number }>();
  for (const r of (data ?? []) as { actdescription: string | null }[]) {
    const text = r.actdescription?.trim();
    if (!text) continue;
    const e = seen.get(text.toLowerCase()) ?? { text, n: 0 };
    e.n++;
    seen.set(text.toLowerCase(), e);
  }
  const top = [...seen.values()].filter((e) => e.n >= 2).sort((a, b) => b.n - a.n).slice(0, 15).map((e) => e.text);
  const firm = new Set(FIRM_ITEMS.map((s) => s.toLowerCase()));
  return [...FIRM_ITEMS, ...top.filter((t) => !firm.has(t.toLowerCase()))];
}

/** Initials for a person id; "" when there is no person or no billing name. */
export async function personInitials(db: Db, personid: number | null): Promise<string> {
  if (personid == null) return "";
  const { data, error } = await db.from("tblbillingnames").select("initials").eq("personid", personid).maybeSingle();
  if (error) throw new Error(`tblbillingnames read: ${error.message}`);
  return data?.initials ?? "";
}
