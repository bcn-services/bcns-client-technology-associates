"use client";

import { useState } from "react";
import { SaSubmit } from "@/app/cases/[id]/sa-submit";
import { summarize, timeRows, type BillLine } from "@/lib/bills/lines";
import {
  MAX_ITEMS, centsText, finalLines, finalizeErrorMessage, hoursText, lineKey, rateKey, renumber, testimonyText, timesheetTotals, type FinalizeBase,
} from "@/lib/bills/finalize-model";
import { fmtCents } from "@/lib/expenses/list";
import { LinesTable } from "./lines-table";

const input = "rounded border border-slate-300 px-2 py-1";
const btn = `${input} disabled:cursor-not-allowed disabled:opacity-50`;

/**
 * Finalize form: every box is controlled, and the preview + total run the same `finalLines` → `summarize` the server
 * action runs on the posted form, so the total on screen is the total saved. Save is disabled while a box is invalid.
 */
export function FinalizeForm({ base, initial, initials, unsaved, superseded, fingerprint, action }: {
  base: FinalizeBase;
  initial: Record<string, string>;
  initials: Record<number, string>;
  /** Totals whose starting rate is a guess (see unsavedRates). */
  unsaved: (number | null)[];
  superseded: { billid: number; balance: number } | null;
  fingerprint: string;
  action: (formData: FormData) => void | Promise<void>;
}) {
  const [v, setV] = useState(initial);
  const [ticked, setTicked] = useState<ReadonlySet<number>>(new Set());
  const set = (k: string, val: string) => setV((cur) => {
    const next = { ...cur, [k]: val };
    // Trial: the testimony group follows a typed standard rate through the rate card; blank when it has no pair (type one).
    if (base.billType === "trial" && k === "g.0.rate") next["g.1.rate"] = testimonyText(base.input.card, val);
    return next;
  });
  const box = (k: string, label: string, hint?: string, extra: React.InputHTMLAttributes<HTMLInputElement> = {}) => {
    const id = `fin-${k.replaceAll(".", "-")}`;
    return (
      <span key={k} className="grid gap-1 text-sm">
        <label htmlFor={id}>{label}</label>
        <input id={id} name={k} value={v[k] ?? ""} onChange={(e) => set(k, e.target.value)} aria-describedby={hint ? `${id}-hint` : undefined} className={input} {...extra} />
        {hint && <span id={`${id}-hint`} className="text-xs text-slate-500">{hint}</span>}
      </span>
    );
  };

  const records = base.billType === "timesheet" ? timeRows(base.input) : [];
  const tick = (key: number, on: boolean) => setTicked((cur) => { const next = new Set(cur); if (on) next.add(key); else next.delete(key); return next; });
  const apply = (how: "group" | "separate") => { setV((cur) => ({ ...cur, ...renumber(base.input, cur, ticked, how) })); setTicked(new Set()); };
  const mixed = new Set(records.filter((r) => ticked.has(r.key)).map((r) => r.group)).size > 1;

  let lines: BillLine[] | null = null;
  let problem: string | null = null;
  try {
    const l = finalLines(base, (k) => v[k] ?? "");
    summarize(l); // throws on a total the save would refuse
    lines = l;
  } catch (e) {
    problem = finalizeErrorMessage(e instanceof Error && "code" in e ? String(e.code) : "range");
  }

  return (
    <form action={action} data-testid="finalize-form" className="space-y-4">
      <input type="hidden" name="fingerprint" value={fingerprint} />
      {records.length > 0 && (
        <fieldset className="min-w-0 space-y-2 rounded border border-slate-200 p-3">
          <legend className="px-1 text-sm font-semibold">Time records</legend>
          <p className="text-xs text-slate-500">Tick the records to combine, then click Group into one line. Records with the same invoice line number print as one line.
            {superseded && ` Line numbers from bill #${superseded.billid} are not carried over; set them again.`}</p>
          <div className="flex flex-wrap items-center gap-3 text-sm">
            <button type="button" onClick={() => apply("group")} disabled={ticked.size < 2 || mixed} aria-describedby="fin-group-hint" className={btn}>Group into one line</button>
            <button type="button" onClick={() => apply("separate")} disabled={!ticked.size} className={btn}>Separate</button>
            <span id="fin-group-hint" role="status" className={mixed ? "text-amber-800" : "text-slate-500"}>
              {mixed ? "These records can't share a line: one of these people is billed separately." : ticked.size ? `${ticked.size} ticked` : "No records ticked"}
            </span>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-sm" data-testid="finalize-records">
              <thead>
                <tr className="text-left text-slate-500">
                  <th className="pr-3"><span className="sr-only">Tick</span></th><th className="pr-3">Date</th><th className="pr-3">Initials</th><th className="pr-3">Description</th>
                  <th className="pr-3 text-right">Worked</th><th className="pr-3 text-right">Factor</th><th className="pr-3 text-right">Billed</th>
                  <th>Invoice line</th>
                </tr>
              </thead>
              <tbody>
                {records.map((r, i) => {
                  const who = (r.personid !== null && initials[r.personid]) || "unknown person";
                  const k = lineKey(r.key);
                  return (
                    <tr key={r.key}>
                      <td className="pr-3">
                        <input type="checkbox" checked={ticked.has(r.key)} onChange={(e) => tick(r.key, e.target.checked)}
                          onKeyDown={(e) => { if (e.key === "Enter") e.preventDefault(); }} // Enter would finalize the bill
                          aria-label={`Tick record ${i + 1}: ${who} ${r.date}`} />
                      </td>
                      <td className="pr-3">{r.date}</td>
                      <td className="pr-3">{who}</td>
                      <td className="pr-3">{r.description}</td>
                      <td className="pr-3 text-right tabular-nums">{hoursText(r.worked)}</td>
                      <td className="pr-3 text-right tabular-nums">{r.factor === null ? "" : `${hoursText(r.factor)}${r.group === null ? "" : " (rate)"}`}</td>
                      <td className="pr-3 text-right tabular-nums">{hoursText(r.billed)}</td>
                      <td>
                        <input name={k} value={v[k] ?? ""} onChange={(e) => set(k, e.target.value)} inputMode="numeric"
                          aria-label={`Invoice line for record ${i + 1}: ${who} ${r.date}`} className={`${input} w-16`} />
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </fieldset>
      )}
      {base.billType === "timesheet" && (
        <fieldset className="grid gap-3 rounded border border-slate-200 p-3 sm:grid-cols-2">
          <legend className="px-1 text-sm font-semibold">Hourly rates</legend>
          {superseded && unsaved.length > 0 && (
            <p role="alert" data-testid="finalize-rate-warning" className="rounded border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900 sm:col-span-2">
              {`Bill #${superseded.billid} grouped people differently, so its rate may not fit ${unsaved.map((p) => (p === null ? "the shared line" : initials[p] ?? `person ${p}`)).join(", ")}. Check the rate below before finalizing.`}
            </p>
          )}
          {timesheetTotals(base.input).map((l) => box(
            rateKey(l.personid),
            l.personid === null ? "Standard rate (shared line)" : `Rate for ${initials[l.personid] ?? `person ${l.personid}`}`,
            `default $${centsText(l.rate!)}`,
            { inputMode: "decimal" },
          ))}
        </fieldset>
      )}
      {base.model.groups.map((g, i) => {
        const n = Number(v[`g.${i}.n`] ?? g.items.length);
        return (
          <fieldset key={i} className="space-y-2 rounded border border-slate-200 p-3">
            <legend className="px-1 text-sm font-semibold">Estimate {i + 1}</legend>
            <input type="hidden" name={`g.${i}.n`} value={String(n)} />
            {Array.from({ length: n }, (_, j) => (
              <div key={j} className="grid gap-2 sm:grid-cols-[1fr_8rem]">
                {box(`g.${i}.${j}.desc`, `Estimate ${i + 1} line ${j + 1} description`)}
                {box(`g.${i}.${j}.hours`, `Estimate ${i + 1} line ${j + 1} hours`, undefined, { inputMode: "decimal" })}
              </div>
            ))}
            <div className="flex flex-wrap items-end gap-3">
              {box(`g.${i}.rate`, `Estimate ${i + 1} rate`,
                `default $${centsText(g.rate)}${base.billType === "trial" && i === 1 ? " — follows Estimate 1's rate; type one if blank" : ""}`,
                { inputMode: "decimal" })}
              {n < MAX_ITEMS && (
                <button type="button" onClick={() => set(`g.${i}.n`, String(n + 1))} className="rounded border border-slate-300 px-2 py-1 text-sm">
                  Add line
                </button>
              )}
            </div>
          </fieldset>
        );
      })}
      {base.model.flats.length > 0 && (
        <fieldset className="space-y-2 rounded border border-slate-200 p-3">
          <legend className="px-1 text-sm font-semibold">Flat amounts</legend>
          {base.model.flats.map((f, k) => (
            <div key={k} className="grid gap-2 sm:grid-cols-[1fr_8rem]">
              {box(`f.${k}.desc`, `${f.kind === "expense" ? "Expense" : "Charge"} ${k + 1} description`)}
              {box(`f.${k}.amount`, `${f.kind === "expense" ? "Expense" : "Charge"} ${k + 1} amount`, undefined, { inputMode: "decimal" })}
            </div>
          ))}
        </fieldset>
      )}
      {problem && <p role="alert" className="text-sm text-red-700">{problem}</p>}
      {lines && <LinesTable lines={lines} testid="finalize-preview" />}
      {superseded && <p data-testid="finalize-superseded" className="text-sm">{`Bill #${superseded.billid}, which this replaces, had a balance of $${fmtCents(superseded.balance)}.`}</p>}
      <SaSubmit label="Finalize bill" disabled={!!problem} />
    </form>
  );
}
