# Adaptive Fitness Coach — 集成验证报告

日期：2026-12-07。批准范围内的两项任务均已完成：健身空间数据备份
与恢复验证、只读适配层开发与真实数据验证。未修改生产数据库结构、
未启用教练功能、未新增定时任务、未改常驻记忆。所有真实数据文件
只存于本机 `integration/` 目录，未外传。

## 1. 备份与恢复验证

- 备份：`fitness-space-backup-20261207-094847.json`
  （SHA-256 `0f854d520c3114b430921a50179c8200d14961ceb9dc4307a22a8a0b3735767b`），
  内容为空间 `getstate` 全量：健康记录 7 行（2026-11-30 至 12-07，
  缺 12-03）、测量 1 行、打卡 0 行。**存放位置已按用户
  2026-12-07 指示变更**：正式备份在 Google Drive
  `Muse/Fitness Space Backups/`，每日任务
  `fitness-space-backup-daily-drive`（约 23:40）自动备份、
  保留 30 份，本地不留备份副本（本地原文件已在核对网盘副本
  后删除；详见 `AUDIT_REPORT.md` §2）。
- 恢复演练：在隔离的本地 SQLite 镜像（`integration/restore-drill/`）
  中重建三张表并回读，三张表逐行规范化哈希与备份**全部一致**；
  全部健康字段通过空间 `importdailyhealth` 动作的 JSON Schema
  取值范围校验，0 个越界。
- 生产恢复路径（已确认动作与参数，未实际执行）：健康行走
  `importdailyhealth` 按日期 upsert（单次上限 60 行）；测量走
  `savemeasurement`；打卡走 `savecheckin`。演练全程未触碰生产数据。

## 2. 真实数据覆盖范围

经 `custom.garmin-cn` 连接器（令牌只读）拉取 **60 天**
（2026-10-09 至 2026-12-07）每日 `summary` + `sleep` 原始 JSON，
共 120 次调用，0 失败，原始文件在 `integration/raw/`。

| 指标 | 有数据天数 | 覆盖率 | 最新日期 | 时效（距 12-07） |
|---|---|---|---|---|
| 睡眠时长 / 睡眠分 | 54 | 90.0% | 12-07 | 0 天 |
| HRV（昨夜均值） | 55 | 91.7% | 12-07 | 0 天 |
| 静息心率 | 58 | 96.7% | 12-07 | 0 天 |
| 步数 | 59 | 98.3% | 12-07 | 0 天 |
| 平均压力 | 59 | 98.3% | 12-07 | 0 天 |
| 身体电量最高值 | 58 | 96.7% | 12-07 | 0 天 |
| 体重（空间测量） | 1 | 1.7% | 12-07 | 0 天 |

时效按指标分别统计（评审要求 2）：穿戴类指标全部当天新鲜；
体重只有 1 个数据点，是当前最大的数据缺口（见 §5 问题 4）。
缺失日分布合理：12-03 整日未佩戴（适配层正确识别为
`unworn_or_no_data`，不当 0 处理）；10-12、11-09、12-02、12-04
缺睡眠/HRV（未戴表睡觉），与空间已有记录的缺失模式一致。

## 3. 字段映射结果

适配层：`integration/adapter.py`（只读，标准库），按
`references/data-contract.md` 映射。关键映射：

| 契约字段 | 佳明原始来源 |
|---|---|
| `sleep_hours` / `sleep_score` | `sleep.dailySleepDTO.sleepTimeSeconds / 3600`、`sleepScores.overall.value` |
| `hrv_ms` | `sleep.hrv.hrvSummary.lastNightAvg` |
| `hrv_status`、`hrv_baseline_low/high` | `hrvSummary.status`、`hrvSummary.baseline.balancedLow / balancedUpper`（**中国区接口确实返回厂商基线**，v0.2 报告的未解决问题 4 就此关闭） |
| `resting_hr` | `summary.heart_rates.restingHeartRate` |
| `steps`、`stress_avg`、`body_battery_high` | `summary.user_summary.totalSteps / averageStressLevel / bodyBatteryHighestValue` |
| `weight_kg` | 空间测量记录按日期合并 |

与空间已存 7 天数据交叉核对：41 个字段对比，37 个完全一致，
4 个差异全部是「适配层有值、空间为 null」（见 §5 问题 1），
无一例数值冲突。

## 4. 计算结果（真实数据运行示例）

`analyze.py` 对一段 60 天真实数据的输出结构如下（具体数值因人
而异，此处只记录判定形态，不附个人实测值）：

- 数据充分性 `sufficient`，无过期；基线窗与近期窗无重叠，
  HRV、静息心率、睡眠在基线窗均有接近满额的覆盖天数。
- 就绪（趋势）：由 HRV、静息心率与睡眠三系统的基线偏离判定；
  睡眠近 7 日均值低于基线且触发绝对线（<6.5 h）时记 `watch`，
  单个 watch 不降级。
- 急性状态：由昨夜睡眠、HRV z 分数与静息心率增量判定；
  急性与趋势的重复计数按评审要求保留现状，待长期数据验证。
