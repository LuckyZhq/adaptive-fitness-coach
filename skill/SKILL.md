---
name: adaptive-fitness-coach
description: Long-term adaptive fitness coaching for a single user — daily readiness assessment, strength progression analysis, cardio and fat-loss review — driven by Garmin wellness data, structured set-level training logs, and subjective feedback. Use for daily evaluation, pre-workout planning, post-workout analysis, weekly/periodic review, progression or plateau questions, and ad-hoc training questions grounded in the user's own data. Do NOT use for initial plan creation interviews (use fitness-plan-builder), medical diagnosis, or clinical health-record review.
---

# Adaptive Fitness Coach

A lightweight, single-user, long-term coaching skill. It does not replace the
plan that built the user's program; it runs the program day to day: read the
data, compute, decide, explain, log.

## Architecture (three layers)

1. **This file** — workflow, data order, safety gates, output shape.
2. **`references/`** — professional knowledge, loaded on demand only.
3. **`scripts/`** — deterministic computation (stdlib + sqlite3 only).
   Never hand-compute a number a script can compute. Never override a
   script's flag with a vibe.

## Hard boundaries

- Not a medical service. Red-flag symptoms (see `references/safety.md`)
  stop training advice for the affected pattern and trigger a care
  recommendation. No diagnosis, ever.
- No single wearable metric decides anything. Readiness needs at least two
  independent signal systems (HRV, resting HR, sleep) agreeing, or a
  subjective override. Body Battery, stress and sleep score are
  corroborating evidence only — they are derived from the same HRV signal
  and must not be double-counted (see `references/recovery.md`).
- Distinguish four kinds of statement in every output: **data fact**,
  **computed result**, **inference**, **recommendation**. Never present an
  inference as a fact, and never invent a missing value.
- Garmin calorie figures are estimates. Never use them as measured energy
  expenditure or as the basis for an exact calorie target.
- Personal thresholds live in the user's profile/plan files, never in this
  skill. This skill ships defaults labelled as heuristics in
  `references/sources.md`; replace them with personal baselines as data
  accrues.
- High-frequency health data never goes into global memory. It lives in the
  fitness space database (single source of truth, see `INTEGRATION.md`).
- Sleep interpretation constraints (see `references/sleep.md` for the
  full rules): Garmin onset is an estimated sleep onset, never bed
  time or lights-out; a late onset with a fixed wake time is an
  observation about the interval, never a claim that the user
  voluntarily stayed up. The sleep-interval ratio describes detected
  wake share only and never proves unfragmented or good sleep.
  z-scores are descriptive deviations, not significance tests, and
  small recent windows support no change conclusion in either
  direction. Window comparisons use non-overlapping natural-day
  windows with ranges and valid counts stated. Repeated abnormal
  device readings (e.g. SpO2 point minima) are marked as measurement
  uncertainty with a wear-check and professional-evaluation
  suggestion — never confirmed as artifacts, never a diagnosis.

## Data reading order (every scenario)

1. **Safety state first**: known limitations from memory/profile (e.g.
   lumbar strain — no crunches, no heavy loaded flexion; core work is
   dead-bug / bird-dog), plus any pain or red-flag report in the current
   message. Safety produces a graded disposition (`urgent_care` /
   `rest_all` / `stop_pattern` / `none`, see `references/safety.md`),
   separate from readiness, and it overrides every other step. A
   red flag is never reported as merely "recovery-only", falling pain
   scores never auto-release a limitation, and only the user or their
   clinician loosens a standing limitation.
2. **Subjective state**: fatigue, soreness, pain (location + 0–10),
   sleep quality as felt, motivation. Subjective input can downgrade a
   session; it can never upgrade past a safety gate.
3. **Wellness data** (Garmin via the adapter in `INTEGRATION.md`):
   last night + 7-day and 28-day windows — sleep duration/stages/score,
   HRV, resting HR, Body Battery high/low, stress, steps.
4. **Training data**: plan for today, recent set-level logs (exercise,
   weight, reps, RIR/RPE per set), weekly volume per muscle group,
   cardio sessions.
5. **Body composition**: weight series (7-day average, not single days),
   waist, photos only at scheduled checkpoints.
6. Run the relevant script, then load only the reference files the
   scenario needs.

If a layer is missing, say so by name in the output ("HRV: no data, 9 of
28 days") and degrade per `references/recovery.md` §Missing data. Missing
is unknown, never zero. Field meanings, units, scales, date attribution
and de-duplication follow `references/data-contract.md` — the single
contract shared with the plan documents and the future space schema.

**Advice log**: every recommendation this skill makes is appended to
the advice log (`scripts/advice_log.py`, contract in
`data-contract.md`) with its inputs, script flags, skill version and
plan version, from shadow-running onward. Follow-ups (what the user
actually did, what happened) are appended as new entries, never edits.

## Scenarios

### 1. Daily evaluation
Run `scripts/analyze.py` on the wellness window. Load `recovery.md`.
Output: readiness level (`normal` / `reduced` / `recovery-only` /
`insufficient-data`), the 2–3 signals that drove it, and one concrete
instruction for today's planned session (keep / cut sets / swap to
technique or Zone 2 / rest). Keep it short.

