# CYCLING 3.0 · R2 单元测试报告

日期：2026-12-08 · 运行器：`node --test tests/*.test.mjs`（Node 26 本地 / CI Node 22）

## 结果

```
tests 18 · pass 18 · fail 0
```

| 文件 | 例数 | 覆盖对象 |
|---|---|---|
| tests/activityStore.test.mjs | 10 | 分片仓：boot=最近两年、ensureYears 按需升级、scope 隔离、失败重试、幂等 |
| tests/stats.test.mjs | 8 | cyclingStats：≥3 km 口径、run_id 去重、缺失=null 不填 0、加权均速、爬升已知口径 |

## 类型门禁

`npx tsc --noEmit` → 0 错误。

## 与既有测试基线的关系

- 迁移前 cycling 无前端单测；本轮新增 activityStore 测试是 Summary-First 架构的行为契约（首屏只依赖 career-summary，分片按视口/交互到达）。
- active-watch 侧跨站索引测试（dailyIndex 8 例）独立于本仓，见 active-watch tests/。

## 结论

单测全绿 + tsc 干净。测试三遍中的第一遍（单测）通过；构建对账见 `CYCLING_3_R2_BUILD.md`；浏览器 QA 见 `CYCLING_3_R2_QA.md`。
