/** MySQL error numbers the data layer turns into user-facing errors. */
export function isDuplicate(error: unknown): boolean {
  return (error as { errno?: number })?.errno === 1062;
}

export function isCheckViolation(error: unknown, constraint?: string): boolean {
  const failure = error as { errno?: number; message?: string };
  return failure?.errno === 3819 && (!constraint || Boolean(failure.message?.includes(constraint)));
}

/** One page of a list; pages are 1-based. */
export interface Page<T> {
  items: T[];
  total: number;
  page: number;
  pageSize: number;
}

export const PAGE_SIZE = 25;

export function pageNumber(value: unknown): number {
  const page = Number(value ?? 1);
  return Number.isInteger(page) && page >= 1 && page <= 100_000 ? page : 1;
}
