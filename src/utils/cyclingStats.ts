import {
  Activity,
  convertMovingTime2Sec,
  locationForRun,
} from '@/utils/utils';

/**
 * Single source of truth for every number on the dashboard.
 *
 * Rules:
 * - only `cycling` records of at least 3 km enter the riding totals (running/hiking never mix in);
 * - records are de-duplicated by run_id and invalid rows are dropped, never zero-filled;
 * - a missing value is `null` (rendered as "—"), not 0;
 * - pace is always the weighted figure: total seconds / total kilometres.
 */

export type MetricKey = 'distance' | 'count' | 'duration' | 'elevation';

export interface RunRecord extends Activity {
  date: string;
  year: number;
  month: number;
  day: number;
  distanceKm: number;
  seconds: number;
  paceSecondsPerKm: number | null;
}

export interface RunningDataset {
  runs: RunRecord[];
  dropped: number;
}

export interface Totals {
  count: number;
  distanceKm: number;
  seconds: number;
  elevationM: number;
  /** Records whose device actually reported a climb value; the sum covers only these. */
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
}

export interface YearPoint extends Totals {
  year: number;
}

export interface DayStat extends Totals {
  date: string;
  runs: RunRecord[];
}

export interface CalendarCell {
  day: number;
  date: string;
  count: number;
  distanceKm: number;
  seconds: number;
  elevationM: number;
  runs: RunRecord[];
}

export interface CalendarMonth extends Totals {
  month: number;
  cells: Array<CalendarCell | null>;
}

export interface CalendarYear {
  year: number;
  months: CalendarMonth[];
  totals: Totals;
}

export interface RunScope {
  year: string; // 'all' or 'YYYY'
  month: number | null;
  date: string | null;
}

export interface GeoSummary {
  countries: string[];
  provinces: string[];
  cities: string[];
  homeProvince: string | null;
  /** Records the watch placed itself. */
  devicePlaced: number;
  /** Records placed from the GPS track, with no device location to keep. */
  trackPlaced: number;
}

export const METRICS: Array<{
  key: MetricKey;
  label: string;
  hint: string;
}> = [
  { key: 'distance', label: '里程', hint: '每年累计里程' },
  { key: 'count', label: '次数', hint: '每年骑行次数' },
  { key: 'duration', label: '时间', hint: '每年累计时长' },
  { key: 'elevation', label: '爬升', hint: '每年累计爬升' },
];

export const WEEKDAYS = ['一', '二', '三', '四', '五', '六', '日'];

/**
 * Riding-rhythm periods, bucketed from the real local start hour of every
 * ride (`start_date_local` HH). No titles, no synthetic names — a ride enters
 * exactly the bucket its hour belongs to, and only buckets with a real count
 * are rendered.
 */
const PERIOD_BUCKETS: Array<{
  maxHour: number;
  key: string;
  label: string;
  en: string;
  alpha: number;
}> = [
  { maxHour: 5, key: 'dawn', label: '凌晨', en: 'Dawn', alpha: 96 },
  { maxHour: 8, key: 'early', label: '清晨', en: 'Early AM', alpha: 84 },
  { maxHour: 11, key: 'morning', label: '上午', en: 'Morning', alpha: 70 },
  { maxHour: 17, key: 'afternoon', label: '午后', en: 'Afternoon', alpha: 56 },
  { maxHour: 20, key: 'evening', label: '傍晚', en: 'Evening', alpha: 42 },
  { maxHour: 23, key: 'night', label: '夜晚', en: 'Night', alpha: 28 },
];

export interface PeriodStat {
  key: string;
  label: string;
  en: string;
  alpha: number;
  count: number;
}

export const periodKeyOfRun = (run: Activity): string => {
  const hour = Number(run.start_date_local?.slice(11, 13));
  if (!Number.isFinite(hour) || hour < 0 || hour > 23) return '';
  for (const bucket of PERIOD_BUCKETS) {
    if (hour <= bucket.maxHour) return bucket.key;
  }
  return '';
};

