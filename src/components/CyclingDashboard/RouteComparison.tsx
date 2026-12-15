import { useEffect, useMemo, useState } from 'react';
import {
  CLIMB_RELIABLE_YEAR,
  climbOfRun,
  formatDistanceKm,
  formatNumber,
  type RunRecord,
} from '@/utils/cyclingStats';
import { GRID_M, groupRoutes } from '@/utils/routeGroups';
import { ensureTracks, subscribeTracks, trackProgress } from '@/utils/tracks';
import { convertMovingTime2Sec } from '@/utils/utils';
import styles from './style.module.css';

/**
 * Repeat-route detection and re-ride comparison (CYCLING 3.0 R4).
 *
 * Matching is multi-factor (task book §二.3): start & end points snapped to
 * a ~150 m grid plus the start→end bearing octant, then a distance-spread
 * check — never start-point proximity alone. Rides without geometry never
 * join a group. Heart rate and climb comparisons show "无" for years the
 * device did not report them (pre-2022), instead of blank-filling.
 */

interface IRouteComparisonProps {
  runs: readonly RunRecord[];
  onSelectRun: (_runId: number) => void;
  /** minimum rides before a route counts as "repeated" */
  minRides?: number;
}

const MIN_RIDES = 3;

const fmtClock = (seconds: number): string => {
  const h = Math.floor(seconds / 3600);
  const m = Math.round((seconds % 3600) / 60);
  return h ? `${h} h ${m} m` : `${m} m`;
};

const RouteComparison = ({
  runs,
  onSelectRun,
  minRides = MIN_RIDES,
}: IRouteComparisonProps) => {
  const [, setTick] = useState(0);
  const [selectedKey, setSelectedKey] = useState<string | null>(null);

  useEffect(() => subscribeTracks(() => setTick((t) => t + 1)), []);
  useEffect(() => {
    void ensureTracks(runs);
  }, [runs]);

  const { groups, ungrouped } = useMemo(
    () => groupRoutes(runs),
    // 依赖表刻意含 trackProgress(runs).present：轨迹分片到达时重算分组。
    // （本仓未安装 eslint-plugin-react-hooks，不能写 eslint-disable 指令，
    // 否则 eslint 报 "Definition for rule ... was not found"。）
    [runs, trackProgress(runs).present]
  );

  const repeated = useMemo(
    () => groups.filter((g) => g.runs.length >= minRides),
    [groups, minRides]
  );

  const selected = useMemo(
    () => repeated.find((g) => g.key === selectedKey) ?? null,
    [repeated, selectedKey]
  );

  const pending = trackProgress(runs).pendingBuckets.length > 0;

  return (
    <div className={styles.plCard} id="route-comparison">
      <h3 className={styles.plTitle}>重复路线与复骑对比</h3>
      {pending ? (
        <p className={styles.plEmpty}>轨迹分片加载中，路线识别随分片到达逐步补全…</p>
      ) : null}
      {repeated.length ? (
        <>
          <ul className={styles.rcList}>
            {repeated.slice(0, 12).map((g) => (
              <li key={g.key}>
                <button
                  type="button"
                  className={styles.rcItem}
                  aria-pressed={selectedKey === g.key}
                  onClick={() =>
                    setSelectedKey(selectedKey === g.key ? null : g.key)
                  }
                >
                  <b>{formatNumber(g.runs.length)} 次</b>
                  <span className={styles.rcMeta}>
                    均距 {formatDistanceKm(
                      g.distanceKm.reduce((s, v) => s + v, 0) / g.distanceKm.length
                    )}{' '}
                    km · 最近 {g.runs[0].start_date_local.slice(0, 10)}
                  </span>
                </button>
              </li>
            ))}
          </ul>
          {selected ? (
            <div className={styles.rcDetail}>
              <table className={styles.rcTable}>
                <thead>
                  <tr>
                    <th>日期</th>
                    <th>距离</th>
                    <th>时长</th>
                    <th>均速</th>
                    <th>爬升</th>
                    <th>心率</th>
                  </tr>
                </thead>
                <tbody>
                  {selected.runs.slice(0, 10).map((run) => {
                    const climb = climbOfRun(run);
                    const hr =
                      typeof run.average_heartrate === 'number' &&
                      run.average_heartrate > 0
                        ? Math.round(run.average_heartrate)
                        : null;
                    return (
                      <tr key={run.run_id}>
                        <td>
                          <button
                            type="button"
                            className={styles.rcDateLink}
                            onClick={() => onSelectRun(run.run_id)}
                          >
                            {run.start_date_local.slice(0, 10)}
                          </button>
                        </td>
                        <td>{formatDistanceKm(run.distance / 1000)} km</td>
                        <td>
                          {fmtClock(convertMovingTime2Sec(run.moving_time))}
                        </td>
                        <td>{(run.average_speed * 3.6).toFixed(1)} km/h</td>
                        <td>{climb === null ? '无' : `+${Math.round(climb)} m`}</td>
                        <td>{hr === null ? '无' : `${hr} bpm`}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
              <p className={styles.plNote}>
                「无」= 该年设备未上报（爬升自 {CLIMB_RELIABLE_YEAR} 年、心率自
                2022 年起），不以 0 顶替。点日期在地图中查看该次轨迹。
              </p>
            </div>
          ) : (
            <p className={styles.plEmpty}>点一条路线展开复骑对比。</p>
          )}
          <p className={styles.plNote}>
            识别口径：起终点各按 {GRID_M} m 网格 + 方向八分区 + 距离离散度多因子
            匹配；无轨迹的 {formatNumber(ungrouped)} 次骑行不参与识别
            （不凭猜测归组）。仅列 ≥{minRides} 次的路线，最多展示 12 条。
          </p>
        </>
      ) : (
        <p className={styles.plEmpty}>
          当前范围内还没有 ≥{minRides} 次的同路线骑行。
        </p>
      )}
    </div>
  );
};

export default RouteComparison;
