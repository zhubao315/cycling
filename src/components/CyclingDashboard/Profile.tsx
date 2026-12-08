import useSiteMetadata from '@/hooks/useSiteMetadata';
import SportIcon from '@/components/SportIcon';
import {
  type Totals,
  formatNumber,
} from '@/utils/cyclingStats';
import type { careerUi as storeCareerUi } from '@/utils/activityStore';
import styles from './style.module.css';

const dotDate = (date: string | null): string =>
  date ? date.replaceAll('-', '.') : '—';

interface IProfileProps {
  /** Build-time, engine-reconciled career scalars for the active scope. */
  career: { totals: Totals; ui: ReturnType<typeof storeCareerUi> };
}

/**
 * Compact personal cycling archive. Distance and climb KPIs belong to
 * CoreMetrics; the profile carries the identity strip plus a metadata row
 * whose 骑行记录 count comes from the build-time summary, so the headline
 * number is on the very first paint — before any detail shard has arrived.
 * Every number comes from the build-time summary; nothing waits on shards.
 */
const Profile = ({ career }: IProfileProps) => {
  const meta = useSiteMetadata();
  const { totals, ui } = career;

  const firstYear = totals.firstDate?.slice(0, 4) ?? '';
  const lastYear = totals.lastDate?.slice(0, 4) ?? '';
  const span = firstYear && lastYear ? `${firstYear}—${lastYear}` : '—';
  const sportKey = meta.siteUrl.replace(/\/$/, '').split('/').pop() ?? '';
  const footprint = ui?.geo
    ? `${ui.geo.countries}/${ui.geo.provinces}/${ui.geo.cities}`
    : '—';

  return (
    <section className={styles.profile} aria-labelledby="profile-title">
      <div className={styles.identity}>
        <SportIcon name={sportKey} size={24} className={styles.sportIcon} />
        <div className={styles.identityText}>
          <p className={styles.eyebrow}>{sportKey.toUpperCase()} / PERSONAL ARCHIVE</p>
          <h1 id="profile-title" className={styles.profileTitle}>骑行生涯</h1>
          {meta.tagline ? <p className={styles.tagline}>{meta.tagline}</p> : null}
        </div>
      </div>
      <dl className={styles.metaTags}>
        <div className={styles.metaTag}>
          <dt>骑行记录</dt>
          <dd>{formatNumber(totals.count)} 条</dd>
        </div>
        <div className={styles.metaTag}>
          <dt>记录跨度</dt>
          <dd>{span}</dd>
        </div>
        <div className={styles.metaTag}>
          <dt>最近骑行</dt>
          <dd>{dotDate(totals.lastDate)}</dd>
        </div>
        <div className={styles.metaTag}>
          <dt>骑行足迹</dt>
          <dd>{footprint}</dd>
        </div>
        <div className={styles.metaTag}>
          <dt>主要区域</dt>
          <dd>{ui?.geo?.homeProvince ?? '—'}</dd>
        </div>
      </dl>
    </section>
  );
};

export default Profile;
