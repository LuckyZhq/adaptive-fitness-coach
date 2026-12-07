# Adaptive Fitness Coach — 整体 Skill 框架（送审版）

版本：v0.1，2026-12-07。状态：独立开发完成并通过合成数据测试，
**未部署**（未改健身空间、数据库、定时任务、常驻记忆）。
用途：供外部评审（GPT）审查架构、规则与取舍。评审意见回来后修订，
再决定是否进入集成阶段。

本次修订新增一项前提（用户 2026-12-07 确认）：**Fitness Copilot 按其
许可证的个人使用条款参考源码**。其许可证原文允许 "install, run, and
modify the Software for your own individual training"，禁止出售、再分发
及向第三方收费提供服务。本 Skill 为用户个人闭源自用，不发布、不分发，
在此范围内对 Copilot 源码做代码级参考与改编；凡改编文件保留其版权与
许可声明，并在 `sources.md` 中逐项登记来源。此前提不适用于其余项目：
Fitness（未声明许可证）仍只吸收概念，三个 MIT 项目按 MIT 处理。

---

## 1. 定位与边界

- 不是独立应用，是 Muse 内的一个 Agent Skill：长期个人健身教练。
- 与已有组件的分工：
  - `fitness-plan-builder`：初次访谈建计划 / 重建计划。
  - **本 Skill**：计划的日常运行——每日评估、训练前规划、记录、
    训练后分析、周期复盘、临时咨询。
  - 健身空间：唯一业务数据真源（打卡、测量、佳明每日状态）。
  - `custom.garmin-cn` 连接器：佳明中国区只读数据来源。
  - 减脂目标文件（计划参数文件等）：个人参数真源（热量、蛋白、
    进阶法、减载周、复评点），Skill 只读不另立数值。
- 硬边界：不做医学诊断；红旗症状停练并建议就医；单个穿戴指标不作
  绝对判断；佳明热量只作估算；高频健康数据不进全局记忆。

## 2. 三层架构

```
┌─────────────────────────────────────────────────────────┐
│ SKILL.md（工作流层）                                     │
│ 触发场景 · 数据读取顺序 · 安全门 · 输出格式 · 授权规则   │
├─────────────────────────────────────────────────────────┤
│ references/（知识层，按需加载）                          │
│ strength / programming / cardio / recovery /            │
│ body-composition / safety / sources                     │
├─────────────────────────────────────────────────────────┤
│ scripts/（确定性计算层，Python 标准库 only）             │
│ analyze.py · progression.py ·（拟增）mesocycle.py       │
│ 适配层 adapter（集成阶段建）：空间 DB / Garmin → JSON    │
└─────────────────────────────────────────────────────────┘
数据真源：健身空间 DB（唯一） · 个人参数：减脂目标文件
禁止：新建 Web 应用 / 后端 / Docker / 常驻进程 / 第二数据源
```

原则：脚本算数，Agent 判断与解释；Agent 不得心算脚本能算的数，
不得用主观印象推翻脚本的 flag；规则分三档标注——有文献/指南依据、
工程启发式、厂商定义，混档必须显式声明（见 `references/sources.md`）。

## 3. 文件清单（现状 + 拟变更）

```
adaptive-fitness-coach/
├── SKILL.md                  已完成 8 KB
├── README.md                 已完成
├── FRAMEWORK.md              本文件
├── INTEGRATION.md            已完成：字段映射、缺口、五步部署门
├── references/
│   ├── strength.md           双进阶（相对增幅）、RIR、e1RM 限 3–8 次、
│   │                         容量走廊 10–20 硬组、平台诊断顺序
│   ├── programming.md        分化、周期、减载两式、替换表、时间裁剪顺序
│   ├── cardio.md             Karvonen 区、谈话测试、剂量、sRPE 仅作趋势
│   ├── recovery.md           个人基线法、就绪四级、缺失降级、混杂因素
│   ├── body-composition.md   7 日均重、平台定义、调整杠杆顺序
│   ├── safety.md             红旗、疼痛交通灯、DOMS vs 损伤、限制处理
│   └── sources.md            六项目对照、冲突裁决、规则溯源、许可证登记
├── scripts/
│   ├── analyze.py            已完成并测试
│   ├── progression.py        已完成并测试
│   └── mesocycle.py          拟新增：改编自 Copilot（见 §7）
└── tests/
    ├── fixtures/             7 个合成场景 JSON
    └── TEST_RESULTS.md       7/7 通过，含已知行为说明
```

## 4. 数据接口（脚本契约）

### 4.1 `analyze.py` 输入（节选）

```json
{ "as_of": "2026-12-06",
  "wellness": [{"date": "...", "sleep_hours": 6.3, "sleep_score": 75,
    "hrv_ms": 58.0, "resting_hr": 54, "body_battery_high": 82,
    "stress_avg": 42, "steps": 8500, "weight_kg": 78.9}],
  "subjective": [{"date": "...", "fatigue": 7, "soreness": 4, "pain": 0}],
  "config": {"baseline_window_days": 28, "recent_window_days": 7,
             "min_baseline_days": 14, "weight_target_rate_kg_per_week": -0.4} }
```

