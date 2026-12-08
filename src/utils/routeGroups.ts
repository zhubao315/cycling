import * as mapboxPolyline from '@mapbox/polyline';
import gcoord from 'gcoord';
import { NEED_FIX_MAP } from './const';
import type { Activity } from './utils';
import { trackFor } from './tracks';

/**
 * Route fingerprinting for repeat-ride detection (CYCLING 3.0 R4).
 *
 * A route key is derived from the ride's REAL geometry (decoded polyline):
 * the start and end points snapped to a ~150 m grid plus the start→end
 * bearing quantised into octants. Two rides match only when all three agree
 * — start proximity alone is not enough (the task book demands geometry +
 * direction + distance multi-factor matching), and the caller additionally
 * checks the distance spread before calling two rides "the same route".
 *
 * Nothing is invented: a ride without a decoded polyline gets no fingerprint
 * and simply never appears in any group.
 */

export interface Coordinate {
  lat: number;
  lng: number;
}

export interface RouteFingerprint {
  start: Coordinate;
  end: Coordinate;
  /** start→end bearing in degrees [0, 360) */
  bearing: number;
  /** ~150 m grid cells of start and end */
  startCell: string;
  endCell: string;
  /** bearing octant 0–7 */
  octant: number;
}

/** Grid cell size for endpoint snapping, metres. */
export const GRID_M = 150;

const CELL_DEG_LAT = GRID_M / 111_320;
const cellOf = (c: Coordinate): string =>
  `${Math.round(c.lat / CELL_DEG_LAT)}:${Math.round(
    (c.lng * Math.cos((c.lat * Math.PI) / 180)) / CELL_DEG_LAT
  )}`;

export const bearingOf = (a: Coordinate, b: Coordinate): number => {
  const toRad = Math.PI / 180;
  const y = Math.sin((b.lng - a.lng) * toRad) * Math.cos(b.lat * toRad);
  const x =
    Math.cos(a.lat * toRad) * Math.sin(b.lat * toRad) -
    Math.sin(a.lat * toRad) * Math.cos(b.lat * toRad) * Math.cos((b.lng - a.lng) * toRad);
  return ((Math.atan2(y, x) / toRad) + 360) % 360;
};

/** Decode one encoded polyline; first and last point only, GCJ02→WGS84 like the map. */
export const fingerprintOfPolyline = (encoded: string): RouteFingerprint | null => {
  if (!encoded || encoded.length < 11) return null;
  let coords: number[][];
  try {
    coords = mapboxPolyline.decode(encoded);
  } catch {
    return null;
  }
  if (coords.length < 2) return null;
  const fix = (pair: number[]): Coordinate => {
    if (!NEED_FIX_MAP) return { lng: pair[0], lat: pair[1] };
    const [lng, lat] = gcoord.transform(
      [pair[1], pair[0]],
      gcoord.GCJ02,
      gcoord.WGS84
    );
    return { lng, lat };
  };
  const start = fix(coords[0]);
  const end = fix(coords[coords.length - 1]);
  const bearing = bearingOf(start, end);
  return {
    start,
    end,
    bearing,
    startCell: cellOf(start),
    endCell: cellOf(end),
    octant: Math.floor(bearing / 45) % 8,
  };
};

/** Fingerprint of a ride from whichever polyline the page has (bundle or shard). */
export const fingerprintOfRun = (run: Activity): RouteFingerprint | null => {
  const encoded = run.summary_polyline || trackFor(run.run_id);
  if (!encoded) return null;
  return fingerprintOfPolyline(encoded);
};

export const routeKeyOf = (fp: RouteFingerprint): string =>
  `${fp.startCell}|${fp.endCell}|${fp.octant}`;

export interface RouteGroup<T extends Activity = Activity> {
  key: string;
  runs: T[];
  /** representative fingerprint (first ride's) */
  fingerprint: RouteFingerprint;
  distanceKm: number[];
  /** max spread of ride distances within the group, as a fraction of the mean */
  spread: number;
}

/**
 * Group rides by route key. Rides without geometry are skipped (counted,
 * never grouped by guesswork). Groups are returned newest-first by each
 * group's most recent ride.
 */
export const groupRoutes = <T extends Activity>(
  runs: readonly T[]
): { groups: RouteGroup<T>[]; ungrouped: number } => {
  const map = new Map<string, { fp: RouteFingerprint; runs: T[] }>();
  let ungrouped = 0;
  for (const run of runs) {
    const fp = fingerprintOfRun(run);
    if (!fp) {
      ungrouped += 1;
      continue;
    }
    const key = routeKeyOf(fp);
    const bucket = map.get(key);
    if (bucket) bucket.runs.push(run);
    else map.set(key, { fp, runs: [run] });
  }
  const groups: RouteGroup<T>[] = [];
  for (const [key, { fp, runs: groupRuns }] of map) {
    const distances = groupRuns.map((r) => r.distance / 1000);
    const mean = distances.reduce((s, v) => s + v, 0) / distances.length;
    const spread = mean > 0
      ? Math.max(...distances.map((d) => Math.abs(d - mean))) / mean
      : 0;
    groups.push({
      key,
      runs: [...groupRuns].sort((a, b) =>
        (b.start_date_local ?? '').localeCompare(a.start_date_local ?? '')
      ),
      fingerprint: fp,
      distanceKm: distances,
      spread,
    });
  }
  groups.sort((a, b) =>
    (b.runs[0]?.start_date_local ?? '').localeCompare(a.runs[0]?.start_date_local ?? '')
  );
  return { groups, ungrouped };
};
