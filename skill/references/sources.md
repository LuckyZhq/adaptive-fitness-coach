# Sources, research comparison, and rule provenance

Researched 2026-12-07 by reading each project's SKILL.md, reference
files and core scripts (not only READMEs). This file records what was
absorbed, what was rejected, what conflicts were resolved, and which
rules are evidence vs heuristic. **No text or code was copied from any
project except where the licence permits (MIT) and even then the
material was rewritten; see the licence table.**

## 1. Project comparison

| Project | Licence | Absorbed (rewritten) | Rejected / not carried over |
|---|---|---|---|
| Fitness (ClawHub, ivangdavila) | **Not declared** → all rights reserved; concepts only | Double progression with % increments; e1RM limited to 3–8 reps; prescription completeness; plateau diagnosis order; DOMS vs injury signs; red-flag list structure | Fixed-kg novice jumps; −10%/week layoff formula; 6 h sleep pass line; sub-files not publicly readable, so nothing beyond the main file's summaries |
| Fitness Copilot (krishnabhat) | **Proprietary** — personal, non-commercial use and modification for one's own training is permitted by its licence; no sale, redistribution or paid third-party service. User confirmed 2026-12-07 that this skill is private, closed, single-user use, so source-level reference and adaptation are in scope under that clause, with copyright/licence notices retained in any adapted file and no external distribution. Platform code and the author's personal parameters remain excluded | Pain traffic-light concept; injury daily-score tracking with auto-release idea; cut-order for time-constrained sessions; completion gate (don't stack new plans on unfinished ones); nutrition numeric framework (public science) | Code, templates, wording; the author's personal parameters embedded in "general" files; HEVY/Oura/Telegram/launchd platform design; lab-result interpretation and "sports-medicine doctor" role |
| Claude Training Companion (jonstraveladventures) | **MIT** | Set-level JSONL log shape; alias normalisation; warm-up exclusion from top set; `maintenance` session flag; correction-by-append; plan-vs-actual comparison flow; Garmin data-quality traps (below); weekly-review deload triggers as heuristics | Its JSONL-as-source-of-truth model (Muse uses the fitness-space DB as the single source); author-specific HR-floor metric as a primary signal (kept only as a confounder note); running-specific zone machinery |
| Triathlon Coach Skill (HenrikBrehm) | **MIT** | Deterministic-compute architecture (script computes, LLM explains); 7-day vs 28-day baseline state machine; ln(HRV) judgement; ≥14-day baseline minimum; gaps protocol (name every missing input, never invent); combined-alert rule (≥2 systems) | Everything triathlon-specific: CSS/sTSS, FTP/power TSS, threshold-pace rTSS, T1/T2, race taper and race-day TSB bands; 80/20 polarisation as a target; PMC/ACWR as a driver of strength decisions |
| Garmin Health Analysis (eversonl) | **MIT** | Five-step analysis frame (status → trend → pattern → insight → flags); personal baseline > population norms; Body Battery read as high/charge/drain, not a single value; RHR+HRV joint reading; Garmin raw field names for the adapter | Population norm tables as decision inputs; its internally inconsistent stress buckets and Body Battery day-counts (3 vs 5 days in the same repo) — unified here as corroboration-only; single-metric alert lines (e.g. HRV <15 ms → see a doctor) not adopted as rules |
| gccli (bpauli) | **MIT** | Garmin field/unit facts: raw JSON is SI (distance m, speed m/s, weight **g**); exercise-sets encoding `CATEGORY/NAME:reps@kg[:dSEC][:rSEC]`; exercise-catalogue mapping + user confirmation flow; `garmin.cn` domain support | The tool itself (Go CLI; Muse already has the `custom.garmin-cn` Python connector); any assumption that Garmin sets can carry RIR — they cannot, which is why RIR lives in the skill's own log |

## 2. Conflicts found and how they were resolved

| Conflict | Resolution in this skill |
|---|---|
| Increment size: fixed kg (Fitness novice rule) vs % (Fitness main rule) vs "small jump" (Copilot) | Relative rule only: max(min equipment increment, 2.5% upper / 5% lower), rounded to available plates. Matches the task requirement and Fitness's own main rule |
| RIR target: 1–3, RIR 0 nearly banned (Fitness) vs 0–3 routine (Copilot) | Working sets RIR 1–3; RIR 0 only as last-set isolation exception |
| Deload form: sets halved, load kept (Fitness) vs volume/intensity −40–60% (Copilot) | Default sets halved; load-cut form when joints/limitation are involved. User's own plan cadence overrides both |
| Plateau definition: 3 sessions (Fitness) vs 2–3 (Copilot) | 3 sessions (stricter, fewer false alarms) |
| HR zones: Karvonen %HRR (Fitness, CTC) vs %HRmax (Copilot) | Karvonen only; mixing banned explicitly in `cardio.md` |
| Readiness: hard cut-offs (Fitness) vs vendor readiness score (Copilot) vs multi-signal LLM judgement (CTC) vs deterministic state machine (Tri) | Tri's state machine, computed in `analyze.py`; vendor scores corroborate only |
| Nutrition scope: excluded (Fitness) vs full prescription incl. labs (Copilot) | Middle: user's existing plan parameters rule; generic protein/deficit ranges only as labelled fallbacks; no lab interpretation |
| Source of truth: JSONL files (CTC) vs platform DBs (Copilot) | Fitness-space DB is the single source of truth (Muse decision); JSONL shape kept as the log *format* inside it |

## 3. Rule provenance

**Evidence-informed (guideline or meta-analysis level):**

- Protein 1.6–2.2 g/kg/day for muscle gain/retention (Morton et al.
  meta-analysis); higher end in deficits.
- Volume dose-response rising toward ~10+ hard sets/muscle/week with
  diminishing returns (Schoenfeld et al.) — the 10–20 corridor is a
  practical band around this, not a measured optimum.
- Epley e1RM formula — a validated estimator within moderate rep
  ranges; the 3–8 rep restriction is this skill's conservative bound.
- Tanaka HRmax `208 − 0.7×age` over `220 − age` when no measured max.
- 150 min moderate / 75 min vigorous weekly activity floor (WHO/AHA).
- Adult sleep need 7–9 h (CDC/AASM consensus).
- Loss rate ~0.5–1% body weight/week for retaining lean mass.

**Engineering heuristics (labelled as such wherever used):**

- All readiness watch/alert cut-offs (ln-HRV −0.5/−0.75 SD, RHR
  +3/+5 bpm, sleep <6.5 h / −1 h) — assembled from Tri/CTC/Fitness
  practice; plausible, configurable, **not validated thresholds**.
- HRV-guided training itself: RCT evidence is mostly in runners and
  meta-analyses disagree — hence multi-signal voting and the rule that
  HRV never decides alone.
- ACWR: methodological criticism exists (mathematical coupling,
  post-hoc banding — Impellizzeri et al. 2020). Not used as a decision
  driver in this skill.
- Pain traffic-light numbers (3/10, 24 h), deload triggers, layoff
  rebuild pacing, session-RPE as a trend number.
- Body Battery / stress / sleep-score bands are **vendor definitions**
  (Garmin/Firstbeat, unpublished algorithms), usable as corroboration,
  never as physiology.
- Population norm tables (HRV or RHR by age, VO2max bands) are
  population statistics, used at cold start only if at all.

**Garmin data-quality traps carried over from CTC (verified patterns):**

- Watch-logged strength data is unreliable: auto-guessed exercise
  labels, phantom/lost sets, fabricated weights on bodyweight moves.
  Human-confirmed logging wins.
- Raw Garmin set weight is in grams; filter to active sets.
- Sleep staging is not comparable across different devices.
- A subjective "I slept terribly" outranks `restlessMomentsCount`.

## 3b. Fitness Copilot adaptation log (v0.2)

Reference repo: `krishnabhat/fitness-copilot`, commit
`7af394ebb40796759c0fcd4b06124946ddfbdae4` (cloned locally to
`~/workspace/references/fitness-copilot/`, read-only study copy).

Per the v0.2 review, direct code transplantation was reduced further:
**no Copilot source file has been copied into this skill.** What was
taken is design-level, independently re-implemented in original code:

| Copilot original | Design taken | Where it landed here | Changes |
|---|---|---|---|
| `scripts/activity_log.py`, `scripts/autoplan_gate.py` | Append-only log, source-tagged de-duplication, timestamp watermark instead of mutable counts | `analyze.py` duplicate counting; `data-contract.md` dedupe rules; `scripts/advice_log.py` (original code) | JSONL is an exchange/log format only; the space DB remains the single source of truth |
| `scripts/progress_report.py` | Current-vs-prior window comparison | `analyze.py` non-overlapping recent/baseline windows | Windows made strictly non-overlapping (Copilot compares workout windows, not wellness baselines) |
| `scripts/build_workout.py` | Complete-prescription structure | SKILL.md prescription completeness rule | No HTML rendering, no video links |
| `scripts/injuries.py` | Daily pain-score tracking idea | `data-contract.md` subjective fields; `safety.md` tracking | **Auto-release on low scores explicitly rejected**; no standalone injury system built |
| `scripts/mesocycle.py` | — | **Not adopted in v0.2** | Phase is derived from the user's plan parameters in `analyze.py`; no second periodisation state file |

If a future revision adapts actual Copilot code, that file must carry
the original copyright and licence notice, be logged here with the
commit, original path and a diff summary, and the skill must remain
private and unredistributed, per the licence's personal-use clause.

## 4. What was deliberately not built

- No TSS/PMC/ACWR engine, no race periodisation, no swim/bike-power
  analytics — wrong sport, wrong user.
- No readiness-score clone of Garmin/Oura — the state machine reports
  its inputs instead of hiding them in a number.
- No nutrition prescription engine, no supplement stack beyond two
  evidenced basics, no lab interpretation.
- No new data platform: the skill reads through the adapter in
  `INTEGRATION.md` and writes back to the existing fitness space only.