输出：`readiness` 四级 + 触发原因、各信号 status/level、佐证块
（不投票）、步数均值、体重趋势（回归斜率 + 7 日均重对比）、`gaps` 缺口清单。

### 4.2 `progression.py` 输入（节选）

```json
{ "exercises": {"bench press":
  {"kind": "upper", "compound": true, "rep_range": [8, 12],
   "min_increment_kg": 2.5, "muscle_group": "chest",
   "sessions": [{"date": "...", "maintenance": false,
     "sets": [{"reps": 12, "weight_kg": 60, "rir": 1, "warmup": false}]}]}}}
```

输出：逐动作顶组、e1RM（不适用时为 null 并给原因）、平台/下滑标记、
且仅一条下一步建议（`add_load / add_reps / hold / reduce / swap_review /
insufficient_data`），及输入窗口内各肌群硬组数。

### 4.3 记录格式（聊天记录 → 结构化）

`{date, exercise, sets:[{reps, weight_kg|null, rir|null}], notes,
maintenance}`。规则：不臆造 RIR；热身组标记并排除；自重动作重量为
null；更正只追加不改写；佳明组数据无 RIR 字段，故 RIR 只存本记录。

## 5. 核心决策规则（送审重点）

### 5.1 就绪评估（`analyze.py` 实现）

- 三个半独立系统投票：HRV（ln 空间，7 日均值 vs 28 日基线均值
  −0.5 SD 为 watch、−0.75 SD 为 alert）、静息心率（+3 watch、
  +5 alert）、睡眠时长（<6.5 h 或低于基线 1 h 为 watch，两者同真
  为 alert）。
- 身体电量、压力、睡眠分与 HRV 同源，**只佐证不投票**，防重复计权。
- 基线门槛：28 日窗内 ≥14 天才可评级；7–13 天为冷启动（报告但不
  单独触发降级）；<7 天 `no_data` 并点名缺口。
- 合成：≥2 系统 alert → `recovery-only`；1 alert 或 2 watch 或
  主观疲劳 ≥7 → `reduced`；疼痛 >5/10 安全门直接 `recovery-only`，
  优先于一切穿戴数据；可评系统 <2 → `insufficient-data`。
- 全部阈值标注为工程启发式（溯源见 `sources.md`），可经 config 覆盖。

### 5.2 力量进阶（`progression.py` 实现）

- 双进阶：全组达次数上限且末组 RIR ≥1 才加重；增量 =
  `max(器械最小增量, 当前负荷 × 2.5% 上肢 / 5% 下肢)`，向上取整
  到器械步进。禁止固定公斤步进。
- e1RM（Epley）仅限复合动作 3–8 次组；其余返回 null + 原因。
- 平台 = 连续 3 次无进步（负荷/次数/有效 e1RM）；连续下滑先减载；
  诊断顺序：日志真实性 → 输入（睡眠/缺口）→ 减载后 90% 重启 →
  只改一个变量。
- 硬组 = RIR ≤3 的工作组；容量走廊 10–20 组/肌群/周（证据支持的
  宽区间，非精确最优）。

### 5.3 体重与减脂

- 只看 7 日均重与 ≥14 天回归斜率；平台 = 斜率在 ±0.1 kg/周内且
  持续 ≥2–3 周并确认执行无误；调整杠杆顺序：查执行 → 加低强度
  活动 → 摄入 −100~200 kcal；一次只动一个，两周后复判。
- 个人热量/蛋白以减脂目标文件为准，通用范围仅作无计划时的兜底。

### 5.4 安全

- 红旗清单（胸痛放射、晕厥、可乐色尿、麻木无力、大小便失控等）
  → 停练 + 就医建议，不诊断。
- 疼痛交通灯：≤3/10 且 24 h 消退可练；4–5 降负荷/换动作；
  >5 或锐痛或改变动作模式停该动作。
- 站立限制（如腰肌劳损：禁卷腹与大重量俯身负重，核心用死虫式、
  鸟狗式）来自用户档案，Skill 不自创、不擅自放松。

## 6. 六个工作流（SKILL.md 定义）

1. 每日评估：读数据 → `analyze.py` → 就绪等级 + 对今日计划的一条
   具体指令。
2. 训练前规划：先评估后排课；处方四要素齐全（动作 + 组×次 +
   负荷或 RIR + 休息）；时间受限按「砍孤立末尾 → 砍体能 → 砍次级
   复合组数」顺序裁剪，保热身与主项。
3. 训练记录：先记后析再确认；自然语言规范化为组级记录。
4. 训练后分析：`progression.py` 对比计划 vs 实际，每主项只给一条
   下次调整。
