import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'vite';

const server = await createServer({
  root: process.cwd(),
  server: { middlewareMode: true },
  appType: 'custom',
  logLevel: 'error',
});
let stats;
try {
  stats = await server.ssrLoadModule('/src/utils/cyclingStats.ts');
} finally {
  await server.close();
}

const {
  buildDataset,
  quantilesOf,
  climbOfRun,
  climbPerKmOf,
  vamOf,
  buildClimbStats,
  buildSpeedStats,
  CLIMB_RELIABLE_YEAR,
} = stats;

const act = (over = {}) => ({
  run_id: 1,
  name: 'test ride',
  distance: 20000,
  moving_time: '1:00:00',
  type: 'cycling',
  subtype: 'cycling',
  start_date: '2024-03-01 08:00:00',
  start_date_local: '2024-03-01 08:00:00',
  average_speed: 20 / 3.6,
  streak: 1,
  ...over,
});

const mk = (rows) => buildDataset(rows).runs;

test('CLIMB_RELIABLE_YEAR = 2022（口径常量）', () => {
  assert.equal(CLIMB_RELIABLE_YEAR, 2022);
});

test('climbOfRun：2022 前视为未知（null），不当 0', () => {
  const [old2019] = mk([act({ start_date_local: '2019-05-01 08:00:00', elevation_gain: 120 })]);
  const [old2021] = mk([act({ start_date_local: '2021-05-01 08:00:00', elevation_gain: 120 })]);
  const [new2022] = mk([act({ start_date_local: '2022-05-01 08:00:00', elevation_gain: 120 })]);
  const [zero] = mk([act({ elevation_gain: 0 })]);
  const [missing] = mk([act({ elevation_gain: null })]);
  assert.equal(climbOfRun(old2019), null);
  assert.equal(climbOfRun(old2021), null);
  assert.equal(climbOfRun(new2022), 120);
  assert.equal(climbOfRun(zero), null); // 0 与缺失同样不入爬升样本
  assert.equal(climbOfRun(missing), null);
});

test('climbPerKmOf / vamOf：单位与防御', () => {
  const [ride] = mk([act({ distance: 20000, moving_time: '1:00:00', elevation_gain: 300 })]);
  assert.equal(climbPerKmOf(ride), 15); // 300 m / 20 km
  assert.equal(vamOf(ride), 300); // 300 m / 1 h
  const [short] = mk([act({ moving_time: '0:00:30', elevation_gain: 10 })]);
  assert.ok(vamOf(short) > 1000); // 短时段大值——分布口径由 UI 呈现
});

test('quantilesOf：线性插值分位数与空样本', () => {
  assert.equal(quantilesOf([]), null);
  const q = quantilesOf([1, 2, 3, 4]);
  assert.equal(q.n, 4);
  assert.equal(q.min, 1);
  assert.equal(q.max, 4);
  assert.equal(q.p50, 2.5);
  assert.equal(q.mean, 2.5);
  const q95 = quantilesOf([0, 100]);
  assert.ok(q95.p95 > 90 && q95.p95 < 100);
});

test('buildClimbStats：年度分桶 + 未知场次计数不填 0', () => {
  const runs = mk([
    act({ run_id: 1, start_date_local: '2022-06-01 08:00:00', elevation_gain: 200 }),
    act({ run_id: 2, start_date_local: '2022-07-01 08:00:00', elevation_gain: 300 }),
    act({ run_id: 3, start_date_local: '2023-06-01 08:00:00', elevation_gain: null }),
    act({ run_id: 4, start_date_local: '2019-06-01 08:00:00', elevation_gain: 999 }), // 设备未报，未知
  ]);
  const s = buildClimbStats(runs);
  assert.equal(s.hasData, true);
  assert.equal(s.totalGainM, 500);
  assert.equal(s.knownRides, 2);
  assert.equal(s.unknownRides, 2);
  const y2022 = s.byYear.find((p) => p.year === 2022);
  assert.equal(y2022.gainM, 500);
  assert.equal(y2022.knownRides, 2);
  const y2019 = s.byYear.find((p) => p.year === 2019);
  assert.equal(y2019.gainM, 0);
  assert.equal(y2019.unknownRides, 1); // 999 从未计入
  assert.equal(s.singleGain.n, 2);
  assert.equal(s.singleGain.max, 300);
});

