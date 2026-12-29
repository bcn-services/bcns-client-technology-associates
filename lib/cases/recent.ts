/** "Recent cases": the last 10 case pages each user opened (case_opens, migration 0018). */
import type { Db } from "./record";

/** Never rejects: losing one history row must not break the case page. */
export async function recordCaseOpen(db: Db, userid: string, caseid: number, now: Date): Promise<void> {
  try {
    const { error } = await db.from("case_opens").upsert({ userid, caseid, openedat: now.toISOString() }, { onConflict: "userid,caseid" });
    if (error) console.error("case open not recorded:", caseid, error.message);
  } catch (e) {
    console.error("case open not recorded:", caseid, e);
  }
}

export type RecentCase = { caseid: number; casetitle: string };

/** Newest first. A failed read is logged and shows nothing. */
export async function recentCases(db: Db, userid: string): Promise<RecentCase[]> {
  try {
    const { data, error } = await db.from("case_opens").select("caseid, tblcase(casetitle)")
      .eq("userid", userid).order("openedat", { ascending: false }).limit(10);
    if (error) throw new Error(error.message);
    return (data as { caseid: number; tblcase: { casetitle: string | null } | null }[])
      .map((r) => ({ caseid: r.caseid, casetitle: r.tblcase?.casetitle ?? "" }));
  } catch (e) {
    console.error("recent cases read:", e);
    return [];
  }
}
