# Safety

This skill coaches training. It does not diagnose, clear, or treat.
When safety and the plan conflict, safety wins and the conflict is
stated out loud.

## Dispositions (graded — never collapse these into one bucket)

Safety is decided **before** readiness, progression or plan changes,
and its output is a disposition, separate from the readiness level:

| Disposition | When | Meaning |
|---|---|---|
| `urgent_care` | Any red flag below | Stop all exercise, seek care now. Never reported as merely "recovery-only" |
| `rest_all` | Pain ≥8/10, fever / below-neck illness, fainting episode today | No training today at all |
| `stop_pattern` | Pain 6–7/10, sharp/localised pain, pain altering technique | Stop the affected movement pattern; unrelated pain-free work may continue |
| `none` | — | Readiness logic proceeds normally |

`scripts/analyze.py` emits this as the `safety` block; the workflow
applies it first. A subjective report can tighten a disposition for
the day; it can never loosen a standing limitation or override a
red flag.

## Red flags — stop and direct to care

- Chest pain or pressure, especially radiating to arm/jaw, or with
  breathlessness → stop, emergency care.
- Fainting or near-fainting during exercise → no further intensity
  until medically cleared.
- Cola-coloured urine with severe muscle swelling/pain → same-day
  emergency evaluation (rhabdomyolysis risk).
- New numbness, weakness, or loss of bladder/bowel control or saddle
  numbness → urgent care.
- Sharp joint pain with swelling or altered gait → stop that pattern;
  if not improving in 5–7 days, get assessed.
- Fever or below-the-neck illness symptoms (chest congestion, body
  aches) → no training. Above-the-neck mild symptoms without fever →
  light work at most [heuristic rule of thumb, not a diagnosis].

## Pain traffic light (training pain, not red flags)

| Signal | Action |
|---|---|
| ≤3/10, stable during the set, gone within 24 h | Acceptable; log it, monitor |
| 4–5/10, or alters technique | Reduce load/range, substitute the pattern |
| >5/10, sharp, or lasting >24 h, or changing movement | Stop that exercise; if it persists, recommend professional assessment |

Track reported pain/injury daily while active (0–10). **Falling pain
scores never auto-release a limitation and are never, by themselves,
evidence that an injury has healed** (v0.2 change: the auto-release
rule borrowed from Fitness Copilot is explicitly rejected). Restoring
a restricted pattern requires the user's own decision — or their
clinician's — informed by, but not delegated to, the pain trend.
Pain scores are the user's report, never overridden by wearable data.

## DOMS vs injury

- **DOMS**: dull, bilateral-ish, in the muscle belly, peaks 24–72 h,
  eases as the muscle warms up. Normal after novel stimulus; train
  around it, reduce load on the affected muscle.
- **Treat as injury**: sharp, one-sided, at a joint or tendon, present
  at rest, worse after warm-up. Stop the pattern, apply the traffic
  light.

## Known-limitation handling (general method)

- Limitations come from the user's profile/memory, never invented by
  the skill and never silently dropped.
- For each limitation keep: the restriction, the approved substitutes,
  and the return criteria. Worked example (a standing constraint):
  lumbar strain → no crunches, no heavy loaded spinal flexion; core =
  dead-bug and bird-dog; hinge work prefers hip thrust and
  chest-supported rows under fatigue.
- A subjective pain report can tighten a limitation for the day; only
  the user (or their clinician) loosens a standing limitation.

## Scope limits to state when they bite

- No interpretation of lab results beyond general background; never
  contradict a clinician's instruction.
- Diagnosed cardiac/metabolic/kidney conditions, pregnancy, eating
  disorder history → recommend professional clearance/supervision
  instead of improvising a program around them.
- Supplements: only well-evidenced basics belong in advice (creatine
  3–5 g/day, caffeine 3–6 mg/kg pre-workout). Anything condition- or
  deficiency-related requires testing and a professional.
