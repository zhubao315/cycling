# CYCLING 3.0 · R2 构建与数据对账报告

日期：2026-12-08 · 提交：f83d99d（迁移源码）· 构建：`PATH_PREFIX=/cycling SITE_SPORT=cycling pnpm run build`

## 一、构建结果

| 项 | 值 |
|---|---|
| 冷构建（无缓存） | 74m14s（首次修复前基线，验证工具链可用） |
| 终构建（热缓存） | **13m11s ✓** |
| dist/index.html | 存在（3,757 B，含挂载点） |
| 本地资产 | index.html 引用 9 项，全部存在 |
| bundle | dist/assets 7 个 JS/CSS chunk |
| 轨迹分片 | 14 个 track 文件，15.5 MB |
| career-summary.json | 2,590 B（首屏摘要，patrol 预算 32 KB 的 8%） |

## 二、双口径数据对账（verify-shards）

```
verify-shards: OK (site cycling, scopes standard, all, reconciled)
```

| scope | 活动数 | 分片数 | 年份覆盖 |
|---|---|---|---|
| standard（≥3 km 骑行） | 5,839 | 14 | 2013–2026 |
| all（全部记录） | 7,991 | 14 | 2013–2026 |

- `reconciled: true`——分片行数之和 = career-summary 的 activity_count = 源 activities.json（7,991 行，verify-dist 复核）
- `source_checksum: sha256:f0d25dbe143fd7fb…`——源数据指纹入 manifest，任何源变动都会使对账失败
- 统计单源：`stats_engine: src/utils/cyclingStats.ts`（无第二套引擎）

## 三、发布门禁（verify-dist，SITE_SPORT=cycling）

```
verify-dist: OK
```

- 骑行文案在位（"本页只统计骑行记录"），跑步/徒步文案零混入
- summary_polyline 在源中保留、构建期剥离（分片插件），bundle 不携带几何

## 四、结论

构建、双口径对账、发布门禁全绿。数据边界遵守勘察结论（无速度/高程序列、心率 2022+、无功率——见 `CYCLING_3_PLAN.md`），本轮迁移未新增任何派生指标。
