/** Pure state helpers for the site search box (web/src/components/site-search.tsx). */

export type EmployerHit = {
  id: number;
  href: string;
  ticker: string | null;
  parent_ticker: string | null;
  parent_name: string | null;
  parent_is_self: boolean;
  name: string;
  city: string | null;
  state: string | null;
  filings: number;
};

export type OccupationHit = {
  soc_code: string;
  soc_title: string | null;
  filings: number;
  median_wage_annual: number | null;
};

export type Item =
  | { kind: "employer"; href: string; hit: EmployerHit }
  | { kind: "occupation"; href: string; hit: OccupationHit };

export type SearchResponse = { employers: EmployerHit[]; occupations: OccupationHit[] };

export type Counts = { employers: number; occupations: number };

export const EMPTY_COUNTS: Counts = { employers: 0, occupations: 0 };

const ARROW_STEP: Record<string, number> = { ArrowDown: 1, ArrowUp: -1 };

export function toItems(data: SearchResponse): Item[] {
  return [
    ...data.employers.map(
      (hit): Item => ({ kind: "employer", href: hit.href, hit }),
    ),
    ...data.occupations.map(
      (hit): Item => ({
        kind: "occupation",
        href: `/jobs?q=${encodeURIComponent(hit.soc_title ?? hit.soc_code)}`,
        hit,
      }),
    ),
  ];
}

export function viewAllHref(query: string): string | null {
  const term = query.trim();
  return term ? `/employers?q=${encodeURIComponent(term)}` : null;
}

export function itemKey(item: Item): string {
  return item.kind === "employer" ? `e-${item.hit.id}` : `o-${item.hit.soc_code}`;
}

/** Next highlighted row for an arrow key, clamped so "view all" stays reachable. */
export function nextActive(active: number, key: string, count: number): number | null {
  const step = ARROW_STEP[key];
  if (step === undefined) return null;
  return Math.min(Math.max(active + step, 0), count);
}

/** Href for Enter: the highlighted row, or the "view all" fallback once the query settles. */
export function resultHref(active: number, items: Item[], searching: boolean, query: string): string | null {
  if (active < items.length) return items[active].href;
  return searching ? null : viewAllHref(query);
}

export type SearchResponseAction = { commit: boolean; open: boolean };

/**
 * What to do with a response for the current query. An aborted request is dropped; a
 * dismissed request still stores its results, but does not reopen the dropdown.
 */
export function searchResponseAction(aborted: boolean, dismissed: boolean): SearchResponseAction {
  if (aborted) return { commit: false, open: false };
  return { commit: true, open: !dismissed };
}

export type SearchViewInput = {
  term: string;
  itemsQuery: string;
  errorQuery: string;
  items: Item[];
  counts: Counts;
};

/**
 * What the dropdown may show for the current term. Results belong to the query that
 * produced them, so a late response cannot render old hits under a new term.
 */
export function searchView({ term, itemsQuery, errorQuery, items, counts }: SearchViewInput) {
  const current = itemsQuery === term;
  const failed = term.length >= 2 && errorQuery === term;
  return {
    items: current ? items : [],
    employerCount: current ? counts.employers : 0,
    failed,
    searching: term.length >= 2 && !current && !failed,
  };
}
