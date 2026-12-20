import assert from "node:assert/strict";
import { readAllPages } from "../src/lib/paginated.ts";
import {
  applySearchFailure,
  applySearchResponse,
  clearSearchError,
  failedSearch,
  idleSearch,
  nextActive,
  resultHref,
  runSearch,
  searchView,
  settledSearch,
  toItems,
  viewAllHref,
} from "../src/lib/site-search-model.ts";

/** A table that can change between page requests, like a live Supabase reload. */
function table(initial, { pageSize = 2, firstShort = false, shortAt = -1, missingCount = false } = {}) {
  let rows = initial;
  const calls = [];
  const fetchPage = async (from, to, withCount) => {
    calls.push({ from, to, withCount });
    if (shortAt === calls.length - 1 && from > 0) return { data: rows.slice(from, from + 1), count: null, error: null };
    if (firstShort && from === 0) return { data: rows.slice(0, 1), count: rows.length, error: null };
    return {
      data: rows.slice(from, to + 1),
      count: missingCount && from === 0 ? null : rows.length,
      error: null,
    };
  };
  return { fetchPage, calls, setRows: (next) => { rows = next; }, pageSize };
}

// Full table: the count is requested once, then the remaining pages.
{
  const t = table([1, 2, 3, 4, 5]);
  assert.deepEqual(await readAllPages("t", t.pageSize, t.fetchPage), [1, 2, 3, 4, 5]);
  assert.deepEqual(t.calls, [
    { from: 0, to: 1, withCount: true },
    { from: 2, to: 3, withCount: false },
    { from: 4, to: 5, withCount: false },
  ]);
}
{
  const t = table([]);
  assert.deepEqual(await readAllPages("t", t.pageSize, t.fetchPage), []);
  assert.equal(t.calls.length, 1);
}
{
  const t = table([1, 2, 3, 4, 5], { missingCount: true });
  await assert.rejects(() => readAllPages("t", t.pageSize, t.fetchPage), /t: missing row count/);
}
{
  const t = table([1, 2, 3, 4, 5], { firstShort: true });
  await assert.rejects(() => readAllPages("t", t.pageSize, t.fetchPage), /row count changed/);
}
{
  const t = table([1, 2, 3, 4, 5], { shortAt: 1 });
  await assert.rejects(() => readAllPages("t", t.pageSize, t.fetchPage), /row count changed/);
  assert.equal(t.calls.length, 2);
}
{
  // A reload that deletes rows between pages must throw instead of returning a partial list.
  const t = table([1, 2, 3, 4, 5]);
  const paged = async (from, to, withCount) => {
    if (from > 0) t.setRows([1, 2]);
    return t.fetchPage(from, to, withCount);
  };
  await assert.rejects(() => readAllPages("t", t.pageSize, paged), /row count changed/);
}
{
  // A reload that adds rows makes the final page longer than the count allows.
  const t = table([1, 2, 3, 4, 5]);
  const paged = async (from, to, withCount) => {
    if (from > 0) t.setRows([1, 2, 3, 4, 5, 6]);
    return t.fetchPage(from, to, withCount);
  };
  await assert.rejects(() => readAllPages("t", t.pageSize, paged), /row count changed/);
}
{
  const failing = async () => ({ data: null, count: null, error: { message: "timeout" } });
  await assert.rejects(() => readAllPages("t", 2, failing), /t: timeout/);
}
{
  // Equal-count reload shifting the offset window keeps page lengths valid but repeats a row.
  const shifted = async () => {
    const t = table([10, 20, 30, 40, 50]);
    const paged = async (from, to, withCount) => {
      if (from > 0) t.setRows([5, 10, 20, 30, 40]);
      return t.fetchPage(from, to, withCount);
    };
    return readAllPages("t", t.pageSize, paged, (row) => row);
  };
  await assert.rejects(shifted, /t: duplicate row during pagination/);
}
{
  const t = table([1, 2, 3, 4, 5]);
  assert.deepEqual(await readAllPages("t", t.pageSize, t.fetchPage, (row) => row), [1, 2, 3, 4, 5]);
}

const employerHref = "/employers/acme-1";
const response = {
  employers: [
    {
      id: 1,
      href: employerHref,
      ticker: "ACME",
      parent_ticker: null,
      parent_name: null,
      parent_is_self: false,
      name: "Acme",
      city: null,
      state: null,
      filings: 10,
    },
  ],
  occupations: [
    { soc_code: "15-1252", soc_title: "Software developers", filings: 5, median_wage_annual: 120000 },
  ],
};

