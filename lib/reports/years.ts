/** The calendar years that hold any income or expense, for the yearly reports' Year drop-down. */
import type { Db } from "@/lib/time/entries";

const SOURCES = [["tblexpenses", "expdate"], ["tblfundsrcvd", "fndsdate"]] as const;

/** Newest first, always including `today`'s year. */
export async function reportYears(db: Db, today: string): Promise<number[]> {
  const years = new Set([Number(today.slice(0, 4))]);
  await Promise.all(SOURCES.map(async ([table, col]) => {
    // Skip-scan: newest row, then newest row before that year. One tiny read per year that has data, so no
    // 1000-row cap and no gap years. ponytail: sequential; add a distinct-year SQL function if it gets slow.
    for (let before = "9999-12-31"; ; ) {
      const { data, error } = await db.from(table).select(col).lt(col, before).order(col, { ascending: false }).limit(1);
      if (error) throw new Error(`${table} years: ${error.message}`);
      const date = (data as Record<string, string>[] | null)?.[0]?.[col];
      if (!date) return;
      const y = date.slice(0, 4);
      years.add(Number(y));
      const next = `${y}-01-01`;
      if (next >= before) return;
      before = next;
    }
  }));
  return [...years].sort((a, b) => b - a);
}
