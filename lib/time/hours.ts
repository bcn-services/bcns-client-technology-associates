/** /time/hours: one person's actual worked hours between two dates, inclusive. Not scaled by billing factor. */
import { firmToday } from "../cases/presets";
import type { Db } from "./entries";
import { isDate, type WeekRow } from "./week";

export type HoursRow = Pick<WeekRow, "actid" | "actcaseid" | "actdate" | "actdescription" | "acthrs" | "tblcase">;

export const BAD_RANGE = "Enter both dates, with From on or before To.";

/** Absent dates default to Jan 1 of this firm-local year and today. `error` for a bad or reversed range. */
export function hoursRange(from: string | undefined, to: string | undefined, now: Date): { from: string; to: string; error?: string } {
  const today = firmToday(now);
  const r = { from: from || `${today.slice(0, 4)}-01-01`, to: to || today };
  return isDate(r.from) && isDate(r.to) && r.from <= r.to ? r : { ...r, error: BAD_RANGE };
}

/** Every row in the range, paged past PostgREST's 1000-row cap. */
export async function listHours(db: Db, personId: number, from: string, to: string): Promise<HoursRow[]> {
  const out: HoursRow[] = [];
  for (let at = 0; ; at += 1000) {
    const { data, error } = await db.from("tblactivity")
      .select("actid, actcaseid, actdate, actdescription, acthrs, tblcase(caseid, casetitle)")
      .eq("actwho", personId).gte("actdate", from).lte("actdate", to)
      .order("actdate", { ascending: true }).order("actid", { ascending: true })
      .range(at, at + 999);
    if (error) throw new Error(`tblactivity hours read: ${error.message}`);
    out.push(...((data ?? []) as HoursRow[]));
    if ((data ?? []).length < 1000) return out;
  }
}