- 佐证块：身体电量、压力、睡眠分只作佐证展示；厂商 HRV 状态
  与厂商基线可与脚本自算基线互为印证（同源信号不重复计票）。
- 步数：近 7 日均值须剔除当天未完整日后再与计划步数目标
  比较（见 §5 问题 5 的口径说明）。
- 体重趋势：测量点不足时输出 `insufficient_data`，拒绝编造。
- 计划相位：由计划参数（起始日、总周数、减载周）推导，与
  计划文件一致。
- 训练侧：无活动记录与组级数据时，`progression.py` 无可验
  内容，如实报告为空（见 §5 问题 4）。

**安全工作流端到端验证**（评审要求 5）：以真实 60 天数据为底，
叠加明确标注的模拟主观输入跑完整工作流三例——基线（疼痛 1）
→ `safety: none`，正常给建议；疼痛 7 → `stop_pattern`，建议
生成环节据此只停受影响动作模式、不给负荷建议，并已写入
测试 advice_log（`integration/out/advice-test.jsonl`，一次性
测试文件）；红旗 → `urgent_care`，不产生任何训练建议。
脚本输出与 Agent 最终行为一致，安全处置先于就绪等级被执行。

**评审附带小修复**（要求 4）：`progression.py` 已加最终取整后
实际增幅复核（超过目标增幅 2 倍或 +3 个百分点自动转
`hold_or_add_reps` 并标注被拒绝的步进）；`maintenance` 记录不
参与进阶判定，但已计入 `volume_including_maintenance` 的实际
训练量统计。原有 fixture 回归全过。

## 5. 发现的问题

1. **空间早期导入不完整**：2026-11-30 的睡眠（7.38 h）、睡眠分
   （86）、HRV（59）在佳明端存在，但空间该行这三项为 null；
   12-02 的压力同理。属空间历史导入缺口，非适配层问题。可用
   适配层原始数据经 `importdailyhealth` 回填（写操作，需另行
   批准，本次未做）。
2. **佳明压力哨兵值**：无睡眠日 `averageStressLevel = -2`，
   是「未测」哨兵而非真实压力。适配层已修复：负值按缺失处理
   并打标 `stress_sentinel_negative`；数据契约已包含此规则。
3. **适配层计划参数曾误用测试值**：初版把 fixture 的计划起始日
   （2026-10-29）带入真实运行，算出错误的「第 6 周减载」。
   已改为减脂计划真实参数并复跑（第 1 周 build）。教训：适配层
   的计划参数必须从计划文件读取，后续接入时应改为直接读
   计划参数文件对应字段或空间计划配置，杜绝手抄。
4. **训练与体重数据缺口**：空间打卡 0 条、佳明活动 0 条、体重
   仅 1 点。恢复侧数据链已通，但力量进阶与体重趋势在真实数据
   上暂时无从验证——这不是代码问题，是记录尚未开始（减脂计划
   第 1 天）。结构化记录接入（部署第 3 步）是下一步的真正瓶颈。
5. **步数均值口径**：近 7 日步数均值包含当天未完整日，会系统
   性偏低。建议（未实施）：适配层对 `as_of` 当天的步数标注
   `partial_day`，周均值统计时剔除或单独呈现，待批准后改。
6. **近期窗 HRV 样本偏紧**：近 7 日 HRV 仅 4 天有数据，正好压
   在 `min_recent_days = 4` 的下限；再缺一夜即降为冷启动。
   阈值本身合理，但影子运行期应重点观察这一项的稳定性。

## 6. 后续需要修改的空间数据库结构（提案，未执行）

按部署顺序第 3 步「结构化记录接入」所需，最小集合：

1. **组级训练记录表**：`session_id, record_id, date, source,
   exercise, set_index, reps, weight_kg, rir, warmup, maintenance,
   supersedes`——字段与 `data-contract.md` 一致；配套的保存/读取
   动作各一。
2. **结构化主观反馈字段**：在打卡或独立日记录上加
   `fatigue, soreness, pain, pain_location, soreness_by_area,
   red_flag`（0–10 量表）。
3. **advice_log 表**：`advice_id, logged_at, skill_version,
   plan_version, inputs_summary, flags, recommendation,
   user_action, feedback`。这是 advice_log 的**正式持久化位置**
   （评审要求 1）：空间 DB 仍是唯一业务真源，JSONL 只用于独立
   测试与临时交换，影子运行期在该表建成前产生的 JSONL 条目为
   一次性测试产物，不迁移、不作数。
4. **健康数据回填**（非结构变更）：用适配层原始数据补
   2026-11-30 与 12-02 的缺失字段，走既有 `importdailyhealth`。
5. 不需要改的：测量表（体重/腰围）结构够用；健康日表字段够用。

## 7. 结论

只读数据链已全线打通并用 60 天真实数据验证：映射无数值冲突、
基线算法在完整非重叠双窗下运行、厂商基线可得且与自算基线
一致、安全处置在工作流层正确执行。下一步的阻塞点不在算法，
在空间侧的组级记录与主观反馈结构（§6），以及部署顺序中的
影子运行批准。备份与恢复路径已就绪，部署前置条件满足。
