import { SaSubmit } from "@/app/cases/[id]/sa-submit";
import { POINT_MEN, type WorkStatusRow } from "@/lib/cases/presets";
import { field, origValue, textOptions, type Row } from "@/lib/cases/record";
import { CaseLink } from "../ui";
import { isOverdue } from "./table";

const input = "w-full rounded border border-slate-300 px-2 py-1";
const COLS = ["casestatduedate", "casestatduedatedescription", "casestatpriority", "casestatpointman", "casestatdescription", "casestatwaitingfor"] as const;
const HEAD = ["Case #", "Title", "Due date", "Due", "Priority", "Point man", "Status", "Waiting for", ""];

/** The editable sheet: one form per case (inputs join it by `form=`), saved on its own. */
export function WorkStatusSheet({ rows, priorities, waitingFor, today, action }: {
  rows: WorkStatusRow[];
  priorities: string[];
  waitingFor: string[];
  today: string;
  action: (caseid: number) => (formData: FormData) => void | Promise<void>;
}) {
  if (!rows.length) return <p className="text-sm text-slate-600">No cases match.</p>;
  const lists: Record<string, string[]> = { casestatpriority: priorities, casestatpointman: [...POINT_MEN], casestatwaitingfor: waitingFor };
  return (
    <div className="overflow-x-auto">
      <table data-testid="work-status" className="w-full text-left text-sm">
        <thead className="border-b border-slate-200 text-slate-600">
          <tr>{HEAD.map((h) => <th key={h} className="py-2 pr-2">{h}</th>)}</tr>
        </thead>
        <tbody>
          {rows.map((r) => {
            const form = `ws-${r.caseid}`;
            const overdue = isOverdue(r, today);
            const cell = (col: (typeof COLS)[number]) => {
              const value = origValue(field(col), r as unknown as Row);
              const common = { form, name: col, defaultValue: value, "aria-label": `${field(col).label}, case ${r.caseid}` };
              if (col === "casestatdescription") return <textarea {...common} rows={3} className={`${input} min-w-[16rem]`} />;
              if (col === "casestatduedate") return <input {...common} type="date" className={input} />;
              if (col === "casestatduedatedescription") return <input {...common} list="event-desc" className={`${input} min-w-[8rem]`} />;
              return (
                <select {...common} className={`${input} min-w-[5rem]`}>
                  <option value="" />
                  {textOptions(lists[col] ?? [], value).map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
                </select>
              );
            };
            return (
              // Keyed on the stored values: only the row that changed remounts, so other rows keep unsaved edits.
              <tr key={JSON.stringify(r)} id={`case-${r.caseid}`} className={`border-b border-slate-100 align-top ${overdue ? "bg-red-50" : ""}`}>
                <td className="py-1 pr-2"><CaseLink id={r.caseid} /></td>
                <td className="py-1 pr-2">{r.casetitle}</td>
                {COLS.map((col) => (
                  <td key={col} className="py-1 pr-2">
                    {cell(col)}
                    {col === "casestatduedate" && overdue && <span className="block font-medium text-red-700">Overdue</span>}
                  </td>
                ))}
                <td className="py-1">
                  <form id={form} action={action(r.caseid)}>
                    {COLS.map((col) => <input key={col} type="hidden" name={`${col}__orig`} defaultValue={origValue(field(col), r as unknown as Row)} />)}
                    <SaSubmit label="Save" />
                  </form>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
