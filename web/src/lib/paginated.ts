/**
 * Read a whole table through range pages while a live reload may be running.
 * The first page asks for an exact count; every page must have the length that count
 * implies, so a short page or a shrinking reload throws instead of caching partial data.
 */
export type PageResult<T> = {
  data: T[] | null;
  count: number | null;
  error: { message: string } | null;
};

export type PageReader<T> = (
  from: number,
  to: number,
  withCount: boolean,
) => PromiseLike<PageResult<T>>;

function pageError<T>(label: string, page: PageResult<T>) {
  if (page.error) throw new Error(`${label}: ${page.error.message}`);
}

function checkedRows<T>(label: string, data: T[] | null, expected: number): T[] {
  const rows = data ?? [];
  if (rows.length !== expected) throw new Error(`${label}: row count changed during pagination`);
  return rows;
}

function pageLength(total: number, from: number, pageSize: number) {
  return Math.min(pageSize, total - from);
}

export async function readAllPages<T>(
  label: string,
  pageSize: number,
  readPage: PageReader<T>,
  keyOf?: (row: T) => string | number,
): Promise<T[]> {
  const first = await readPage(0, pageSize - 1, true);
  pageError(label, first);
  if (first.count == null) throw new Error(`${label}: missing row count`);
  const total = first.count;
  const seen = new Set<string | number>();
  const rows = checkedRows(label, first.data, pageLength(total, 0, pageSize));
  if (keyOf) addKeys(label, rows, seen, keyOf);
  for (let from = pageSize; from < total; from += pageSize) {
    const page = await readPage(from, from + pageSize - 1, false);
    pageError(label, page);
    const next = checkedRows(label, page.data, pageLength(total, from, pageSize));
    if (keyOf) addKeys(label, next, seen, keyOf);
    rows.push(...next);
  }
  if (rows.length !== total) throw new Error(`${label}: row count changed during pagination`);
  return rows;
}

function addKeys<T>(label: string, rows: T[], seen: Set<string | number>, keyOf: (row: T) => string | number) {
  for (const row of rows) {
    const key = keyOf(row);
    if (seen.has(key)) throw new Error(`${label}: duplicate row during pagination`);
    seen.add(key);
  }
}
