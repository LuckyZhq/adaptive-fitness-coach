#!/usr/bin/env python3
"""Deterministic strength progression analysis for adaptive-fitness-coach.

v0.2 (2026-12-07, per external review). Stdlib only.

Changes from v0.1:
- Load increments are rounded to the NEAREST available step, not up.
  If the smallest equipment step is itself too large relative to the
  current load (> step_too_large_ratio of load, default 7.5%), the
  script does NOT force a load increase: it recommends holding the load
  and adding reps beyond the range or flagging manual review.
- Performance state is four-way: progressing / maintaining /
  plateau_watch / declining. Three sessions without progress trigger
  OBSERVATION only — never an automatic deload or exercise swap.
  In a fat-loss phase ("phase": "cut" in input), maintaining load is
  reported as an acceptable outcome, not a stall.
- Deload parameters are read from the plan input
  (plan.deload = {"sets_factor": 0.5, "load_factor": null}) and only
  ever surfaced as a consideration for declining performance; the
  script never invents deload numbers when the plan does not give them.
- Set accounting separates working sets, known hard sets (RIR <= 3
  recorded) and RIR-unknown sets. RIR is never fabricated.
- Secondary (assistance) muscle groups receive 0.5 hard-set credit,
  reported separately from primary volume. The 10-20 hard-set corridor
  is a hypertrophy reference range, not a mandatory target.
- Sessions flagged "superseded": true (replaced by a correction) or
  "maintenance": true are excluded from progression counting; the
  exclusion count is reported.
- Target RIR and rep ranges come from the input spec, which the
  adapter fills from the user's plan (single source of personal
  parameters). This script ships no personal defaults beyond the
  generic rep range fallback.

Input / output contract: references/data-contract.md.
"""

import json
import math
import sys

SKILL_VERSION = "0.2.0"
PCT = {"lower": 0.05, "upper": 0.025, "isolation": 0.025}


def working_sets(session):
    return [s for s in session.get("sets", []) if not s.get("warmup")]


def set_rir(s):
    if s.get("rir") is not None:
        return s["rir"]
    if s.get("rpe") is not None:
        return 10 - s["rpe"]
    return None


def top_set(session):
    ws = working_sets(session)
    weighted = [s for s in ws if s.get("weight_kg") is not None]
    if weighted:
        return max(weighted, key=lambda s: (s["weight_kg"], s["reps"]))
    return max(ws, key=lambda s: s["reps"]) if ws else None


def e1rm(top, compound):
    if top is None or top.get("weight_kg") is None:
        return None, "no_weighted_top_set"
    if not compound:
        return None, "not_compound"
    if not (3 <= top["reps"] <= 8):
        return None, "reps_outside_3_8"
    return round(top["weight_kg"] * (1 + top["reps"] / 30), 1), "ok"


def progress_key(session, compound):
    top = top_set(session)
    if top is None:
        return None
    e, _ = e1rm(top, compound)
    return (top.get("weight_kg") or 0, top["reps"], e or 0)


