# CYCLING 3.0 — Cycling Performance Lab 实施规划

勘察日期：2026-12-08 · 数据源：`src/static/activities.json`（20.3 MB，7991 条，2013–2026）

## 一、数据边界（勘察实测，决定每个模块的可行域）

| 字段 | 覆盖 | 结论 |
|---|---|---|
| average_speed | 7991/7991 | **仅单次均速，无速度序列** |
| elevation_gain | 7991/7991（>0 的：2022+ ≈100%，2021 前大多为 0） | 有单次爬升，**无高程序列**；GPX/TCX/FIT_OUT 目录全空 |
| average_heartrate | 3357/7991（2022 起才有，2023+ ≈98%） | 单次均心率，**无心率序列**；2022 前视为缺失 |
| summary_polyline | 7991/7991 | 路线几何齐全（5 位编码 polyline，不含海拔） |
| location_country | 3121/7991（39%） | 设备地点 |
| location_resolved | 4870/7991（61%） | 反查地点 |
| 功率/踏频/calories/max_hr | 0 | **禁止虚构**（任务书 §三） |

爬升分布：gain p50=15 m、p95=83 m（城市骑行为主，爬坡分析样本真实存在）。
年度分布：2017 起放量（698），2021–2026 每年 800–1100 条。

## 二、模块可行域（任务书 §二 逐条对照）

### 1. Speed Analysis —— 降级为「平均速度分析」
- ✅ 单次均速分布（直方图/分位数）；均速趋势（年/月）；均速 × 距离/爬升关系
- ❌ 区间统计、分段速度、速度-海拔曲线：**无序列，不做，UI 明示**
  「数据只有单次平均速度，无法呈现分段/区间速度」（不伪造）

### 2. Climbing Analysis —— 大部分可行
- ✅ 总爬升（累计/年度）；单次爬升分布；每公里爬升（gain/km）；
  上升速度 VAM = gain ÷ moving_time × 60（m/h）；爬升趋势
- ✅ 不同路线爬升表现（与 §3 重复路线识别联动）
- ❌ 路线高程剖面：无海拔序列——**不伪造剖面**，卡片明示缺失
- 注意：2021 前 elevation_gain 多为 0（设备未记录），趋势图从 2022 起算并标注口径

### 3. Route Comparison —— 核心新能力
- 识别依据（多因子，不只起点接近）：起终点距离 + polyline 几何相似度
  （简化 Hausdorff / 网格 Jaccard）+ 距离差 + 方向（起终点方位角）
- 复骑比较：距离/时间/均速/爬升 ✅；心率对比仅 2022+ 有值的场次，缺心率如实标「无」
- GPS 误差处理：相似度阈值 + 忽略前/后 2% 点（起停漂移）

### 4. Geographic Explorer
- 设备地点（location_country / location_resolved）与 **GPS 推导地点分开统计**
  （polyline 首末点坐标反推省界，标注「推导」）
- 年度新地点、重复路线地图、城市足迹；scope（3km/All）全站统一

### 5. Cycling Calendar
- 指标切换：次数 / 距离 / 时长 / 爬升（爬升仅 2022+ 有值，切换时标注口径）
- 全部遵循当前 scope（standard=3km / all），复用迁移期已建的 scope 感知 activityStore

## 三、性能与工程（任务书 §四）

- Summary-First 迁移（本期已建）：dashboard/data-shards 摘要 + yearly-activities 分片延迟
  ——本节新增分析一律走「构建期引擎（cyclingStats.ts 单源）→ 摘要入 data.json →
  明细按需拉分片」，不在前端二次统计
- 活动表虚拟滚动、地图聚合、深链接（date/sport/event_key）在迁移件基础上扩展

## 四、验收与测试（任务书 §五）

- 3km 与 All 双口径逐模块对账（构建期 standard/all 各自对账已建）
- 统计 vs 原始 activities.json 逐字段核对（复用 verify-shards 思路）
- 重复路线识别需人工样本验证（挑已知复骑路线核对）
- 空海拔/缺心率/移动端/轨迹加载错误路径全部有 UI 降级与测试
- 不改变历史原始记录：activities.json 只读

## 五、实施顺序

1. 构建期引擎扩展：爬升统计（VAM/每公里爬升）、均速分布、路线指纹与重复识别
2. Calendar 指标切换（scope 感知）
3. Geographic 双口径地点
4. Speed/Climbing 面板（含诚实降级文案）
5. Route Comparison 面板 + 复骑详情
6. 测试（引擎单测 + 真实样本验证）+ 双口径对账 + 报告
