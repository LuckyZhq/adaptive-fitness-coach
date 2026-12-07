#!/usr/bin/env python3
"""Read-only adapter: Garmin CN raw dumps -> adaptive-fitness-coach input.

Reads the raw per-day JSON files produced by the custom.garmin-cn helper
(summary-<date>.json / sleep-<date>.json in a raw directory), maps them to
the data contract (references/data-contract.md), optionally merges weight
measurements, and writes:
  - an analyze.py input JSON (wellness window ending at --as-of)
  - a data-quality report JSON (per-metric coverage and freshness)

Read-only: it never writes to Garmin, the fitness space, or any database.
Stdlib only.

Usage:
  adapter.py --raw DIR --as-of YYYY-MM-DD [--days 60]
             [--measurements backup.json] --out input.json --quality quality.json
"""

import argparse
import json
import os
import re
import sys
from datetime import date, timedelta

# Path to your own plan-parameter document; override with the
# ADAPTIVE_FITNESS_PLAN_FILE environment variable.
DEFAULT_PLAN_FILE = os.environ.get(
    "ADAPTIVE_FITNESS_PLAN_FILE", "plan-parameters.md")


def load_plan(path):
    """Read plan parameters from the user's plan document (single source).

    Fails loudly when a parameter cannot be found: silently falling back
    to hand-copied numbers is exactly the failure this replaces (the
    adapter once shipped a fixture's plan dates into a real run).
    """
    text = open(path, encoding="utf-8").read()
    def need(pattern, what, cast=str):
        m = re.search(pattern, text)
        if not m:
            sys.exit(f"plan parameter not found in {path}: {what}")
        return cast(m.group(1))
    start = need(r"第 1 天照片于 (\d{4}-\d{2}-\d{2})", "start date (day-1 photo date)")
    weeks = need(r"(\d+)\s*周内降到", "total weeks", int)
    deload = need(r"第\s*(\d+)\s*周减载", "deload week", int)
    rate = need(r"约\s*([\d.]+)\s*kg\s*每周", "target rate kg/week", float)
    plan = {"start_date": start, "total_weeks": weeks,
            "deload_weeks": [deload], "target_rate": -rate,
            "source_file": path}
    # Optional plan parameters: parsed when the plan states them, absent
    # (never defaulted) when it does not.
    if "组数减半" in text:
        plan["deload_sets_factor"] = 0.5
    m = re.search(r"重量降到\s*(\d+)%\s*至\s*(\d+)%", text)
    if m:
        plan["deload_load_factor_range"] = [int(m.group(1)) / 100,
                                            int(m.group(2)) / 100]
    m = re.search(r"保留约\s*(\d+)\s*次余力", text)
    if m:
        plan["target_rir"] = int(m.group(1))
    return plan


def build_sessions(set_rows):
    """Group space exercise-set rows into session objects for analyze.py.

    Semantics (review requirement — no double counting):
    - One session object per session_id, however many rows it has.
    - A session-level summary row (set_index null) and set rows of the
      same session are ONE session: frequency counts it once.
    - Duration comes ONLY from the session-level row's duration_min
      (or a linked Garmin activity); set rows never contribute or add
      duration.
    - Muscle groups are the union over all rows of the session.
    - Superseded rows are dropped (their correction replaces them).
    """
    superseded = {r.get("supersedes") for r in set_rows if r.get("supersedes")}
    by_id = {}
    for r in set_rows:
        if r.get("record_id") in superseded:
            continue
        by_id.setdefault(r["session_id"], []).append(r)
    sessions = []
    for sid, rows in by_id.items():
        summary = [r for r in rows if r.get("set_index") is None]
        sets = [r for r in rows if r.get("set_index") is not None]
        first = sorted(rows, key=lambda x: x.get("record_id") or "")[0]
        groups = sorted({r["muscle_group"] for r in rows if r.get("muscle_group")})
        sessions.append({
            "session_id": sid,
            "date": first["date"],
            "type": "strength" if sets else (summary[0].get("kind") if summary else "strength"),
            "duration_min": (summary[0].get("duration_min") if summary else None),
            "muscle_groups": groups,
            "sets": [{"reps": r.get("reps"), "weight_kg": r.get("weight_kg"),
                      "rir": r.get("rir"), "warmup": bool(r.get("is_warmup"))}
                     for r in sorted(sets, key=lambda x: x["set_index"])],
            "record_grade": ("complete" if sets and all(
                r.get("weight_kg") is not None and r.get("rir") is not None
                for r in sets if not r.get("is_warmup"))
                else "partial" if sets else "minimal"),
        })
    return sorted(sessions, key=lambda s: s["date"])


def load(path):
    try:
        with open(path, encoding="utf-8") as f:
            return json.load(f)
    except Exception:
        return None


