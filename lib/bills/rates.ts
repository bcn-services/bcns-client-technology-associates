/**
 * Default bill rates, from the rate card admins edit at /bills/rates (table billing_rates, lib/bills/rate-card.ts).
 * Money is integer cents; billing factors are integer thousandths (numeric(8,3)). Pure: no DB, no clock.
 */

/** One rate period: applies from `from` until the next row's `from`. Cents. */
export type RateRow = { from: string; standard: number; testimony: number };
/** Sorted by `from`, oldest first; never empty (loadRateCard throws on an empty table). */
export type RateCard = readonly RateRow[];

/** The row in force on a date; a date before the first row uses the first row. */
export function rateOn(card: RateCard, date: string): RateRow {
  const row = card.filter((r) => r.from <= date.slice(0, 10)).at(-1) ?? card[0];
  if (!row) throw new Error("the rate card is empty");
  return row;
}

/** The testimony rate paired with a standard rate on the card (the newest pair), or null when the card has none. */
export const testimonyFor = (card: RateCard, standardCents: number): number | null =>
  card.filter((r) => r.standard === standardCents).at(-1)?.testimony ?? null;

/**
 * VBA `DateAdd("yyyy", n, d)` on a yyyy-mm-dd string: same month and day n years on; Feb 29 in a
 * non-leap target year becomes Feb 28.
 */
export function addYears(date: string, n: number): string {
  const [y, m, d] = date.slice(0, 10).split("-").map(Number) as [number, number, number];
  const ty = y + n;
  const leap = (ty % 4 === 0 && ty % 100 !== 0) || ty % 400 === 0;
  const day = m === 2 && d === 29 && !leap ? 28 : d;
  return `${String(ty).padStart(4, "0")}-${String(m).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

/** Legacy `BillDate > DateAdd("yyyy", 2, StartDate)`: compares the BILL date, never today. Exactly 2 years is not late. */
export const isLate = (billDate: string, caseStartDate: string): boolean =>
  billDate.slice(0, 10) > addYears(caseStartDate, 2);

/** The rate of the case's start date; once the case is over 2 years old on the bill date, the rate of the bill date. */
export function defaultRates(billDate: string, caseStartDate: string, card: RateCard): { standard: number; testimony: number } {
  const { standard, testimony } = rateOn(card, isLate(billDate, caseStartDate) ? billDate : caseStartDate);
  return { standard, testimony };
}

/** floor(a / b) for safe integers, exact (no float division). b > 0. */
export const floorDiv = (a: number, b: number): number => (a - (((a % b) + b) % b)) / b;

export function safeProduct(a: number, b: number): number {
  if (!Number.isSafeInteger(a) || !Number.isSafeInteger(b)) throw new RangeError(`not integers: ${a}, ${b}`);
  const p = a * b;
  if (!Number.isSafeInteger(p)) throw new RangeError(`money overflow: ${a} × ${b}`);
  return p;
}

/**
 * A person's default rate = standard × billingfactor, rounded half-up to whole cents BEFORE any line
 * math, so a stored numeric(10,2) rate × hours always reproduces the screen total. 43500 × 0.333 → 14486.
 */
export function personRate(standardCents: number, factorThousandths: number): number {
  if (factorThousandths < 0) throw new RangeError(`negative billing factor: ${factorThousandths}`);
  return floorDiv(safeProduct(standardCents, factorThousandths) + 500, 1000);
}
