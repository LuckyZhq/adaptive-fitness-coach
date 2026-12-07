#!/usr/bin/env python3
"""Deterministic wellness / body-composition analysis for adaptive-fitness-coach.

v0.2 (2026-12-07, per external review). Stdlib only.

Key design points:
- NON-OVERLAPPING windows: recent = last 7 days ending at as_of;
  baseline = the 28 days BEFORE the recent window. A degraded week no
  longer dilutes its own baseline.
- ACUTE state is reported separately from the trend state: last night's
  sleep / HRV / resting HR are compared with the baseline on their own,
  so one terrible night is not averaged away, and one bad night alone
  does not rewrite the trend either.
- DATA SUFFICIENCY is reported separately from body state
  (sufficient / cold_start / insufficient, plus freshness in days).
  Insufficient data is never reported as "recovered".
- SAFETY is a separate output block with graded dispositions
  (none / stop_pattern / rest_all / urgent_care). It is NOT folded into
  the readiness level; SKILL.md applies safety first.
- Duplicate dates are de-duplicated (last record wins) and counted.
- Optional training-history block: recent strength/cardio sessions are
  summarised (3d/7d counts, per-muscle-group last-trained) so advice is
  never based on wearables alone.
- Optional plan phase is DERIVED from plan parameters (start date,
  total weeks, deload weeks) — no separate periodisation state file.
- Garmin vendor HRV baseline, when supplied on a record
  (hrv_baseline_low / hrv_baseline_high / hrv_status), is corroboration.

Input / output contract: references/data-contract.md.
All thresholds are engineering heuristics pending personal calibration,
not validated medical or sports-science cut-offs.
"""

import json
import math
import sys
from datetime import date, timedelta
from statistics import mean, pstdev

SKILL_VERSION = "0.2.2"


def d(s):
    return date.fromisoformat(s)


def dedupe(records):
    by_date, dup = {}, 0
    for r in records:
        if r["date"] in by_date:
            dup += 1
        by_date[r["date"]] = r  # last wins; corrections arrive as replacements
    return [by_date[k] for k in sorted(by_date)], dup


def in_window(records, start, end):
    return [r for r in records if start <= d(r["date"]) <= end]


def vals(records, field):
    return [r[field] for r in records if r.get(field) is not None]


def sufficiency(n_base, n_recent, cfg):
    if n_base >= cfg["min_baseline_days"] and n_recent >= cfg["min_recent_days"]:
        return "sufficient"
    if n_base >= cfg["cold_start_days"] and n_recent >= 3:
        return "cold_start"
    return "insufficient"


def trend_signal(name, recent, base, cfg):
    """recent: list of values (7d). base: list of values (prior 28d)."""
    suf = sufficiency(len(base), len(recent), cfg)
    out = {"data": suf, "baseline_days": len(base), "recent_days": len(recent)}
    if suf == "insufficient" or len(recent) < 3:
        out["level"] = "unknown"
        return out
    if name == "hrv":
        lb = [math.log(v) for v in base if v > 0]
        lr = [math.log(v) for v in recent if v > 0]
        if len(lb) < cfg["cold_start_days"] or not lr:
            out["level"] = "unknown"
            return out
        mu = mean(lb)
        sd = pstdev(lb) if len(lb) > 1 else 0.0
        r = mean(lr)
        out.update(recent_7d_geometric_mean_ms=round(math.exp(r), 1),
                   baseline_ln_mean=round(mu, 3), baseline_ln_sd=round(sd, 3))
        level = "ok" if sd == 0 else ("alert" if r < mu - 0.75 * sd
                                      else "watch" if r < mu - 0.5 * sd else "ok")
    elif name == "resting_hr":
        r, b = mean(recent), mean(base)
        out.update(recent_7d_mean=round(r, 1), baseline_mean=round(b, 1),
                   delta_bpm=round(r - b, 1))
        level = "alert" if r - b >= 5 else "watch" if r - b >= 3 else "ok"
    elif name == "sleep":
        r, b = mean(recent), mean(base)
        out.update(recent_7d_mean_h=round(r, 2), baseline_mean_h=round(b, 2))
        low_abs, low_rel = r < 6.5, r < b - 1.0
        level = "alert" if (low_abs and low_rel) else "watch" if (low_abs or low_rel) else "ok"
    else:
        level = "ok"
    out["level"] = level if suf == "sufficient" else "unknown"
    if suf == "cold_start":
        out["level_if_sufficient_were"] = level
    return out


