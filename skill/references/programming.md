# Programming: splits, periodisation, substitutions

## Split by realistic training days

Use actual attendance, not aspirational attendance.

| Days/week | Split |
|---|---|
| 2–3 | Full body |
| 4 | Upper / lower ×2 |
| 5–6 | Push / pull / legs (or upper/lower + one) |

Every week should cover the six patterns at least once: squat, hinge,
horizontal push, horizontal pull, vertical push, vertical pull.

Session order: explosive/technical → main compound → secondary compound
→ isolation → conditioning last.

Prescription completeness (no exceptions): every exercise carries
exercise + sets×reps + load or RIR + rest. Rest defaults: main compounds
3–5 min (strength) or 2–3 min (hypertrophy), isolation 1–2 min.

## Periodisation (lightweight)

- Blocks of 4–8 weeks of progressive work, then a deload week. The
  user's current plan fixes its own cadence (e.g. deload in week 6);
  the plan wins over generic cadence.
- Mesocycle logic is simple accumulation: volume or load rises modestly
  week to week inside the block; the deload resets fatigue, then the
  next block starts slightly above the previous block's start.
- Do not run a separate periodisation engine. The living plan document
  plus progression rules in `strength.md` are the system.

## Deload

Deload **parameters come from the user's plan** (sets factor and/or
load factor, and which week is the deload week — the phase is derived
from plan parameters by `analyze.py`, there is no separate cycle
state). This file ships no default deload numbers: when the plan
gives none and a deload is being considered, surface it for manual
review instead of inventing parameters. (The reference projects
disagreed — sets halved with load kept vs volume/intensity cut
40–60% — which is exactly why the choice belongs to the plan, not to
this skill.)

Triggers (any one; all are heuristics — `sources.md`):

- Scheduled deload week in the plan.
- Two consecutive declining sessions on the same main lift.
- Readiness `alert` on ≥2 independent systems for ≥3 mornings
  (computed by `analyze.py`).
- Persistent soreness, sleep degradation and motivation drop together
  for a week.

## Layoff / comeback

- < 1 week missed: resume as planned, no make-up sessions.
- 1–2 weeks: resume at previous loads, no progression that week.
- ≥ 2 weeks: restart below the last loads and rebuild over 1–2 weeks.
  A per-week percentage discount (e.g. −10%/week, floor 50%) exists in
  the Fitness skill as an unreferenced heuristic; this skill does not
  adopt it as a formula — rebuild by RIR instead: pick loads that land
  at RIR 3–4 and let double progression take over.

## Substitutions

Substitute by movement pattern and limitation, not by muscle name alone.

| Pattern | Full gym | Limited equipment | Lumbar-strain-safe note |
|---|---|---|---|
| Squat | Back/front squat, leg press | Goblet squat, split squat | Leg press with neutral spine preferred under fatigue |
| Hinge | RDL, deadlift | DB RDL, hip thrust | **No heavy loaded flexion under the user's lumbar limitation**; hip thrust / glute bridge first |
| H. push | Barbell/dumbbell bench | Push-up progression, floor press | — |
| H. pull | Barbell/cable row | DB row, band row | Chest-supported row unloads the lumbar spine |
| V. push | Overhead press | DB press, pike push-up | Seated/supported if standing load irritates the back |
| V. pull | Lat pulldown, pull-up | Band pulldown | — |
| Core | — | — | **Dead-bug and bird-dog only** under the user's limitation; no crunches |

## Time- or equipment-constrained sessions

Cut in order: (1) last isolation exercises, (2) conditioning,
(3) secondary compound sets. Keep: warm-up, main lift at full quality.
A 25-minute fallback session = warm-up + main lift + one antagonist
movement. State explicitly what was cut and that it is not made up later.
