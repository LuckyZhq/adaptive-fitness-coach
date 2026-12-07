# Data contract (v0.2)

One contract across the original technical plan, this skill's script
inputs, and the future fitness-space schema. Where a name exists in
more than one place, this file decides what it means.

## Time and dates

- All dates are local dates in the user's timezone (`Asia/Shanghai`
  unless the profile says otherwise), format `YYYY-MM-DD`.
- A night's sleep belongs to the **morning it ends on**: the record
  dated `2026-12-07` describes the night of 12-06 → 12-07.
- `as_of` is the evaluation date. Data freshness = `as_of` minus the
  newest record date; > 2 days is `stale` and forces
  `insufficient-data` regardless of how good the older data looks.
- Timestamps (`logged_at`) are ISO 8601 with timezone.

## Wellness fields (per day)

| Field | Unit / scale | Source | Missing handling |
|---|---|---|---|
| `sleep_hours` | hours, decimal | Garmin `sleepTimeSeconds/3600` | omit the field; never 0 |
| `sleep_score` | 0–100, vendor | Garmin | omit |
| `hrv_ms` | ms, nightly mean | Garmin `hrvSummary.lastNightAvg` | omit |
| `hrv_status` | vendor enum string | Garmin HRV status band | omit; corroboration only |
| `hrv_baseline_low/high` | ms | Garmin vendor baseline, when the API exposes it | omit; corroboration only |
| `resting_hr` | bpm | Garmin | omit |
| `body_battery_high` | 0–100, vendor | Garmin daily max | omit |
| `stress_avg` | 0–100, vendor | Garmin | omit |
| `steps` | count | Garmin | a day with no wear is **missing**, not 0; a recorded 0 with wear evidence stays 0 |
| `weight_kg` | kg | morning weigh-in record | omit |

Sentinel rule: Garmin sometimes emits 0 or placeholder values for
unworn days (e.g. constant BMR-only calories). A value that the source
marks as estimated/placeholder, or that is physically a sentinel
(0 steps + 0 sleep + no HR on the same day), is treated as missing by
the adapter and omitted — scripts never see sentinels.

## Sleep fields (per night, Sleep Dynamics phase 1, 2026-12-07)

