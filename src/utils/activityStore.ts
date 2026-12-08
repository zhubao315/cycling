/**
 * Summary-first activity store — CYCLING (scope-aware).
 *
 * Cycling carries two statistical scopes (`standard` = ≥3 km, `all`), and
 * both are precomputed at build time: career-summary.json, yearly-summary.json
 * and per-scope per-year detail shards (`data/yearly-activities/<scope>/
 * <year>.json`). The first screen reads only the summaries plus the newest
 * two years of the ACTIVE scope; everything else is fetched when a view asks.
 *
 * Guarantees mirror the running site (its design parent):
 * - one fetch per (scope, year) per session, in-flight dedup included;
 * - timeout per request; transient failures retried with backoff; a 404 is
 *   terminal (`missing`) and shown, never hidden;
 * - immutable, versioned snapshots, so a stale view never paints over the
 *   current filter or the current scope;
 * - records keep the original file order: start_date_local descending.
 *
 * Framework-free on purpose (no React, no DOM): node:test drives it directly.
 */
import type { Activity } from '@/utils/utils';

import careerSummaryJson from '../../public/data/career-summary.json';
import yearlySummaryJson from '../../public/data/yearly-summary.json';
import dataManifestJson from '../../public/data/data-manifest.json';

export type Scope = 'standard' | 'all';
export const SCOPES: readonly Scope[] = ['standard', 'all'];

export type YearStatus = 'idle' | 'loading' | 'ready' | 'missing' | 'error';

export type YearTotals = {
  count: number;
  distanceKm: number;
  seconds: number;
  elevationM: number;
  elevationCount: number;
  paceSecondsPerKm: number | null;
  hrCount: number;
  hrAverage: number | null;
  activeDays: number;
  firstDate: string | null;
  lastDate: string | null;
  longestStreak: number;
  currentStreak: number;
  averageDistanceKm: number | null;
  averageSeconds: number | null;
};

type CareerSummary = {
  schema_version: number;
  site: string;
  scopes: Record<
    string,
    {
      totals: YearTotals;
      dropped: number;
      years: string[];
      ui: {
        terrainCount: number | null;
        idleWatchRuns: number | null;
        geo: {
          countries: number;
          provinces: number;
          cities: number;
          homeProvince: string | null;
        } | null;
        hrFirstYear?: number | null;
      } | null;
      last_activity_date: string | null;
      min_distance_m: number;
    }
  >;
};

const career = careerSummaryJson as unknown as CareerSummary;
const yearly = yearlySummaryJson as unknown as {
  scopes: Record<string, Record<string, YearTotals & { year: number }>>;
};
const manifest = dataManifestJson as unknown as {
  source_count: number;
  reconciled: boolean;
  scopes: Record<string, { years: string[] }>;
};

for (const scope of SCOPES) {
  if (!manifest.scopes[scope] || !career.scopes[scope]) {
    throw new Error(
      `summaries lack scope "${scope}" — rebuild with scripts/build-data-shards.mjs`
    );
  }
}

const TIMEOUT_MS = 15000;
const RETRY_DELAYS_MS = [1500, 4000];

type ScopeState = {
  years: readonly string[];
  recentYears: readonly string[];
  totals: YearTotals;
  ui: CareerSummary['scopes'][string]['ui'];
  yearPoints: Array<YearTotals & { year: number }>;
  status: Map<string, YearStatus>;
  errors: Map<string, string>;
  records: Map<string, Activity[]>;
  inFlight: Map<string, Promise<void>>;
  bootstrapped: boolean;
};

const states: Record<Scope, ScopeState> = Object.fromEntries(
  SCOPES.map((scope) => {
    const block = manifest.scopes[scope];
    const years = [...block.years].sort().reverse();
    return [
      scope,
      {
        years,
        recentYears: years.slice(0, 2),
        totals: career.scopes[scope].totals,
        ui: career.scopes[scope].ui,
        yearPoints: Object.values(yearly.scopes[scope] ?? {}).sort(
          (a, b) => a.year - b.year
        ),
        status: new Map(),
        errors: new Map(),
        records: new Map(),
        inFlight: new Map(),
        bootstrapped: false,
      },
    ];
  })
) as unknown as Record<Scope, ScopeState>;

export const sourceCount = manifest.source_count;

export const scopeYears = (scope: Scope): readonly string[] =>
  states[scope].years;
export const careerTotals = (scope: Scope): YearTotals => states[scope].totals;
export const careerUi = (scope: Scope) => states[scope].ui;
export const yearPoints = (scope: Scope) => states[scope].yearPoints;
export const latestYear = (scope: Scope): string => states[scope].years[0] ?? '';

const urlFor = (scope: Scope, year: string): string => {
  const base = import.meta.env.BASE_URL ?? '/';
  return `${base.endsWith('/') ? base : `${base}/`}data/yearly-activities/${scope}/${year}.json`;
};

