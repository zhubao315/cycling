/**
 * Scope switch + progressive shard loading — CYCLING.
 *
 * The ≥3 km rule is a VIEW over one dataset, and both views are precomputed
 * at build time (career/yearly summaries + per-scope shards). This hook keeps
 * the long-standing API (`activities`, `years`, `cities`, … plus the scope
 * switch used by <ActivityScopeSwitch>), but `activities` now grows from
 * year shards of the active scope instead of being the whole 7,984-record
 * dataset inlined in the bundle. Summary fields (`careerTotals`, `yearPoints`,
 * `careerUi`) are complete from the first render, reconciled by the build.
 */
import { useMemo, useSyncExternalStore } from 'react';

import { locationForRun, titleForRun } from '@/utils/utils';
import {
  boot,
  careerTotals as storeCareerTotals,
  careerUi as storeCareerUi,
  ensureYears,
  getSnapshot,
  isReadyFor,
  latestYear as storeLatestYear,
  loadedActivities,
  retryYears,
  scopeYears as storeScopeYears,
  sourceCount,
  subscribe as subscribeStore,
  yearPoints as storeYearPoints,
  type Scope,
} from '@/utils/activityStore';

export const MIN_DISTANCE_M = 3000;

export type ActivityScope = Scope;

export const ACTIVITY_SCOPES = [
  { key: 'standard', label: '标准骑行', hint: `≥ ${MIN_DISTANCE_M / 1000} km` },
  { key: 'all', label: '全部活动', hint: '不限距离' },
] as const;

const readScope = (): ActivityScope => {
  if (typeof window === 'undefined') return 'standard';
  return new URLSearchParams(window.location.search).get('scope') === 'all'
    ? 'all'
    : 'standard';
};

let scope: ActivityScope = readScope();
const scopeListeners = new Set<() => void>();
const subscribeScope = (listener: () => void) => {
  scopeListeners.add(listener);
  return () => scopeListeners.delete(listener);
};
const getScopeSnapshot = () => scope;

export const getActivityScope = () => scope;
export const subscribeActivityScope = subscribeScope;

export const setActivityScope = (next: ActivityScope) => {
  if (next === scope) return;
  scope = next;
  if (typeof window !== 'undefined') {
    const url = new URL(window.location.href);
    if (next === 'all') url.searchParams.set('scope', 'all');
    else url.searchParams.delete('scope');
    window.history.replaceState({}, '', url);
  }
  // Switching scope is a first-class view change: the shards for that view
  // load immediately (boot is idempotent, so revisits are cache hits).
  boot(next);
  scopeListeners.forEach((listener) => listener());
};

const useActivities = () => {
  const current = useSyncExternalStore(
    subscribeScope,
    getScopeSnapshot,
    getScopeSnapshot
  );
  const state = useSyncExternalStore(
    (listener) => {
      const unsubscribe = subscribeStore(listener);
      boot(scope);
      return unsubscribe;
    },
    getSnapshot,
    getSnapshot
  );

  // Every consumer (KPIs, trends, calendar, map, table) reads the same scope,
  // so the whole page never mixes the two statistical universes.
  const scopeState = state.scopes[current];
  const activities = useMemo(
    () => loadedActivities(current),
    // Shard arrivals bump the version; the list itself follows it.
    [current, state.version]
  );

  // Career-wide aggregates for legacy map/filter UI. Components showing them
  // across all history must gate on `allReady` instead of painting a partial
  // world.
  const aggregates = useMemo(() => {
    const cities: Record<string, number> = {};
    const runPeriod: Record<string, number> = {};
    const provinces: Set<string> = new Set();
    const countries: Set<string> = new Set();

    activities.forEach((run) => {
      const location = locationForRun(run);

      const periodName = titleForRun(run);
      if (periodName) {
        runPeriod[periodName] = runPeriod[periodName]
          ? runPeriod[periodName] + 1
          : 1;
      }

      const { city, province, country } = location;
      if (city.length > 1) {
        cities[city] = cities[city] ? cities[city] + run.distance : run.distance;
      }
      if (province) provinces.add(province);
      if (country) countries.add(country);
    });

    return {
      cities,
      runPeriod,
      provinces: [...provinces],
      countries: [...countries],
    };
  }, [activities]);

  return {
    scope: current,
    activities,
    years: [...storeScopeYears(current)],
    thisYear: storeLatestYear(current),

    // Shard state for the active scope.
    version: state.version,
    readyYears: scopeState.readyYears,
    loadingYears: scopeState.loadingYears,
    failedYears: scopeState.failedYears,
    allReady: scopeState.allReady,
    loadedCount: scopeState.loadedCount,
    totalRecords: sourceCount,

    // Build-time engine summaries for the active scope, complete immediately.
    careerTotals: storeCareerTotals(current),
    careerUi: storeCareerUi(current),
    yearPoints: storeYearPoints(current),
    knownYears: storeScopeYears(current),

    ensureYears: (need: 'all' | readonly string[]) => ensureYears(current, need),
    retryYears: (need: 'all' | readonly string[]) => retryYears(current, need),
    readyFor: (need: 'all' | readonly string[]) => isReadyFor(current, need),
    ...aggregates,
  };
};

export default useActivities;
