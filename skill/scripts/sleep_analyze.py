#!/usr/bin/env python3
"""Deterministic sleep description for adaptive-fitness-coach.

Scope (fixed by the Sleep Dynamics phase-1 review, 2026-12-07):
- Descriptive only: duration, sufficiency, regularity, continuity and
  trend. This script NEVER emits a readiness level, never votes in the
  recovery assessment, and never touches the safety gates in
  analyze.py. Training-readiness decisions remain analyze.py's alone.
- No invented composite score. The Garmin vendor score and vendor
  sleep need are passed through, labelled as vendor values, and never
  mixed with the health-reference target.
- No correlation analysis in phase 1 (deferred until training data is
  sufficient; exploratory only even then).

Definitions that differ from naive implementations:
- Sleep midpoint = midpoint of the onset and wake TIMESTAMPS, not
  onset + TST/2.
- The onset-to-wake timestamp span is the sleep INTERVAL, not standard
  time in bed (TIB). TST / interval is reported as
  `sleep_interval_sleep_ratio` and is never graded against standard
  sleep-efficiency thresholds.
- awake_count is a Garmin vendor count and is never equated with the
  NSF count of awakenings longer than 5 minutes.
- Cumulative shortfall = sum over valid nights of
  max(0, target - TST). Long nights never offset earlier short nights.
  Missing nights contribute nothing and are never zero-filled.
- Clock statistics use an 18:00 anchor (minutes since 18:00, modulo
  24 h). Applicable only to a main sleep episode that starts in the
  evening or early morning and crosses midnight at most once; daytime
  main-sleep records are flagged and excluded from regularity stats.
  Naps are never part of the main-sleep records here.
- A z-score is computed only when the baseline SD is available and
  greater than zero.

Input / output contract: references/data-contract.md (sleep section)
and references/sleep.md. Stdlib only.
"""

import json
import math
import sys
from datetime import date, datetime, timedelta
from statistics import mean, pstdev

SKILL_VERSION = "0.3.0-sleep1"
ANCHOR_MIN = 18 * 60
DAY_MIN = 24 * 60


def d(s):
    return date.fromisoformat(s)


def anchored_minutes(dt):
    """Minutes since 18:00 on a continuous axis for an aware datetime."""
    clock = dt.hour * 60 + dt.minute + dt.second / 60.0
    return (clock - ANCHOR_MIN) % DAY_MIN


def unanchor_clock(anchored):
    clock = (anchored + ANCHOR_MIN) % DAY_MIN
    return f"{int(clock // 60):02d}:{int(clock % 60):02d}"


def parse_ts(value):
    if not value:
        return None
    try:
        dt = datetime.fromisoformat(value)
    except (ValueError, TypeError):
        return None
    return dt if dt.tzinfo is not None else None


