import assert from "node:assert/strict";
import { nextActive, resultHref, searchResponseAction, searchView, toItems, viewAllHref } from "../src/lib/site-search-model.ts";
import { readAllPages } from "../src/lib/paginated.ts";

/** A table that can be made to change between page requests. */
function table(initial, { pageSize = 2, firstShort = false, shortAt = -1, missingCount = false } = {}) {
  let rows = initial;
  const calls = [];
  const fetchPage = async (from, to, withCount) => {
    calls.push({ from, to, withCount });
    if (shortAt === calls.length - 1 && from > 0) return { rows: rows.slice(from, from + 1), count: null };
    if (firstShort && from === 0) return { rows: rows.slice(0, 1), count: rows.length };
    return {
      rows: rows.slice(from, to + 1),
      count: missingCount && from === 0 ? null : rows.length,
    };
  };
  return { fetchPage, calls, setRows: (next) => { rows = next; }, pageSize };
}

// Both full-table readers pass through readAllPages; exercise every boundary.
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

const employerHref = "/employers/acme-1";
const items = toItems({
  employers: [
    { id: 1, href: employerHref, ticker: "ACME", parent_ticker: null, parent_name: null, parent_is_self: false, name: "Acme", city: null, state: null, filings: 10 },
  ],
  occupations: [
    { soc_code: "15-1252", soc_title: "Software developers", filings: 5, median_wage_annual: 120000 },
  ],
});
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

// Enter never picks a stale hit while a new term is still loading.
assert.equal(resultHref(0, items, false, "acme"), employerHref);
assert.equal(resultHref(2, items, false, "acme"), "/employers?q=acme");
assert.equal(resultHref(0, [], true, "acme"), null);
assert.equal(resultHref(0, [], false, "acme"), "/employers?q=acme");
assert.equal(resultHref(0, [], true, ""), null);

// A dismissed response still stores its results so refocusing does not spin forever.
assert.deepEqual(searchResponseAction(false, false), { commit: true, open: true });
assert.deepEqual(searchResponseAction(false, true), { commit: true, open: false });
assert.deepEqual(searchResponseAction(true, false), { commit: false, open: false });
assert.deepEqual(searchResponseAction(true, true), { commit: false, open: false });

const counts = { employers: 1, occupations: 1 };
const loaded = searchView({ term: "acme", itemsQuery: "acme", errorQuery: "", items, counts });
assert.deepEqual(loaded, { items, employerCount: 1, failed: false, searching: false });

// Results for an older term are hidden while the current term loads.
const stale = searchView({ term: "acme corp", itemsQuery: "acme", errorQuery: "", items, counts });
assert.deepEqual(stale, { items: [], employerCount: 0, failed: false, searching: true });

// A failed term settles into an error state instead of "Searching…".
const failed = searchView({ term: "zzzz", itemsQuery: "", errorQuery: "zzzz", items: [], counts: { employers: 0, occupations: 0 } });
assert.deepEqual(failed, { items: [], employerCount: 0, failed: true, searching: false });

// Retyping a term after a different failure starts searching again.
const retry = searchView({ term: "zzzz", itemsQuery: "", errorQuery: "other", items: [], counts: { employers: 0, occupations: 0 } });
assert.deepEqual(retry, { items: [], employerCount: 0, failed: false, searching: true });

// Results stored while the dropdown was dismissed render on refocus, not a spinner.
const refocused = searchView({ term: "acme", itemsQuery: "acme", errorQuery: "", items, counts });
assert.deepEqual(refocused, { items, employerCount: 1, failed: false, searching: false });

// Short and empty terms never show results, errors, or a spinner.
const short = searchView({ term: "z", itemsQuery: "", errorQuery: "", items, counts });
assert.deepEqual(short, { items: [], employerCount: 0, failed: false, searching: false });
const blank = searchView({ term: "", itemsQuery: "acme", errorQuery: "acme", items, counts });
assert.deepEqual(blank, { items: [], employerCount: 0, failed: false, searching: false });

process.stdout.write("Race-condition guards passed.\n");