def analyse(name, spec, plan):
    all_sessions = spec.get("sessions", [])
    excluded = sum(1 for s in all_sessions
                   if s.get("maintenance") or s.get("superseded"))
    sessions = sorted([s for s in all_sessions
                       if not s.get("maintenance") and not s.get("superseded")],
                      key=lambda s: s["date"])
    compound = bool(spec.get("compound"))
    kind = spec.get("kind", "upper")
    rep_lo, rep_hi = spec.get("rep_range", [8, 12])
    min_inc = float(spec.get("min_increment_kg", 2.5 if kind != "isolation" else 1.0))
    step_ratio_limit = float(spec.get("step_too_large_ratio", 0.075))
    phase = plan.get("phase") if plan else None

    n_working = n_hard = n_unknown = 0
    for s in sessions:
        for st in working_sets(s):
            n_working += 1
            r = set_rir(st)
            if r is None:
                n_unknown += 1
            elif r <= 3:
                n_hard += 1
    # v0.2.1: maintenance sessions stay OUT of progression judgement but
    # DO count toward actual volume / recent load / adherence statistics.
    maint = [s for s in all_sessions if s.get("maintenance") and not s.get("superseded")]
    maint_working = sum(len(working_sets(s)) for s in maint)
    maint_hard = sum(1 for s in maint for st in working_sets(s)
                     if (set_rir(st) is not None and set_rir(st) <= 3))
    out = {"exercise": name, "sessions_counted": len(sessions),
           "sessions_excluded_maintenance_or_superseded": excluded,
           "working_sets": n_working, "hard_sets_known": n_hard,
           "sets_rir_unknown": n_unknown,
           "maintenance_sessions": len(maint),
           "volume_including_maintenance": {
               "working_sets": n_working + maint_working,
               "hard_sets_known": n_hard + maint_hard,
               "note": "for actual volume / load / adherence statistics only; progression judgement uses the non-maintenance sessions above"},
           "muscle_group": spec.get("muscle_group"),
           "secondary_muscle_groups": spec.get("secondary_muscle_groups") or []}
    if not sessions:
        out["state"] = "insufficient_data"
        out["recommendation"] = {"action": "insufficient_data"}
        return out

    last = sessions[-1]
    top = top_set(last)
    e, e_reason = e1rm(top, compound)
    out["last_top_set"] = top
    out["e1rm"] = e
    out["e1rm_note"] = e_reason

    keys = [progress_key(s, compound) for s in sessions]
    if len(keys) >= 2 and keys[-1] > keys[-2]:
        state = "progressing"
    elif len(keys) >= 3 and keys[-1] < keys[-2] < keys[-3]:
        state = "declining"
    elif len(keys) >= 3 and keys[-1] <= keys[-2] <= keys[-3]:
        state = "plateau_watch"
    elif len(keys) >= 2:
        state = "maintaining"
    else:
        state = "insufficient_data"
    out["state"] = state
    if state == "plateau_watch" and phase == "cut":
        out["state_note"] = "maintaining load in a calorie deficit is an acceptable outcome; observation only"

    ws = working_sets(last)
    all_at_top = bool(ws) and all(s["reps"] >= rep_hi for s in ws)
    rirs = [set_rir(s) for s in ws]
    rir_known = all(r is not None for r in rirs)
    # Data-sufficiency grade of the last session (review requirement):
    # partial records may feed statistics, but load progression requires
    # a COMPLETE last session — every working set with weight, reps, RIR.
    # Being "partial" never by itself qualifies a load increase.
    if ws and all(s.get("weight_kg") is not None and s.get("reps") is not None
                  and set_rir(s) is not None for s in ws):
        last_grade = "complete"
    elif ws and any(s.get("weight_kg") is not None and s.get("reps") is not None
                    for s in ws):
        last_grade = "partial"
    else:
        last_grade = "minimal"
    out["last_session_data_grade"] = last_grade
    out["parameter_sources"] = {
        "rep_range": "plan" if "rep_range" in spec else "generic_default",
        "min_increment_kg": "plan" if "min_increment_kg" in spec else "generic_default",
        "step_too_large_ratio": "plan" if "step_too_large_ratio" in spec else "generic_default",
        "target_rir": "plan" if (plan or {}).get("target_rir") is not None else "not_in_plan",
        "deload": "plan" if (plan or {}).get("deload") else "not_in_plan"}

    if state == "declining":
        deload = (plan or {}).get("deload")
        rec = {"action": "consider_deload",
               "reason": "top-set performance declined in two consecutive counted sessions"}
        if deload:
            rec["deload_from_plan"] = deload
        else:
            rec["note"] = "no deload parameters in plan input; do not invent them, review manually"
    elif state == "plateau_watch":
        rec = {"action": "plateau_watch",
               "reason": "3 sessions without progress; observation only, no automatic deload or swap; run diagnosis (log honesty, inputs) in the workflow"}
    elif all_at_top and top and top.get("weight_kg"):
        load = top["weight_kg"]
        if last_grade != "complete":
            rec = {"action": "hold", "reason": f"all sets at top of range but last session data grade is {last_grade}; load increase requires a complete session (weight, reps and RIR on every working set)"}
        elif not rir_known:
            rec = {"action": "hold", "reason": "all sets at top of range but RIR not recorded; RIR-gated load increase not allowed"}
        elif min(rirs) < 1:
            rec = {"action": "hold", "reason": "all sets at top of range but last sets at RIR 0; repeat until RIR >= 1"}
        elif min_inc / load > step_ratio_limit:
            rec = {"action": "hold_or_add_reps",
                   "reason": f"smallest equipment step {min_inc} kg is {min_inc / load:.1%} of current load, above the {step_ratio_limit:.1%} limit; do not force the jump — hold load, add reps beyond the range, or review manually",
                   "manual_review": True}
        else:
            target_pct = PCT.get(kind, 0.025)
            target = load * target_pct
            inc = max(min_inc, round(target / min_inc) * min_inc)
            actual_pct = inc / load
            # v0.2.1 (integration review): the cap is checked on the FINAL
            # rounded step, not the nominal target. If rounding pushed the
            # real jump too far past the target, do not force it.
            if actual_pct > max(target_pct * 2, target_pct + 0.03):
                rec = {"action": "hold_or_add_reps",
                       "reason": f"nearest available step gives +{actual_pct:.1%}, too far above the {target_pct:.1%} target for this exercise; hold load or add reps, manual review",
                       "manual_review": True,
                       "rejected_step_kg": round(inc, 2),
                       "rejected_actual_pct": round(actual_pct * 100, 1)}
            else:
                rec = {"action": "add_load", "current_load_kg": load,
                       "increment_kg": round(inc, 2),
                       "next_load_kg": round(load + inc, 2),
                       "actual_increment_pct": round(actual_pct * 100, 1),
                       "target_increment_pct": round(target_pct * 100, 1),
                       "reason": "all working sets at top of rep range with RIR >= 1; increment is the available step nearest the relative target, verified against the cap after rounding"}
    elif top:
        rec = {"action": "add_reps" if state == "progressing" or len(sessions) >= 1 else "hold",
               "reason": "inside rep range; add reps toward the top before adding load"}
    else:
        rec = {"action": "insufficient_data"}
    out["recommendation"] = rec
    return out


