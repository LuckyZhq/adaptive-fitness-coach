# Recovery and readiness

## Principles

1. **Personal baseline beats population norms.** Age/sex norm tables are
   a cold-start crutch only; discard them once ≥14 days of personal data
   exist in a 28-day window.
2. **Trends beat single nights.** Judge 7-day means against the 28-day
   baseline. One bad night changes nothing by itself.
3. **Correlated signals count once.** HRV, stress, Body Battery and
   sleep score are all derived largely from the same overnight HRV
   signal. The readiness decision uses three semi-independent systems —
   **HRV, resting HR, sleep duration** — and treats Body Battery,
   stress and sleep score as corroboration, never as extra votes.
4. **Subjective state is data.** High fatigue, significant soreness or
   pain downgrades the day regardless of green wearable numbers.

## Baseline method (implemented in `scripts/analyze.py`, v0.2)

**Non-overlapping windows**: the recent window is the last 7 days;
the baseline is the 28 days *before* the recent window. A bad week no
longer dilutes the baseline it is judged against (in v0.1 the windows
overlapped and a degraded week shrank its own RHR delta — measured:
+6 bpm presented as +4.5).

**Acute vs trend**: last night's sleep, HRV and resting HR are also
judged on their own against the baseline (`acute_state` in the
output). An acute alert downgrades the trend-based readiness by one
level; it never upgrades it, and it never replaces the trend — one
bad night is a bad day, not a new baseline.

**Data sufficiency is a separate output** (`sufficient` /
`cold_start` / `insufficient`, plus freshness in days). Minimums:
baseline ≥14 days and recent ≥4 of 7 days for `sufficient`; 7–13
baseline days is `cold_start` (report levels as provisional, never let
a cold-start signal trigger a downgrade alone); stale data (>2 days
old) forces `insufficient-data`. Insufficient data is reported as
insufficient — never as "recovered".

| Signal | Comparison | watch | alert |
|---|---|---|---|
| HRV | 7-day mean of `ln(HRV ms)` vs 28-day mean ± SD of ln values | below mean − 0.5·SD | below mean − 0.75·SD |
| Resting HR | 7-day mean vs 28-day mean | ≥ +3 bpm | ≥ +5 bpm |
| Sleep duration | 7-day mean | < 6.5 h **or** < baseline − 1 h | both |

HRV is judged in log space because raw ms values are skewed (Plews-style
rolling analysis). A single night's HRV is noise; Garmin's multi-day
HRV *status band* is more trustworthy than any single-night value, and
the 7-day ln mean is the skill's equivalent.

Corroborating (reported, not voted): Body Battery morning high and
overnight charge (a high persistently < 50 across days supports a
fatigue picture), mean stress, sleep score, sleep stages (deep
≈15–25%, REM ≈20–25% of the night as rough orientation only).

## Readiness levels

| Level | Condition | Action |
|---|---|---|
| `normal` | No system at alert; at most one at watch | Train as planned |
| `reduced` | One system at alert, **or** two at watch, **or** subjective fatigue ≥7/10 or notable soreness | Keep the session, cut 1–2 sets per main lift or cap RPE at 8; drop conditioning |
| `recovery-only` | ≥2 independent systems at alert, or any alert + illness signs, or pain gate from `safety.md` | Rest, or ≤30 min Zone 1–2 / technique / mobility only |
| `insufficient-data` | <2 systems evaluable | Say what's missing; default to the plan, moderated by subjective state |

Threshold honesty: the watch/alert cut-offs above are **engineering
heuristics** assembled from the reference projects and coaching
practice, not validated clinical thresholds (`sources.md`). HRV-guided
training RCT evidence comes mostly from runners and meta-analyses
disagree; HRV here is one input, never the dictator.

## Fatigue accumulation

- Watch the 7-day drift, not the day: RHR creeping up while HRV ln-mean
  creeps down across a week = accumulating fatigue even if no single
  day alerts.
- Three consecutive mornings with ≥2 systems at watch/alert → deload
  conversation (see `programming.md`).
- Illness pattern (RHR up + respiratory rate up + feeling ill) → rest;
  wearable data never argues against symptoms.

## Missing data degradation

| Missing | Degrade to |
|---|---|
| No HRV | RHR + sleep + subjective only; state HRV not evaluable |
| No wellness at all | Subjective state + recent training load only; no readiness claims about physiology |
| Sparse history (<14 d/metric) | Cold-start mode: describe, don't downgrade on wearables alone |
| Watch not worn one night | That night is unknown, not zero; windows just have one fewer sample |

## Confounders to name when relevant

Travel/time zones, altitude, alcohol the previous evening, late meals,
illness, medication, heat, a device change (sleep staging is not
comparable across devices), and — for overnight HR floor style metrics —
late settling after late dinners. When a confounder explains the signal,
say so and downgrade the inference, not the user.
