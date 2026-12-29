import Link from "next/link";
import type { Session } from "@/lib/auth/session";
import { createServerClient } from "@/lib/db/client";
import { NOT_LINKED, type Db } from "@/lib/time/entries";
import { hoursRange, listHours } from "@/lib/time/hours";
import { fmtHours, resolveWho, thousandths } from "@/lib/time/week";

const input = "rounded border border-slate-300 px-2 py-1";

/** Loads and renders the report. Same who-may-see-whom rule as the week view. `db` and `now` are injectable for tests. */
export async function HoursSection({ session, who: whoParam, from: fromParam, to: toParam, db, now = new Date() }: {
  session: Session; who?: string; from?: string; to?: string; db?: Db; now?: Date;
}) {
  const d = db ?? (createServerClient() as unknown as Db);
  const admin = session.role === "admin";
  const who = resolveWho(session, whoParam);
  const { from, to, error } = hoursRange(fromParam, toParam, now);
  const names = await d.from("tblbillingnames").select("personid, initials").order("initials");
  if (names.error) throw new Error(`tblbillingnames read: ${names.error.message}`);
  const people = (names.data ?? []) as { personid: number; initials: string }[];
  const rows = who != null && !error ? await listHours(d, who, from, to) : null;
  const initials = people.find((p) => p.personid === who)?.initials || "unknown person";
  return (
    <main className="mx-auto max-w-4xl space-y-4 px-4 py-6">
      <p className="text-sm"><Link href="/time" className="text-slate-700 underline">← Time</Link></p>
      <h1 className="text-xl font-semibold">Hours by person</h1>
      {who == null && !admin ? (
        <p role="alert" className="text-sm text-amber-800">{NOT_LINKED}</p>
      ) : (
        <form method="get" action="/time/hours" className="flex flex-wrap items-center gap-3 text-sm">
          {admin && (
            <>
              <label htmlFor="hours-who">Person</label>
              <select id="hours-who" name="who" defaultValue={who ?? ""} className={input}>
                {people.map((p) => <option key={p.personid} value={p.personid}>{p.initials}</option>)}
              </select>
            </>
          )}
          <label htmlFor="hours-from">From</label>
          <input id="hours-from" name="from" type="date" defaultValue={from} required className={input} />
          <label htmlFor="hours-to">To</label>
          <input id="hours-to" name="to" type="date" defaultValue={to} required className={input} />
          <button type="submit" className="rounded border px-2 py-1">Show</button>
        </form>
      )}
      {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
      {rows && (
        <>
          <p className="font-semibold" data-testid="hours-total">
            Total for {initials}: {fmtHours(rows.reduce((t, r) => t + thousandths(r.acthrs), 0))} hours
          </p>
          {rows.length === 0 ? (
            <p className="text-sm text-gray-600">No time logged in this range.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm" data-testid="hours-table">
                <thead>
                  <tr className="text-left">
                    <th>Date</th><th>Case</th><th>Description</th><th className="text-right">Hours</th><th className="pl-4">Who</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((r) => (
                    <tr key={r.actid} className="border-t">
                      <td><Link className="underline" href={`/time/${r.actid}`}>{r.actdate}</Link></td>
                      <td>{r.actcaseid} {r.tblcase?.casetitle ?? ""}</td>
                      <td>{r.actdescription}</td>
                      <td className="text-right tabular-nums">{fmtHours(thousandths(r.acthrs))}</td>
                      <td className="pl-4">{initials}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}
    </main>
  );
}
