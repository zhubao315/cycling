import { useMemo } from 'react';
import SectionHeader from './SectionHeader';
import RouteComparison from './RouteComparison';
import {
  CLIMB_RELIABLE_YEAR,
  buildClimbStats,
  buildSpeedStats,
  formatNumber,
  type Quantiles,
  type RunRecord,
} from '@/utils/cyclingStats';
import styles from './style.module.css';

/**
 * Performance Lab (CYCLING 3.0 R3): average speed and climbing analytics.
 *
 * Honesty contract (docs/CYCLING_3_PLAN.md §一):
 * - speed data is one average per ride — no series, no segments, no zones;
 *   the panel says so instead of drawing what the data cannot support;
 * - climbing is device-reported from CLIMB_RELIABLE_YEAR on; earlier rides
 *   count as unknown, never as zero;
 * - no power, cadence, or altitude profile exists in the source — nothing
 *   here invents them.
 *
 * All numbers come from the cyclingStats engine (single source) over the
 * currently loaded scope; nothing is recomputed a second way.
 */

interface IPerformanceLabProps {
  runs: readonly RunRecord[];
  scopeLabel: string;
  onSelectRun: (_runId: number) => void;
}

const QuantileRow = ({
  label,
  q,
  unit,
  digits = 1,
}: {
  label: string;
  q: Quantiles | null;
  unit: string;
  digits?: number;
}) => (
  <div className={styles.plRow}>
    <span className={styles.plRowLabel}>{label}</span>
    {q ? (
      <span className={styles.plRowValues}>
        <span title="P25">p25 {q.p25.toFixed(digits)}</span>
        <b title="中位数">p50 {q.p50.toFixed(digits)}</b>
        <span title="P75">p75 {q.p75.toFixed(digits)}</span>
        <span title="P95">p95 {q.p95.toFixed(digits)}</span>
        <span className={styles.plUnit}>{unit} · n={formatNumber(q.n)}</span>
      </span>
    ) : (
      <span className={styles.plEmpty}>暂无可靠数据</span>
    )}
  </div>
);

const PerformanceLab = ({ runs, scopeLabel, onSelectRun }: IPerformanceLabProps) => {
  const speed = useMemo(() => buildSpeedStats(runs), [runs]);
  const climb = useMemo(() => buildClimbStats(runs), [runs]);
  const climbYears = useMemo(
    () => climb.byYear.filter((p) => p.year >= CLIMB_RELIABLE_YEAR),
    [climb]
  );
  const maxGain = Math.max(1, ...climbYears.map((p) => p.gainM));

  return (
    <section id="performance" className={styles.section} aria-labelledby="performance-title">
      <SectionHeader index="06" kicker="PERFORMANCE LAB" title="表现实验室">
        <span className={styles.scopePill}>{scopeLabel}</span>
      </SectionHeader>

      <div className={styles.plGrid}>
        {/* ---- average speed ---- */}
        <div className={styles.plCard}>
          <h3 className={styles.plTitle}>平均速度分析</h3>
          <QuantileRow label="单次均速" q={speed.perRide} unit="km/h" />
          {speed.byYear.length ? (
            <div className={styles.plYears}>
              {speed.byYear.slice(-8).map((p) => (
                <div key={p.year} className={styles.plYearRow} title={`${p.year} 年 ${p.rides} 次加权均速`}>
                  <span className={styles.plYearLabel}>{p.year}</span>
                  <span className={styles.plTrack}>
                    <span
                      className={styles.plFill}
                      style={{
                        width: `${Math.min(100, (p.weightedKmh / 40) * 100)}%`,
                      }}
                    />
                  </span>
                  <span className={styles.plYearValue}>{p.weightedKmh.toFixed(1)} km/h</span>
                </div>
              ))}
            </div>
          ) : (
            <p className={styles.plEmpty}>当前范围内没有可计算均速的记录。</p>
          )}
          <p className={styles.plNote}>
            年度值为<b>距离加权</b>均速（总里程 ÷ 总移动时长），非各次简单平均。
            数据只有每次骑行的单一均速——<b>无法呈现分段速度、区间统计或速度-海拔曲线</b>
            ，此处不做任何伪造。
          </p>
        </div>

        {/* ---- climbing ---- */}
        <div className={styles.plCard}>
          <h3 className={styles.plTitle}>爬升分析</h3>
          {climb.hasData ? (
            <>
              <p className={styles.plSummary}>
                累计爬升 <b>+{formatNumber(Math.round(climb.totalGainM ?? 0))} m</b>
                ，来自 {formatNumber(climb.knownRides)} 次有上报的骑行；
                另有 {formatNumber(climb.unknownRides)} 次无可靠爬升值
                （{CLIMB_RELIABLE_YEAR} 年前设备未上报或单次为 0），
                <b>不计入也不以 0 顶替</b>。
              </p>
              <QuantileRow label="单次爬升" q={climb.singleGain} unit="m" digits={0} />
              <QuantileRow label="每公里爬升" q={climb.climbPerKm} unit="m/km" />
              <QuantileRow label="上升速度（每次当量）" q={climb.vam} unit="m/h" digits={0} />
              {climbYears.length ? (
                <div className={styles.plYears}>
                  {climbYears.map((p) => (
                    <div key={p.year} className={styles.plYearRow} title={`${p.year} 年 ${p.knownRides} 次有爬升上报`}>
                      <span className={styles.plYearLabel}>{p.year}</span>
                      <span className={styles.plTrack}>
                        <span
                          className={styles.plFill}
                          style={{ width: `${(p.gainM / maxGain) * 100}%` }}
                        />
                      </span>
                      <span className={styles.plYearValue}>
                        +{formatNumber(Math.round(p.gainM))} m
                      </span>
                    </div>
                  ))}
                </div>
              ) : null}
            </>
          ) : (
            <p className={styles.plEmpty}>
              当前范围内没有 {CLIMB_RELIABLE_YEAR} 年起有爬升上报的骑行。
            </p>
          )}
          <p className={styles.plNote}>
            爬升口径：设备自 {CLIMB_RELIABLE_YEAR} 年起上报 elevation_gain；
            「上升速度」为每次骑行的当量值（爬升 ÷ 移动小时），
            <b>不是持续爬坡评级</b>。源数据没有高程序列——
            <b>不伪造路线高程剖面</b>；功率/踏频字段不存在，不做功率分析。
          </p>
        </div>
      </div>

      <div className={styles.plBelowGrid}>
        <RouteComparison runs={runs} onSelectRun={onSelectRun} />
      </div>
    </section>
  );
};

export default PerformanceLab;
