# Test results — v0.2, 2026-12-07

All fixtures are synthetic (seeded). No real user health data was used.
v0.2 fixtures use non-overlapping windows: recent 7 days vs the prior
28 days, so most wellness fixtures now carry 35 days of records.

```
python3 scripts/analyze.py tests/fixtures/<fixture>.json
python3 scripts/progression.py tests/fixtures/<fixture>.json
python3 scripts/advice_log.py --file <tmp>.jsonl add '<entry>' / list --open
```

## analyze.py scenarios

| # | Scenario | Fixture | Result | Pass |
|---|---|---|---|---|
| 1 | Normal day | `01_normal` | `normal`; all signals ok; sufficiency `sufficient`; weight slope −0.385 kg/wk `on_trend` | ✅ |
| 2 | Recovery insufficient | `02_recovery_low` | `recovery-only`; HRV/RHR/sleep all `alert`. **v0.2 fix verified**: with the degraded week removed from the baseline, RHR delta is the full +6 bpm → `alert` (v0.1 reported +4.5 → `watch` due to window overlap) | ✅ |
| 3 | Data missing | `03_missing_data` (5 days) | `insufficient-data`; sufficiency `insufficient`; every signal `unknown` with day counts; nothing invented | ✅ |
| 5 | Weight plateau | `05_weight_plateau` | slope 0.0 → `plateau_range`; readiness unaffected | ✅ |
| 6 | Pain gate (revised semantics) | `06_pain_gate` (pain 7/10, signals green) | `safety.disposition = stop_pattern`; readiness computed separately as `normal` and **not** used to override the disposition (v0.1 collapsed this into `recovery-only`; v0.2 keeps the graded disposition distinct, per review §5) | ✅ |
| 7 | Subjective fatigue | `07_fatigue_adjust` (fatigue 8/10) | `reduced` on subjective state alone | ✅ |
| 8 | **Stale data** (new) | `08_stale` (newest record 4 days before `as_of`) | `data_stale: true`, freshness 4 d → readiness `insufficient-data / stale_data` even though older data is complete | ✅ |
| 9 | **Acute crash** (new) | `09_acute` (one night: sleep 4.2 h, HRV 34 ms, RHR +9) | `acute_state.level = alert`; trend had 1 alert system (`reduced` basis) and the acute alert downgraded it one level → `recovery-only`, with `acute_adjustment` recorded | ✅ |
| 10 | **Persistent fatigue** (new) | `10_persistent` (7 days sleep 6.0 h, HRV 50, RHR 57) | HRV `alert`, sleep `alert`, RHR `watch` → `recovery-only`; acute only `watch`, trend carries the verdict as designed | ✅ |
| 13 | **Deload week** (new) | `13_deload_week` (plan start 2026-10-29, deload week 6) | `plan_phase = {week: 6, phase: deload}`, derived from plan parameters, no state file | ✅ |
| 14 | **Duplicate sync** (new) | `14_duplicate_sync` (3 duplicated dates) | `duplicate_records_dropped: 3`, last record wins, all signals computed on de-duplicated data | ✅ |
| 16 | **Safety priority** (new) | `16_red_flag` (red_flag true, all signals green) | `safety.disposition = urgent_care`; readiness stays `normal` as a *computed* value and is explicitly not the headline — workflow applies safety first | ✅ |

## progression.py scenarios

| # | Scenario | Fixture | Result | Pass |
|---|---|---|---|---|
| 4a | Progression, normal step | `04_progression` bench | `add_load` 60 → 62.5 kg, actual +4.2% (nearest step to the 2.5% target; v0.1 rounded up) | ✅ |
| 4b | Plateau | `04_progression` squat | state `plateau_watch`, action `plateau_watch` — observation only, **no** automatic deload/swap (v0.1 action was `swap_review`) | ✅ |
| 4c | e1RM refusal | `04_progression` curl / bench | curl `not_compound`; bench 12-rep top set `reps_outside_3_8`; both null with reasons | ✅ |
| 11 | **Equipment step too large** (new) | `11_big_step` (12 kg dumbbell, smallest step 2.5 kg = 20.8%) | `hold_or_add_reps` with `manual_review: true`; no forced jump | ✅ |
| 12 | **RIR missing** (new) | `12_rir_missing` (top-range sets, no RIR) | `hold` (RIR-gated increase refused); `hard_sets_known: 0`, `sets_rir_unknown: 2` reported separately | ✅ |
| 15 | **Correction / superseded** (new) | `15_correction` (a superseded 120 kg phantom session) | excluded count 1; progression computed on the real 80 → 82.5 kg sessions only (`progressing`, next 87.5 kg as nearest step to the 5% lower-body target) | ✅ |

## advice_log.py

| Check | Result | Pass |
|---|---|---|
| `add` a complete entry | returns an `advice_id`, entry appended as one JSONL line with skill version, plan version, flags, inputs summary | ✅ |
| `list --open` | the entry (no `user_action` yet) is listed as an open loop | ✅ |
| `add` without required fields | rejected with the missing field names, nothing written | ✅ |

## Known behaviours (documented, not bugs)

- Fixture 08's per-signal sufficiency reads `cold_start` because the
  recent window is short of records; the stale check overrides the
  final readiness to `insufficient-data` regardless. Sufficiency and
  staleness are separate outputs by design.
- Fixture 09's single crash night also pulls the 7-day HRV trend to
  `alert` (ln-mean is sensitive when baseline SD is small). The acute
  downgrade is still what moves the final level, and both facts are
  visible in the output rather than hidden.
- Nearest-step rounding can land above the nominal percentage target
  (fixture 15: +6.1% vs 5% target) when the available step is coarse;
  the actual percentage is always reported in the recommendation.

## sleep_analyze.py scenarios (Sleep Dynamics phase 1, 2026-12-07)

Runner: `python3 tests/run_sleep_tests.py` — 18 checks, all pass.
Synthetic data only.

| Case | Result |
|---|---|
| Interval != TST | ratio = TST / interval (92.9%), never graded as efficiency |
| Cross-midnight midpoint | 23:30→07:30 gives midpoint 03:30, timestamp-based, not onset + TST/2 |
| Shortfall | long night does not offset; missing night excluded (5.0h over 6 valid nights) |
| Windows | 7d mean 8.0 vs 28d mean 6.5; deviation recent7 vs prior28 non-overlapping, delta +2.0 |
| Zero baseline SD | z = null with `baseline_sd_zero` note |
| Regularity gate | <10 timed nights in 28d → `insufficient_timed_nights`; group counts reported for midpoint diff |
| Bad data | invalid timestamp, TST > interval, stage-sum mismatch all flagged, ratio suppressed when inconsistent |
| SpO2 safety | single low point + normal average → `none`; repeated low averages → `professional_evaluation`; witnessed apnoea → `professional_evaluation`; acute breathing difficulty → `urgent_care` |
| Vendor need | Garmin need (510 min) kept separate from the 7h reference target |
| analyze.py regression | fixtures 01/02 readiness unchanged (`normal` / `recovery-only`) |
