import { requireSession } from "@/lib/auth/session";
import { createServerClient } from "@/lib/db/client";
import type { Db } from "@/lib/time/entries";
import { listPeople, personErrorMessage, type Person } from "@/lib/bills/people";
import { SaSubmit } from "@/app/cases/[id]/sa-submit";
import { savePersonAction } from "./actions";

export const dynamic = "force-dynamic";

type Params = Record<string, string | string[] | undefined>;
const first = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? "";
const input = "rounded border border-slate-300 px-2 py-1";

/** One person's row, or (without `person`) the add form. */
function PersonForm({ person }: { person?: Person }) {
  const id = person ? `p${person.personid}` : "new";
  return (
    <form action={savePersonAction} data-testid={person ? "person-row" : "person-add"} className="flex flex-wrap items-end gap-3 text-sm">
      {person && (
        <>
          <input type="hidden" name="personid" value={person.personid} />
          <input type="hidden" name="initials__orig" value={person.initials} />
          <input type="hidden" name="billingfactor__orig" value={person.billingfactor} />
          <input type="hidden" name="billseparately__orig" value={String(person.billseparately)} />
        </>
      )}
      <label htmlFor={`${id}-initials`} className="grid gap-1">Initials
        <input id={`${id}-initials`} name="initials" required maxLength={10} defaultValue={person?.initials ?? ""} className={`${input} w-24`} />
      </label>
      <label htmlFor={`${id}-factor`} className="grid gap-1">Billing factor
        <input id={`${id}-factor`} name="billingfactor" required inputMode="decimal" className={`${input} w-28`}
          defaultValue={person ? Number(person.billingfactor).toFixed(3) : "1.000"} />
      </label>
      <label className="flex items-center gap-2 py-1">
        <input name="billseparately" type="checkbox" defaultChecked={person?.billseparately === true} /> Bill separately
      </label>
      <SaSubmit label={person ? "Save" : "Add person"} />
    </form>
  );
}

/** Billing names admin. Staff see a notice and no controls. */
export default async function BillingPeoplePage({ searchParams }: { searchParams: Params }) {
  const session = await requireSession();
  if (session.role !== "admin") {
    return (
      <main className="mx-auto max-w-4xl space-y-4 px-4 py-6">
        <h1 className="text-xl font-semibold">Billing names</h1>
        <p className="text-sm text-slate-600">Only admins can change billing names.</p>
      </main>
    );
  }
  const people = await listPeople(createServerClient() as unknown as Db);
  const error = first(searchParams.error);
  return (
    <main className="mx-auto max-w-4xl space-y-4 px-4 py-6">
      <h1 className="text-xl font-semibold">Billing names</h1>
      <p className="text-sm text-slate-600">
        The billing factor scales a person&apos;s time against the standard rate: at 0.500, 3.00 hours worked print as 1.50 hours at
        the full rate (or, with Bill separately ticked, as 3.00 hours at half the rate).
      </p>
      <p className="text-sm text-slate-600">Changes apply only to bills not yet finalized.</p>
      {error && <p role="alert" className="text-sm text-red-700">{personErrorMessage(error)}</p>}
      {first(searchParams.saved) === "1" && <p role="status" className="text-sm text-green-700">Saved</p>}
      {/* Keyed per render: a same-URL redirect must remount the forms with the stored values. */}
      <div key={Date.now()} className="space-y-3">
        {people.map((p) => <PersonForm key={p.personid} person={p} />)}
        <h2 className="pt-2 text-lg font-semibold">Add a person</h2>
        <PersonForm />
      </div>
    </main>
  );
}
