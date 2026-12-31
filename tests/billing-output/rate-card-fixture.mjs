// The rate card migration 0019 seeds, as the app loads it (cents) and as the table stores it (dollars).
export const CARD = [
  { from: "2000-01-01", standard: 35_000, testimony: 40_000 },
  { from: "2022-01-01", standard: 37_500, testimony: 42_500 },
  { from: "2023-01-01", standard: 40_000, testimony: 45_000 },
  { from: "2024-01-01", standard: 41_500, testimony: 47_000 },
  { from: "2025-01-01", standard: 43_500, testimony: 49_000 },
  { from: "2026-01-01", standard: 47_500, testimony: 53_500 },
];
export const RATE_ROWS = CARD.map((r) => ({ effectivefrom: r.from, standard: r.standard / 100, testimony: r.testimony / 100 }));
