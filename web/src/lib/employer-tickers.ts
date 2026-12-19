import { cache } from "react";
import { supabase } from "./supabase";
import { employerPath, type EmployerRef } from "./employer-path";

/**
 * Stock tickers for employers. Server only.
 * - Own ticker: the employer's FEIN matches the EIN of an SEC-listed company
 *   (docs/employer-tickers-method.md, table employer_tickers).
 * - Parent: the employer is listed in a public company's 10-K Exhibit 21
 *   (docs/employer-parents-method.md, table employer_parents).
 */
export type EmployerParent = {
  employer_id: number;
  parent_ticker: string;
  parent_name: string;
  /** same_company: the employer's FEIN is the parent's EIN (the public company under another name). */
  relation: "subsidiary" | "same_company";
  filed: string;
  source_url: string;
};

export type TickerMap = {
  byId: Map<number, string>;
  byTicker: Map<string, number>;
  parentById: Map<number, EmployerParent>;
  /** Subsidiary employer ids per parent ticker. */
  byParentTicker: Map<string, number[]>;
};

const PAGE_SIZE = 1000;

/**
 * Every row of a small table, paged. Failed reads must not cache a partial map.
 * Page sizes and the final total are checked against the first page's exact count.
 * A reload that finishes between two pages with the same total is not detected.
 */
async function fetchAllRows<T>(table: string, columns: string): Promise<T[]> {
  const first = await supabase
    .from(table)
    .select(columns, { count: "exact" })
    .order("employer_id")
    .range(0, PAGE_SIZE - 1).throwOnError();
  if (first.count == null) throw new Error(`${table}: missing row count`);
  const total = first.count;
  const rows = [...((first.data ?? []) as T[])];
  if (rows.length < Math.min(PAGE_SIZE, total)) throw new Error(`${table}: row count changed during pagination`);
  for (let from = PAGE_SIZE; from < total; from += PAGE_SIZE) {
    const { data } = await supabase
      .from(table)
      .select(columns)
      .order("employer_id")
      .range(from, from + PAGE_SIZE - 1).throwOnError();
    const expected = Math.min(PAGE_SIZE, total - from);
    const page = (data ?? []) as T[];
    if (page.length < expected) throw new Error(`${table}: row count changed during pagination`);
    rows.push(...page);
  }
  if (rows.length !== total) throw new Error(`${table}: row count changed during pagination`);
  return rows;
}

/** SEC company names carry state tags ("APPLIED MATERIALS INC /DE", "QUALCOMM INC/DE"). Drop them for display. */
const SEC_STATE_TAG = /\s*\/[A-Z]{2,3}\/?\s*$/;

function displaySecName(name: string): string {
  return name.replace(SEC_STATE_TAG, "");
}

function groupByParentTicker(parents: EmployerParent[]): Map<string, number[]> {
  const groups = new Map<string, number[]>();
  for (const p of parents) {
    const ids = groups.get(p.parent_ticker) ?? [];
    ids.push(Number(p.employer_id));
    groups.set(p.parent_ticker, ids);
  }
  return groups;
}

async function buildTickerMap(): Promise<TickerMap> {
  const [tickers, parents] = await Promise.all([
    fetchAllRows<{ employer_id: number; ticker: string }>("employer_tickers", "employer_id, ticker"),
    fetchAllRows<EmployerParent>("employer_parents", "employer_id, parent_ticker, parent_name, relation, filed, source_url"),
  ]);
  return {
    byId: new Map(tickers.map((r) => [Number(r.employer_id), r.ticker])),
    byTicker: new Map(tickers.map((r) => [r.ticker.toUpperCase(), Number(r.employer_id)])),
    parentById: new Map(parents.map((p) => [Number(p.employer_id), { ...p, parent_name: displaySecName(p.parent_name) }])),
    byParentTicker: groupByParentTicker(parents),
  };
}

/** Request deduplication; the shared Supabase fetch cache owns the one-hour lifetime. */
export const getTickerMap = cache(buildTickerMap);

/** Canonical path builder that knows tickers. Use it in server components that link to employers. */
export async function getEmployerLinker(): Promise<(ref: EmployerRef) => string> {
  const { byId } = await getTickerMap();
  return (ref) => employerPath({ ...ref, ticker: ref.ticker ?? byId.get(ref.id) ?? null });
}