type Snapshot = {
  version: number;
  scopes: Record<
    Scope,
    {
      readyYears: readonly string[];
      loadingYears: readonly string[];
      failedYears: Readonly<Record<string, string>>;
      loadedCount: number;
      allReady: boolean;
    }
  >;
};

function buildSnapshot(version: number): Snapshot {
  const scopes = {} as Snapshot['scopes'];
  for (const scope of SCOPES) {
    const state = states[scope];
    const failedYears: Record<string, string> = {};
    for (const [year, message] of state.errors) failedYears[year] = message;
    const readyYears = state.years.filter((y) => state.status.get(y) === 'ready');
    let loadedCount = 0;
    for (const list of state.records.values()) loadedCount += list.length;
    scopes[scope] = {
      readyYears,
      loadingYears: state.years.filter((y) => state.status.get(y) === 'loading'),
      failedYears,
      loadedCount,
      allReady:
        readyYears.length === state.years.length && state.years.length > 0,
    };
  }
  return { version, scopes };
}

let snapshot: Snapshot = buildSnapshot(0);
const listeners = new Set<() => void>();
let version = 0;

const publish = () => {
  snapshot = buildSnapshot(++version);
  listeners.forEach((listener) => listener());
};

export const subscribe = (listener: () => void): (() => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

export const getSnapshot = (): Snapshot => snapshot;

const wait = (ms: number): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, ms));

const loadYear = async (
  scope: Scope,
  year: string,
  attempt = 0
): Promise<void> => {
  const state = states[scope];
  try {
    const init = {
      signal: AbortSignal.timeout(TIMEOUT_MS),
      // Detail shards are background work: on a congested mobile connection
      // the map and 3D chunks must win every bandwidth race.
      fetchPriority: 'low',
    };
    const response = await fetch(urlFor(scope, year), init as Parameters<typeof fetch>[1]);
    if (response.status === 404) {
      state.status.set(year, 'missing');
      state.errors.set(year, `${year} 年分片不存在（404）`);
      publish();
      return;
    }
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const list = (await response.json()) as Activity[];
    state.records.set(year, Array.isArray(list) ? list : []);
    state.status.set(year, 'ready');
    state.errors.delete(year);
    publish();
  } catch (error) {
    if (attempt < RETRY_DELAYS_MS.length) {
      await wait(RETRY_DELAYS_MS[attempt]);
      if (state.status.get(year) === 'ready') return;
      return loadYear(scope, year, attempt + 1);
    }
    state.status.set(year, 'error');
    state.errors.set(
      year,
      `${year} 年分片加载失败：${error instanceof Error ? error.message : String(error)}`
    );
    publish();
  }
};

const startYear = (scope: Scope, year: string): Promise<void> => {
  const state = states[scope];
  if (!/^\d{4}$/.test(year)) return Promise.resolve();
  if (state.status.get(year) === 'ready') return Promise.resolve();
  const running = state.inFlight.get(year);
  if (running) return running;
  state.status.set(year, 'loading');
  publish();
  const request = loadYear(scope, year).finally(() => state.inFlight.delete(year));
  state.inFlight.set(year, request);
  return request;
};

const knownOnly = (scope: Scope, years: readonly string[]): string[] =>
  years.filter((year) => states[scope].years.includes(year));

export const ensureYears = (
  scope: Scope,
  need: 'all' | readonly string[]
): Promise<void>[] => {
  const state = states[scope];
  const targets = need === 'all' ? state.years : knownOnly(scope, need);
  return targets
    .filter((year) => state.status.get(year) !== 'ready')
    .map((year) => startYear(scope, year));
};

export const retryYears = (
  scope: Scope,
  need: 'all' | readonly string[]
): Promise<void>[] => {
  const state = states[scope];
  const targets = need === 'all' ? state.years : knownOnly(scope, need);
  return targets
    .filter(
      (year) =>
        state.status.get(year) === 'error' || state.status.get(year) === 'missing'
    )
    .map((year) => {
      state.status.delete(year);
      state.errors.delete(year);
      return startYear(scope, year);
    });
};

/** Boot = the two newest years of one scope (records list + goals-style
 *  previous-year context). Idempotent per scope; switching scope re-boots. */
export const boot = (scope: Scope): void => {
  const state = states[scope];
  if (state.bootstrapped) return;
  state.bootstrapped = true;
  ensureYears(scope, state.recentYears);
};

export const loadedActivities = (scope: Scope): Activity[] => {
  const merged: Activity[] = [];
  for (const list of states[scope].records.values()) merged.push(...list);
  merged.sort((a, b) =>
    (b.start_date_local ?? '').localeCompare(a.start_date_local ?? '')
  );
  return merged;
};

export const isReadyFor = (
  scope: Scope,
  need: 'all' | readonly string[]
): boolean =>
  // Unknown years have nothing to load: the view renders its empty state.
  knownOnly(scope, need === 'all' ? states[scope].years : need).every(
    (year) => states[scope].status.get(year) === 'ready'
  );
