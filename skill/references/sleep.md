# Sleep: description, sufficiency, regularity, continuity

Loaded on demand for sleep questions and the periodic sleep review.
Computation lives in `scripts/sleep_analyze.py` (descriptive only).
Training readiness stays in `recovery.md` + `scripts/analyze.py`;
this file adds no readiness votes and changes no safety gate.

## Definitions (corrected per phase-1 review, 2026-12-07)

- **TST**: Garmin `sleepTimeSeconds`. The night belongs to the morning
  it ends on. Naps are reported separately, never merged into TST.
- **Sleep interval**: wake timestamp minus onset timestamp. It is NOT
  standard time in bed (TIB): Garmin gives no lights-out or
  out-of-bed time. `TST / interval` is named
  **睡眠区间内睡眠占比 (sleep-interval sleep ratio)** and is never
  graded against standard sleep-efficiency thresholds (e.g. NSF 85%).
- **Sleep midpoint**: midpoint of the onset and wake timestamps.
  Never onset + TST/2 (that ignores in-interval wake time).
- **Awake count**: Garmin vendor count (`awakeCount`). It is not the
  NSF count of awakenings longer than 5 minutes; never equate them.
- **Awake minutes in interval**: Garmin `awakeSleepSeconds`, a device
  estimate of wake inside the interval; a WASO approximation, labelled
  as device口径.
- **Sleep latency**: not available from this connector. Absent, never
  estimated from timestamps.
- **Stages**: device estimates. Validation studies (Chinoy 2021;
  de Zambotti 2024 review) show high sensitivity for sleep, low
  specificity for wake (~0.18-0.54), and deep/REM epoch agreement of
  roughly 50-60% vs PSG. Multi-night trends only; never interpret one
  night's stage minutes as a medical finding.
- **Garmin sleep score / sleep need**: vendor definitions (Firstbeat),
  weights unpublished. Shown as-is, labelled 厂商定义, never
  reverse-engineered, never combined into a home-made composite, and
  never converted to or from the NSF Sleep Health Index.

## Sufficiency

- Health reference target: **7 h per night**. AASM/SRS 2015: adults
  should regularly sleep 7 h or more (a floor, no ceiling). NSF 2015:
  7-9 h for ages 26-64. NSF's 2026 ten-year systematic review
  (Dzierzewski et al., Sleep Health 2026; 133 meta-analyses, 74%
  consistent, 26% inconclusive, none contradictory) re-certified the
  2015 ranges and found no basis for sex-specific recommendations.
- **Cumulative shortfall** = Σ max(0, target − TST) over valid nights.
  Long nights do not offset earlier short nights. There is no
  validated 1:1 repayment formula (Van Dongen 2003; Banks 2010;
  Depner 2019): never output repayment days or "debt cleared".
- Garmin's dynamic sleep need is displayed separately and never mixed
  with the 7 h reference. A personal historical baseline describes the
  user; it never replaces the health reference target.
- Windows: sufficiency is reported for 7 d and 28 d. Historical
  deviation uses the non-overlapping recent 7 d vs prior 28 d, as in
  `recovery.md`. Every proportion and total ships with its valid-night
  count; missing nights are excluded, never zero-filled.

## Regularity

- Clock statistics use the **18:00 anchor**: minutes since 18:00,
  modulo 24 h. Applicable conditions: one main sleep episode per
  night, onset in the evening or early morning, crossing midnight at
  most once. Daytime main sleep is flagged and excluded; naps never
  enter these records. Without the anchor, a 23:31 onset corrupts the
  SD (without the anchor, a single 23:31 onset can inflate the
  naive SD to ~3 h — a pure artefact of the midnight wrap).
- Window: 28 d, and a regularity summary requires **≥10 valid timed
  nights** (methodological simulations suggest ~10 d for stable SD
  estimates; Fischer 2021). Below that, show the raw onset/wake plot
  data only.
- Outputs: onset / wake / midpoint mean clock and SD in minutes.
  NSF's 2023 regularity consensus confirms consistency matters and
  weekend catch-up sleep may be beneficial, and sets **no numeric
  threshold**; this skill sets none either. Report numbers, not
  pass/fail grades.
- Weekend-minus-weekday midpoint difference: descriptive minutes only,
  reported only when both groups meet their minimum counts (weekday
  ≥5, weekend ≥2 in the window). It is **not** standard social jetlag
  and not MSFsc: those need questionnaire onset times, alarm use and
  the sleep-debt correction, none of which the wearable provides.
- SRI is not computed in phase 1: Garmin `sleepLevels` activity levels
  (0-3) have no verified mapping to sleep/wake epochs.

## Continuity

- Interval ratio, awake minutes and vendor awake count are reported
  as device values. NSF 2017 quality markers (efficiency ≥85%,
  WASO ≤20 min, ≤1 long awakening) describe PSG/questionnaire
  constructs; cite them as literature context only, never as grades
  applied to Garmin fields.
