/**
 * Chart colours. Series follow the validated categorical order (slot 1 blue, slot 2 orange);
 * status colours are kept apart from series colours and always come with a text label.
 */
export const SERIES = { borrows: "#257de0", returns: "#f47230" } as const;
export const STATUS = { good: "#059669", warning: "#d97706", neutral: "#94a3b8" } as const;
export const AXIS = { grid: "#eef2f7", tick: "#64748b", cursor: "#cbd5e1" } as const;

/** "2026-12-14" → "14/12". */
export function shortDate(date: string): string {
  const [, month, day] = date.split("-");
  return `${day}/${month}`;
}

/** "2026-12-14" → "14/12/2026". */
export function longDate(date: string): string {
  const [year, month, day] = date.split("-");
  return `${day}/${month}/${year}`;
}
