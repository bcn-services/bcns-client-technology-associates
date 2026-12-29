/**
 * `GET /reports/export?start=&end=&preset=` (`month=&year=` or `year=` for the monthly and yearly reports), the same parameters the `/reports` form submits, answered
 * with the workbook instead of the page. Lives under `app/reports/` on purpose: Next resolves a route handler
 * at any segment, and this lane owns `app/reports/**`.
 *
 * Read-only. `requireFinance()` gates it exactly as the page does, and no branch here writes.
 */
import { requireFinance } from "@/lib/auth/session";
import { createServerClient } from "@/lib/db/client";
import { firmToday } from "@/lib/cases/presets";
import type { Db } from "@/lib/time/entries";
import { buildWorkbook, workbookFilename, XLSX_MIME } from "@/lib/reports/export";
import { findPreset, isRangeFor, requestedRange, type Range } from "@/lib/reports/presets";

export const dynamic = "force-dynamic";

export async function GET(request: Request): Promise<Response> {
  await requireFinance();
  const q = new URL(request.url).searchParams;
  const preset = findPreset(q.get("preset") ?? "");
  const asked = { start: q.get("start") ?? "", end: q.get("end") ?? "", year: q.get("year") ?? "", month: q.get("month") ?? "" };
  const range: Range = preset ? requestedRange(preset, asked, firmToday(new Date())) : asked;
  if (!preset || !isRangeFor(preset, range)) {
    return new Response("Choose a report and a real start and end date, with the start on or before the end.", {
      status: 400,
      headers: { "content-type": "text/plain; charset=utf-8" },
    });
  }
  const wb = await buildWorkbook(createServerClient() as unknown as Db, preset, range);
  const body = await wb.xlsx.writeBuffer();
  return new Response(body as ArrayBuffer, {
    headers: {
      "content-type": XLSX_MIME,
      "content-disposition": `attachment; filename="${workbookFilename(preset, range)}"`,
      "cache-control": "no-store",
    },
  });
}
