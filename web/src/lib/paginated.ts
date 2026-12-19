/** Shared pagination guard for full-table reads, so a reload cannot cache partial rows. */

export type Page<T> = { rows: T[]; count: number | null };

/**
 * Read every row in pages of `pageSize`. The first page asks for an exact count; every
 * later page must return exactly the expected number of rows, and the total must match.
 * A reload that shrinks or grows the table between pages therefore throws instead of
 * returning a partial result. A same-size reload that completes between two page
 * requests can still mix versions; this guard does not provide snapshot isolation.
 */
export async function readAllPages<T>(
  label: string,
  pageSize: number,
  fetchPage: (from: number, to: number, withCount: boolean) => Promise<Page<T>>,
): Promise<T[]> {
  const first = await fetchPage(0, pageSize - 1, true);
  if (first.count == null) throw new Error(`${label}: missing row count`);
  const total = first.count;
  if (first.rows.length !== Math.min(pageSize, total)) {
    throw new Error(`${label}: row count changed during pagination`);
  }
  const rows = [...first.rows];
  for (let from = pageSize; from < total; from += pageSize) {
    const page = await fetchPage(from, from + pageSize - 1, false);
    if (page.rows.length !== Math.min(pageSize, total - from)) {
      throw new Error(`${label}: row count changed during pagination`);
    }
    rows.push(...page.rows);
  }
  if (rows.length !== total) throw new Error(`${label}: row count changed during pagination`);
  return rows;
}