5. 周期复盘：依从性、肌群容量、进阶/平台、体重趋势、恢复漂移；
   下周只改一件事。
6. 临时咨询：先查本人数据再答，只加载命中的一个知识文件。

每次输出区分四类陈述：数据事实 / 计算结果 / 推断 / 建议。

## 7. Fitness Copilot 源码参考计划（本次新增，待评审确认后实施）

源码已克隆至 `~/workspace/references/fitness-copilot/`（仅本地研读）。
逐脚本裁决如下（平台绑定一律剥离：HEVY→空间组级记录，
Oura→Garmin CN，Telegram→Muse 聊天/日历，launchd→Muse 定时任务，
HTML 渲染→聊天与空间）：

| Copilot 源码 | 可借鉴的实现 | 本 Skill 的落法 |
|---|---|---|
| `mesocycle.py`（117 行） | 日期推导周期相位、状态文件极简、相位化编程提示、就绪差覆盖相位 | 新增 `scripts/mesocycle.py` 改编：参数改为用户计划（8 周块、第 6 周减载），不照搬其 4 周 3+1 与作者睡眠参数 |
| `activity_log.py`（281 行） | append-only JSONL、多源打标、按 source_id 去重、count_since 水位 | 适配层去重与同步水位逻辑；真源仍是空间 DB，JSONL 仅作交换格式 |
| `autoplan_gate.py`（149 行） | 时间戳水位防计划堆积（不用可变计数） | 每日评估/自动规划的门控规则，写入 INTEGRATION |
| `injuries.py`（221 行） | 伤痛每日 1–10 评分、最近两次 ≤2 自动解除 | 主观反馈中疼痛追踪的数据结构与解除规则（阈值标注启发式） |
| `notes.py`（83 行） | 状态备注与活动日志分离、最新备注为约束 | 适配层约束备注通道，不计入训练量 |
| `health_metrics.py`（173 行） | 指标复测周期表（体重 7 d、腰围 30 d…） | 周期复盘的「到期复测」清单，周期按用户计划改 |
| `progress_report.py`（309 行） | 本期 vs 上期双窗对比、e1RM PR 与趋势、肌群组数对比 | 周期复盘的计算项清单；不采用其 HTML/Telegram 输出 |
| `build_workout.py` / `build_week.py` | 处方 JSON 结构（动作/组次/负荷/休息齐全） | 只借处方结构校验，不引进 HTML 渲染 |
| `hevy_sync / oura_sync / withings_sync / telegram_ingest / notify_telegram / obsidian_export / applehealth_import / hevy_push` | 平台 IO | **不采用**：与 Muse 既有连接器、空间、日历重复 |

许可证合规动作：改编文件头保留 Copilot 版权与许可声明；
`sources.md` 登记每个改编文件的来源与改动；整个 Skill 不对外发布。

## 8. 测试（已完成）

7 个合成场景全过（详见 `tests/TEST_RESULTS.md`）：正常日、恢复不足
（双 alert → recovery-only）、数据缺失（点名缺口）、进阶（卧推
60→62.5 kg 相对增幅；深蹲平台；弯举拒算 e1RM）、体重平台
（斜率 0 → plateau_range）、疼痛安全门（数据全绿仍 recovery-only）、
主观疲劳单独降级（reduced）。已知行为：滚动基线含退化周时静息心率
增量被稀释（+4.5 bpm 判 watch），属预期，不以缩窗「修复」。

## 9. 集成（未执行，门控见 INTEGRATION.md）

缺口仅两处：① 空间尚无组级记录（重量/次数/RIR）；② 主观反馈
（疲劳/酸痛/疼痛）尚无结构化字段。部署五步：确认安装位置 →
只读适配层验 7 天真实数据 → 补上述缺口（单独批准）→ 影子模式
运行一周（只算不发）→ 才启用消息与定时任务。

## 10. 请评审重点回答的问题

1. 就绪投票用三系统、佐证不投票的设计，是否足以防同源信号重复
   计权？ln(HRV) 的 −0.5/−0.75 SD 分档有无更好的可计算替代？
2. 基线 28 天窗含退化周导致增量稀释（§8 已知行为），应否引入
   「稳健基线」（如中位数/MAD 或剔除 alert 日）？代价是什么？
3. 进阶增量公式 `max(最小增量, 负荷×%)` 向上取整到步进，会在
   小负荷孤立动作上系统性偏大（如 12 kg 弯举算出 +1 kg 即 +8%），
   是否应分动作类型设增幅上限？
4. Copilot 改编范围（§7）有无过度引进？`mesocycle.py` 的相位逻辑
   与用户既有 8 周计划（第 6 周减载）如何对齐才不双重管理？
5. 平台判定 3 次、容量走廊 10–20 组等启发式，作为单用户长期
   系统是否过严或过松？
6. 整体缺失哪些对单用户长期使用真正重要的能力（宁缺毋滥前提下）？
