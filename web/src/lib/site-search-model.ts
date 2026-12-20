/**
 * Pure search state and selection rules for the header search box.
 * Client code imports this module; it must not import React or Next.
 */

export const MIN_QUERY_LENGTH = 2;
export const DEBOUNCE_MS = 180;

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

export type SearchResponse = { employers: EmployerHit[]; occupations: OccupationHit[] };

export type Item =
  | { kind: "employer"; href: string; hit: EmployerHit }
  | { kind: "occupation"; href: string; hit: OccupationHit };

export type Counts = { employers: number; occupations: number };
export type SearchState = { items: Item[]; counts: Counts; itemsQuery: string; errorQuery: string };
export type SearchView = { items: Item[]; employerCount: number; failed: boolean; searching: boolean };

export const EMPTY_COUNTS: Counts = { employers: 0, occupations: 0 };

const ARROW_STEP: Record<string, number> = { ArrowDown: 1, ArrowUp: -1 };

export function idleSearch(): SearchState {
  return { items: [], counts: EMPTY_COUNTS, itemsQuery: "", errorQuery: "" };
}

export function toItems(data: SearchResponse): Item[] {
  return [
    ...data.employers.map((hit): Item => ({ kind: "employer", href: hit.href, hit })),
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

/** Results committed for `term`; the dropdown reopens only when the user has not dismissed it. */
export function settledSearch(term: string, data: SearchResponse, dismissed: boolean) {
  return {
    state: {
      items: toItems(data),
      counts: { employers: data.employers.length, occupations: data.occupations.length },
      itemsQuery: term,
      errorQuery: "",
    },
    open: !dismissed,
  };
}

/** A failed request settles the term so it shows an error instead of waiting forever. */
export function failedSearch(term: string): SearchState {
  return { items: [], counts: EMPTY_COUNTS, itemsQuery: "", errorQuery: term };
}

/** Applies a response only when its request is still current; null means the response is stale. */
export function applySearchResponse(term: string, data: SearchResponse, aborted: boolean, dismissed: boolean) {
  if (aborted) return null;
  return settledSearch(term, data, dismissed);
}

/** Applies a failure only when its request is still current; null means the response is stale. */
export function applySearchFailure(term: string, aborted: boolean): SearchState | null {
  if (aborted) return null;
  return failedSearch(term);
}

export type SearchOutcome =
  | { status: "settled"; state: SearchState; open: boolean }
  | { status: "failed"; state: SearchState };

/**
 * Runs one search request and turns its result into the next state. An aborted request
 * changes nothing; a response that lands after dismissal is stored but does not reopen.
 */
export async function runSearch(
  term: string,
  signal: AbortSignal,
  isDismissed: () => boolean,
  fetcher: (term: string, signal: AbortSignal) => Promise<SearchResponse>,
): Promise<SearchOutcome | null> {
  try {
    const data = await fetcher(term, signal);
    const settled = applySearchResponse(term, data, signal.aborted, isDismissed());
    return settled ? { status: "settled", ...settled } : null;
  } catch {
    const state = applySearchFailure(term, signal.aborted);
    return state ? { status: "failed", state } : null;
  }
}

/** Retyping clears the old failure so the debounce shows a fresh search, not the stale error. */
export function clearSearchError(state: SearchState): SearchState {
  return state.errorQuery ? { ...state, errorQuery: "" } : state;
}

export function searchView({
  term,
  state,
}: {
  term: string;
  state: SearchState;
}): SearchView {
  if (term.length < MIN_QUERY_LENGTH) return { items: [], employerCount: 0, failed: false, searching: false };
  if (state.errorQuery === term) return { items: [], employerCount: 0, failed: true, searching: false };
  if (state.itemsQuery === term) {
    return { items: state.items, employerCount: state.counts.employers, failed: false, searching: false };
  }
  return { items: [], employerCount: 0, failed: false, searching: true };
}

/** Next active row for an arrow key, clamped to the trailing "view all" row. */
export function nextActive(active: number, key: string, itemCount: number): number | null {
  const step = ARROW_STEP[key];
  if (step === undefined) return null;
  return Math.min(Math.max(active + step, 0), itemCount);
}

/** The href Enter opens. A searching or failed term never navigates to a stale hit. */
export function resultHref(active: number, view: SearchView, term: string): string | null {
  if (view.searching || view.failed) return null;
  if (active >= 0 && active < view.items.length) return view.items[active].href;
  return viewAllHref(term);
}
