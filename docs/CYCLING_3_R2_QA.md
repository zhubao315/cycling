# CYCLING 3.0 · R2 浏览器 QA 报告

日期：2026-12-08 · harness：`qa-cycling.mjs`（headless Chromium / playwright-core）· 目标：本地 dist 服务（`/cycling` 前缀，与 Pages 同路径语义）

## 结果：15/15 PASS · 0 FAIL · 0 运行时错误（连续三遍确认）

| # | 检查 | 结果 | 说明 |
|---|---|---|---|
| 1 | profile-title | PASS | 首屏「骑行生涯」标题在位 |
| 2 | career-span-on-first-paint | PASS | 分片全阻断下跨度 2013—2026 完整 |
| 3 | career-count-on-first-paint | PASS | **5,839 条**——Profile 摘要条呈现构建期对账值 |
| 4 | blocked-shards-skeletons | PASS | 6 个区块以 shimmer 占位，不空白不伪造 |
| 5 | boot-shards | PASS | **启动仅拉 2 个分片**（最近两年；修复前 14 个全量） |
| 6 | no-shard-404 | PASS | 无分片 4xx |
| 7 | journey-filled | PASS | 滚动到行程足迹后全量到达并渲染 |
| 8 | map-mounted | PASS | explore 地图 canvas 挂载 |
| 9 | table-rows | PASS | 80 行当年记录 |
| 10 | on-demand-shards | PASS | **滚动后 2 → 14**，按需加载语义成立 |
| 11 | scope-in-url | PASS | 切「全部活动」→ `?scope=all` |
| 12 | scope-count | PASS | **5,839 条 → 7,991 条**，双口径切换正确 |
| 13 | scope-all-shards-fetched | PASS | all scope 分片到达 |
| 14 | deeplink-date-written | PASS | `?date=` 深链写入并可恢复 |
| 15 | mobile-no-overflow | PASS | 390px 零横向溢出 |

## 本轮修复的两个 QA 暴露问题

1. **桌面首屏全量预取**：journey（need=all）经 600px 预取在 1440×900 下立即触发 14 分片 → 重区段改为真实可见才拉取（boot 2 个）。
2. **首屏无生涯计数**：计数只在折叠的「数据说明」里 → Profile 摘要条新增「骑行记录 N 条」（career-summary 对账值）。

## 错误口径说明

测试 1 故意 `route.abort()` 阻断全部分片（Summary-First 证明）；浏览器为每次阻断记一条 `Failed to load resource` console 噪音，harness 已按阶段屏蔽（仅测试 1 的资源加载噪音），**pageerror 与非阻断 console error 零容忍**，三遍均为 0。

## 结论

三重测试之三（浏览器 QA）通过。首屏摘要完备、分片按需、双口径切换、深链恢复、移动端全部达标。
