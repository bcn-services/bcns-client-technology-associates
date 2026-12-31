/** /bills/rates: the saved rate periods (table billing_rates). A row applies from its date until the next row's date. */
import type { Session } from "@/lib/auth/session";
import type { Db } from "@/lib/time/entries";
import { toCents } from "@/lib/expenses/list";
import { addDays, isDate } from "@/lib/time/week";
import { centsText, parseCents } from "./finalize-model";
import type { RateCard } from "./rates";

export class RateError extends Error {
  constructor(readonly code: "date" | "rate" | "duplicate" | "last" | "stale") {
    super(code);
    this.name = "RateError";
  }
}

const MESSAGES: Record<string, string> = {
  date: "Enter a real start date, like 01/01/2027.",
  rate: "Each rate must be a dollar amount above zero, like 435.00.",
  duplicate: "There is already a rate starting on that date. Change that one instead.",
  last: "The last rate can't be deleted. Bills need at least one.",
  stale: "That rate was changed or deleted meanwhile. Check the list and try again.",
  forbidden: "Only admins can change rates.",
  failed: "The change could not be saved.",
};
export const rateErrorMessage = (code: string): string => MESSAGES[code] ?? MESSAGES.failed!;

/** Oldest first. */
export async function listRates(db: Db): Promise<RateCard> {
  // ponytail: unpaged — about one row a year
  const { data, error } = await db.from("billing_rates").select("effectivefrom, standard, testimony").order("effectivefrom", { ascending: true });
  if (error) throw new Error(`billing_rates read: ${error.message}`);
  return ((data ?? []) as { effectivefrom: string; standard: number | string; testimony: number | string }[])
    .map((r) => ({ from: r.effectivefrom, standard: toCents(r.standard), testimony: toCents(r.testimony) }));
}

/** The card to price from. Throws when the table is empty: a bill is never priced from a guessed rate. */
export async function loadRateCard(db: Db): Promise<RateCard> {
  const card = await listRates(db);
  if (!card.length) throw new Error("billing_rates is empty: add a rate at /bills/rates");
  return card;
}

const longDate = (d: string) =>
  new Intl.DateTimeFormat("en-US", { timeZone: "UTC", month: "short", day: "numeric", year: "numeric" }).format(new Date(`${d}T00:00:00Z`));
/** "Jan 1, 2025 to Dec 31, 2025"; the newest row reads "Jan 1, 2026 onward". */
export const periodText = (card: RateCard, i: number): string => {
  const next = card[i + 1];
  return `${longDate(card[i]!.from)} ${next ? `to ${longDate(addDays(next.from, -1))}` : "onward"}`;
};

type RateFields = { effectivefrom: string; standard: string; testimony: string };
const MAX_CENTS = 9_999_999_999; // numeric(10,2)

export function parseRate(get: (k: string) => string): RateFields {
  const effectivefrom = get("effectivefrom").trim();
  if (!isDate(effectivefrom) || !/^(19|20)/.test(effectivefrom)) throw new RateError("date");
  const money = (k: string) => {
    const c = parseCents(get(k));
    if (c === null || c <= 0 || c > MAX_CENTS) throw new RateError("rate");
    return centsText(c);
  };
  return { effectivefrom, standard: money("standard"), testimony: money("testimony") };
}

/**
 * Add (no `effectivefrom__orig`), change, or delete one period. A change or delete matches the row exactly as the form
 * showed it (the `__orig` fields), so a stale form never overwrites another admin's edit.
 */
export async function saveRate(db: Db, formData: FormData): Promise<void> {
  const get = (k: string) => (typeof formData.get(k) === "string" ? String(formData.get(k)) : "");
  const t = () => db.from("billing_rates");
  const asShown = (q: any) => (["effectivefrom", "standard", "testimony"] as const).reduce((b, k) => b.eq(k, get(`${k}__orig`)), q).select("effectivefrom");
  let res;
  if (get("intent") === "delete") {
    // ponytail: read then delete — two admins deleting the last two rows at once could empty the card; pricing then refuses.
    if ((await listRates(db)).length < 2) throw new RateError("last");
    res = await asShown(t().delete());
  } else {
    const row = parseRate(get);
    res = get("effectivefrom__orig") ? await asShown(t().update(row)) : await t().insert(row).select("effectivefrom");
  }
  if (res.error?.code === "23505") throw new RateError("duplicate");
  if (res.error) throw new Error(`billing_rates save: ${res.error.message}`);
  if (!res.data?.length) throw new RateError("stale");
}

/** Body of the server action. Admin check first (staff → forbidden, no DB call); redirects stay outside try. */
export async function runSaveRate(formData: FormData, deps: {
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
      await saveRate(deps.db(), formData);
    } catch (e) {
      if (e instanceof RateError) code = e.code;
      else {
        console.error("saveRate:", e);
        code = "failed";
      }
    }
  }
  deps.revalidatePath("/bills/rates");
  deps.redirect(code ? `/bills/rates?error=${code}` : "/bills/rates?saved=1");
}
