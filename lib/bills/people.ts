/** /bills/people: each tblbillingnames person's initials, billing factor and "Bill separately". */
import type { Session } from "@/lib/auth/session";
import type { Db } from "@/lib/time/entries";

export type Person = { personid: number; initials: string; billingfactor: number | string; billseparately: boolean };
export type PersonInput = { personid: number | null; initials: string; billingfactor: string; billseparately: boolean };

export class PersonError extends Error {
  constructor(readonly code: "initials" | "factor" | "notfound") {
    super(code);
    this.name = "PersonError";
  }
}

const MESSAGES: Record<string, string> = {
  initials: "Initials are required, up to 10 characters.",
  factor: "The billing factor must be from 0.001 to 9.999, with up to 3 decimals.",
  notfound: "That person no longer exists.",
  forbidden: "Only admins can change billing names.",
  failed: "The change could not be saved.",
};
export const personErrorMessage = (code: string): string => MESSAGES[code] ?? MESSAGES.failed!;

export async function listPeople(db: Db): Promise<Person[]> {
  // ponytail: unpaged — a firm's billing names are a handful
  const { data, error } = await db.from("tblbillingnames").select("personid, initials, billingfactor, billseparately")
    .order("personid", { ascending: true });
  if (error) throw new Error(`tblbillingnames read: ${error.message}`);
  return (data ?? []) as Person[];
}

/** No `personid` field → a new person. The factor stays text so numeric(8,3) gets exactly what was typed. */
export function parsePerson(formData: FormData): PersonInput {
  const get = (k: string) => (typeof formData.get(k) === "string" ? String(formData.get(k)).trim() : "");
  const id = get("personid");
  if (id && !/^\d{1,5}$/.test(id)) throw new PersonError("notfound");
  const initials = get("initials");
  if (!initials || initials.length > 10) throw new PersonError("initials");
  const billingfactor = get("billingfactor");
  if (!/^(\d(\.\d{0,3})?|\.\d{1,3})$/.test(billingfactor) || Number(billingfactor) <= 0) throw new PersonError("factor");
  return { personid: id ? Number(id) : null, initials, billingfactor, billseparately: get("billseparately") === "on" };
}

type PersonRow = Partial<Omit<PersonInput, "personid">>;

/** Columns that differ from what the form was rendered with (`<col>__orig`), so a stale form never reverts another admin's edit. */
export function changedOnly({ personid: _id, ...row }: PersonInput, formData: FormData): PersonRow {
  return Object.fromEntries(Object.entries(row).filter(([k, v]) => {
    const orig = formData.get(`${k}__orig`);
    return k === "billingfactor" && orig ? Number(orig) !== Number(v) : orig !== String(v);
  }));
}

/** A new person's id comes from the column's identity. */
export async function savePerson(db: Db, { personid, ...full }: PersonInput, changed: PersonRow = full): Promise<void> {
  const row = personid === null ? full : changed;
  if (!Object.keys(row).length) return;
  const t = db.from("tblbillingnames");
  const { data, error } = personid === null
    ? await t.insert(row).select("personid")
    : await t.update(row).eq("personid", personid).select("personid");
  if (error) throw new Error(`tblbillingnames save: ${error.message}`);
  if (!data?.length) throw new PersonError("notfound");
}

/** Body of the server action. Admin check first (staff → forbidden, no DB call); redirects stay outside try. */
export async function runSavePerson(formData: FormData, deps: {
  session: () => Promise<Session>;
  db: () => Db;
  revalidatePath: (p: string) => void;
  redirect: (url: string) => never;
}): Promise<void> {
  let code: string | null = null;
  try {
    await deps.session();
  } catch (e) {
    if (e instanceof Error && e.name === "ForbiddenError") code = "forbidden";
    else throw e;
  }
  if (!code) {
    try {
      const p = parsePerson(formData);
      await savePerson(deps.db(), p, changedOnly(p, formData));
    } catch (e) {
      if (e instanceof PersonError) code = e.code;
      else {
        console.error("savePerson:", e);
        code = "failed";
      }
    }
  }
  deps.revalidatePath("/bills/people");
  deps.redirect(code ? `/bills/people?error=${code}` : "/bills/people?saved=1");
}
