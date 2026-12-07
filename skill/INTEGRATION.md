# Muse integration

Status: **developed and tested standalone. Not deployed.** Nothing in
this document has been applied to the production fitness space, its
database, memory files, or scheduled jobs. Deployment requires the
user's explicit confirmation, step by step, per §Deployment.

## 1. What already exists (do not rebuild)

| Piece | Existing asset |
|---|---|
| Garmin data | `custom.garmin-cn` connector (China region, token in its `private/` dir, `is_cn` mode). Read-only. |
| Daily sync | Fitness space already syncs Garmin daily (~07:10) and has a manual sync button. |
| Business data store | The fitness space's own database (check-ins, measurements, Garmin daily state). **Single source of truth.** |
| Plan & parameters | Fat-loss goal files: the plan parameter file (calories, protein, double progression, deload week, review points) and the plan document. The skill reads these; it never restates different numbers. |
| Reminders | Phone-calendar route (rolling calendar task). The skill adds no new reminder channel. |
| Coaching intake | `fitness-plan-builder` skill builds/rebuilds plans. This skill runs them. No overlap. |

## 2. Adapter contract

The skill never talks to Garmin or the space DB directly. An adapter
produces the two JSON shapes the scripts consume, and writes back only
what the skill is authorised to write.

### 2.1 Wellness input (for `scripts/analyze.py`)

One record per day from the space's Garmin daily table:

| Script field | Garmin / space source | Notes |
|---|---|---|
| `date` | day key | Local date (Asia/Shanghai); sleep belongs to the morning it ends on — keep the space's existing convention |
| `sleep_hours` | `sleepTimeSeconds / 3600` | Exclude naps unless the space already merges them |
| `sleep_score` | `sleepScores.overall.value` | Corroboration only |
| `hrv_ms` | `hrvSummary.lastNightAvg` | Nightly mean rMSSD-type value |
| `resting_hr` | `restingHeartRate` | bpm |
| `body_battery_high` | daily Body Battery max | Corroboration only |
| `stress_avg` | `avgStressLevel` | Corroboration only |
| `steps` | `totalSteps` | |
| `weight_kg` | measurement record | Morning weigh-in from check-in, not Garmin scale data |

Unit traps (from gccli/Garmin raw payloads): raw distances are metres,
speeds m/s, and **set weights in raw activity payloads are grams**.
Normalise in the adapter, never in the scripts.

### 2.2 Training input (for `scripts/progression.py`)

Set-level records in the shape documented in `progression.py`. Two
gaps in the current space must be closed before this input exists
(these are the phase-1 items from the Adaptive Fitness Coach technical
plan):

1. **Set-level logging**: the space currently records session type +
   ticked exercises. Progression needs per-set
   `{reps, weight_kg, rir}`. Garmin exercise-sets cannot supply RIR
   (no such field), so RIR must be captured in the space's own log.
2. **Structured subjective feedback**: fatigue / soreness / pain
   (0–10, pain with location) as fields, not free-text notes.

Until those exist, `progression.py` runs on manually supplied JSON
(e.g. from chat logging) and `analyze.py` runs fully — wellness,
readiness and weight trend need no schema change.

### 2.3 Advice log — formal storage position (decided 2026-12-07)

The advice log's **formal home is the fitness space database** — the
single source of truth — as a dedicated table added in the approved
schema-change step (see the integration report for the proposed
fields). The JSONL file produced by `scripts/advice_log.py` is for
standalone testing and temporary exchange only; it must never become a
second production store. During read-only validation and shadow
running *before* the schema change lands, advice entries are written
to the test JSONL under `integration/out/` and are explicitly
disposable test artefacts, not business data.

### 2.4 Write-back

- Daily readiness verdict + the signals behind it: written as a dated
  note attached to that day's record, only when a daily evaluation
  actually ran. It is advice with an audit trail, not a measurement.
- Next-session adjustments from `progression.py`: proposed in chat;
  written to the plan/log only with the user's standing authorisation
  for logging (chat check-in flow) — never silently.
- Nothing is written to `MEMORY.md` or other always-loaded files.
  High-frequency health data stays in the space.

## 3. Scheduled use (proposed, not created)

| Job | When | What |
|---|---|---|
| Daily evaluation | After the existing ~07:10 Garmin sync | Run `analyze.py` on the fresh window; message only if readiness is `reduced` / `recovery-only` or data went missing |
| Weekly review | With the existing Sunday review habit | `analyze.py` + `progression.py` over the week; one change for next week |

Creating either job is a deployment step and needs its own approval.

## 4. Deployment steps (each needs confirmation)

Order fixed by the v0.2 review: read-only adapter validation →
structured logging → shadow running **with advice log from day one**
→ go-live. Before any step that touches the space:

0. [ ] **Back up the fitness space data and verify the restore path**
   (export, then actually restore into a scratch copy and read it
   back). No deployment step proceeds on an unverified backup.
1. [ ] Confirm this skill stays in `~/workspace/custom-skills/` as the
   installed location (it is developed there; "deployment" = wiring,
   not copying).
2. [ ] Build the adapter script against the fitness space's actual
   schema (read-only first; verify field mapping on 7 real days,
   against `references/data-contract.md`).
3. [ ] Close the two data gaps in §2.2 inside the fitness space
   (set-level log + subjective fields) — a space change, separately
   approved.
4. [ ] Shadow-run daily evaluation for one week: compute, don't
   message, but **write every would-be recommendation to the advice
   log** (`scripts/advice_log.py`) with inputs, flags and versions;
   compare verdicts with the user's felt state at week's end.
5. [ ] Only then enable messaging and any scheduled jobs.

## 5. Permissions and safety of the integration

- Garmin token stays in the connector's `private/` directory; the
  skill and adapter never read, copy or log it.
- No health data leaves the machine: no uploads, no third-party
  fitness platforms, no new accounts.
- The analysis SQLite question: **not needed.** The scripts are
  stateless over JSON windows; if a cache is ever wanted it must be
  rebuildable from the space DB and hold no unique data.
- Rollback = unwire the adapter and delete any scheduled jobs; the
  skill folder can be removed without touching space data.