def acute_state(last, base_records, cfg):
    """Last night vs baseline, per signal. Heuristic single-night flags."""
    out = {}
    if last is None:
        return {"level": "unknown", "signals": out}
    flags = 0
    sh = last.get("sleep_hours")
    if sh is not None:
        lvl = "alert" if sh < 5 else "watch" if sh < 6 else "ok"
        out["sleep_last_night_h"] = sh
        out["sleep_level"] = lvl
        flags += (lvl == "alert") + 0.5 * (lvl == "watch")
    hv = last.get("hrv_ms")
    base_hv = [math.log(v) for v in vals(base_records, "hrv_ms") if v > 0]
    if hv and len(base_hv) >= cfg["cold_start_days"]:
        mu = mean(base_hv)
        sd = pstdev(base_hv) if len(base_hv) > 1 else 0.0
        if sd > 0:
            z = (math.log(hv) - mu) / sd
            lvl = "alert" if z < -1.5 else "watch" if z < -1.0 else "ok"
            out["hrv_last_night_ms"] = hv
            out["hrv_z_vs_baseline"] = round(z, 2)
            out["hrv_level"] = lvl
            flags += (lvl == "alert") + 0.5 * (lvl == "watch")
    rh = last.get("resting_hr")
    base_rh = vals(base_records, "resting_hr")
    if rh is not None and len(base_rh) >= cfg["cold_start_days"]:
        delta = rh - mean(base_rh)
        lvl = "alert" if delta >= 7 else "watch" if delta >= 5 else "ok"
        out["resting_hr_delta_bpm"] = round(delta, 1)
        out["resting_hr_level"] = lvl
        flags += (lvl == "alert") + 0.5 * (lvl == "watch")
    out_level = "alert" if flags >= 1.5 else "watch" if flags >= 0.5 else "ok"
    return {"level": out_level, "signals": out}


def weight_trend(records, cfg):
    pts = sorted((d(r["date"]), r["weight_kg"]) for r in records
                 if r.get("weight_kg") is not None)
    if len(pts) < 7 or (pts[-1][0] - pts[0][0]).days < 13:
        return {"status": "insufficient_data", "points": len(pts)}
    xs = [(p[0] - pts[0][0]).days for p in pts]
    ys = [p[1] for p in pts]
    mx, my = mean(xs), mean(ys)
    denom = sum((x - mx) ** 2 for x in xs)
    slope = (sum((x - mx) * (y - my) for x, y in zip(xs, ys)) / denom * 7) if denom else 0.0
    last7 = [w for dt, w in pts if (pts[-1][0] - dt).days < 7]
    prev7 = [w for dt, w in pts if 7 <= (pts[-1][0] - dt).days < 14]
    out = {"status": "ok", "points": len(pts),
           "slope_kg_per_week": round(slope, 3),
           "avg_last_7d": round(mean(last7), 2) if last7 else None,
           "avg_prev_7d": round(mean(prev7), 2) if prev7 else None}
    target = cfg.get("weight_target_rate_kg_per_week")
    if abs(slope) <= 0.1:
        out["interpretation"] = "plateau_range"
    elif target is not None and target < 0 and slope > target + 0.15:
        out["interpretation"] = "slower_than_target"
    elif target is not None and target < 0 and slope < target - 0.3:
        out["interpretation"] = "faster_than_target"
    else:
        out["interpretation"] = "on_trend"
    return out


def training_history(data, end):
    sessions = data.get("sessions") or []
    out = {"provided": bool(sessions)}
    if not sessions:
        return out
    def within(days_):
        return [s for s in sessions if 0 <= (end - d(s["date"])).days < days_]
    s3, s7 = within(3), within(7)
    out["strength_sessions_3d"] = sum(1 for s in s3 if s.get("type") == "strength")
    out["strength_sessions_7d"] = sum(1 for s in s7 if s.get("type") == "strength")
    out["cardio_sessions_7d"] = sum(1 for s in s7 if s.get("type") == "cardio")
    out["cardio_minutes_7d"] = sum(s.get("duration_min") or 0 for s in s7
                                   if s.get("type") == "cardio")
    last_by_group = {}
    for s in sorted(sessions, key=lambda x: x["date"]):
        for g in s.get("muscle_groups") or []:
            last_by_group[g] = s["date"]
    out["days_since_group_trained"] = {
        g: (end - d(dt)).days for g, dt in last_by_group.items()}
    planned = data.get("planned_sessions")
    if planned is not None:
        done = len([s for s in s7])
        out["planned_sessions_7d"] = planned
        out["completed_sessions_7d"] = done
    subj = {s["date"]: s for s in (data.get("subjective") or [])}
    today = subj.get(end.isoformat()) or {}
    if today.get("soreness_by_area"):
        out["local_soreness_today"] = today["soreness_by_area"]
        out["note_local_vs_global"] = (
            "Local soreness is reported per area and must not be read as "
            "whole-body recovery state, nor the reverse.")
    return out