def validate_record(rec):
    """Return (derived, flags). derived is None when the night is unusable."""
    flags = []
    tst_sec = rec.get("sleep_sec")
    if tst_sec is None:
        return None, ["sleep_missing"]
    if tst_sec <= 0:
        return None, ["sleep_sec_nonpositive"]
    start = parse_ts(rec.get("sleep_start"))
    end = parse_ts(rec.get("sleep_end"))
    derived = {"date": rec["date"], "tst_h": round(tst_sec / 3600, 3)}
    if rec.get("sleep_score_vendor") is not None:
        derived["sleep_score_vendor"] = rec["sleep_score_vendor"]
    if rec.get("sleep_need_min_vendor") is not None:
        derived["sleep_need_min_vendor"] = rec["sleep_need_min_vendor"]
    if start is None or end is None:
        flags.append("timestamps_missing_or_invalid")
        return derived, flags
    if end <= start:
        flags.append("timestamps_inconsistent_end_not_after_start")
        return derived, flags
    interval_sec = (end - start).total_seconds()
    derived["interval_h"] = round(interval_sec / 3600, 3)
    if tst_sec > interval_sec + 300:
        flags.append("field_inconsistent_tst_exceeds_interval")
    else:
        derived["sleep_interval_sleep_ratio_pct"] = round(
            tst_sec / interval_sec * 100, 1)
    start_clock = start.hour * 60 + start.minute
    if 6 * 60 <= start_clock < 18 * 60:
        flags.append("anchor_out_of_range_daytime_main_sleep")
    else:
        a_start = anchored_minutes(start)
        a_end = anchored_minutes(end)
        if a_end <= a_start:
            a_end += DAY_MIN
        mid = (a_start + a_end) / 2
        derived["onset_anchored_min"] = round(a_start, 1)
        derived["wake_anchored_min"] = round(a_end, 1)
        derived["midpoint_anchored_min"] = round(mid, 1)
        derived["onset_clock"] = start.strftime("%H:%M")
        derived["wake_clock"] = end.strftime("%H:%M")
        derived["midpoint_clock"] = unanchor_clock(mid)
    stages = [rec.get(k) for k in ("deep_sec", "light_sec", "rem_sec")]
    if all(v is not None for v in stages):
        stage_sum = sum(stages)
        if abs(stage_sum - tst_sec) > max(0.10 * tst_sec, 300):
            flags.append("stages_sum_mismatch_vs_tst")
        derived["deep_pct"] = round(stages[0] / tst_sec * 100, 1)
        derived["light_pct"] = round(stages[1] / tst_sec * 100, 1)
        derived["rem_pct"] = round(stages[2] / tst_sec * 100, 1)
    if rec.get("awake_sec") is not None:
        derived["awake_min_in_interval"] = round(rec["awake_sec"] / 60, 1)
    if rec.get("awake_count_vendor") is not None:
        derived["awake_count_vendor"] = rec["awake_count_vendor"]
    if rec.get("nap_sec"):
        derived["nap_min_reported_separately"] = round(rec["nap_sec"] / 60)
    return derived, flags


def window(records, end, days):
    start = end - timedelta(days=days - 1)
    return [r for r in records if start <= d(r["date"]) <= end], start


def sufficiency(records, end, days, target_h):
    win, start = window(records, end, days)
    valid = [r for r in win if r.get("tst_h") is not None]
    shortfalls = [max(0.0, target_h - r["tst_h"]) for r in valid]
    below = sum(1 for s in shortfalls if s > 0)
    return {
        "window_days": days,
        "window": [start.isoformat(), end.isoformat()],
        "valid_nights": len(valid),
        "missing_nights": days - len(valid),
        "coverage_pct": round(len(valid) / days * 100, 1),
        "target_h_reference": target_h,
        "target_source": "health_reference (AASM >=7h floor; NSF 7-9h, "
                         "reaffirmed 2026). Personal baselines never "
                         "replace this target.",
        "mean_tst_h": round(mean([r["tst_h"] for r in valid]), 2) if valid else None,
        "nights_below_target": below,
        "pct_nights_below_target": round(below / len(valid) * 100, 1) if valid else None,
        "cumulative_shortfall_h": round(sum(shortfalls), 2),
        "shortfall_definition": "sum(max(0, target - TST)) over valid "
                                "nights; long nights do not offset; "
                                "missing nights excluded, never zero",
    }


def regularity(records, end, cfg):
    win, start = window(records, end, cfg["regularity_window_days"])
    timed = [r for r in win if r.get("midpoint_anchored_min") is not None]
    out = {"window_days": cfg["regularity_window_days"],
           "window": [start.isoformat(), end.isoformat()],
           "valid_timed_nights": len(timed),
           "min_nights_required": cfg["regularity_min_nights"]}
    if len(timed) < cfg["regularity_min_nights"]:
        out["status"] = "insufficient_timed_nights"
        return out
    out["status"] = "ok"
    for key, label in (("onset_anchored_min", "onset"), ("wake_anchored_min", "wake"),
                       ("midpoint_anchored_min", "midpoint")):
        vals = [r[key] for r in timed]
        out[f"{label}_mean_clock"] = unanchor_clock(mean(vals) % DAY_MIN)
        out[f"{label}_sd_min"] = round(pstdev(vals), 1) if len(vals) > 1 else None
    work, weekend = [], []
    for r in timed:
        (weekend if d(r["date"]).weekday() >= 5 else work).append(
            r["midpoint_anchored_min"])
    out["weekday_midpoints_n"] = len(work)
    out["weekend_midpoints_n"] = len(weekend)
    if len(work) >= cfg["midpoint_diff_min_weekday"] and \
            len(weekend) >= cfg["midpoint_diff_min_weekend"]:
        out["weekend_minus_weekday_midpoint_min"] = round(
            mean(weekend) - mean(work), 1)
        out["midpoint_diff_note"] = (
            "Descriptive midpoint difference only. Not standard social "
            "jetlag and not MSFsc: no alarm or questionnaire onset data.")
    else:
        out["weekend_minus_weekday_midpoint_min"] = None
        out["midpoint_diff_note"] = "insufficient group sample size"
    return out