const items = toItems(response);
assert.equal(items.length, 2);
assert.equal(items[0].href, employerHref);
assert.equal(items[1].href, "/jobs?q=Software%20developers");
assert.equal(viewAllHref("  acme corp "), "/employers?q=acme%20corp");
assert.equal(viewAllHref("   "), null);

// Arrow selection clamps to the trailing "view all" row.
assert.equal(nextActive(0, "ArrowDown", 2), 1);
assert.equal(nextActive(0, "ArrowUp", 2), 0);
assert.equal(nextActive(2, "ArrowDown", 2), 2);
assert.equal(nextActive(1, "Enter", 2), null);

// Enter never picks a stale hit or falls through while a term is still searching.
const loaded = searchView({
  term: "acme",
  state: { items, counts: { employers: 1, occupations: 1 }, itemsQuery: "acme", errorQuery: "" },
});
assert.deepEqual(loaded, { items, employerCount: 1, failed: false, searching: false });
const stale = searchView({
  term: "acme corp",
  state: { items, counts: { employers: 1, occupations: 1 }, itemsQuery: "acme", errorQuery: "" },
});
assert.deepEqual(stale, { items: [], employerCount: 0, failed: false, searching: true });
assert.equal(resultHref(0, loaded, "acme"), employerHref);
assert.equal(resultHref(2, loaded, "acme"), "/employers?q=acme");
assert.equal(resultHref(0, stale, "acme corp"), null);
assert.equal(resultHref(0, searchView({ term: "", state: idleSearch() }), ""), null);

// A failed term settles into an error state instead of waiting forever.
const failed = searchView({ term: "zzzz", state: failedSearch("zzzz") });
assert.deepEqual(failed, { items: [], employerCount: 0, failed: true, searching: false });
assert.equal(resultHref(0, failed, "zzzz"), null);

// Retyping a term that failed clears the error, so the debounce shows a fresh search.
const retyped = searchView({ term: "zzzz", state: clearSearchError(failedSearch("zzzz")) });
assert.deepEqual(retyped, { items: [], employerCount: 0, failed: false, searching: true });

// A response that lands after the user dismissed the dropdown still stores its results,
// without reopening; refocusing then shows the results instead of a stuck "Searching…".
const dismissed = settledSearch("acme", response, true);
assert.equal(dismissed.open, false);
const reopened = searchView({ term: "acme", state: dismissed.state });
assert.deepEqual(reopened, { items, employerCount: 1, failed: false, searching: false });
const undismissed = settledSearch("acme", response, false);
assert.equal(undismissed.open, true);

// The effect's stale-response guards: an aborted response changes nothing, even when it
// already parsed JSON or failed; a live response keeps the dismissal decision.
assert.equal(applySearchResponse("acme", response, true, false), null);
const liveDismissed = applySearchResponse("acme", response, false, true);
assert.equal(liveDismissed?.open, false);
assert.deepEqual(liveDismissed?.state.items, items);
assert.equal(applySearchFailure("acme", true), null);
assert.deepEqual(applySearchFailure("acme", false), failedSearch("acme"));

// The async runner owns the request wiring: abort during the fetch, abort before a rejection,
// dismissal after the fetch, and a live failure.
const live = new AbortController();
const settledOutcome = await runSearch("acme", live.signal, () => false, async () => response);
assert.equal(settledOutcome?.status, "settled");
assert.equal(settledOutcome?.open, true);
const dismissedLive = new AbortController();
const dismissedOutcome = await runSearch("acme", dismissedLive.signal, () => true, async () => response);
assert.equal(dismissedOutcome?.status, "settled");
assert.equal(dismissedOutcome?.open, false);
const abortedLive = new AbortController();
const abortedOutcome = await runSearch("acme", abortedLive.signal, () => false, async () => {
  abortedLive.abort();
  return response;
});
assert.equal(abortedOutcome, null);
const liveFailure = new AbortController();
assert.deepEqual(
  await runSearch("zzzz", liveFailure.signal, () => false, async () => { throw new Error("offline"); }),
  { status: "failed", state: failedSearch("zzzz") },
);
const abortedFailure = new AbortController();
const abortedFailureOutcome = await runSearch("zzzz", abortedFailure.signal, () => false, async () => {
  abortedFailure.abort();
  throw new Error("offline");
});
assert.equal(abortedFailureOutcome, null);

process.stdout.write("Pagination guard and search race checks passed.\n");
