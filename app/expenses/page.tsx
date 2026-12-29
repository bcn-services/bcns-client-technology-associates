import Link from "next/link";
import { requireFinance } from "@/lib/auth/session";
import { createServerClient } from "@/lib/db/client";
import { firmToday } from "@/lib/cases/presets";
import type { Db } from "@/lib/time/entries";
import { listExpenses, monthBounds, parseCase, parseMonth } from "@/lib/expenses/list";
import { listAllTypes } from "@/lib/expenses/types";
import { isDate } from "@/lib/reports/presets";

export const dynamic = "force-dynamic";

type Params = Record<string, string | string[] | undefined>;
const first = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? "";

/**
 * Read-only expense list with category, date, keyword and case filters. `?case=` alone → that case's whole ledger;
 * no filter at all → this month. `?month=yyyy-mm` links still work; From/To replace it in the form.
 */
export default async function ExpensesPage({ searchParams }: { searchParams: Params }) {
  // Awaited before any query: nothing is read for someone without finance access.
  await requireFinance();
  const caseId = parseCase(first(searchParams.case));
  const typeId = parseCase(first(searchParams.type)); // same shape: a short positive integer
  const q = first(searchParams.q).trim();
  let from = first(searchParams.from);
  let to = first(searchParams.to);
  let month = from || to ? null : parseMonth(first(searchParams.month));
  if (month == null && !from && !to && !q && typeId == null && caseId == null) month = firmToday(new Date()).slice(0, 7);
  const badDates = (from !== "" && !isDate(from)) || (to !== "" && !isDate(to)) || (from !== "" && to !== "" && from > to);
  const db = createServerClient() as unknown as Db;
  const [types, { rows, total }] = await Promise.all([
    listAllTypes(db),
    badDates ? Promise.resolve({ rows: [], total: "0.00" }) : listExpenses(db, { caseId, month, typeId, from, to, q }),
  ]);
  // A month link fills From/To, so changing another filter keeps the month.
  if (first(searchParams.month) && month) [from, to] = monthBounds(month);
  const title = [
    caseId != null && `case ${caseId}`,
    month,
    !month && !badDates && from && `from ${from}`,
    !month && !badDates && to && `to ${to}`,
    typeId != null && types.find((t) => t.exptypeid === typeId)?.exptype,
    q && `"${q}"`,
  ].filter(Boolean).join(", ");
  return (
    <main className="mx-auto max-w-5xl space-y-4 px-4 py-6">
      <div className="flex items-center justify-between">
        <h1 className="text-xl font-semibold">Expenses{title && ` — ${title}`}</h1>
        <Link href="/expenses/new" className="rounded border border-slate-300 bg-slate-800 px-3 py-1 text-sm text-white hover:bg-slate-700">Record expense</Link>
      </div>
      {/* Keyed by the filters so that Clear and month links reset the fields. */}
      <form key={`${caseId}|${typeId}|${from}|${to}|${q}`} method="get" className="flex flex-wrap items-end gap-3 text-sm">
        <label className="flex flex-col">Keyword<input name="q" type="search" defaultValue={q} className="rounded border px-2 py-1" /></label>
        <label className="flex flex-col">
          Category
          <select name="type" defaultValue={typeId ?? ""} className="rounded border px-2 py-1">
            <option value="">All</option>
            {types.map((t) => <option key={t.exptypeid} value={t.exptypeid}>{t.exptype}{t.active === true ? "" : " (retired)"}</option>)}
          </select>
        </label>
        <label className="flex flex-col">From<input name="from" type="date" defaultValue={from} className="rounded border px-2 py-1" /></label>
        <label className="flex flex-col">To<input name="to" type="date" defaultValue={to} className="rounded border px-2 py-1" /></label>
        <label className="flex flex-col">Case<input name="case" defaultValue={caseId ?? ""} inputMode="numeric" className="rounded border px-2 py-1" /></label>
        <button className="rounded border border-slate-300 px-3 py-1">Show</button>
        <Link href="/expenses" className="py-1 underline">Clear</Link>
      </form>
      {badDates && <p role="alert" className="text-sm text-red-700">Enter real dates, with From on or before To.</p>}
      <div className="overflow-x-auto">
        {/* Cell styles live on the table, not per cell: a month can be 5,000 rows and every attribute ships twice (HTML + RSC payload). */}
        <table className="w-full text-sm [&_a]:underline [&_td:nth-child(5)]:text-right [&_td:nth-child(5)]:tabular-nums [&_td]:py-1 [&_td]:pr-3 [&_th]:py-1 [&_th]:pr-3 [&_tr]:border-b">
          <thead>
            <tr className="text-left text-slate-700">
              <th>Date</th><th>Type</th><th>Description</th><th>Check #</th><th className="text-right">Amount</th><th>Cleared</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.expid}>
                <td><a href={`/expenses/${r.expid}`}>{r.expdate}</a></td>
                <td>{r.typeName}</td>
                <td>{r.expdscr}</td>
                <td>{r.expchecknum || ""}</td>
                <td>{r.amount}</td>
                <td>{r.expclearedbank ? "Yes" : ""}</td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr className="font-semibold">
              <td colSpan={4}>Total ({rows.length} {rows.length === 1 ? "expense" : "expenses"})</td>
              <td className="text-right tabular-nums" data-testid="expense-total">{total}</td>
              <td />
            </tr>
          </tfoot>
        </table>
      </div>
    </main>
  );
}
