import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'vite';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const mapboxPolyline = require('@mapbox/polyline');

const server = await createServer({
  root: process.cwd(),
  server: { middlewareMode: true },
  appType: 'custom',
  logLevel: 'error',
});
let rg;
try {
  rg = await server.ssrLoadModule('/src/utils/routeGroups.ts');
} finally {
  await server.close();
}

const {
  fingerprintOfPolyline,
  bearingOf,
  routeKeyOf,
  groupRoutes,
  GRID_M,
} = rg;

const encode = (pairs) => mapboxPolyline.encode(pairs.map(([lat, lng]) => [lng, lat]));

// A ~500 m line due east at 39.9N, from (116.40, 39.90) to (116.406, 39.90)
const lineEast = encode([
  [39.9, 116.4],
  [39.9, 116.403],
  [39.9, 116.406],
]);
// Same corridor but reversed (west → east flip)
const lineWest = encode([
  [39.9, 116.406],
  [39.9, 116.403],
  [39.9, 116.4],
]);
// A different corridor ~5 km north
const lineNorth = encode([
  [39.95, 116.4],
  [39.956, 116.402],
]);

const ride = (id, encoded, distanceM, date) => ({
  run_id: id,
  name: `ride ${id}`,
  distance: distanceM,
  moving_time: '1:00:00',
  type: 'cycling',
  subtype: 'cycling',
  start_date: `${date} 08:00:00`,
  start_date_local: `${date} 08:00:00`,
  summary_polyline: encoded,
  average_speed: distanceM / 3600,
  streak: 1,
});

test('bearingOf：正东 90°，正北 0°', () => {
  const a = { lat: 39.9, lng: 116.4 };
  assert.ok(Math.abs(bearingOf(a, { lat: 39.9, lng: 116.5 }) - 90) < 0.5);
  assert.ok(bearingOf(a, { lat: 40.0, lng: 116.4 }) < 1);
});

test('fingerprintOfPolyline：端点/方位/网格键稳定', () => {
  const fp1 = fingerprintOfPolyline(lineEast);
  const fp2 = fingerprintOfPolyline(lineEast);
  assert.ok(fp1 && fp2);
  assert.equal(fp1.startCell, fp2.startCell);
  assert.equal(fp1.endCell, fp2.endCell);
  assert.equal(fp1.octant, fp2.octant); // due east → octant 2
  assert.ok(Math.abs(fp1.bearing - 90) < 1);
});

test('fingerprintOfPolyline：坏输入返回 null 不猜', () => {
  assert.equal(fingerprintOfPolyline(''), null);
  assert.equal(fingerprintOfPolyline('abc'), null); // 解码失败或点不足
});

test('groupRoutes：同路线聚合、反向不同组、无轨迹计 ungrouped', () => {
  const runs = [
    ride(1, lineEast, 30000, '2024-06-01'),
    ride(2, lineEast, 30500, '2024-06-08'),
    ride(3, lineWest, 30000, '2024-06-15'), // 反向：起终点网格互换 → 不同键
    ride(4, lineNorth, 12000, '2024-06-20'),
    { ...ride(5, null, 9000, '2024-06-21'), summary_polyline: null }, // 无几何
  ];
  const { groups, ungrouped } = groupRoutes(runs);
  assert.equal(ungrouped, 1);
  const east = groups.find((g) => g.runs.some((r) => r.run_id === 1));
  assert.equal(east.runs.length, 2);
  assert.equal(east.runs[0].run_id, 2); // 新到旧
  assert.ok(Math.abs(east.spread - Math.abs(30500 - 30000) / 2 / 30250) < 0.01);
  const west = groups.find((g) => g.runs.some((r) => r.run_id === 3));
  assert.notEqual(west.key, east.key); // 方向多因子生效
  assert.equal(groups.length, 3); // east / west / north
});

test('routeKeyOf：起终点与方向三段式', () => {
  const fp = fingerprintOfPolyline(lineEast);
  const key = routeKeyOf(fp);
  assert.equal(key.split('|').length, 3);
});

test('GRID_M = 150（网格口径常量，UI 文案引用）', () => {
  assert.equal(GRID_M, 150);
});
