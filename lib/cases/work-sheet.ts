/** Saving one row of the editable Work Status sheet, through the case record's own save. */
import { dropLocked, saveCase, type Db, type Row } from "./record";

const lf = (s: string) => s.replace(/\r\n?/g, "\n");

/**
 * Legacy CaseStatDescription_Exit: a description saved from the sheet that doesn't start with "(" gets
 * "(M/D/YYYY) " in front. An unchanged or emptied one is left alone. `today` is YYYY-MM-DD, firm-local.
 */
export function dateDescription(form: FormData, today: string): void {
  const value = form.get("casestatdescription");
  const orig = form.get("casestatdescription__orig");
  if (typeof value !== "string" || typeof orig !== "string") return;
  const text = value.trim();
  if (!text || text.startsWith("(") || lf(value) === lf(orig)) return;
  const [y, m, d] = today.split("-").map(Number);
  form.set("casestatdescription", `(${m}/${d}/${y}) ${value}`);
}

export function saveSheetRow(db: Db, id: number, form: FormData, now: Date, today: string): Promise<Row> {
  dateDescription(form, today);
  dropLocked(form);
  return saveCase(db, id, form, now, { refuseStale: true });
}
