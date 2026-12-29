import { normalizePointMan, param, type WorkStatusRow, type WorkStatusSort } from "@/lib/cases/presets";
import { CaseLink, Table } from "../ui";

export function readParams(sp: Record<string, string | string[] | undefined>): { pm: string; sort: WorkStatusSort; q: string } {
  return { pm: normalizePointMan(param(sp.pm)), sort: param(sp.sort) === "priority" ? "priority" : "due", q: param(sp.q).trim() };
}

/** Past its due date (both YYYY-MM-DD, firm-local today). */
export const isOverdue = (r: WorkStatusRow, today: string) => !!r.casestatduedate && r.casestatduedate.slice(0, 10) < today;

export function WorkStatusTable({ rows, today }: { rows: WorkStatusRow[]; today: string }) {
  if (!rows.length) return <p className="text-sm text-slate-600">No cases match.</p>;
  return (
    <Table testId="work-status" head={["Case #", "Title", "Due date", "Due", "Priority", "Point man", "Status", "Waiting for"]}
      rows={rows.map((r) => ({ key: r.caseid, cells: [<CaseLink key="id" id={r.caseid} />, r.casetitle,
        isOverdue(r, today) ? <span key="due" className="font-medium text-red-700">{r.casestatduedate} Overdue</span> : r.casestatduedate,
        r.casestatduedatedescription, r.casestatpriority, r.casestatpointman, r.casestatdescription, r.casestatwaitingfor] }))} />
  );
}