Consumed by `scripts/sleep_analyze.py` (descriptive only; readiness
remains `analyze.py`'s alone). Definitions in `references/sleep.md`.

| Field | Unit / scale | Source | Notes |
|---|---|---|---|
| `sleep_sec` | seconds | Garmin `sleepTimeSeconds` | TST; never 0-filled |
| `sleep_start` / `sleep_end` | ISO 8601 with tz | Garmin `sleepStartTimestampGMT` / `sleepEndTimestampGMT` converted to `Asia/Shanghai` | The `*Local` epoch fields double-count +8h and must never be used (verified 2026-12-07) |
| `deep_sec` / `light_sec` / `rem_sec` | seconds | Garmin DTO | Device estimates; stage sum is cross-checked against TST |
| `awake_sec` | seconds | Garmin `awakeSleepSeconds` | Wake inside the interval; WASO approximation, device口径 |
| `awake_count_vendor` | count | Garmin `awakeCount` | Vendor count; never equated with NSF >5 min awakenings |
| `sleep_score_vendor` | 0–100 | Garmin `sleepScores.overall.value` | Vendor definition, corroboration only |
| `sleep_need_min_vendor` | minutes | Garmin `sleepNeed.actual` | Vendor definition; never mixed with the 7h health-reference target |
| `nap_sec` | seconds | Garmin `napTimeSeconds` | Reported separately; never merged into TST |
| `spo2_avg` / `spo2_lowest` | % | Garmin DTO, only on nights with pulse-ox data | Safety handling in `sleep.md`: point minima are uncertainty; repeated low averages escalate |
| `restless_moments_vendor` | count | Garmin `restlessMomentsCount` | Device proxy; subjective report outranks it |

The onset-to-wake span is the **sleep interval**, not standard TIB.
`sufficiency` windows are 7 d and 28 d; regularity uses a 28 d window
with a 10-valid-night minimum; deviation uses non-overlapping
7 d vs prior 28 d. A baseline SD of zero yields no z-score.

Raw Garmin payload units (adapter normalises, scripts never do):
distance m, speed m/s, **set weight g**, durations s.

## Subjective fields (per day)

| Field | Scale | Notes |
|---|---|---|
| `fatigue` | 0–10 integer | 0 = fresh, 10 = exhausted |
| `soreness` | 0–10 integer | whole-body impression |
| `soreness_by_area` | map area → 0–10 | local soreness; never merged into the global score |
| `pain` | 0–10 integer | worst current pain; pair with a location note in the log |
| `red_flag` | boolean | any red-flag symptom from `safety.md` reported today |
| `sleep_quality_subjective` | 0–10 integer, optional | how the night felt; absence = not recorded, never "normal" |
| `daytime_sleepiness` | 0–10 integer, optional | daytime sleepiness impression |
| `sleep_symptoms` | list of strings, optional | e.g. `witnessed_apnea`, `loud_snoring`, `severe_daytime_sleepiness`, `acute_breathing_difficulty`, `chest_pain`; handling in `sleep.md` |

## Training records

- Every session has a stable `session_id`; every set record a
  `record_id`. IDs are assigned by the space/adapter, never by the
  scripts.
- `source`: `garmin | space | chat | manual`. Garmin-sourced strength
  sets are low-trust (auto-guessed labels, phantom sets) and require
  human confirmation before they count for progression.
- Set: `{reps, weight_kg|null, rir|null, rpe|null, warmup}`.
  `weight_kg: null` = bodyweight. `rir: null` = not recorded, and no
  downstream code may fill it in.
- Exercise parameters (`rep_range`, `target_rir`, `min_increment_kg`,
  deload parameters, phase) are filled by the adapter **from the
  user's plan** — the plan is the single source of personal parameters.

## De-duplication and corrections

- Wellness: one record per date. Re-sync of the same date replaces the
  record (last wins); `analyze.py` counts and reports dropped
  duplicates.
- Sessions: de-dupe key = (`source`, `source_id`) when the source
  provides an ID, else (`date`, exercise, set index). A re-synced
  identical session is the same session, not a second one.
- Corrections never rewrite history: the corrected record is appended
  with `supersedes: <record_id>` and the original is flagged
  `superseded: true`. Effective statistics (everything the scripts
  compute) exclude superseded and `maintenance` records, and the
  exclusion count is reported with the result.

## Chat backfill, Garmin fusion and record states (2026-12-07)

The watch under-records: users forget to start or stop activities.
Garmin activity data is therefore evidence, not ground truth, and
"0 activities" never means "no training".

- **Backfill by chat** is a first-class source (`source: chat`).
  A record may be session-level only — training type, muscle group,
  duration — with set fields null; or partial (some sets); or complete.
  Missing fields stay null. Nothing is invented to fill a record out.
- **Completeness grades** (`activity_quality.classify_session`):
  `complete` (working sets have weight + reps + RIR), `partial`
  (weight/reps but no RIR), `minimal` (session-level only). Analyses
  degrade by grade: progression needs complete/partial set data;
  minimal records still count for frequency, muscle-group recency and
  load windows, never for load progression.
- **Record states** are distinct and must never be conflated in
  output: `confirmed` (user stated or confirmed), `no_record`
  (nothing logged — says nothing about whether training happened),
  `incomplete` (logged but partial/minimal), `anomaly_pending`
  (a quality flag awaits user confirmation).
- **Garmin anomaly flags** (`activity_quality.check_activities`):
  duration outliers, long low-activity recordings, overlapping
  activities. A flag is a question to the user. The system never
  infers the true duration/type and never silently repairs a record.
- **Corrections**: a confirmed correction is a new record with
  `supersedes` pointing at the original (for Garmin activities, the
  original `activityId`); the Garmin original stays untouched in
  Garmin, and later Garmin re-syncs must not overwrite the confirmed
  correction — effective statistics always prefer the confirmed
  record in the space over the raw Garmin value.
- **Linking**: a chat record and a Garmin activity describing the
  same session are one session: same `session_id`, and the chat/set
  rows carry `garmin_activity_id`. Matching is by date + time window
  or explicit user statement; when a match is uncertain, ask.
- **Missed-session signals**: daily intensity minutes / max HR from
  the existing day summary may flag a `possible_missed_session` for
  user confirmation. They never create a record by themselves.
  (Move IQ / intraday HR series are not exposed by the current
  connector and are not a dependency.)

## Advice log (`advice_log`)

Restored from the original technical plan. Starts at shadow-running,
not at go-live. Implemented by `scripts/advice_log.py` as append-only
JSONL (in production it lives with the fitness space data; in tests, a
local file).

Entry: `{advice_id, logged_at, skill_version, plan_version,
inputs_summary, flags, recommendation, user_action, feedback}`.

- `inputs_summary`: the computed facts the advice rested on (readiness
  level, signal levels, top sets) — enough to audit the advice later,
  not a copy of the raw health data.
- `flags`: script flag names verbatim (e.g. `plateau_watch`,
  `acute_alert_downgraded_one_level`).
- `user_action` / `feedback`: filled in afterwards — did the user
  follow it, and what happened. An advice entry without follow-up is
  an open loop and is reported as such in periodic review.

Display separation (added 2026-12-07, after a UI leak):

- `recommendation` is **user-facing text only**: natural Chinese,
  structured as title / conclusion / actions / observation targets.
  It must never contain function names, field names, flag names,
  version strings or agent execution instructions (e.g. "回填到
  advice_log" is an internal instruction, not user copy).
- Agent execution instructions and audit notes go in the separate
  `internal_note` field, which is stored for audit and **never
  rendered** in the user interface.
- `inputs_summary` and `flags` are internal data. The UI renders
  only a server-side whitelist mapping (Chinese label, unit and
  precision per known key; known flags mapped to plain-language
  phrases). Unknown keys and unmapped flags are not rendered.
- Every entry carries `advice_type` (`training` / `sleep` /
  `recovery` / `periodic`) and `horizon` (`once` / `ongoing` with a
  period and a review target). Types coexist; a sleep entry never
  displaces a training entry. Ongoing entries are reviewed at their
  review point, not closed by a one-shot done button.
