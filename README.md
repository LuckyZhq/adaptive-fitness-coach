# Adaptive Fitness Coach（个人健康教练系统）

一套个人长期使用的健康教练系统，由三个部分组成：

- **Skill（规则与分析）**：`skill/` —— 教练的大脑。包含就绪度评估、力量进阶、睡眠分析（Sleep Dynamics）等全部规则文档与确定性计算脚本（Python 标准库实现，无第三方依赖）。
- **Garmin 中国区只读连接器**：`connectors/garmin-cn/` —— 从 Garmin Connect 中国区（`connect.garmin.cn`）只读拉取每日汇总、睡眠与活动数据。
- **健身空间 Web 应用**：`space/` —— 数据的唯一存储与展示端。训练打卡、体重腰围记录、佳明数据同步、服务端确定性睡眠分析与「睡眠」仪表盘页面。

设计原则：**数据只有一个真源**（空间数据库）；**计算全部确定性**（同样的输入永远得到同样的结果，模型只负责解读，不负责算数）；**不自创综合评分**（见「分析口径要点」）。

## 架构

```mermaid
flowchart LR
    G[Garmin Connect 中国区] -->|只读 API| C[garmin-cn 连接器]
    C -->|每日同步 / 手动同步| DB[(健身空间数据库)]
    U[用户打卡与测量] --> DB
    DB --> A[服务端确定性分析<br/>getState / sleepAnalysis]
    A --> UI[Web 页面展示<br/>今日 / 记录 / 趋势 / 睡眠]
    S[Skill 规则文档与参考脚本] -.->|定义口径与红线| A
    S -.->|聊天中解读与建议| U
```

- 连接器只读，永不调用 Garmin 写接口。
- 空间服务端在每次 `getState` 时按 Skill 定义的口径现算睡眠分析（版本串 `0.3.0-sleep1`），与 Skill 内的参考脚本 `sleep_analyze.py` 保持一致（仓库内含一致性回归脚本）。
- Skill 脚本（`analyze.py` 等）用于聊天场景的评估与复核，输入来自空间数据或连接器原始转储，经 `skill/integration/adapter.py` 适配。

## 连接 Garmin（重点）

连接器面向 **Garmin Connect 中国区账号**（`connect.garmin.cn`），基于 `garminconnect==0.3.11` 并设置 `is_cn=True`。国际区账号不适用本连接器。

### 令牌获取步骤

云端浏览器直接登录 `sso.garmin.cn` 会被 Cloudflare 机器人校验拦截，不要走这条路。正确做法是在**自己的电脑**上生成一次令牌：

```bash
pip install garminconnect==0.3.11
python connectors/garmin-cn/make_garmin_token.py
```

1. 脚本在本地交互式询问账号与密码（密码隐藏输入，**不保存、不打印**），如账号开启了 MFA 会再询问验证码。
2. 登录成功后，OAuth 令牌写入脚本旁的 `garmin-token/` 目录，并自动用昨日数据做一次只读验证。
3. 把 `garmin-token/` 里的令牌文件复制到连接器的 `connectors/garmin-cn/private/garth/` 目录（该目录即 `bin/garmin_cn.py` 读取的 tokenstore）。
4. 之后所有读取都凭令牌恢复会话，不再需要密码。令牌过期（读取开始报鉴权错误）时，重复上述步骤重新生成并替换 `private/garth/`。

也可以直接用连接器自带的 `login` 子命令（从 stdin 读一行 `{"email": ..., "password": ...}` JSON，只登录一次并落盘令牌）。

### 令牌存放与安全

- 令牌目录：`connectors/garmin-cn/private/`（建议目录权限 700、文件 600）。
- `private/` 已被仓库根 `.gitignore` 排除。**令牌等同于登录态，绝不要提交到任何仓库或公开粘贴。**
- 连接器全部命令均为只读：`status`、`summary`、`sleep`、`activities`。

```bash
cd connectors/garmin-cn
python -m venv .venv && .venv/bin/pip install garminconnect==0.3.11
.venv/bin/python bin/garmin_cn.py status
.venv/bin/python bin/garmin_cn.py summary --date YYYY-MM-DD
.venv/bin/python bin/garmin_cn.py sleep --date YYYY-MM-DD      # 该日期为醒来日，代表前一晚
.venv/bin/python bin/garmin_cn.py activities --start YYYY-MM-DD --end YYYY-MM-DD
```

### 时间戳口径（重要）

Garmin 睡眠 DTO 同时提供 GMT 与 Local 两套纪元时间戳。**Local 字段会重复叠加 +8 小时**，入睡/醒来时刻必须只用 `sleepStartTimestampGMT` / `sleepEndTimestampGMT` 按目标时区（本项目为 `Asia/Shanghai`）换算。空间的同步代码与 Skill 的适配层都写死了这一条，改同步逻辑时不要动它。