def deviation(records, end, cfg):
    """Recent 7d vs the prior 28d, non-overlapping, for TST only."""
    recent, r_start = window(records, end, 7)
    base_end = r_start - timedelta(days=1)
    base, b_start = window(records, base_end, cfg["baseline_window_days"])
    rv = [r["tst_h"] for r in recent if r.get("tst_h") is not None]
    bv = [r["tst_h"] for r in base if r.get("tst_h") is not None]
    out = {"recent_window": [r_start.isoformat(), end.isoformat()],
           "baseline_window": [b_start.isoformat(), base_end.isoformat()],
           "overlap": False,
           "recent_valid_nights": len(rv), "baseline_valid_nights": len(bv)}
    if len(rv) < 3 or len(bv) < cfg["baseline_min_nights"]:
        out["status"] = "insufficient"
        return out
    out["status"] = "ok"
    out["recent_mean_tst_h"] = round(mean(rv), 2)
    out["baseline_mean_tst_h"] = round(mean(bv), 2)
    out["delta_h"] = round(mean(rv) - mean(bv), 2)
    sd = pstdev(bv) if len(bv) > 1 else 0.0
    out["baseline_sd_h"] = round(sd, 3)
    if sd > 0:
        out["z_of_recent_mean"] = round((mean(rv) - mean(bv)) / sd, 2)
    else:
        out["z_of_recent_mean"] = None
        out["z_note"] = "baseline_sd_zero_or_unavailable_no_z"
    return out


def spo2_block(records, end, subjective):
    win, _ = window(records, end, 28)
    with_avg = [r for r in win if r.get("spo2_avg") is not None]
    low_avg_nights = [r["date"] for r in with_avg if r["spo2_avg"] < 90]
    single_low_point_nights = [
        r["date"] for r in win
        if r.get("spo2_lowest") is not None and r["spo2_lowest"] < 90
        and r.get("spo2_avg") is not None and r["spo2_avg"] >= 90]
    symptoms = set()
    for s in subjective or []:
        for sym in s.get("sleep_symptoms") or []:
            symptoms.add(sym)
    out = {
        "nights_with_spo2_avg_28d": len(with_avg),
        "single_low_point_nights_28d": len(single_low_point_nights),
        "low_point_interpretation": (
            "measurement_uncertainty: a single-point overnight minimum "
            "from a consumer wearable is artifact-prone and is never a "
            "diagnosis. When low point readings recur across many "
            "nights they are repeated abnormal device readings: they "
            "cannot all be confirmed as artifacts, and a normal "
            "nightly average does not by itself exclude a problem."),
        "repeated_low_average_nights_28d": low_avg_nights,
        "symptoms_reported": sorted(symptoms),
    }
    if "acute_breathing_difficulty" in symptoms or "chest_pain" in symptoms:
        out["safety"] = {"disposition": "urgent_care",
                         "reason": "acute symptom reported; seek urgent care"}
    elif low_avg_nights and len(low_avg_nights) >= 2:
        out["safety"] = {"disposition": "professional_evaluation",
                         "reason": "repeated low average SpO2 nights; "
                                   "do not dismiss as device error"}
    elif symptoms & {"witnessed_apnea", "severe_daytime_sleepiness"}:
        out["safety"] = {"disposition": "professional_evaluation",
                         "reason": "sleep-related symptom reported"}
    elif len(single_low_point_nights) >= 3:
        out["safety"] = {
            "disposition": "verify_wear_and_consider_evaluation",
            "reason": "low point SpO2 readings recur on "
                      f"{len(single_low_point_nights)} nights in 28d; "
                      "check wear fit and wearing consistency first, "
                      "and consider professional evaluation; this is "
                      "not a diagnosis"}
    else:
        out["safety"] = {"disposition": "none", "reason": ""}
    return out