- A high interval ratio (e.g. 97.4%) says only that Garmin detected
  little wake inside the interval. It does **not** prove sleep was
  unfragmented in reality, and it is never evidence that sleep
  quality was good: the device under-detects wake (see staging
  limits above), and quality also involves subjective restoration,
  which only the user can report.

## Attribution boundaries (review correction, 2026-12-07)

Four different events must never be conflated:

1. **入睡时间 (sleep onset)**: what Garmin estimates. This is the
   only time point the data contains.
2. **上床时间 (time into bed)** and 3. **关灯时间 (lights out)**:
   not measured by this connector. Never restate onset as either.
4. **主观睡眠感受 (subjective sleep quality / next-day state)**:
   only from the user's own report.

Therefore: a late estimated onset plus a stable wake time supports
the observation "the sleep interval is bounded by a late onset and
a fixed wake time". It does **not** establish that the user
voluntarily stayed up late, went to bed late, or delayed sleep, and
no report may phrase it that way. Behavioural targets (wind-down,
bed time, lights out) are controllable actions; actual onset is an
outcome. Reviews judge both separately: adherence to the behaviour
targets, and the resulting onset, duration and next-day subjective
state.

## Statistical wording

- A z-score here is a **descriptive deviation measure**, not a
  significance test. Never phrase it as significant / not
  significant, and never use it to claim a change did or did not
  happen.
- With few valid nights in the recent window (e.g. 4 of 7), the only
  honest statement is that the data are insufficient to judge
  short-term change. "No worsening" and "improving" are both
  forbidden conclusions at that sample size.
- Window comparisons use **non-overlapping natural-day windows**,
  and every comparison states both windows' date ranges, valid-night
  counts, and non-overlap. Comparing two sets of "first/last N valid
  nights" is forbidden: those sets can overlap.

## Report granularity

- Daily: a few lines only — last night's duration, onset, wake, and
  any data gap. No long report.
- Weekly: focus on the current intervention's effect — behaviour
  adherence, onset, duration, subjective state. Nothing else.
- Monthly: long-term trend only — sufficiency, regularity drift,
  data coverage. Do not repeat weekly content.

## SpO2 and symptom safety (four tiers)

1. A single night's low **point** minimum with a normal nightly
   average is measurement uncertainty (consumer pulse-ox is
   artifact-prone). Note it as a limitation; no diagnosis, no alarm.
2. Low point readings **recurring across many nights** (≥3 nights
   in 28 d) are repeated abnormal device readings. They cannot all
   be confirmed as artifacts, and a normal nightly average does not
   by itself exclude a problem (e.g. when every measured night
   shows a low point minimum while the nightly averages stay in the
   normal range).
   Disposition: `verify_wear_and_consider_evaluation` — mark the
   measurement uncertainty, recommend checking wear fit and wearing
   consistency, and suggest appropriate professional evaluation.
   Never a diagnosis.
3. **Repeated** low nightly **averages** (<90% on ≥2 nights in 28 d),
   or reported witnessed apnoea / severe daytime sleepiness:
   recommend professional evaluation. Never dismiss repeated
   abnormalities as device error by default.
4. Acute breathing difficulty or chest pain: urgent care, handled by
   the existing safety flow in `safety.md`.

Execution path: SpO2 lives only in the
connector's raw sleep payloads; it is not stored in the space. The
path into the workflow is the adapter → `sleep_analyze.py` run: the
adapter carries `spo2_avg_pct` / `spo2_lowest_pct` per night, and the
script always emits `spo2_and_symptoms.safety.disposition`. Any
scripted sleep analysis in chat (daily check on request, weekly
review preparation, ad-hoc sleep question) must surface a non-`none`
disposition in its output; a disposition of
`verify_wear_and_consider_evaluation` or higher is reported to the
user, never silently logged. When the recurrence threshold above
is met, the disposition fires as
`verify_wear_and_consider_evaluation`. The space UI and the
daily snapshot do not carry SpO2 and must not be treated as evidence
that no SpO2 signal exists.
No medication, supplement, sleep-restriction or other medical
intervention is ever auto-prescribed here. CBT-I and sleep
restriction are clinician-guided only (AASM position: consumer sleep
technology cannot diagnose or treat sleep disorders, Khosla 2018).

## Subjective sleep feedback (optional)

Recorded through the existing subjective structure, all optional and
never a daily burden: `sleep_quality_subjective` (0-10),
`daytime_sleepiness` (0-10), `sleep_symptoms` (list), plus the free
note. Absence means not recorded, never "normal". A subjective
"terrible night" outranks device restlessness counts.

## Output rules

- Label every statement: data fact / computed result / inference /
  recommendation, as in SKILL.md.
- Every report carries a limitations section: interval ≠ TIB, staging
  is not PSG, SpO2 point minima are artifact-prone, vendor algorithm
  changes can break comparability.
- Correlation with training load is deferred in phase 1. When data is
  sufficient later it stays exploratory, with pair counts and
  confounders named, and never becomes a causal claim.