## 安装与运行

### Skill 脚本（Python ≥ 3.10，仅标准库）

```bash
python skill/scripts/analyze.py <input.json>          # 就绪度等综合评估
python skill/scripts/sleep_analyze.py <input.json>    # 睡眠描述性分析
python skill/tests/run_sleep_tests.py                 # 睡眠模块测试
python skill/tests/run_consistency_check.py <getState.json>  # 与服务端实现的一致性回归
```

把原始佳明转储转成脚本输入：

```bash
python skill/integration/adapter.py --raw <raw目录> --as-of YYYY-MM-DD \
    --out input.json --quality quality.json
# 计划参数文件路径用环境变量指定：ADAPTIVE_FITNESS_PLAN_FILE=/path/to/plan-parameters.md
bash skill/integration/pull_history.sh                # 批量拉取历史（先改脚本顶部的路径与日期）
```

Skill 的完整工作方式（数据读取顺序、安全门、输出形态）见 `skill/SKILL.md`，各专题规则在 `skill/references/`。

### 健身空间（Bun + TypeScript）

空间是为 Muse Spaces 运行时编写的全栈 Web 应用（React 客户端 + 服务端 actions + Drizzle/SQLite），`package.json` 中的依赖 `@hatch/space-sdk` 指向该运行时的本地 SDK 包；在该运行时之外不能直接原样部署，移植到其他平台时需要替换 SDK 层（数据表结构见 `space/drizzle/`，服务端逻辑集中在 `space/server/src/actions.ts`）。

```bash
cd space
bun install
bun run typecheck
bun run build        # build:server + build:client
```

计划参数（起始日、目标体重、基线体重/腰围、步数目标、减载周）在 `space/server/src/actions.ts` 的 `PLAN_PARAMS` 中，仓库里是示例值，部署前改成你自己的。

## 数据与隐私

- **本仓库不包含任何个人健康数据**：原始佳明转储、分析输出、空间数据库、备份文件、令牌均在 `.gitignore` 排除之列。文档中出现的数值均为示例或合成测试数据（`skill/tests/fixtures/`）。
- 空间数据库是唯一业务数据源，请自行备份。本项目原作者的做法是每天把空间数据库备份到 Google Drive 并保留最近 30 份；你也可以用任何网盘或本地定时任务替代，备份与恢复流程可参考 `skill/integration/restore_drill.py`。
- 睡眠血氧等原始字段只存在于连接器原始载荷中，不入空间数据库；其安全处置规则见 `skill/references/sleep.md`。

## 分析口径要点

- **不自创综合评分**：Garmin 厂商评分、厂商动态睡眠需求只作厂商口径展示，与健康参考目标分开呈现，互不换算。
- **7 小时参考目标**来源：AASM/SRS 2015 共识（成人应规律睡 7 小时以上，为下限）与 NSF 2015 推荐（26–64 岁 7–9 小时，该推荐已经 NSF 2026 年十年系统性回顾复核维持）。个人基线（如近 28 天均值）只用于描述偏离，不能替代健康参考目标。
- **累计不足量**口径：逐夜 `Σ max(0, 7h − 实际时长)`，长夜不抵消，缺失夜不补零、不计入。
- **睡眠区间内睡眠占比**（总时长 ÷ 入睡至醒来区间）不是睡眠效率，不按效率阈值评级；穿戴分期是设备估计，只看多夜趋势。
- **z-score 只是描述性偏离**，不是显著性检验；样本不足（如带时间戳夜数 < 10）的窗口只报样本数，不下结论。
- 恢复评估遵循「至少两个独立信号系统一致才下结论」，身体电量、压力、睡眠分同源于 HRV，不重复计票。细则见 `skill/references/`。

## 目录结构

```text
.
├── README.md / LICENSE / .gitignore
├── skill/                  # 规则文档、确定性脚本、测试与集成适配层
│   ├── SKILL.md            # 教练工作流与硬边界
│   ├── references/         # 分专题规则（睡眠、恢复、安全、力量等）
│   ├── scripts/            # analyze / sleep_analyze / progression / advice_log
│   ├── integration/        # 佳明原始数据适配层与集成报告
│   └── tests/              # 场景测试、睡眠测试、一致性回归
├── connectors/garmin-cn/   # Garmin 中国区只读连接器
│   ├── CONNECTOR.md        # 连接器说明与鉴权细节
│   ├── make_garmin_token.py
│   ├── bin/garmin_cn.py    # status / summary / sleep / activities
│   └── private/            # 令牌存放处（不进仓库，需自行生成）
└── space/                  # 健身空间 Web 应用
    ├── client/src/         # React 前端（今日 / 记录 / 趋势 / 睡眠）
    ├── server/src/         # actions（同步、getState、确定性分析）与 schema
    └── drizzle/            # 数据库迁移
```

## License

MIT，见 `LICENSE`。
