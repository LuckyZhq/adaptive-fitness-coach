# Body composition and fat loss

## Judging progress

- **Primary signal: 7-day average weight**, compared week to week.
  Single-day weight is water, glycogen and gut content — it decides
  nothing and should be said so plainly when the user reacts to one.
- Target loss rate: ~0.5% of body weight per week (up to 1% for larger
  deficits in bigger bodies) [guideline-range]. Faster is not better:
  it costs muscle and adherence.
- **Plateau definition**: 7-day average flat (slope within ±0.1 kg/week
  by regression, computed by `analyze.py`) for **≥2–3 weeks** with
  adherence confirmed. Anything shorter is a fluctuation until proven
  otherwise.
- Secondary signals: waist at the navel, same conditions, weekly at
  most; strength holding or rising (muscle retention proxy); photos
  only at pre-set checkpoints (same distance, clothing, light) —
  never as a daily judgement tool.

## Levers, in order, when a true plateau is confirmed

1. Verify adherence honestly first (weekend drift, liquid calories,
   untracked snacks). Most "plateaus" end here.
2. Add low-intensity activity (steps / incline walking) — cheapest
   recovery cost.
3. Trim intake by ~100–200 kcal/day.
Change one lever, wait two weeks, re-judge. Never change intake and
training in the same week and then guess which worked.

## Numbers (only when the user's plan doesn't already set them)

The user's existing plan parameters always win (e.g. the calorie
target and protein target in g/day stated in the plan parameter
file; do not re-derive or contradict them here).

Generic fallbacks, labelled as estimates:

- Protein: 1.6–2.2 g/kg/day; toward the top of the range (up to
  ~2.4 g/kg in aggressive deficits for lean lifters) [evidence-informed].
- Deficit: ~15–25% below estimated maintenance, or ~300–500 kcal/day.
- Maintenance/TDEE from formulas (Mifflin-St Jeor × activity factor) is
  an estimate with ±10%+ error; calibrate against the actual 2-week
  weight trend instead of defending the formula.
- **Garmin calorie numbers are device estimates.** Total/active/BMR
  calories must never be added together, and "calories out" from the
  watch never sets the eating target.

## Muscle retention in a deficit

- Keep heavy compound work; a deficit is not a reason to switch to
  light high-rep work. Holding load in a deficit = success.
- Keep protein at target, keep volume inside the corridor
  (`strength.md`); if recovery degrades, trim volume before load.
- Sleep is a fat-loss variable: short sleep shifts loss toward lean
  mass and raises hunger. Name it when the data shows it.

## What not to do

- No crash adjustments from one weigh-in.
- No new diet framework (fasting windows, macro splits) layered onto
  the existing plan without the user asking.
- No body-fat percentage claims from consumer devices; report weight
  and waist trends instead.