def map_day(raw, day):
    s = load(os.path.join(raw, f"summary-{day}.json")) or {}
    sl = load(os.path.join(raw, f"sleep-{day}.json")) or {}
    us = s.get("user_summary") or {}
    hr = s.get("heart_rates") or {}
    dto = ((sl.get("sleep") or {}).get("dailySleepDTO")) or {}
    hrv = ((sl.get("hrv") or {}).get("hrvSummary")) or {}
    rec = {"date": day}
    flags = []
    steps = us.get("totalSteps")
    sleep_sec = dto.get("sleepTimeSeconds")
    resting = hr.get("restingHeartRate", us.get("restingHeartRate"))
    # Sentinel rule (contract): a day with no sleep, no resting HR and no
    # steps is an unworn day -> all wearable fields missing, not zero.
    unworn = (not sleep_sec) and resting is None and not steps
    if unworn:
        flags.append("unworn_or_no_data")
        return rec, flags
    if sleep_sec:
        rec["sleep_hours"] = round(sleep_sec / 3600, 2)
        overall = ((dto.get("sleepScores") or {}).get("overall") or {}).get("value")
        if overall is not None:
            rec["sleep_score"] = overall
        # Sleep Dynamics phase-1 fields (contract: data-contract.md,
        # sleep section). Timestamp rule, verified 2026-12-07: use the
        # GMT epoch fields and convert to Asia/Shanghai. The *Local
        # epoch fields double-count +8h and must never be used.
        from datetime import datetime, timezone, timedelta
        tz8 = timezone(timedelta(hours=8))
        for src, dst in (("sleepStartTimestampGMT", "sleep_start"),
                         ("sleepEndTimestampGMT", "sleep_end")):
            if dto.get(src):
                rec[dst] = datetime.fromtimestamp(
                    dto[src] / 1000, tz8).isoformat()
        rec["sleep_sec"] = sleep_sec
        for src, dst in (("deepSleepSeconds", "deep_sec"),
                         ("lightSleepSeconds", "light_sec"),
                         ("remSleepSeconds", "rem_sec"),
                         ("awakeSleepSeconds", "awake_sec"),
                         ("awakeCount", "awake_count_vendor"),
                         ("napTimeSeconds", "nap_sec")):
            if dto.get(src) is not None:
                rec[dst] = dto[src]
        need = (dto.get("sleepNeed") or {}).get("actual")
        if need is not None:
            rec["sleep_need_min_vendor"] = need
        if dto.get("averageSpO2Value") is not None:
            rec["spo2_avg"] = dto["averageSpO2Value"]
        if dto.get("lowestSpO2Value") is not None:
            rec["spo2_lowest"] = dto["lowestSpO2Value"]
        restless = (sl.get("sleep") or {}).get("restlessMomentsCount")
        if restless is not None:
            rec["restless_moments_vendor"] = restless
    else:
        flags.append("sleep_missing")
    if hrv.get("lastNightAvg") is not None:
        rec["hrv_ms"] = hrv["lastNightAvg"]
        if hrv.get("status"):
            rec["hrv_status"] = hrv["status"]
        base = hrv.get("baseline") or {}
        if base.get("balancedLow") is not None:
            rec["hrv_baseline_low"] = base["balancedLow"]
        if base.get("balancedUpper") is not None:
            rec["hrv_baseline_high"] = base["balancedUpper"]
    else:
        flags.append("hrv_missing")
    if resting is not None:
        rec["resting_hr"] = resting
    else:
        flags.append("resting_hr_missing")
    if steps is not None:
        rec["steps"] = steps
    if us.get("totalKilocalories") is not None:
        rec["total_kcal"] = us["totalKilocalories"]
    stress = us.get("averageStressLevel")
    if stress is not None and stress >= 0:
        rec["stress_avg"] = stress
    elif stress is not None:
        # Garmin emits negative stress (observed: -2 on a no-sleep day) as a
        # sentinel for "not measured". Contract: sentinels are missing.
        flags.append("stress_sentinel_negative")
    if us.get("bodyBatteryHighestValue") is not None:
        rec["body_battery_high"] = us["bodyBatteryHighestValue"]
    return rec, flags


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--raw", required=True)
    ap.add_argument("--as-of", required=True)
    ap.add_argument("--days", type=int, default=60)
    ap.add_argument("--measurements")
    ap.add_argument("--plan-file", default=DEFAULT_PLAN_FILE)
    ap.add_argument("--out", required=True)
    ap.add_argument("--quality", required=True)
    a = ap.parse_args()

    end = date.fromisoformat(a.as_of)
    weights = {}
    if a.measurements:
        m = load(a.measurements) or {}
        for r in m.get("measurements") or []:
            if r.get("weightKg") is not None:
                weights[r["date"]] = r["weightKg"]

    records, day_flags = [], {}
    for i in range(a.days):
        day = (end - timedelta(days=a.days - 1 - i)).isoformat()
        rec, flags = map_day(a.raw, day)
        if day in weights:
            rec["weight_kg"] = weights[day]
        if day == a.as_of:
            # The as-of day is still in progress (morning sync): its
            # cumulative steps/kcal must not enter full-day means.
            rec["partial_day"] = True
        records.append(rec)
        if flags:
            day_flags[day] = flags

    metrics = ["sleep_hours", "sleep_score", "hrv_ms", "resting_hr",
               "steps", "stress_avg", "body_battery_high", "weight_kg"]
    quality = {"as_of": a.as_of, "window_days": a.days, "metrics": {},
               "day_flags": day_flags}
    for mname in metrics:
        present = [r["date"] for r in records if r.get(mname) is not None]
        quality["metrics"][mname] = {
            "days_present": len(present),
            "coverage_pct": round(len(present) / a.days * 100, 1),
            "newest": present[-1] if present else None,
            "freshness_days": (end - date.fromisoformat(present[-1])).days if present else None,
            "oldest": present[0] if present else None,
        }
    plan = load_plan(a.plan_file)
    inp = {"as_of": a.as_of, "wellness": records,
           "config": {"weight_target_rate_kg_per_week": plan["target_rate"],
                      "plan": {"start_date": plan["start_date"],
                               "total_weeks": plan["total_weeks"],
                               "deload_weeks": plan["deload_weeks"]},
                      "plan_source": plan["source_file"]}}
    with open(a.out, "w", encoding="utf-8") as f:
        json.dump(inp, f, ensure_ascii=False, indent=1)
    with open(a.quality, "w", encoding="utf-8") as f:
        json.dump(quality, f, ensure_ascii=False, indent=2)
    print(f"wrote {a.out} and {a.quality}: {len(records)} days")


if __name__ == "__main__":
    main()