test('buildClimbStats：全无可靠爬升时 hasData=false，总量 null', () => {
  const runs = mk([act({ start_date_local: '2018-06-01 08:00:00', elevation_gain: 500 })]);
  const s = buildClimbStats(runs);
  assert.equal(s.hasData, false);
  assert.equal(s.totalGainM, null);
  assert.equal(s.unknownRides, 1);
});

test('buildSpeedStats：单次均速分布（km/h）+ 年度加权均速', () => {
  const runs = mk([
    act({ run_id: 1, distance: 36000, moving_time: '1:00:00', average_speed: 10, start_date_local: '2024-06-01 08:00:00' }), // 36 km/h
    act({ run_id: 2, distance: 18000, moving_time: '1:00:00', average_speed: 5, start_date_local: '2024-06-02 08:00:00' }), // 18 km/h
  ]);
  const s = buildSpeedStats(runs);
  assert.equal(s.hasData, true);
  assert.equal(s.perRide.min, 18);
  assert.equal(s.perRide.max, 36);
  const y = s.byYear.find((p) => p.year === 2024);
  // 加权：54 km / 2 h = 27 km/h（不是 (36+18)/2=27 —— 此例巧合相等，验证公式用不等权）
  assert.equal(y.weightedKmh, 27);
  assert.equal(y.rides, 2);
});

test('buildSpeedStats：不等权加权 ≠ 简单平均（防第二套错误公式）', () => {
  const runs = mk([
    act({ run_id: 1, distance: 10000, moving_time: '0:20:00', average_speed: 10 / 3.6, start_date_local: '2024-06-01 08:00:00' }), // 30 km/h, 0.333h
    act({ run_id: 2, distance: 10000, moving_time: '1:00:00', average_speed: 10 / 3.6, start_date_local: '2024-06-02 08:00:00' }), // 10 km/h, 1h
  ]);
  const s = buildSpeedStats(runs);
  const y = s.byYear.find((p) => p.year === 2024);
  // km/h = total metres ÷ total seconds × 3.6 = 20000/4800×3.6 = 15
  const expected = (20000 / 4800) * 3.6;
  assert.ok(Math.abs(y.weightedKmh - expected) < 1e-9, `${y.weightedKmh} != ${expected}`);
  assert.ok(y.weightedKmh < 20); // 简单平均会是 20——加权必须更低
});

test('buildSpeedStats：零时长/零速记录不入分布也不除零', () => {
  const runs = mk([
    act({ average_speed: 0, distance: 5000, moving_time: '0:00:00', start_date_local: '2024-06-03 08:00:00' }),
  ]);
  const s = buildSpeedStats(runs);
  assert.equal(s.hasData, false);
  assert.equal(s.perRide, null);
  assert.equal(s.byYear.length, 0); // 零秒年份无加权值
});

test('calendarLevelFor：四指标分级与空数据', async () => {
  const { calendarLevelFor } = stats;
  const cell = (over = {}) => ({
    day: 1, date: '2024-06-01', count: 0, distanceKm: 0, seconds: 0, elevationM: 0, runs: [], ...over,
  });
  // count
  assert.equal(calendarLevelFor('count', cell({ count: 1 })), 1);
  assert.equal(calendarLevelFor('count', cell({ count: 3 })), 3);
  assert.equal(calendarLevelFor('count', cell({ count: 6 })), 5);
  // duration
  assert.equal(calendarLevelFor('duration', cell({ seconds: 30 * 60 })), 1);
  assert.equal(calendarLevelFor('duration', cell({ seconds: 4 * 3600 })), 5);
  // elevation
  assert.equal(calendarLevelFor('elevation', cell({ elevationM: 15 })), 1);
  assert.equal(calendarLevelFor('elevation', cell({ elevationM: 300 })), 5);
  // 空数据一律 0（不涂色不伪造）
  for (const m of ['count', 'distance', 'duration', 'elevation']) {
    assert.equal(calendarLevelFor(m, cell()), 0, m);
  }
  // distance 沿用既有 calendarLevel
  assert.equal(calendarLevelFor('distance', cell({ distanceKm: 25 })), 4);
});