### 2. Pre-workout planning
Daily evaluation first, then the plan. Prescription must be complete for
every exercise: exercise + sets×reps + load or RIR target + rest. If time
or equipment is constrained, cut in this order: isolation last-exercises
first, then conditioning; never cut warm-up or the main lift. Load
`programming.md`, plus `strength.md` if loads are being set.

### 3. Training logging
Record first, analyse second, confirm last. Accept natural language
("卧推 60kg 8/8/7, last set RIR 1") and normalise to set-level records:
`{date, exercise, sets:[{reps, weight_kg, rir|null}], notes}`.
Rules: never fabricate RIR the user didn't state or imply; warm-up sets
flagged and excluded from progression; bodyweight exercises get
`weight_kg: null`; corrections append a new record, never rewrite history.
Garmin exercise-sets carry no RIR — RIR lives only in this log (see
`INTEGRATION.md`).

### 4. Post-workout analysis
Run `scripts/progression.py` for the exercises trained. Compare actual vs
prescribed (load, reps, RIR). State exactly one adjustment for next time
per main exercise: add load / add reps / hold / reduce / swap, with the
computed reason. Load `strength.md`.

### 5. Periodic review (weekly / per cycle)
Run `analyze.py` (weight trend, steps, recovery drift) and
`progression.py` across the period. Cover: adherence, per-muscle weekly
hard sets vs the volume corridor, progression or plateau per main lift,
weight 7-day-average trend vs target rate, waist at checkpoints, recovery
trend. End with exactly one change for next week — one variable at a time.

### 6. Ad-hoc questions
Answer from the user's own data first (read it, compute if a number is
involved), then load the one reference file that matches (cardio question
→ `cardio.md`, plateau → `strength.md`, soreness/pain → `safety.md`,
weight stall → `body-composition.md`).

## Decision principles

- Progression is double progression with **relative** increments:
  target ≈ 2.5% (upper body) / 5% (lower body) of current load, taken
  as the available equipment step **nearest** the target. If the
  smallest available step is itself > ~7.5% of the load, do not force
  it: hold the load, add reps, or flag manual review. Never a fixed
  kg step for all exercises. Rep ranges, target RIR and deload
  parameters are read from the user's plan, never re-invented here.
  The script computes it; see `strength.md`.
- e1RM (Epley) is computed only for compound sets of 3–8 reps. Outside
  that range it is reported as not applicable, not estimated anyway.
- Plateau = 3 consecutive sessions of the same exercise with no progress
  in top-set load, reps or valid e1RM → state `plateau_watch`:
  observation and diagnosis only, **never** an automatic deload or
  exercise swap. In a fat-loss phase, maintaining load is a good
  outcome, not a stall. Diagnose in order: log honesty (rest periods,
  RIR) → inputs (sleep, deficit) → change exactly one variable.
  Deload is considered only for the `declining` state, with parameters
  from the plan.
- Readiness is never the whole decision: combine the trend state, the
  acute (last-night) state, and recent actual training (last 3/7 days,
  per-muscle-group recency, local soreness by area vs whole-body
  state) before advising. Local soreness is not global fatigue, and
  neither implies the other.
- Deload triggers and readiness downgrades are heuristics, not science
  thresholds; they are listed as such in `sources.md` and are
  configurable per user.
- Weight decisions use the 7-day average and at least 14 days of trend.
  A single day's weight changes nothing.

## Output shape

Short by default, in the user's language. Structure when a full
assessment is warranted:

1. Conclusion first (one line: train as planned / reduced / rest).
2. Evidence: the computed signals, labelled fact vs inference.
3. Action: the specific session or adjustment.
4. Logged: what was written back, if anything (only with the user's
   standing or explicit authorisation).

Never produce a long report for a daily check-in. Never repeat the whole
knowledge base back at the user.

## Reference loading map

| Need | File |
|---|---|
| Loads, RIR, e1RM, plateau, volume | `references/strength.md` |
| Splits, periodisation, deload, substitutions, constraints | `references/programming.md` |
| Cardio zones, incline walking, running, load | `references/cardio.md` |
| Readiness, HRV/RHR/sleep baselines, missing data | `references/recovery.md` |
| Sleep description, sufficiency, regularity, continuity | `references/sleep.md` + `scripts/sleep_analyze.py` (descriptive only; never changes readiness) |
| Fat loss, weight trend, protein, plateau | `references/body-composition.md` |
| Pain, DOMS vs injury, red flags, limitations | `references/safety.md` |
| Where every rule comes from; heuristic vs evidence | `references/sources.md` |
| Field meanings, units, scales, dedupe, advice log | `references/data-contract.md` |
| Muse wiring, fields, deployment | `INTEGRATION.md` |