def main():
    raw = open(sys.argv[1], encoding="utf-8").read() if len(sys.argv) > 1 else sys.stdin.read()
    data = json.loads(raw)
    plan = data.get("plan") or {}
    results = [analyse(name, spec, plan)
               for name, spec in (data.get("exercises") or {}).items()]
    primary, secondary = {}, {}
    for r in results:
        if r.get("muscle_group"):
            primary[r["muscle_group"]] = primary.get(r["muscle_group"], 0) + r["hard_sets_known"]
        for g in r.get("secondary_muscle_groups") or []:
            secondary[g] = secondary.get(g, 0) + r["hard_sets_known"] * 0.5
    print(json.dumps({
        "skill_version": SKILL_VERSION,
        "exercises": results,
        "hard_sets_primary_by_muscle_group": primary,
        "hard_sets_secondary_credit_by_muscle_group": secondary,
        "volume_reference": {
            "hard_sets_per_muscle_per_week": [10, 20],
            "status": "hypertrophy reference range only; not a mandatory target and not applicable to every goal or phase"},
        "note": "Hard-set totals cover only the sessions supplied and only sets with recorded RIR <= 3; RIR-unknown sets are reported separately."},
        ensure_ascii=False, indent=2))
    return 0


if __name__ == "__main__":
    sys.exit(main())