/** Real-count period stats; buckets with zero rides are dropped, never shown as 0. */
export const buildPeriods = (
  runs: readonly Activity[]
): PeriodStat[] => {
  const counts = new Map<string, number>();
  for (const run of runs) {
    const key = periodKeyOfRun(run);
    if (!key) continue;
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return PERIOD_BUCKETS.map(({ key, label, en, alpha }) => ({
    key,
    label,
    en,
    alpha,
    count: counts.get(key) ?? 0,
  })).filter((period) => period.count > 0);
};

/** Quick-filter predicate: keep rides whose real start hour falls in `key`. */
export const filterRunsByPeriod = (
  run: RunRecord,
  key: string
): boolean => periodKeyOfRun(run) === key;

/** Chinese display label for a period key ('evening' → '傍晚'). */
export const periodLabelOfKey = (key: string): string => {
  for (const bucket of PERIOD_BUCKETS) {
    if (bucket.key === key) return bucket.label;
  }
  return key;
};

const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;

const number = (value: number): string =>
  value.toLocaleString('en-US', { maximumFractionDigits: 0 });

const parseRunDate = (
  value: string | undefined
): { date: string; year: number; month: number; day: number } | null => {
  if (!value) return null;
  const date = value.slice(0, 10);
  const match = ISO_DATE.exec(date);
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  return { date, year, month, day };
};

const paceFromRun = (
  speed: number | undefined,
  distanceKm: number,
  seconds: number
): number | null => {
  if (speed && Number.isFinite(speed) && speed > 0) {
    return 1000 / speed;
  }
  if (distanceKm > 0 && seconds > 0) {
    return seconds / distanceKm;
  }
  return null;
};

/**
 * De-duplicate by run_id, keep only Run records with a usable date, distance
 * and duration. Nothing is repaired with a zero.
 */
export const buildDataset = (raw: readonly Activity[]): RunningDataset => {
  const seen = new Set<number>();
  const runs: RunRecord[] = [];
  let dropped = 0;

  for (const activity of raw) {
    if (!activity || !/^cycling$/i.test(activity.type || '')) {
      dropped += 1;
      continue;
    }
    if (seen.has(activity.run_id)) {
      dropped += 1;
      continue;
    }
    seen.add(activity.run_id);

    const parsed = parseRunDate(activity.start_date_local);
    const distanceKm = activity.distance / 1000;
    const seconds = convertMovingTime2Sec(activity.moving_time);

    if (
      !parsed ||
      !Number.isFinite(distanceKm) ||
      distanceKm <= 0 ||
      !Number.isFinite(seconds) ||
      seconds <= 0
    ) {
      dropped += 1;
      continue;
    }

    runs.push({
      ...activity,
      ...parsed,
      distanceKm,
      seconds,
      paceSecondsPerKm: paceFromRun(
        activity.average_speed,
        distanceKm,
        seconds
      ),
    });
  }

  return { runs, dropped };
};

const dayDiff = (a: string, b: string): number =>
  Math.round(
    (Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86400000
  );

const streaks = (dates: string[]): { longest: number; current: number } => {
  if (!dates.length) return { longest: 0, current: 0 };
  const sorted = [...new Set(dates)].sort();
  let longest = 1;
  let run = 1;
  for (let i = 1; i < sorted.length; i += 1) {
    run = dayDiff(sorted[i - 1], sorted[i]) === 1 ? run + 1 : 1;
    longest = Math.max(longest, run);
  }
  let current = 1;
  for (let i = sorted.length - 1; i > 0; i -= 1) {
    if (dayDiff(sorted[i - 1], sorted[i]) !== 1) break;
    current += 1;
  }
  return { longest, current };
};

export const computeTotals = (runs: readonly RunRecord[]): Totals => {
  let distanceKm = 0;
  let seconds = 0;
  let elevationM = 0;
  let elevationCount = 0;
  let hrCount = 0;
  let hrSum = 0;
  let firstDate: string | null = null;
  let lastDate: string | null = null;

  for (const run of runs) {
    distanceKm += run.distanceKm;
    seconds += run.seconds;
    elevationM += run.elevation_gain || 0;
    if (run.elevation_gain) {
      elevationCount += 1;
    }
    if (run.average_heartrate) {
      hrCount += 1;
      hrSum += run.average_heartrate;
    }
    if (!firstDate || run.date < firstDate) firstDate = run.date;
    if (!lastDate || run.date > lastDate) lastDate = run.date;
  }

  const activeDates = runs.map((run) => run.date);
  const { longest, current } = streaks(activeDates);

  return {
    count: runs.length,
    distanceKm,
    seconds,
    elevationM,
    elevationCount,
    paceSecondsPerKm:
      runs.length && distanceKm > 0 && seconds > 0
        ? seconds / distanceKm
        : null,
    hrCount,
    hrAverage: hrCount ? hrSum / hrCount : null,
    activeDays: new Set(activeDates).size,
    firstDate,
    lastDate,
    longestStreak: longest,
    currentStreak: runs.length ? current : 0,
    averageDistanceKm: runs.length ? distanceKm / runs.length : null,
    averageSeconds: runs.length ? seconds / runs.length : null,
  };
};

export const availableYears = (runs: readonly RunRecord[]): number[] =>
  [...new Set(runs.map((run) => run.year))].sort((a, b) => a - b);

/**
 * Suspected never-switched-off devices: over 4 h and slower than 6 km/h.
 * Kept in the totals (we never delete records) but counted honestly.
 */
export const countIdleWatchRuns = (runs: readonly RunRecord[]): number =>
  runs.filter(
    (run) => run.seconds > 4 * 3600 && (run.average_speed ?? 0) * 3.6 < 6
  ).length;

/** `YYYY-MM` totals in ascending order — the monthly reconciliation view. */
export const buildMonthSeries = (
  runs: readonly RunRecord[]
): Array<{ month: string } & Totals> => {
  const byMonth = new Map<string, RunRecord[]>();
  for (const run of runs) {
    const month = run.date.slice(0, 7);
    const bucket = byMonth.get(month);
    if (bucket) bucket.push(run);
    else byMonth.set(month, [run]);
  }
  return [...byMonth.entries()]
    .sort((a, b) => (a[0] < b[0] ? -1 : 1))
    .map(([month, monthRuns]) => ({ month, ...computeTotals(monthRuns) }));
};

/**
 * Site-specific scalars the first screen renders straight from
 * career-summary.json (see scripts/build-data-shards.mjs), so the page never
 * recomputes career-wide facts from shards.
 */
export const buildUiScalars = (runs: readonly RunRecord[]) => {
  const years = runs
    .filter((run) => run.average_heartrate)
    .map((run) => run.year);
  return { hrFirstYear: years.length ? Math.min(...years) : null };
};

export const buildYearSeries = (runs: readonly RunRecord[]): YearPoint[] => {
  const years = availableYears(runs);
  if (!years.length) return [];

  const byYear = new Map<number, RunRecord[]>();
  for (const run of runs) {
    const bucket = byYear.get(run.year);
    if (bucket) bucket.push(run);
    else byYear.set(run.year, [run]);
  }

  const out: YearPoint[] = [];
  for (let year = years[0]; year <= years[years.length - 1]; year += 1) {
    out.push({ year, ...computeTotals(byYear.get(year) ?? []) });
  }
  return out;
};

export const buildDayMap = (
  runs: readonly RunRecord[]
): Map<string, DayStat> => {
  const byDate = new Map<string, RunRecord[]>();
  for (const run of runs) {
    const bucket = byDate.get(run.date);
    if (bucket) bucket.push(run);
    else byDate.set(run.date, [run]);
  }
  const map = new Map<string, DayStat>();
  byDate.forEach((dayRuns, date) => {
    map.set(date, { date, runs: dayRuns, ...computeTotals(dayRuns) });
  });
  return map;
};

export const daysInMonth = (year: number, month: number): number =>
  new Date(year, month, 0).getDate();

/** Monday-first offset: 0 = Monday, 6 = Sunday. */
export const firstWeekdayOffset = (year: number, month: number): number =>
  (new Date(year, month - 1, 1).getDay() + 6) % 7;

export const buildCalendar = (
  runs: readonly RunRecord[],
  year: number
): CalendarYear => {
  const yearRuns = runs.filter((run) => run.year === year);
  const dayMap = buildDayMap(yearRuns);
  const months: CalendarMonth[] = [];

  for (let month = 1; month <= 12; month += 1) {
    const monthRuns = yearRuns.filter((run) => run.month === month);
    const cells: Array<CalendarCell | null> = [];
    const offset = firstWeekdayOffset(year, month);
    for (let i = 0; i < offset; i += 1) cells.push(null);

    const total = daysInMonth(year, month);
    for (let day = 1; day <= total; day += 1) {
      const date = `${year}-${String(month).padStart(2, '0')}-${String(
        day
      ).padStart(2, '0')}`;
      const stat = dayMap.get(date);
      cells.push({
        day,
        date,
        count: stat?.count ?? 0,
        distanceKm: stat?.distanceKm ?? 0,
        seconds: stat?.seconds ?? 0,
        elevationM: stat?.elevationM ?? 0,
        runs: stat?.runs ?? [],
      });
    }

    months.push({ month, cells, ...computeTotals(monthRuns) });
  }

  return { year, months, totals: computeTotals(yearRuns) };
};

export const filterRunsByScope = (
  runs: readonly RunRecord[],
  scope: RunScope
): RunRecord[] => {
  if (scope.date) {
    return runs.filter((run) => run.date === scope.date);
  }
  if (scope.year === 'all') return [...runs];
  const year = Number(scope.year);
  return runs.filter(
    (run) =>
      run.year === year &&
      (scope.month === null || run.month === scope.month)
  );
};

export const scopeLabel = (scope: RunScope): string => {
  if (scope.date) return formatDateCN(scope.date);
  if (scope.year === 'all') return '全部历史';
  if (scope.month) return `${scope.year} 年 ${scope.month} 月`;
  return `${scope.year} 年`;
};

export const formatNumber = number;

export const formatDistanceKm = (km: number | null): string => {
  if (km === null || !Number.isFinite(km)) return '—';
  return km.toLocaleString('en-US', {
    minimumFractionDigits: 0,
    maximumFractionDigits: km >= 100 ? 1 : 2,
  });
};

export const formatPaceSeconds = (seconds: number | null): string => {
  if (seconds === null || !Number.isFinite(seconds) || seconds <= 0) {
    return '—';
  }
  const rounded = Math.round(seconds);
  const minutes = Math.floor(rounded / 60);
  const rest = rounded % 60;
  return `${minutes}'${String(rest).padStart(2, '0')}"`;
};

export const formatDurationLong = (seconds: number | null): string => {
  if (seconds === null || !Number.isFinite(seconds) || seconds <= 0) {
    return '—';
  }
  const totalMinutes = Math.round(seconds / 60);
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  if (!hours) return `${minutes} m`;
  return `${formatNumber(hours)} h ${String(minutes).padStart(2, '0')} m`;
};

export const formatRunClock = (seconds: number): string => {
  const total = Math.max(0, Math.round(seconds));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
};

export const formatDateCN = (date: string): string => {
  const [year, month, day] = date.split('-');
  return `${year} 年 ${Number(month)} 月 ${Number(day)} 日`;
};

export const formatDateShort = (date: string): string => {
  const [, month, day] = date.split('-');
  return `${Number(month)}.${String(Number(day)).padStart(2, '0')}`;
};

export const formatMonthCN = (month: number): string => `${month} 月`;

export const weekdayCN = (date: string): string => {
  const index = new Date(`${date}T00:00:00`).getDay();
  return `周${['日', '一', '二', '三', '四', '五', '六'][index]}`;
};

/** 0 = no run, 1 = <10 km, 2 = 10–15, 3 = 15–20, 4 = 20–30, 5 = 30+. */
export const calendarLevel = (km: number): 0 | 1 | 2 | 3 | 4 | 5 => {
  if (!(km > 0)) return 0;
  if (km < 10) return 1;
  if (km < 15) return 2;
  if (km < 20) return 3;
  if (km < 30) return 4;
  return 5;
};

/** Which daily figure the calendar shades by (R3 metric switch). */
export type CalendarMetric = 'count' | 'distance' | 'duration' | 'elevation';

export const CALENDAR_METRICS: Array<{ key: CalendarMetric; label: string }> = [
  { key: 'count', label: '次数' },
  { key: 'distance', label: '里程' },
  { key: 'duration', label: '时长' },
  { key: 'elevation', label: '爬升' },
];

/** Shade level of one day under the chosen metric; 0 = no data. */
export const calendarLevelFor = (
  metric: CalendarMetric,
  cell: CalendarCell
): 0 | 1 | 2 | 3 | 4 | 5 => {
  switch (metric) {
    case 'count':
      if (cell.count <= 0) return 0;
      if (cell.count === 1) return 1;
      if (cell.count === 2) return 2;
      if (cell.count === 3) return 3;
      if (cell.count === 4) return 4;
      return 5;
    case 'duration': {
      const h = cell.seconds / 3600;
      if (!(h > 0)) return 0;
      if (h < 1) return 1;
      if (h < 2) return 2;
      if (h < 3) return 3;
      if (h < 4) return 4;
      return 5;
    }
    case 'elevation':
      // 2022+ only: the device reported gains from then on, so earlier days
      // legitimately shade as empty — the UI says so next to the switch.
      if (!(cell.elevationM > 0)) return 0;
      if (cell.elevationM < 20) return 1;
      if (cell.elevationM < 50) return 2;
      if (cell.elevationM < 100) return 3;
      if (cell.elevationM < 250) return 4;
      return 5;
    case 'distance':
    default:
      return calendarLevel(cell.distanceKm);
  }
};

export const metricNumber = (
  point: Totals,
  metric: MetricKey
): number | null => {
  switch (metric) {
    case 'distance':
      return point.distanceKm;
    case 'count':
      return point.count;
    case 'duration':
      return point.seconds;
    case 'elevation':
      return point.elevationM;
  }
};

export const formatMetric = (point: Totals, metric: MetricKey): string => {
  switch (metric) {
    case 'distance':
      return `${formatDistanceKm(point.distanceKm)} km`;
    case 'count':
      return `${formatNumber(point.count)} 次`;
    case 'duration':
      return formatDurationLong(point.seconds);
    case 'elevation':
      return `${formatNumber(point.elevationM)} m`;
  }
};

export const computeGeo = (runs: readonly RunRecord[]): GeoSummary => {
  const provinces = new Map<string, number>();
  const countries = new Set<string>();
  const cities = new Set<string>();
  let devicePlaced = 0;
  let trackPlaced = 0;

  for (const run of runs) {
    const location = locationForRun(run);
    if (location.country) countries.add(location.country);
    if (location.province) {
      provinces.set(
        location.province,
        (provinces.get(location.province) ?? 0) + run.distanceKm
      );
    }
    if (location.city.length > 1) cities.add(location.city);
    if (run.location_country) {
      devicePlaced += 1;
    } else if (run.location_resolved) {
      trackPlaced += 1;
    }
  }

  const provinceRanking = [...provinces.entries()].sort(
    (a, b) => b[1] - a[1]
  );
  const homeProvince = provinceRanking.length
    ? provinceRanking[0][0]
        .replace(/(维吾尔|壮族|回族)?自治区$/, '')
        .replace(/特别行政区$/, '')
        .replace(/[省市]$/, '')
    : null;

  return {
    countries: [...countries],
    provinces: provinceRanking.map(([name]) => name),
    cities: [...cities],
    homeProvince: homeProvince || null,
    devicePlaced,
    trackPlaced,
  };
};

// ---------------------------------------------------------------------------
// Performance Lab A (R3): climbing and average-speed analytics.
//
// Data-boundary rules (docs/CYCLING_3_PLAN.md §一), enforced here:
// - elevation_gain is only trustworthy from CLIMB_RELIABLE_YEAR on; earlier
//   years are counted as unknown, never as 0 (the device did not record them);
// - there is no speed series — only each ride's single average_speed (m/s);
//   every speed figure below is a per-ride or distance-weighted average and
//   the UI must say so;
// - no power, no cadence, no altitude series: nothing here invents them.
// ---------------------------------------------------------------------------

/** elevation_gain starts being device-reported around this year. */
export const CLIMB_RELIABLE_YEAR = 2022;

export interface Quantiles {
  n: number;
  min: number;
  p25: number;
  p50: number;
  p75: number;
  p95: number;
  max: number;
  mean: number;
}

/** Linear-interpolated quantiles of a non-empty sample; null when empty. */
export const quantilesOf = (values: readonly number[]): Quantiles | null => {
  const n = values.length;
  if (!n) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const at = (q: number): number => {
    const pos = (n - 1) * q;
    const lo = Math.floor(pos);
    const hi = Math.ceil(pos);
    return sorted[lo] + (sorted[hi] - sorted[lo]) * (pos - lo);
  };
  const mean = values.reduce((s, v) => s + v, 0) / n;
  return {
    n,
    min: sorted[0],
    p25: at(0.25),
    p50: at(0.5),
    p75: at(0.75),
    p95: at(0.95),
    max: sorted[n - 1],
    mean,
  };
};

/** Climb metres of one ride, or null when the source never recorded them. */
export const climbOfRun = (run: RunRecord): number | null => {
  const gain = run.elevation_gain;
  if (typeof gain !== 'number' || !Number.isFinite(gain) || gain <= 0) return null;
  if (run.year < CLIMB_RELIABLE_YEAR) return null;
  return gain;
};

/** Ascent metres per kilometre of one ride; null when climb unknown. */
export const climbPerKmOf = (run: RunRecord): number | null => {
  const gain = climbOfRun(run);
  if (gain === null || run.distanceKm <= 0) return null;
  return gain / run.distanceKm;
};

/**
 * VAM-style vertical speed of one ride in m/h: gain ÷ moving hours.
 * Per-ride equivalent, not a sustained-climb rating — short city rides with
 * one overpass land here too, so the UI presents it as a distribution.
 */
export const vamOf = (run: RunRecord): number | null => {
  const gain = climbOfRun(run);
  if (gain === null || run.seconds <= 0) return null;
  return gain / (run.seconds / 3600);
};

export interface ClimbYearPoint {
  year: number;
  gainM: number;
  /** rides whose gain the device actually reported that year */
  knownRides: number;
  /** rides in scope that year whose gain is unknown (counted, never zeroed) */
  unknownRides: number;
}

export interface ClimbStats {
  /** true when at least one reliable-climb ride is in the sample */
  hasData: boolean;
  totalGainM: number | null;
  knownRides: number;
  unknownRides: number;
  byYear: ClimbYearPoint[];
  singleGain: Quantiles | null;
  climbPerKm: Quantiles | null;
  vam: Quantiles | null;
}

export const buildClimbStats = (runs: readonly RunRecord[]): ClimbStats => {
  const byYearMap = new Map<number, ClimbYearPoint>();
  const gains: number[] = [];
  const perKms: number[] = [];
  const vams: number[] = [];
  let total = 0;
  let known = 0;
  for (const run of runs) {
    const point =
      byYearMap.get(run.year) ??
      { year: run.year, gainM: 0, knownRides: 0, unknownRides: 0 };
    const gain = climbOfRun(run);
    if (gain === null) {
      point.unknownRides += 1;
    } else {
      point.gainM += gain;
      point.knownRides += 1;
      total += gain;
      known += 1;
      gains.push(gain);
      const perKm = climbPerKmOf(run);
      if (perKm !== null) perKms.push(perKm);
      const vam = vamOf(run);
      if (vam !== null) vams.push(vam);
    }
    byYearMap.set(run.year, point);
  }
  return {
    hasData: known > 0,
    totalGainM: known ? total : null,
    knownRides: known,
    unknownRides: runs.length - known,
    byYear: [...byYearMap.values()].sort((a, b) => a.year - b.year),
    singleGain: quantilesOf(gains),
    climbPerKm: quantilesOf(perKms),
    vam: quantilesOf(vams),
  };
};

export interface SpeedYearPoint {
  year: number;
  /** distance-weighted average, km/h: total km ÷ total moving hours */
  weightedKmh: number;
  rides: number;
}

export interface SpeedStats {
  hasData: boolean;
  /** per-ride average speeds, km/h (each ride counts once) */
  perRide: Quantiles | null;
  byYear: SpeedYearPoint[];
}

export const buildSpeedStats = (runs: readonly RunRecord[]): SpeedStats => {
  const perRide: number[] = [];
  const byYearMap = new Map<number, { metres: number; seconds: number; rides: number }>();
  for (const run of runs) {
    const speed = run.average_speed;
    if (Number.isFinite(speed) && speed > 0) perRide.push(speed * 3.6);
    const point =
      byYearMap.get(run.year) ?? { metres: 0, seconds: 0, rides: 0 };
    point.metres += run.distanceKm * 1000;
    point.seconds += run.seconds;
    point.rides += 1;
    byYearMap.set(run.year, point);
  }
  const byYear: SpeedYearPoint[] = [];
  for (const [year, p] of byYearMap) {
    if (p.seconds > 0) {
      byYear.push({
        year,
        weightedKmh: (p.metres / p.seconds) * 3.6,
        rides: p.rides,
      });
    }
  }
  byYear.sort((a, b) => a.year - b.year);
  return {
    hasData: perRide.length > 0,
    perRide: quantilesOf(perRide),
    byYear,
  };
};

/**
 * Where a ride's place name came from (R4 dual provenance):
 * the watch's own geocoded value (`location_country`) versus the place
 * reverse-derived from the GPS track (`location_resolved`). The two are
 * counted separately and never merged into one "verified" figure —
 * a track-derived city is an inference, and the UI must label it as such.
 */
export interface GeoProvenance {
  /** records the device itself placed */
  device: number;
  /** records placed only from the GPS track (inference) */
  trackDerived: number;
  /** records with neither */
  unknown: number;
}

export const geoProvenanceOf = (
  runs: ReadonlyArray<{
    location_country?: string | null;
    location_resolved?: string | null;
  }>
): GeoProvenance => {
  let device = 0;
  let trackDerived = 0;
  let unknown = 0;
  for (const run of runs) {
    if (run.location_country) device += 1;
    else if (run.location_resolved) trackDerived += 1;
    else unknown += 1;
  }
  return { device, trackDerived, unknown };
};
