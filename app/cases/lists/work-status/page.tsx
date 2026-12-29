import Link from "next/link";
import { redirect } from "next/navigation";
import { requireSession } from "@/lib/auth/session";
import { createServerClient } from "@/lib/db/client";
import { POINT_MEN, firmToday, param, searchWorkStatus, workStatus, type WorkStatusSort } from "@/lib/cases/presets";
import { EVENT_SUGGESTIONS, errorMessage, type Db } from "@/lib/cases/record";
import { fetchAll } from "@/lib/contacts/contacts";
import { Back, ErrorNote } from "../ui";
import { saveWorkStatusAction } from "./actions";
import { WorkStatusSheet } from "./sheet";
import { readParams } from "./table";

export const dynamic = "force-dynamic";

type Params = Record<string, string | string[] | undefined>;

export default async function WorkStatusPage({ searchParams }: { searchParams: Params }) {
  await requireSession();
  const go = param(searchParams.go).trim().replace(/^#/, "");
  if (/^\d{1,9}$/.test(go)) redirect(`/cases/${go}`);
  const db = createServerClient();
  const { pm, sort, q } = readParams(searchParams);
  const [result, priorities, waiting] = await Promise.all([
    workStatus(db, pm, sort),
    fetchAll(db as unknown as Db, "tblcasepriority", "priority", "priority"),
    fetchAll(db as unknown as Db, "tblcasewaitingfor", "waitingfor", "waitingfor"),
  ]);
  const query = (s: WorkStatusSort) => new URLSearchParams({ ...(pm && { pm }), ...(q && { q }), sort: s }).toString();
  const saved = param(searchParams.saved);
  const error = param(searchParams.error);
  const input = "rounded border border-slate-300 px-2 py-1.5";
  const button = "rounded bg-slate-800 px-3 py-1.5 text-white hover:bg-slate-700";

  return (
    <main className="mx-auto max-w-[96rem] space-y-4 px-4 py-6">
      <Back />
      <h1 className="text-xl font-semibold">Work Status</h1>
      <div className="flex flex-wrap items-end justify-between gap-3 text-sm">
        <form method="get" className="flex flex-wrap items-end gap-3" role="search">
          <label className="flex flex-col gap-1">
            Point man
            <select name="pm" defaultValue={pm} className={input}>
              <option value="">All</option>
              {POINT_MEN.map((p) => <option key={p} value={p}>{p}</option>)}
            </select>
          </label>
          <label className="flex flex-col gap-1">
            Search the sheet
            <input name="q" defaultValue={q} className={input} />
          </label>
          <input type="hidden" name="sort" value={sort} />
          <button type="submit" className={button}>Show</button>
        </form>
        <form method="get" className="flex items-end gap-2">
          <label className="flex flex-col gap-1">
            Go to case #
            <input name="go" inputMode="numeric" required className={`${input} w-28`} />
          </label>
          <button type="submit" className={button}>Go</button>
        </form>
      </div>
      {go && <p role="alert" className="text-sm text-red-700">Enter a case number using digits only.</p>}
      <nav aria-label="Sort" className="flex flex-wrap gap-1 text-sm">
        {(["due", "priority"] as const).map((s) => (
          <Link key={s} href={`?${query(s)}`} aria-current={s === sort ? "page" : undefined}
            className={`rounded px-2 py-1 ${s === sort ? "bg-slate-800 text-white" : "text-slate-700 hover:bg-slate-100"}`}>
            {s === "due" ? "Due date first" : "By priority"}
          </Link>
        ))}
        <Link href={`/cases/lists/work-status/print?${query(sort)}`} className="ml-auto px-2 py-1 text-blue-700 hover:underline">Print sheet</Link>
      </nav>
      {saved && <p role="status" className="text-sm text-emerald-700">{saved === "0" ? "No changes to save" : `Case ${saved} saved`}</p>}
      {error && <p role="alert" className="text-sm text-red-700">{errorMessage(error)}</p>}
      {"error" in result ? <ErrorNote message={result.error} /> : (
        <WorkStatusSheet rows={searchWorkStatus(result.rows, q)} priorities={priorities.map((p) => String(p.priority))}
          waitingFor={waiting.map((w) => String(w.waitingfor))} today={firmToday(new Date())}
          action={(id) => saveWorkStatusAction.bind(null, id, query(sort))} />
      )}
      <datalist id="event-desc">{EVENT_SUGGESTIONS.map((s) => <option key={s} value={s} />)}</datalist>
    </main>
  );
}
