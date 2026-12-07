# Strength: progression, volume, e1RM

## Double progression (primary scheme)

Work inside a rep range (e.g. 8–12). Add reps across sessions while RIR
stays in target. When **every working set** reaches the top of the range
with RIR ≥ 1 on the last set, increase load next session and return to
the bottom of the range.

**Increment size — relative, never a universal kg step:**

```
target increment = load × pct
pct ≈ 2.5% upper-body, ≈ 5% lower-body   [heuristic, see sources.md]
chosen step = the available equipment step NEAREST the target
```

v0.2: rounding is to the **nearest** step, never systematically up
(v0.1 rounded up and overshot small loads). And a step can itself be
too big: if the smallest available step exceeds ~7.5% of the current
load, the script does **not** force the jump — it recommends holding
the load, adding reps beyond the range, or manual review. Example:
a 12 kg dumbbell whose next step is 2.5 kg (+21%) is a hold, not a
progression. Pass `min_increment_kg` per exercise from the plan /
equipment profile.

Beginners in their first months may progress faster session-to-session;
the same relative rule still applies — do not switch to fixed
"+2.5 kg upper / +5 kg lower every session" prescriptions.

## RIR / RPE

- `RIR = 10 − RPE` when only RPE is given.
- Default working-set target: RIR 1–3 for hypertrophy work; main strength
  lifts keep 2–3 RIR on top sets (no grinding).
- RIR 0 is exceptional: last set of an isolation exercise at most, never
  on spinal-loaded compounds, never under a known limitation.
- If actual RIR is 2+ lower than prescribed at the same load and reps,
  treat the load as too heavy for progression purposes even if reps were
  completed.

## e1RM

Epley: `e1RM = weight × (1 + reps/30)`.

- Valid only for compound exercises, sets of **3–8 reps**. Above 8 reps
  the estimate drifts; below 3 it is a near-max single, not an estimate.
- Never compute e1RM for isolation, machine fly/curl-type, or
  bodyweight exercises.
- Use e1RM only for trend comparison of the same exercise, never as a
  tested max and never to prescribe a true 1RM attempt.

## Volume corridor

- Hard set = a working set ending within ~3 RIR of failure. Sets are
  accounted in three classes: working sets, **known** hard sets
  (RIR recorded ≤3), and RIR-unknown sets — the script reports all
  three and never guesses the unknown ones into the hard count.
- Reference range: **10–20 hard sets per muscle group per week** is a
  *hypertrophy reference* [evidence-informed, wide variance —
  sources.md]. v0.2: it is **not a mandatory target** — it does not
  apply unchanged to strength phases, deficits, or beginners, and
  falling below it is information, not failure.
- Compound lifts also load assistance muscles: secondary groups get
  0.5 hard-set credit, reported separately from primary volume.
- Count volume from the set-level log, not from session checkmarks.

## Performance states and plateau diagnosis

The script classifies each exercise into exactly one state:
`progressing` / `maintaining` / `plateau_watch` / `declining`.

- `plateau_watch` = 3 consecutive sessions, no progress in top-set
  load, reps, or valid e1RM. It triggers **observation and diagnosis
  only — never an automatic deload or exercise swap** (v0.2 change).
- In a calorie deficit (`phase: cut`), `maintaining` — and even a
  plateau — is an acceptable outcome: holding load while losing
  weight is the goal, not a failure to fix.
- `declining` = top-set performance down in two consecutive counted
  sessions. Only here is a deload *considered*, and its parameters
  (sets factor, load factor) are read from the plan input; the script
  invents none when the plan gives none.

Diagnosis order (workflow, one change at a time):

1. **Log honesty**: were rest periods as prescribed (short rest fakes a
   plateau)? Was RIR recorded, or guessed afterwards?
2. **Inputs**: sleep 7-day mean < 7 h? In a calorie deficit (expected:
   progression slows; holding load in a deficit is success, not stall)?
   Protein on target?
3. **Fatigue**: only if the state is `declining` (not mere plateau)
   — consider a deload using the plan's own parameters, then restart
   double progression below the stalled load.
4. **One variable only**: smaller increment (micro-plates), different
   rep range, or an exercise variation — pick one, run it 3 sessions.
   A plateau alone justifies at most this step, proposed to the user,
   never applied silently.

## Session quality checks

- Top set = heaviest working set (warm-ups excluded). Same-day duplicate
  entries for one exercise: use the heavier top set.
- A session flagged `maintenance` (travel, deliberate light work) is
  excluded from progression and plateau counting.
- Two consecutive sessions of declining top-set performance at equal or
  lower RIR headroom → fatigue flag; suggest deload before adding
  anything.
