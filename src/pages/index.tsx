import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { FeatureCollection, LineString } from 'geojson';
import Layout from '@/components/Layout';
import JourneyStats from '@/components/JourneyStats';
// Map library (maplibre-gl) is loaded async as its own chunk, off the critical path.
const RunMap = lazy(() => import('@/components/RunMap'));
import RunTable from '@/components/RunTable';
import TerrainCard from '@/components/TerrainCard';
import CyclingDashboard from '@/components/CyclingDashboard';
import DayDetail from '@/components/CyclingDashboard/DayDetail';
import RunCalendar from '@/components/CyclingDashboard/RunCalendar';
import PerformanceLab from '@/components/CyclingDashboard/PerformanceLab';
import SectionHeader from '@/components/CyclingDashboard/SectionHeader';
import TrainingAnalysis from '@/components/CyclingDashboard/TrainingAnalysis';
import DeferredYears from '@/components/Deferred';
import useActivities from '@/hooks/useActivities';
import { sceneHashOf } from '@/vert/scenes';
import {
  IViewState,
  filterCityRuns,
  geoJsonForRuns,
  getBoundsForGeoData,
  scrollToMap,
  titleForShow,
} from '@/utils/utils';
import {
  buildCalendar,
  buildDataset,
  buildYearSeries,
  computeTotals,
  filterRunsByPeriod,
  filterRunsByScope,
  formatDistanceKm,
  formatNumber,
  periodLabelOfKey,
  scopeLabel,
  type MetricKey,
  type RunScope,
} from '@/utils/cyclingStats';
import {
  ensureTracks,
  subscribeTracks,
  trackProgress,
} from '@/utils/tracks';
import { readUrlState, writeUrlState } from '@/utils/urlState';
import styles from '@/components/CyclingDashboard/style.module.css';

type QuickFilter = {
  kind: 'city' | 'period';
  value: string;
} | null;