def main():
    raw = open(sys.argv[1], encoding="utf-8").read() if len(sys.argv) > 1 \
        else sys.stdin.read()
    data = json.loads(raw)
    cfg = {"target_hours": 7.0, "regularity_window_days": 28,
           "regularity_min_nights": 10, "baseline_window_days": 28,
           "baseline_min_nights": 14, "midpoint_diff_min_weekday": 5,
           "midpoint_diff_min_weekend": 2}
    cfg.update(data.get("config") or {})

    by_date, dup = {}, 0
    for r in data.get("sleep") or []:
        if r["date"] in by_date:
            dup += 1
        by_date[r["date"]] = r
    records, quality_flags = [], {}
    for day in sorted(by_date):
        derived, flags = validate_record(by_date[day])
        if flags:
            quality_flags[day] = flags
        if derived is not None:
            records.append(derived)
    if not records:
        print(json.dumps({"script_version": SKILL_VERSION,
                          "error": "no usable sleep records"},
                         ensure_ascii=False, indent=2))
        return 1
    end = d(data["as_of"]) if data.get("as_of") else d(records[-1]["date"])
    first = d(records[0]["date"])
    span_days = (end - first).days + 1

    needs = [r["sleep_need_min_vendor"] for r in records
             if r.get("sleep_need_min_vendor") is not None]
    subj = data.get("subjective") or []
    subj_sleep = [s for s in subj if s.get("sleep_quality_subjective") is not None
                  or s.get("daytime_sleepiness") is not None]

    result = {
        "script_version": SKILL_VERSION,
        "script_role": "descriptive_sleep_only_no_readiness_no_votes",
        "as_of": end.isoformat(),
        "data_quality": {
            "span_days": span_days,
            "valid_nights": len(records),
            "coverage_pct": round(len(records) / span_days * 100, 1),
            "duplicate_records_dropped": dup,
            "flags_by_date": quality_flags,
            "spo2_avg_nights": sum(1 for r in by_date.values()
                                   if r.get("spo2_avg") is not None),
        },
        "sufficiency_7d": sufficiency(records, end, 7, cfg["target_hours"]),
        "sufficiency_28d": sufficiency(records, end, 28, cfg["target_hours"]),
        "deviation_recent7_vs_prior28": deviation(records, end, cfg),
        "regularity_28d": regularity(records, end, cfg),
        "garmin_vendor_need": {
            "latest_min": needs[-1] if needs else None,
            "mean_min_in_span": round(mean(needs), 1) if needs else None,
            "note": "Garmin vendor value, shown separately; never mixed "
                    "with the 7h health-reference target.",
        },
        "spo2_and_symptoms": spo2_block(
            [{**r, **{k: by_date[r["date"]].get(k)
                      for k in ("spo2_avg", "spo2_lowest")}}
             for r in records], end, subj),
        "subjective_sleep": {
            "entries": len(subj_sleep),
            "note": "Optional user-reported sleep quality and daytime "
                    "sleepiness; absence means not recorded, not normal.",
        },
        "per_night": records,
        "limitations": [
            "Timestamps span is the sleep interval, not standard TIB; "
            "the interval ratio is not graded as sleep efficiency.",
            "Stage durations are consumer-device estimates; use "
            "multi-night trends only, never single-night absolutes.",
            "No correlation analysis in phase 1 by design.",
            "This output does not change analyze.py readiness or safety.",
        ],
    }
    # spo2 fields are needed in per-night quality checks but are not
    # part of the derived display record; keep them out of per_night.
    print(json.dumps(result, ensure_ascii=False, indent=2))
    return 0


if __name__ == "__main__":
    sys.exit(main())
