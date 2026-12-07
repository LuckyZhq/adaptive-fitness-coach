# adaptive-fitness-coach

A lightweight, single-user adaptive fitness coaching skill for Muse:
daily readiness from Garmin wellness data, set-level strength
progression, cardio and fat-loss review — with deterministic scripts
doing the arithmetic and the agent doing the coaching.

## Layout

```
SKILL.md            workflow, data order, safety gates, output shape
references/         professional knowledge, loaded on demand
  strength.md       double progression, RIR, e1RM limits, volume, plateau
  programming.md    splits, periodisation, deload, substitutions
  cardio.md         zones (Karvonen), dose, session analysis
  recovery.md       personal baselines, readiness levels, missing data
  body-composition.md  weight trend, plateau, protein, deficit levers
  safety.md         red flags, pain traffic light, DOMS vs injury
  sources.md        research comparison of 6 reference projects,
                    conflict resolutions, evidence vs heuristic register
scripts/
  analyze.py        readiness state machine + weight trend (stdlib only)
  progression.py    per-exercise progression decisions (stdlib only)
tests/fixtures/     7 synthetic scenarios (see tests/TEST_RESULTS.md)
INTEGRATION.md      Muse wiring: adapter contract, gaps, deployment steps
```

## Quick test

```
python3 scripts/analyze.py tests/fixtures/02_recovery_low.json
python3 scripts/progression.py tests/fixtures/04_progression.json
```

## Design rules worth knowing

- Three semi-independent signals vote on readiness (ln-HRV, resting HR,
  sleep). Body Battery, stress and sleep score only corroborate — they
  are the same HRV signal wearing different hats.
- Load increments are relative (max of equipment step and 2.5% upper /
  5% lower), never a fixed kg for everyone.
- e1RM is computed only for compound sets of 3–8 reps; otherwise the
  script returns null with a reason instead of a made-up number.
- Missing data is reported as missing, by name, in every output.
- Thresholds are labelled heuristics unless `sources.md` ties them to
  a guideline or meta-analysis.

## Status

Developed and tested standalone on 2026-12-07. **Not deployed**: the
production fitness space, its database and scheduled jobs are
untouched. See `INTEGRATION.md` §4 for the gated deployment steps.

Licence note: this skill is an original work. Reference projects were
studied under their own licences (MIT for Claude Training Companion,
Triathlon Coach Skill, Garmin Health Analysis and gccli — concepts and
field facts reused with attribution in `sources.md`; Fitness is
unlicensed and Fitness Copilot is proprietary — only public scientific
concepts and workflow ideas were absorbed, no text or code).
