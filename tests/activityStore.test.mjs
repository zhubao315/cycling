/**
 * activityStore unit tests — CYCLING scope-aware variant, no DOM.
 *
 * The store loads shards from `${BASE_URL}data/yearly-activities/<scope>/…`
 * for both statistical scopes (standard ≥3 km / all), with in-flight dedup,
 * one cache entry per (scope, year), retries on transient errors and a
 * terminal `missing` state on 404. Tests drive `globalThis.fetch` with real
 * timers (retry backoff 1.5 s / 4 s, so the slow cases are slow).
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'vite';

// Same loader as build-data-shards: the store compiles with the app's own
// aliases (TS + @/), so tests exercise the shipped module, not a copy.
const server = await createServer({
  root: process.cwd(),
  server: { middlewareMode: true },
  appType: 'custom',
  logLevel: 'error',
});
let store;
try {
  store = await server.ssrLoadModule('/src/utils/activityStore.ts');
} finally {
  await server.close();
}

const {
  SCOPES,
  ensureYears,
  retryYears,
  boot,
  subscribe,
  getSnapshot,
  loadedActivities,
  isReadyFor,
  latestYear,
  scopeYears,
  yearPoints,
  careerTotals,
  careerUi,
  sourceCount,
} = store;

const yearOf = (url) => /(\d{4})\.json$/.exec(url)[1];
const scopeOf = (url) => /yearly-activities\/(\w+)\//.exec(url)[1];
const yearUrl = (scope, year) => `/data/yearly-activities/${scope}/${year}.json`;

const installFetch = (t, handler) => {
  const original = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (url, init) => {
    const key = String(url);
    calls.push({ url: key, signal: init?.signal });
    return handler(key, calls.filter((c) => c.url === key).length);
  };
  t.after(() => {
    globalThis.fetch = original;
  });
  return calls;
};

const jsonResponse = (body, status = 200) => ({
  ok: status >= 200 && status < 300,
  status,
  json: async () => body,
});

test('both scopes are complete with zero network activity', () => {
  for (const scope of SCOPES) {
    const years = scopeYears(scope);
    assert.ok(years.length >= 14, `${scope}: manifest lists every year`);
    assert.equal(years[0], latestYear(scope));
    assert.ok(yearPoints(scope).length >= years.length);
    // career totals come from the build-time summary, so they exist before fetch
    const totals = careerTotals(scope);
    assert.ok(totals.count > 1000 && totals.count <= sourceCount);
    assert.ok(totals.firstDate && totals.lastDate);
  }
  // the ≥3 km scope is a strict view of the same dataset
  assert.ok(
    careerTotals('standard').count < careerTotals('all').count,
    'standard excludes short activities'
  );
  // summary scalars drive the footnotes without touching shards
  assert.equal(typeof careerUi('all').idleWatchRuns, 'number');
  assert.ok(careerUi('all').hrFirstYear > 2000);
});

test('boot fetches exactly the newest two years of one scope, deduplicated', async (t) => {
  const scope = 'standard';
  const recent = scopeYears(scope).slice(0, 2);
  const calls = installFetch(t, (url) =>
    jsonResponse([
      {
        run_id: 1,
        start_date_local: `${yearOf(url)}-06-01 08:00:00`,
        distance: 10000,
      },
    ])
  );
  boot(scope);
  boot(scope); // idempotent
  await Promise.all(ensureYears(scope, recent)); // joins the in-flight requests
  assert.deepEqual(
    calls.map((c) => c.url).sort(),
    recent.map((year) => yearUrl(scope, year)).sort()
  );
});

test('switching scope boots that scope without re-fetching the first', async (t) => {
  boot('standard'); // already warm from the previous test
  const recent = scopeYears('all').slice(0, 2);
  const calls = installFetch(t, (url) =>
    jsonResponse([
      {
        run_id: 2,
        start_date_local: `${yearOf(url)}-07-01 08:00:00`,
        distance: 8000,
      },
    ])
  );
  boot('all');
  await Promise.all(ensureYears('all', recent));
  assert.deepEqual(
    calls.map((c) => c.url).sort(),
    recent.map((year) => yearUrl('all', year)).sort(),
    'only the new scope is fetched, never the old one again'
  );
  for (const year of recent) {
    assert.equal(scopeOf(yearUrl('all', year)), 'all');
    assert.ok(getSnapshot().scopes.all.readyYears.includes(year));
  }
  assert.ok(
    calls.every((c) => scopeOf(c.url) === 'all'),
    'never re-fetches the previous scope'
  );
});

test('same (scope, year) is fetched once per session, later ensures are no-ops', async (t) => {
  const year = scopeYears('standard')[3];
  const calls = installFetch(t, () => jsonResponse([]));
  await Promise.all(ensureYears('standard', [year]));
  await Promise.all(ensureYears('standard', [year]));
  assert.equal(calls.length, 1);
  assert.ok(isReadyFor('standard', [year]));
});

test('unknown years never hit the network', async (t) => {
  const calls = installFetch(t, () => jsonResponse([]));
  await Promise.all(ensureYears('standard', ['2011', 'not-a-year']));
  assert.equal(calls.length, 0, 'void years are a UI question, not a fetch');
  assert.ok(isReadyFor('standard', ['2011']), 'empty state, nothing to wait for');
});

test('transient failures retry with backoff and succeed', async (t) => {
  const year = scopeYears('standard')[4];
  const calls = installFetch(t, (url, n) =>
    n === 1 ? jsonResponse({}, 500) : jsonResponse([])
  );
  await Promise.all(ensureYears('standard', [year]));
  assert.ok(calls.length >= 2, `expected a retry, got ${calls.length} calls`);
  assert.ok(isReadyFor('standard', [year]));
});

test('404 is terminal: no retry storm, surfaced as missing', async (t) => {
  const year = scopeYears('all')[5];
  const calls = installFetch(t, () => jsonResponse({}, 404));
  await Promise.all(ensureYears('all', [year]));
  await new Promise((resolve) => setTimeout(resolve, 1600)); // retries WOULD fire here
  assert.equal(calls.length, 1, '404 must not auto-retry');
  assert.match(getSnapshot().scopes.all.failedYears[year], /404/);
  assert.ok(!isReadyFor('all', [year]));

  // explicit retry re-arms it
  await Promise.all(retryYears('all', [year]));
  assert.ok(calls.length > 1);
});

test('every request carries a timeout signal', async (t) => {
  const year = scopeYears('standard')[6];
  const calls = installFetch(t, () => jsonResponse([]));
  await Promise.all(ensureYears('standard', [year]));
  assert.ok(calls.length >= 1);
  assert.ok(calls.every((c) => c.signal !== undefined && c.signal !== null));
});

test('loaded activities keep start_date_local descending across shards', async (t) => {
  const years = scopeYears('all').slice(0, 5);
  installFetch(t, (url) =>
    jsonResponse([
      {
        run_id: Number(yearOf(url)) * 100,
        start_date_local: `${yearOf(url)}-03-01 08:00:00`,
        distance: 10000,
      },
      {
        run_id: Number(yearOf(url)) * 100 + 1,
        start_date_local: `${yearOf(url)}-09-01 08:00:00`,
        distance: 12000,
      },
    ])
  );
  await Promise.all(ensureYears('all', years));
  const dates = loadedActivities('all').map((run) => run.start_date_local);
  assert.deepEqual(dates, [...dates].sort().reverse());
});

test('snapshots are per-scope, immutable and versioned for stale-view protection', async (t) => {
  installFetch(t, () => jsonResponse([]));
  const before = getSnapshot();
  const seen = [];
  const off = subscribe(() => seen.push(getSnapshot()));
  await Promise.all(ensureYears('standard', [scopeYears('standard')[8]]));
  off();
  assert.ok(seen.length >= 1);
  assert.ok(seen[seen.length - 1].version > before.version);
  assert.notEqual(getSnapshot(), before);
  // the other scope's block never changes on this scope's traffic
  assert.deepEqual(before.scopes.all, getSnapshot().scopes.all);
});
