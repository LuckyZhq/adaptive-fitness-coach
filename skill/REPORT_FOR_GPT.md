# Adaptive Fitness Coach v0.2 修订报告（致评审）

日期：2026-12-07。范围：仅 Skill 修订与独立合成数据测试。
未修改生产健身空间、数据库、定时任务、常驻记忆。架构未变：
三层（SKILL.md 工作流 / references 知识 / scripts 确定性计算）、
单一数据真源（健身空间 DB）、无新服务、无新数据源。

## 1. 修订内容及原因

### 1.1 恢复评估（analyze.py 重写）

- **双窗改为非重叠**：近期窗为最近 7 日，基线窗为其**此前** 28 日。
  原因：v0.1 两窗重叠，退化周会稀释自身基线（实测静息心率 +6 bpm
  被算成 +4.5，只判到 watch）。v0.2 同一 fixture 下三系统全部正确
  判 alert。
- **急性状态与长期趋势分离**：新增 `acute_state` 输出，昨夜睡眠、
  HRV（对基线的 z 分数）、静息心率单独评级；急性 alert 只把趋势
  就绪等级下调一级，不升级、不改写趋势。
- **数据充分程度独立输出**：`data_sufficiency`
  （sufficient / cold_start / insufficient）与身体状态分开；
  近期窗有效样本下限（≥4/7 日）、基线 ≥14 日、冷启动区间均明示；
  数据不足输出 `insufficient-data`，不等于恢复正常。
- **数据时效检查**：最新记录距 `as_of` >2 日判 `stale`，强制
  `insufficient-data`（新增 fixture 08 验证）。
- **厂商 HRV 基线作佐证**：记录可带 `hrv_status /
  hrv_baseline_low / hrv_baseline_high`，进佐证块，不投票。
- 未引入 MAD、加权评分或机器学习（按评审要求）。HRV 阈值保留为
  待个人校准的工程初始参数，输出中明示。

### 1.2 力量进阶（progression.py 重写）

- **取整改最近步进**，不再向上取整；实际增幅百分比随建议输出。
- **步进过大不强制**：最小器械步进 > 当前负荷 7.5% 时输出
  `hold_or_add_reps` + `manual_review`（fixture 11：12 kg 哑铃、
  步进 2.5 kg = 20.8%，拒绝强跳）。
- **四态区分**：`progressing / maintaining / plateau_watch /
  declining`。连续 3 次无进步只进 `plateau_watch` 观察，建议动作
  改为观察，不再自动减载或换动作（v0.1 为 `swap_review`，已改）。
- **减脂期维持即合理**：输入 `phase: cut` 时平台附注说明。
- **减载参数只读计划**：`declining` 时仅当计划输入给出
  `plan.deload` 才附带参数，否则标注人工复核，脚本不自创数值。
- **组分类**：工作组 / 已知硬组（RIR≤3 有记录）/ RIR 缺失组分别
  计数；10–20 组降为增肌参考区间，输出中明示非强制达标。
- **辅助肌群**：复合动作对次要肌群记 0.5 硬组 credit，单独列示。
- RIR、次数区间、目标 RIR 全部由输入（即计划适配层）提供。

### 1.3 训练历史感知（不新增模块）

`analyze.py` 新增 `training_history` 块：近 3/7 日力量与有氧场次、
7 日有氧分钟、各肌群距上次训练天数、计划场次 vs 实际完成数；
主观反馈支持 `soreness_by_area`，输出中明示局部酸痛与整体恢复
互不等同。SKILL.md 决策原则已改为：就绪趋势 + 急性状态 + 近期
实际训练三者合并才给建议。

### 1.4 Copilot 参考范围收缩

- **零代码移植**（v0.1 计划中的 mesocycle 改编已取消）：周期相位
  改由计划参数在 `analyze.py` 内推导（`plan_phase`，无状态文件，
  fixture 13 验证第 6 周为 deload）。
- 不建独立备注、复测、伤痛管理系统；疼痛追踪只保留数据字段与
  思想，且**明文禁止低分自动解除限制**（safety.md 已改）。
- 保留的设计借鉴：去重、水位思想、双窗对比、处方结构，均独立
  实现。`sources.md` 新增改编登记表：仓库 commit
  `7af394ebb40796759c0fcd4b06124946ddfbdae4`、原始文件、落点、
  改动说明，并写明未来如真改编源码的合规动作（保留许可声明、
  登记 diff、禁止再分发）。

### 1.5 安全机制

- 安全输出与就绪等级**彻底分离**：`analyze.py` 输出独立
  `safety.disposition` 四级——`urgent_care / rest_all /
  stop_pattern / none`。红旗不再归类为 recovery-only
  （fixture 16：数据全绿 + 红旗 → urgent_care）。
- 疼痛分级落到处置：≥8 `rest_all`，6–7 `stop_pattern`（仅停受
  影响动作模式，其余无痛训练可继续；fixture 06 语义已按此修订）。
- 站立身体限制只能由用户或其医生解除，Skill 与脚本均无解除路径。

### 1.6 数据契约与反馈闭环

- 新增 `references/data-contract.md`：字段含义、单位、量表
  （主观量表统一 0–10）、日期归属（睡眠记在醒来日）、时效、
  哨兵值处理（未佩戴日为缺失而非 0；原始佳明单位 m、m/s、
  组重量 g 由适配层归一）、`session_id / record_id / source`、
  去重键、更正规则（追加 + `supersedes`，统计排除被替代与
  maintenance 记录并报告排除数；fixture 15 验证）。