def plan_phase(data, end):
    plan = (data.get("config") or {}).get("plan") or data.get("plan")
    if not plan or not plan.get("start_date"):
        return None
    start = d(plan["start_date"])
    week = (end - start).days // 7 + 1
    if week < 1:
        return {"week": 0, "phase": "not_started"}
    deload_weeks = plan.get("deload_weeks") or []
    return {"week": week,
            "total_weeks": plan.get("total_weeks"),
            "phase": "deload" if week in deload_weeks else "build",
            "source": "derived_from_plan_parameters_no_state_file"}


def main():
    raw = open(sys.argv[1], encoding="utf-8").read() if len(sys.argv) > 1 else sys.stdin.read()
    data = json.loads(raw)
    cfg = {"recent_window_days": 7, "baseline_window_days": 28,
           "min_baseline_days": 14, "min_recent_days": 4,
           "cold_start_days": 7, "stale_after_days": 2,
           "weight_target_rate_kg_per_week": None}
    cfg.update(data.get("config") or {})

    wellness, dup_count = dedupe(sorted(data.get("wellness") or [],
                                        key=lambda r: r["date"]))
    if not wellness:
        print(json.dumps({"skill_version": SKILL_VERSION,
                          "error": "no wellness records",
                          "data_sufficiency": "insufficient"},
                         ensure_ascii=False, indent=2))
        return 1
    end = d(data["as_of"]) if data.get("as_of") else d(wellness[-1]["date"])
    recent_start = end - timedelta(days=cfg["recent_window_days"] - 1)
    base_end = recent_start - timedelta(days=1)
    base_start = base_end - timedelta(days=cfg["baseline_window_days"] - 1)
    recent_win = in_window(wellness, recent_start, end)
    base_win = in_window(wellness, base_start, base_end)

    freshness_days = (end - d(wellness[-1]["date"])).days
    stale = freshness_days > cfg["stale_after_days"]

    signals, worst_suf = {}, "sufficient"
    rank = {"sufficient": 0, "cold_start": 1, "insufficient": 2}
    for name, field in (("hrv", "hrv_ms"), ("resting_hr", "resting_hr"),
                        ("sleep", "sleep_hours")):
        sig = trend_signal(name, vals(recent_win, field), vals(base_win, field), cfg)
        signals[name] = sig
        if rank[sig["data"]] > rank[worst_suf]:
            worst_suf = sig["data"]

    last = wellness[-1] if d(wellness[-1]["date"]) >= recent_start else None
    acute = acute_state(last, base_win, cfg)

    evaluable = {k: v for k, v in signals.items() if v.get("level") not in (None, "unknown")}
    alerts = [k for k, v in evaluable.items() if v["level"] == "alert"]
    watches = [k for k, v in evaluable.items() if v["level"] == "watch"]

    subj = {s["date"]: s for s in (data.get("subjective") or [])}
    today = subj.get(end.isoformat()) or {}
    fatigue = today.get("fatigue")
    pain = today.get("pain")

    # Safety: separate, graded, never folded into readiness.
    if today.get("red_flag"):
        safety = {"disposition": "urgent_care",
                  "reason": "red_flag_reported; stop all exercise and seek care"}
    elif pain is not None and pain >= 8:
        safety = {"disposition": "rest_all",
                  "reason": "pain >= 8/10; no training today"}
    elif pain is not None and pain >= 6:
        safety = {"disposition": "stop_pattern",
                  "reason": "pain 6-7/10; stop the affected pattern, other work only if pain-free"}
    else:
        safety = {"disposition": "none", "reason": ""}

    if stale or len(evaluable) < 2:
        readiness, reason = "insufficient-data", (
            "stale_data" if stale else "fewer_than_2_systems_evaluable")
    elif len(alerts) >= 2:
        readiness, reason = "recovery-only", "two_or_more_systems_alert"
    elif len(alerts) == 1 or len(watches) >= 2 or (fatigue is not None and fatigue >= 7):
        readiness, reason = "reduced", "one_alert_or_two_watch_or_high_fatigue"
    else:
        readiness, reason = "normal", "no_system_alert"

    # Acute state can downgrade the trend-based readiness by one level,
    # never upgrade it, and never overrides the safety block.
    acute_note = ""
    if acute["level"] == "alert" and readiness == "normal":
        readiness, acute_note = "reduced", "acute_alert_downgraded_one_level"
    elif acute["level"] == "alert" and readiness == "reduced":
        readiness, acute_note = "recovery-only", "acute_alert_downgraded_one_level"

    vendor = {}
    if last:
        for k in ("hrv_status", "hrv_baseline_low", "hrv_baseline_high"):
            if last.get(k) is not None:
                vendor[k] = last[k]
    # Partial days (still in progress) never enter full-day means.
    full_recent = [r for r in recent_win if not r.get("partial_day")]
    steps_r = vals(full_recent, "steps")
    steps_partial = [r["date"] for r in recent_win
                     if r.get("partial_day") and r.get("steps") is not None]
    bb = vals(recent_win, "body_battery_high")
    stress = vals(recent_win, "stress_avg")

    # Per-metric data-quality markers: valid-sample coverage, longest
    # consecutive gap and per-metric freshness (review requirement).
    metric_quality = {}
    for name, field in (("hrv", "hrv_ms"), ("resting_hr", "resting_hr"),
                        ("sleep", "sleep_hours"), ("steps", "steps")):
        def cov(win, start, days_n):
            present = sorted(r["date"] for r in win if r.get(field) is not None)
            longest = run = 0
            for i in range(days_n):
                day = (start + timedelta(days=i)).isoformat()
                if day in present:
                    run = 0
                else:
                    run += 1
                    longest = max(longest, run)
            fresh = (end - d(present[-1])).days if present else None
            return {"days_present": len(present), "window_days": days_n,
                    "coverage_pct": round(len(present) / days_n * 100, 1),
                    "max_consecutive_missing": longest,
                    "freshness_days": fresh}
        metric_quality[name] = {
            "recent": cov(recent_win, recent_start, cfg["recent_window_days"]),
            "baseline": cov(base_win, base_start, cfg["baseline_window_days"])}

    # Shadow comparison (parallel, never affects the advice above):
    # recompute the vote with last night removed from the trend window,
    # same window length and same baseline, to log divergences during
    # shadow running for the acute/trend double-count question.
    shadow = None
    if len(recent_win) >= 2:
        s_end = end - timedelta(days=1)
        s_start = s_end - timedelta(days=cfg["recent_window_days"] - 1)
        s_win = in_window(wellness, s_start, s_end)
        s_levels = {}
        for name, field in (("hrv", "hrv_ms"), ("resting_hr", "resting_hr"),
                            ("sleep", "sleep_hours")):
            s_levels[name] = trend_signal(
                name, vals(s_win, field), vals(base_win, field), cfg).get("level")
        s_eval = {k: v for k, v in s_levels.items() if v not in (None, "unknown")}
        s_alerts = [k for k, v in s_eval.items() if v == "alert"]
        s_watches = [k for k, v in s_eval.items() if v == "watch"]
        if len(s_eval) < 2:
            s_readiness = "insufficient-data"
        elif len(s_alerts) >= 2:
            s_readiness = "recovery-only"
        elif len(s_alerts) == 1 or len(s_watches) >= 2:
            s_readiness = "reduced"
        else:
            s_readiness = "normal"
        shadow = {"window": [s_start.isoformat(), s_end.isoformat()],
                  "readiness_excluding_last_night": s_readiness,
                  "signal_levels": s_levels,
                  "agrees_with_primary": s_readiness == readiness,
                  "note": "shadow only; does not affect advice"}

    result = {
        "skill_version": SKILL_VERSION,
        "as_of": end.isoformat(),
        "windows": {"recent": [recent_start.isoformat(), end.isoformat()],
                    "baseline": [base_start.isoformat(), base_end.isoformat()],
                    "overlap": False},
        "data_sufficiency": worst_suf,
        "data_freshness_days": freshness_days,
        "data_stale": stale,
        "duplicate_records_dropped": dup_count,
        "safety": safety,
        "readiness_trend": readiness,
        "readiness_reason": reason,
        "acute_state": acute,
        "acute_adjustment": acute_note,
        "signals": signals,
        "alert_systems": alerts,
        "watch_systems": watches,
        "corroboration_not_voted": {
            "body_battery_high_recent_mean": round(mean(bb), 1) if bb else None,
            "stress_avg_recent_mean": round(mean(stress), 1) if stress else None,
            "sleep_score_recent_mean": (
                round(mean(vals(recent_win, "sleep_score")), 1)
                if vals(recent_win, "sleep_score") else None),
            "garmin_vendor_hrv": vendor or None,
        },
        "activity": {"steps_recent_mean": round(mean(steps_r)) if steps_r else None,
                     "steps_recent_days": len(steps_r),
                     "steps_partial_days_excluded": steps_partial},
        "metric_quality": metric_quality,
        "shadow_comparison": shadow,
        "weight_trend": weight_trend(wellness, cfg),
        "training_history": training_history(data, end),
        "plan_phase": plan_phase(data, end),
        "subjective_today": today,
        "notes": [
            "Data sufficiency and body state are separate outputs; insufficient data is not recovery.",
            "Safety disposition is separate from readiness and takes precedence in the workflow.",
            "Thresholds are engineering heuristics pending personal calibration.",
        ],
    }
    print(json.dumps(result, ensure_ascii=False, indent=2))
    return 0


if __name__ == "__main__":
    sys.exit(main())
