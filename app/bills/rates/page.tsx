import { requireSession } from "@/lib/auth/session";
import { createServerClient } from "@/lib/db/client";
import type { Db } from "@/lib/time/entries";
import { listRates, periodText, rateErrorMessage } from "@/lib/bills/rate-card";
import { centsText } from "@/lib/bills/finalize-model";
import type { RateRow } from "@/lib/bills/rates";
import { SaSubmit } from "@/app/cases/[id]/sa-submit";
import { saveRateAction } from "./actions";

export const dynamic = "force-dynamic";

type Params = Record<string, string | string[] | undefined>;
const first = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? "";
const input = "rounded border border-slate-300 px-2 py-1";

/** The row as shown, so a save or delete only touches that exact row. */
function Orig({ rate }: { rate: RateRow }) {
  return (
    <>
      <input type="hidden" name="effectivefrom__orig" value={rate.from} />
      <input type="hidden" name="standard__orig" value={centsText(rate.standard)} />
      <input type="hidden" name="testimony__orig" value={centsText(rate.testimony)} />
    </>
  );
}

/** One period's boxes, or (without `rate`) the add form. */
function RateForm({ rate, label }: { rate?: RateRow; label: string }) {
  const id = rate ? `r${rate.from}` : "new";
  return (
    <form action={saveRateAction} aria-label={label} data-testid={rate ? "rate-form" : "rate-add"} className="flex flex-wrap items-end gap-3 text-sm">
      {rate && <Orig rate={rate} />}
      <label htmlFor={`${id}-from`} className="grid gap-1">Starts
        <input id={`${id}-from`} name="effectivefrom" type="date" required defaultValue={rate?.from} className={input} />
      </label>
      <label htmlFor={`${id}-standard`} className="grid gap-1">Standard $/hr
        <input id={`${id}-standard`} name="standard" required inputMode="decimal" defaultValue={rate && centsText(rate.standard)} className={`${input} w-28`} />
      </label>
      <label htmlFor={`${id}-testimony`} className="grid gap-1">Testimony $/hr
        <input id={`${id}-testimony`} name="testimony" required inputMode="decimal" defaultValue={rate && centsText(rate.testimony)} className={`${input} w-28`} />
      </label>
      <SaSubmit label={rate ? "Save" : "Add rate"} />
    </form>
  );
}

/** Rate card admin. Staff see a notice and no controls. */
export default async function RatesPage({ searchParams }: { searchParams: Params }) {
  const session = await requireSession();
  if (session.role !== "admin") {
    return (
      <main className="mx-auto max-w-4xl space-y-4 px-4 py-6">
        <h1 className="text-xl font-semibold">Hourly rates</h1>
        <p className="text-sm text-slate-600">Only admins can change rates.</p>
      </main>
    );
  }
  const card = await listRates(createServerClient() as unknown as Db);
  const error = first(searchParams.error);
  return (
    <main className="mx-auto max-w-4xl space-y-4 px-4 py-6">
      <h1 className="text-xl font-semibold">Hourly rates</h1>
      <p className="text-sm text-slate-600">
        A bill uses the rate for the date the case started. Once the case is more than 2 years old on the bill date, the bill
        uses the rate for the bill date. Each rate applies until the next one starts.
      </p>
      <p className="text-sm text-slate-600">Changes apply only to bills not yet finalized.</p>
      {error && <p role="alert" className="text-sm text-red-700">{rateErrorMessage(error)}</p>}
      {first(searchParams.saved) === "1" && <p role="status" className="text-sm text-green-700">Saved</p>}
      {/* Keyed per render: a same-URL redirect must remount the forms with the stored values. */}
      <div key={Date.now()} className="space-y-3">
        <h2 className="text-lg font-semibold">Add a rate</h2>
        <RateForm label="Add a rate" />
        <h2 className="pt-2 text-lg font-semibold">Saved rates</h2>
        {card.map((r, i) => ({ r, period: periodText(card, i) })).reverse().map(({ r, period }) => (
          <section key={r.from} data-testid="rate-row" className="space-y-2 rounded border border-slate-200 p-3">
            <h3 className="text-sm font-semibold">{period}</h3>
            <div className="flex flex-wrap items-end gap-3">
              <RateForm rate={r} label={`Rate for ${period}`} />
              {card.length > 1 && (
                <form action={saveRateAction} aria-label={`Delete rate for ${period}`}>
                  <Orig rate={r} />
                  <input type="hidden" name="intent" value="delete" />
                  <button type="submit" className="rounded border border-red-300 px-3 py-1 text-sm text-red-700 hover:bg-red-50">Delete</button>
                </form>
              )}
            </div>
          </section>
        ))}
      </div>
    </main>
  );
}