const Index = () => {
  const {
    activities,
    allReady,
    readyYears,
    failedYears,
    retryYears,
    ensureYears,
    careerTotals,
    careerUi,
    yearPoints,
  } = useActivities();
  const { runs } = useMemo(() => buildDataset(activities), [activities]);

  // A link may address a day, a year or one activity: read it before the
  // first paint so the page opens on what the link talks about.
  const urlState = useMemo(() => readUrlState(), []);
  const deepLinkDate = useMemo(() => {
    if (!urlState.date) return null;
    // validate against the career span (complete from the summary), not
    // against the shards that happen to be loaded yet
    const { firstDate, lastDate } = careerTotals;
    if (!firstDate || !lastDate) return null;
    return urlState.date >= firstDate && urlState.date <= lastDate
      ? urlState.date
      : null;
  }, [urlState.date, careerTotals]);
  const deepLinkRunId = urlState.runId;

  const latestYearFromSummary = yearPoints.length
    ? yearPoints[yearPoints.length - 1].year
    : null;

  // Open on the newest year with real records instead of all history. The
  // year list comes from the build-time summary, so the year is right on the
  // very first render even while that year's records are still downloading.
  const [selectedYear, setSelectedYear] = useState(() => {
    if (deepLinkDate) return deepLinkDate.slice(0, 4);
    if (urlState.year) return urlState.year;
    return latestYearFromSummary !== null ? String(latestYearFromSummary) : 'all';
  });
  const [selectedMonth, setSelectedMonth] = useState<number | null>(() =>
    deepLinkDate ? Number(deepLinkDate.slice(5, 7)) : null
  );
  const [selectedDate, setSelectedDate] = useState<string | null>(
    () => deepLinkDate
  );
  const [selectedMetric, setSelectedMetric] =
    useState<MetricKey>('distance');
  const [selectedRunId, setSelectedRunId] = useState<number | null>(null);
  const [quickFilter, setQuickFilter] = useState<QuickFilter>(null);
  const scrollOnSelect = useRef(false);

  const scope: RunScope = useMemo(
    () => ({
      year: selectedYear,
      month: selectedMonth,
      date: selectedDate,
    }),
    [selectedYear, selectedMonth, selectedDate]
  );

  // Which shards the scoped views need; years arrive via `ensureYears` from
  // the navigation callbacks. While one is missing, scoped cards shimmer
  // instead of computing half the answer.
  const scopeNeed: 'all' | readonly string[] =
    quickFilter || scope.year === 'all' ? 'all' : [scope.year];
  const scopeReady =
    scopeNeed === 'all'
      ? allReady
      : scopeNeed.every((year) => readyYears.includes(year));

  // A deep link to one activity: its year is unknown until the record is
  // found, so leave the query string alone (a refresh keeps working) and
  // restore the selection the moment it loads; escalate to all shards.
  const urlHydrated = useRef(deepLinkRunId === null);
  useEffect(() => {
    if (deepLinkRunId === null || selectedRunId !== null) return;
    const hit = runs.find((run) => run.run_id === deepLinkRunId);
    if (hit) {
      setSelectedRunId(hit.run_id);
      return;
    }
    if (!allReady) ensureYears('all');
  }, [deepLinkRunId, selectedRunId, runs, allReady, ensureYears]);

  const filterNote = quickFilter
    ? `${quickFilter.kind === 'city' ? '城市' : '时段'} · ${
        quickFilter.kind === 'period'
          ? periodLabelOfKey(quickFilter.value)
          : quickFilter.value
      }`
    : null;

  // City / period shortcuts narrow the whole dashboard, not just the table.
  const baseRuns = useMemo(() => {
    if (!quickFilter) return runs;
    const predicate =
      quickFilter.kind === 'city' ? filterCityRuns : filterRunsByPeriod;
    return runs.filter((run) => predicate(run, quickFilter.value));
  }, [runs, quickFilter]);

  const scopeRuns = useMemo(
    () => filterRunsByScope(baseRuns, scope),
    [baseRuns, scope]
  );

  const scopeTotals = useMemo(() => computeTotals(scopeRuns), [scopeRuns]);
  const selectedRun =
    selectedRunId === null
      ? undefined
      : runs.find((run) => run.run_id === selectedRunId);

  const mapRuns = useMemo(
    () => (selectedRun ? [selectedRun] : scopeRuns),
    [selectedRun, scopeRuns]
  );

  // The bundle carries no geometry: ask for the years this view draws, then
  // rebuild the lines when a batch lands.
  const [tracksToken, setTracksToken] = useState(0);
  useEffect(
    () => subscribeTracks(() => setTracksToken((token) => token + 1)),
    []
  );
  useEffect(() => {
    ensureTracks(mapRuns);
  }, [mapRuns]);

  const tracks = useMemo(
    () => trackProgress(mapRuns),
    [mapRuns, tracksToken]
  );

  const fullGeoData = useMemo(
    () => geoJsonForRuns(mapRuns),
    [mapRuns, tracksToken]
  );
  const [geoData, setGeoData] = useState<FeatureCollection<LineString>>(
    () => fullGeoData
  );

  const bounds = useMemo(
    () => getBoundsForGeoData(fullGeoData),
    [fullGeoData]
  );
  const [viewState, setViewState] = useState<IViewState>({ ...bounds });

  useEffect(() => {
    setViewState({ ...bounds });
  }, [bounds]);

  // Draw large scopes in a few frames so MapLibre never blocks the main thread
  // on a single 2,000-polyline mutation.
  useEffect(() => {
    const features = fullGeoData.features;
    if (features.length <= 240 || selectedRun) {
      setGeoData(fullGeoData);
      return;
    }

    const step = Math.max(1, Math.ceil(features.length / 18));
    let count = step;
    setGeoData({ ...fullGeoData, features: features.slice(0, count) });
    const timer = window.setInterval(() => {
      count += step;
      if (count >= features.length) {
        setGeoData(fullGeoData);
        window.clearInterval(timer);
      } else {
        setGeoData({
          ...fullGeoData,
          features: features.slice(0, count),
        });
      }
    }, 70);

    return () => window.clearInterval(timer);
  }, [fullGeoData, selectedRun]);

  const clearScope = useCallback(() => {
    ensureYears('all');
    setSelectedYear('all');
    setSelectedMonth(null);
    setSelectedDate(null);
    setSelectedRunId(null);
    setQuickFilter(null);
  }, [ensureYears]);

  const selectYear = useCallback(
    (year: string) => {
      if (year === 'all') ensureYears('all');
      else ensureYears([year]);
      setSelectedYear(year);
      setSelectedMonth(null);
      setSelectedDate(null);
      setSelectedRunId(null);
      setQuickFilter(null);
    },
    [ensureYears]
  );

  const selectMonth = useCallback(
    (year: number, month: number) => {
      ensureYears([String(year)]);
      setSelectedYear(String(year));
      setSelectedMonth(month);
      setSelectedDate(null);
      setSelectedRunId(null);
      setQuickFilter(null);
    },
    [ensureYears]
  );

  const selectDate = useCallback(
    (date: string) => {
      if (selectedDate === date) {
        setSelectedDate(null);
        setSelectedRunId(null);
        return;
      }
      ensureYears([date.slice(0, 4)]);
      setSelectedYear(date.slice(0, 4));
      setSelectedMonth(Number(date.slice(5, 7)));
      setSelectedDate(date);
      setSelectedRunId(null);
      setQuickFilter(null);
    },
    [selectedDate, ensureYears]
  );

  const selectRun = useCallback((runId: number | null) => {
    setSelectedRunId(runId);
    if (runId !== null) {
      scrollOnSelect.current = true;
      scrollToMap();
    }
  }, []);

  const selectQuickFilter = useCallback(
    (kind: 'city' | 'period', value: string) => {
      ensureYears('all');
      setQuickFilter({ kind, value });
      setSelectedYear('all');
      setSelectedMonth(null);
      setSelectedDate(null);
      setSelectedRunId(null);
      scrollToMap();
    },
    [ensureYears]
  );

  const terrainRef = useRef<HTMLDivElement>(null);

  // Keep the address bar in step with the view; while a deep-linked activity
  // is still being located, the query string is left alone.
  useEffect(() => {
    if (!urlHydrated.current) return;
    writeUrlState({
      date: selectedDate,
      year: selectedDate ? null : selectedYear === 'all' ? null : selectedYear,
      runId: selectedRunId,
    });
  }, [selectedDate, selectedYear, selectedRunId]);
  useEffect(() => {
    if (urlHydrated.current) return;
    if (deepLinkRunId !== null && selectedRunId === null) return;
    urlHydrated.current = true;
  }, [deepLinkRunId, selectedRunId]);

  // A deep link opens the day it talks about: bring the calendar into view.
  useEffect(() => {
    if (!deepLinkDate) return;
    const timer = window.setTimeout(() => {
      document
        .getElementById('calendar')
        ?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }, 400);
    return () => window.clearTimeout(timer);
  }, [deepLinkDate]);

  // A deep link to one activity opens its terrain, if it has a scene.
  useEffect(() => {
    if (!deepLinkRunId || !selectedRun) return;
    const timer = window.setTimeout(() => {
      terrainRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }, 600);
    return () => window.clearTimeout(timer);
  }, [deepLinkRunId, selectedRun]);

  // A run with a baked scene opens the 3D card below the map; bring it into
  // view once the map's own scroll has landed.
  useEffect(() => {
    if (!scrollOnSelect.current) return;
    scrollOnSelect.current = false;
    if (!selectedRun || !sceneHashOf(selectedRun.run_id)) return;
    const timer = window.setTimeout(() => {
      terrainRef.current?.scrollIntoView({
        behavior: 'smooth',
        block: 'start',
      });
    }, 260);
    return () => window.clearTimeout(timer);
  }, [selectedRun]);

  const mapTitle = useMemo(() => {
    // While a year's geometry is still on its way the map would otherwise show
    // fewer lines than the scope contains, so say so in the caption.
    const trackNote =
      tracks.wanted === 0 || tracks.present === tracks.wanted
        ? ''
        : tracks.failedBuckets.length > 0
          ? ` · ${formatNumber(tracks.failedBuckets.length)} 个年份的轨迹加载失败`
          : ` · 轨迹加载中 ${formatNumber(tracks.present)}/${formatNumber(tracks.wanted)}`;
    if (selectedRun) return `${titleForShow(selectedRun)}${trackNote}`;
    const label = filterNote ?? scopeLabel(scope);
    if (!scopeRuns.length) return `${label} · 无记录`;
    return `${label} · ${formatNumber(scopeRuns.length)} 次 · ${formatDistanceKm(
      scopeTotals.distanceKm
    )} km${trackNote}`;
  }, [selectedRun, filterNote, scope, scopeRuns, scopeTotals.distanceKm, tracks]);

  // Unfiltered, the year series is the engine's build-time yearly summary for
  // the active scope — identical to buildYearSeries (proven by the shard
  // reconciliation gate), available before any detail shard arrives. A quick
  // filter narrows to a subset the summary cannot express.
  const yearSeries = useMemo(
    () => (quickFilter ? buildYearSeries(baseRuns) : yearPoints),
    [quickFilter, baseRuns, yearPoints]
  );
  const latestYear = latestYearFromSummary ?? new Date().getFullYear();
  const calendarYear = selectedDate
    ? Number(selectedDate.slice(0, 4))
    : selectedMonth
      ? Number(selectedYear)
      : selectedYear !== 'all'
        ? Number(selectedYear)
        : latestYear;
  const calendar = useMemo(
    () => buildCalendar(baseRuns, calendarYear),
    [baseRuns, calendarYear]
  );
  const dayRuns = useMemo(
    () =>
      selectedDate
        ? scopeRuns.filter((run) => run.date === selectedDate)
        : [],
    [scopeRuns, selectedDate]
  );
  const minYear = yearSeries.length ? yearSeries[0].year : calendarYear;
  const maxYear = latestYear;

  const failedCount = Object.keys(failedYears).length;

  return (
    <Layout>
      {failedCount > 0 ? (
        <div className="card" role="alert" style={{ margin: '12px 0', padding: '10px 14px' }}>
          <span style={{ fontSize: 13 }}>
            部分年份明细加载失败（{failedCount} 个）：
            {Object.values(failedYears).slice(0, 2).join('；')}
            {failedCount > 2 ? ' 等' : ''}
          </span>
          <button
            type="button"
            onClick={() => retryYears('all')}
            style={{ marginLeft: 10, fontSize: 12, cursor: 'pointer' }}
          >
            重试全部
          </button>
        </div>
      ) : null}

      <CyclingDashboard
        runs={runs}
        baseRuns={baseRuns}
        scopeRuns={scopeRuns}
        scope={scope}
        filterNote={filterNote}
        selectedMetric={selectedMetric}
        onSelectYear={selectYear}
        onSelectMonth={selectMonth}
        onSelectMetric={setSelectedMetric}
        onClearScope={clearScope}
        loading={!scopeReady}
        yearSeries={yearSeries}
        career={{
          totals: careerTotals,
          ui: careerUi,
        }}
      />

      <section id="journey" className={styles.section}>
        <DeferredYears need="all" minHeight={1100} label="行程足迹">
          <JourneyStats
            changeCity={(city) => selectQuickFilter('city', city)}
            changePeriod={(period) => selectQuickFilter('period', period)}
            onViewRun={selectRun}
          />
        </DeferredYears>
      </section>

      <section id="training" className={styles.section}>
        <SectionHeader index="05" kicker="TRAINING ANALYSIS" title="训练分析">
          <span className={styles.scopePill}>
            {filterNote ?? scopeLabel(scope)}
          </span>
        </SectionHeader>

        <DeferredYears need={scopeNeed} minHeight={500} label="训练分析">
          <TrainingAnalysis
            runs={scopeRuns}
            scopeLabel={filterNote ?? scopeLabel(scope)}
          />
        </DeferredYears>
      </section>

      <DeferredYears need={scopeNeed} minHeight={420} label="表现实验室">
        <PerformanceLab
          runs={scopeRuns}
          scopeLabel={filterNote ?? scopeLabel(scope)}
          onSelectRun={selectRun}
        />
      </DeferredYears>

      <section id="explore" className={styles.section}>
        <SectionHeader
          index="07"
          kicker="ACTIVITY EXPLORER"
          title="地图与全部记录"
        >
          <span className={styles.scopePill}>
            {filterNote ?? scopeLabel(scope)}
          </span>
        </SectionHeader>

        {/* The map card only mounts once this section is near the viewport,
            which also defers the maplibre chunk; once someone is here, the
            rest of the history prefetches so filters and the table complete. */}
        <DeferredYears
          need={scopeNeed}
          prefetch="all"
          minHeight={480}
          label="地图与记录"
        >
          <div className="space-y-4">
            <div className="card overflow-hidden">
              <Suspense fallback={<div style={{ minHeight: 420 }} className="p-6 text-sm opacity-70">地图加载中…</div>}>
                <RunMap
                  title={mapTitle}
                  viewState={viewState}
                  geoData={geoData}
                  setViewState={setViewState}
                  changeYear={(year) =>
                    selectYear(year === 'Total' ? 'all' : year)
                  }
                  thisYear={selectedYear === 'all' ? 'Total' : selectedYear}
                />
              </Suspense>
            </div>

            <div ref={terrainRef} className="scroll-mt-20">
              {selectedRun ? (
                <TerrainCard
                  run={selectedRun}
                  onClose={() => selectRun(null)}
                />
              ) : null}
            </div>

            <div className="card p-4 lg:p-6">
              <RunTable
                runs={scopeRuns}
                selectedRunId={selectedRunId}
                onSelectRun={selectRun}
                onClearScope={clearScope}
              />
            </div>
          </div>
        </DeferredYears>
      </section>

      <section id="calendar" className={styles.section}>
        <div className="card p-4 lg:p-6">
          <DeferredYears
            need={[String(calendarYear)]}
            minHeight={320}
            label={`${calendarYear} 年日历`}
          >
            <RunCalendar
              calendar={calendar}
              selectedMonth={selectedMonth}
              selectedDate={selectedDate}
              minYear={minYear}
              maxYear={maxYear}
              onSelectMonth={selectMonth}
              onSelectDate={selectDate}
              onSelectYear={selectYear}
            />
            {selectedDate && dayRuns.length ? (
              <DayDetail
                date={selectedDate}
                runs={dayRuns}
                selectedRunId={selectedRunId}
                onSelectRun={selectRun}
                onClose={() => selectDate(selectedDate)}
              />
            ) : null}
          </DeferredYears>
        </div>
      </section>

    </Layout>
  );
};

export default Index;