- **advice_log 恢复**：新增 `scripts/advice_log.py`（append-only
  JSONL），字段含 Skill 版本、计划版本、输入摘要、规则标记、
  建议、用户实际执行与反馈；无跟进条目以 open loop 列出。
  INTEGRATION 已改为从影子运行第一天就留痕。

## 2. 修改文件清单

| 文件 | 变更 |
|---|---|
| `scripts/analyze.py` | 重写（v0.2.0）：非重叠双窗、急性状态、充分性/时效、安全处置块、去重计数、训练历史、计划相位、厂商 HRV 佐证 |
| `scripts/progression.py` | 重写（v0.2.0）：最近步进、步进过大保护、四态、组分类、辅助肌群 credit、减载只读计划、排除 superseded |
| `scripts/advice_log.py` | 新增 |
| `references/data-contract.md` | 新增 |
| `references/safety.md` | 处置四级表；删除低分自动解除，改为明文禁止 |
| `references/recovery.md` | 非重叠双窗、急性 vs 趋势、充分性独立输出 |
| `references/strength.md` | 最近步进与步进上限、四态与平台观察、容量走廊降为参考、组分类 |
| `references/sources.md` | Copilot 许可证口径更新；新增 §3b 改编登记表（commit 与逐项落点） |
| `SKILL.md` | 安全处置优先且独立、建议留痕、进阶与平台规则同步、数据契约引用、三源合并决策 |
| `INTEGRATION.md` | 部署顺序加第 0 步：空间数据备份并验证恢复路径；影子运行带 advice_log |
| `tests/fixtures/` | 新增 08、09、10、11、12、13、14、15、16 共 9 个边界 fixture；原 fixture 适配 35 日双窗 |
| `tests/TEST_RESULTS.md` | 重写为 v0.2 全量结果 |
| `FRAMEWORK.md` | 保留 v0.1 送审版；本报告即 v0.2 的对应修订说明 |

小改：`programming.md` 减载一节已对齐新规则（参数读计划、
相位由计划推导、本文件不再给默认减载数值）。
未动：`cardio.md`、`body-composition.md`（与 v0.2 规则无冲突）。

## 3. 新增测试与完整结果

新增 9 个场景：数据过期、急性状态变化、持续疲劳、器械步进
过大、RIR 缺失、减载周、重复同步、记录更正、安全门优先级，
另加 advice_log 三项功能检查。**全量 16 个场景 + 3 项日志检查
全部通过**，逐项结果见 `tests/TEST_RESULTS.md`。关键实测：

- 非重叠基线修复：同一退化周数据，静息心率由 v0.1 的 watch
  修正为 alert，三系统一致判 `recovery-only`。
- 急性崩溃夜（睡眠 4.2 h、HRV 34 ms）：趋势仅 1 系统 alert，
  急性 alert 将其下调一级至 `recovery-only`，调整原因留痕。
- 步进过大（20.8%）被拒绝并转人工复核；RIR 缺失时硬组数为 0、
  缺失组单独计数，加重建议被拒绝。
- 被更正的 120 kg 幻影记录被排除，进阶只按真实 80→82.5 kg 计算。

已知行为（已在测试记录中声明，非缺陷）：陈旧数据 fixture 的
分信号充分性显示 cold_start（近期窗样本不足），由时效检查兜底
判 insufficient-data；急性夜同时会拉动 7 日 HRV 趋势到 alert
（基线 SD 小时 ln 均值敏感），两个事实都在输出中可见；
最近步进取整可使实际增幅略高于名义百分比（如 +6.1% vs 5%），
实际百分比随建议明示。

## 4. 尚未解决的问题

1. **阈值未校准**：HRV/RHR/睡眠分档、急性 z 分数线、7.5% 步进
   上限均为工程初始值，需影子运行期用用户本人数据与体感对照
   后再定，未宣称为科学阈值。
2. **急性与趋势双重计数边界**：单夜崩溃会同时影响急性状态与
   7 日趋势（fixture 09），当前处理是两者都呈现、急性只下调
   一级；是否应把最近一夜从趋势窗中剔除，未定，留待真实数据
   观察。
3. **空间侧缺口未动**（按批准范围）：组级记录与结构化主观反馈
   字段尚不存在，`progression.py` 目前只能吃手工/聊天 JSON；
   适配层未建，全部真实数据验证未做。
4. **厂商 HRV 基线可得性未实测**：中国区接口是否返回
   `baselineBalancedLow/High` 需在只读适配阶段验证，脚本已按
   「有则佐证、无则省略」处理。

## 5. 最终部署所需的最小改动

按既定顺序，每步单独批准，本次均未执行：

1. 健身空间数据备份并实际验证恢复路径（部署前置，无此步不部署）。
2. 只读适配层：按 `data-contract.md` 把空间/佳明字段映射为脚本
   输入，拿真实 7 天数据验证（含厂商 HRV 基线可得性）。
3. 空间补两个结构：组级训练记录、结构化主观反馈字段。
4. 影子运行一周：每日只算不发，但 advice_log 全程留痕，周末与
   用户体感对照并校准阈值。
5. 正式启用：每日评估消息与周复盘接入现有定时/日历体系。

除以上五步外，部署不需要改 Skill 本体、不需要新服务、
新数据源或新常驻文件。
