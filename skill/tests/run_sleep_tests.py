#!/usr/bin/env python3
"""Sleep Dynamics phase-1 tests for scripts/sleep_analyze.py.

Synthetic data only. Run: python3 tests/run_sleep_tests.py
Covers the review-mandated cases (2026-12-07):
interval != TST, cross-midnight timestamps, shortfall with catch-up
and missing nights, distinct 7d/28d windows, zero baseline SD,
invalid timestamps / stage-sum mismatch / field inconsistency,
three SpO2/symptom safety tiers, and a regression check that
analyze.py readiness on existing fixtures is unchanged.
"""
import json
import os
import subprocess
import sys
from datetime import date, timedelta

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
SCRIPT = os.path.join(ROOT, "scripts", "sleep_analyze.py")
ANALYZE = os.path.join(ROOT, "scripts", "analyze.py")
TZ = "+08:00"
failures = []


def night(day, onset="01:00", wake="08:00", tst_h=6.5, **kw):
    """Build one record. onset/wake are clocks; wake is same morning."""
    y, m, dd = map(int, day.split("-"))
    onset_dt = f"{day}T{onset}:00{TZ}"
    wake_day = day
    if wake <= onset and kw.pop("wake_next_day", True):
        wake_day = (date(y, m, dd) + timedelta(days=1)).isoformat() \
            if onset >= "18:00" else day
    rec = {"date": day, "sleep_sec": int(tst_h * 3600),
           "sleep_start": onset_dt, "sleep_end": f"{wake_day}T{wake}:00{TZ}"}
    rec.update(kw)
    return rec


def run(payload):
    p = subprocess.run([sys.executable, SCRIPT], input=json.dumps(payload),
                       capture_output=True, text=True)
    if p.returncode != 0:
        raise RuntimeError(f"script failed: {p.stderr or p.stdout}")
    return json.loads(p.stdout)


def check(name, cond, detail=""):
    print(("PASS " if cond else "FAIL ") + name + (f" | {detail}" if detail else ""))
    if not cond:
        failures.append(name)


def series(end_day, days, **kw):
    end = date.fromisoformat(end_day)
    return [night((end - timedelta(days=days - 1 - i)).isoformat(), **kw)
            for i in range(days)]


# 1. Interval != TST: ratio uses the interval, no efficiency grading.
out = run({"as_of": "2026-12-07", "sleep": [
    night("2026-12-07", onset="01:00", wake="08:00", tst_h=6.5)]})
pn = out["per_night"][0]
check("interval_vs_tst", pn["interval_h"] == 7.0
      and pn["sleep_interval_sleep_ratio_pct"] == 92.9
      and "efficiency" not in json.dumps(out).lower().replace(
          "not graded as sleep efficiency", ""),
      f"interval={pn.get('interval_h')} ratio={pn.get('sleep_interval_sleep_ratio_pct')}")

# 2. Cross-midnight midpoint: 23:30 -> 07:30 next day, midpoint 03:30.
out = run({"as_of": "2026-12-07", "sleep": [
    night("2026-12-07", onset="23:30", wake="07:30", tst_h=7.5)]})
pn = out["per_night"][0]
check("cross_midnight_midpoint", pn["midpoint_clock"] == "03:30"
      and pn["interval_h"] == 8.0, f"mid={pn.get('midpoint_clock')}")
# Midpoint must be timestamp-based, not onset + TST/2 (would be 03:15).
check("midpoint_not_tst_based", pn["midpoint_clock"] != "03:15")

# 3. Shortfall: a long night never offsets; a missing night is excluded.
recs = series("2026-12-07", 7, tst_h=6.0)
recs[3]["sleep_sec"] = int(9.0 * 3600)          # one long night
del recs[5]                                      # one missing night
out = run({"as_of": "2026-12-07", "sleep": recs})
s7 = out["sufficiency_7d"]
check("shortfall_no_offset_missing_excluded",
      s7["valid_nights"] == 6 and s7["missing_nights"] == 1
      and s7["cumulative_shortfall_h"] == 5.0
      and s7["nights_below_target"] == 5,
      f"shortfall={s7['cumulative_shortfall_h']} valid={s7['valid_nights']}")

# 4. Distinct windows: 35 days at 6h, last 7 at 8h.
recs = series("2026-12-07", 35, tst_h=6.0)
for r in recs[-7:]:
    r["sleep_sec"] = int(8.0 * 3600)
out = run({"as_of": "2026-12-07", "sleep": recs})
check("windows_7_vs_28",
      out["sufficiency_7d"]["mean_tst_h"] == 8.0
      and out["sufficiency_28d"]["mean_tst_h"] == 6.5
      and out["deviation_recent7_vs_prior28"]["delta_h"] == 2.0
      and out["deviation_recent7_vs_prior28"]["overlap"] is False,
      f"7d={out['sufficiency_7d']['mean_tst_h']} 28d={out['sufficiency_28d']['mean_tst_h']}")

# 5. Zero baseline SD -> no z-score.
recs = series("2026-12-07", 35, tst_h=6.5)
out = run({"as_of": "2026-12-07", "sleep": recs})
dev = out["deviation_recent7_vs_prior28"]
check("zero_sd_no_z", dev["baseline_sd_h"] == 0.0
      and dev["z_of_recent_mean"] is None
      and dev.get("z_note", "").startswith("baseline_sd_zero"),
      f"sd={dev.get('baseline_sd_h')} z={dev.get('z_of_recent_mean')}")

# 6. Regularity gate: <10 timed nights in 28d -> insufficient.
out = run({"as_of": "2026-12-07", "sleep": series("2026-12-07", 9)})
check("regularity_min_nights",
      out["regularity_28d"]["status"] == "insufficient_timed_nights")
out = run({"as_of": "2026-12-07", "sleep": series("2026-12-07", 28)})
reg = out["regularity_28d"]
check("regularity_ok_and_midpoint_diff_groups",
      reg["status"] == "ok" and reg["weekday_midpoints_n"] >= 5
      and reg["weekend_midpoints_n"] >= 2
      and reg["weekend_minus_weekday_midpoint_min"] == 0.0,
      f"wd={reg.get('weekday_midpoints_n')} we={reg.get('weekend_midpoints_n')}")

# 7. Invalid timestamps, TST > interval, stage-sum mismatch.
bad = night("2026-12-07", tst_h=6.5)
bad["sleep_start"] = "not-a-time"
out = run({"as_of": "2026-12-07", "sleep": [bad]})
check("invalid_timestamp_flagged",
      "timestamps_missing_or_invalid" in
      out["data_quality"]["flags_by_date"]["2026-12-07"])
bad2 = night("2026-12-07", onset="01:00", wake="05:00", tst_h=6.5)
out = run({"as_of": "2026-12-07", "sleep": [bad2]})
check("tst_exceeds_interval_flagged",
      "field_inconsistent_tst_exceeds_interval" in
      out["data_quality"]["flags_by_date"]["2026-12-07"]
      and "sleep_interval_sleep_ratio_pct" not in out["per_night"][0])
bad3 = night("2026-12-07", tst_h=6.5, deep_sec=600, light_sec=600, rem_sec=600)
out = run({"as_of": "2026-12-07", "sleep": [bad3]})
check("stages_sum_mismatch_flagged",
      "stages_sum_mismatch_vs_tst" in
      out["data_quality"]["flags_by_date"]["2026-12-07"])

# 8a. SpO2 low point on one night only, normal average -> uncertainty, none.
recs = series("2026-12-07", 28, spo2_avg=95, spo2_lowest=97)
recs[-1]["spo2_lowest"] = 78
out = run({"as_of": "2026-12-07", "sleep": recs})
sp = out["spo2_and_symptoms"]
check("spo2_single_low_point_uncertainty",
      sp["single_low_point_nights_28d"] == 1
      and sp["safety"]["disposition"] == "none",
      f"disp={sp['safety']['disposition']}")
# 8a2. Low point readings recurring across many nights -> verify wear
# and consider evaluation; never confirmed as artifacts, never a diagnosis.
recs = series("2026-12-07", 28, spo2_avg=95, spo2_lowest=78)
out = run({"as_of": "2026-12-07", "sleep": recs})
sp = out["spo2_and_symptoms"]
check("spo2_repeated_low_points_advisory",
      sp["single_low_point_nights_28d"] == 28
      and sp["safety"]["disposition"]
      == "verify_wear_and_consider_evaluation",
      f"disp={sp['safety']['disposition']}")
# 8b. Repeated low averages -> professional evaluation.
recs = series("2026-12-07", 28, spo2_avg=95, spo2_lowest=88)
recs[-1]["spo2_avg"] = 88
recs[-2]["spo2_avg"] = 89
out = run({"as_of": "2026-12-07", "sleep": recs})
check("spo2_repeated_low_average_escalates",
      out["spo2_and_symptoms"]["safety"]["disposition"]
      == "professional_evaluation")
# 8c. Symptoms: witnessed apnea -> professional; acute -> urgent.
out = run({"as_of": "2026-12-07", "sleep": series("2026-12-07", 7),
           "subjective": [{"date": "2026-12-07",
                           "sleep_symptoms": ["witnessed_apnea"]}]})
check("symptom_witnessed_apnea_escalates",
      out["spo2_and_symptoms"]["safety"]["disposition"]
      == "professional_evaluation")
out = run({"as_of": "2026-12-07", "sleep": series("2026-12-07", 7),
           "subjective": [{"date": "2026-12-07",
                           "sleep_symptoms": ["acute_breathing_difficulty"]}]})
check("symptom_acute_urgent",
      out["spo2_and_symptoms"]["safety"]["disposition"] == "urgent_care")

# 9. Regression: sleep work must not change analyze.py readiness.
for fixture, expected in (("01_normal", "normal"),
                          ("02_recovery_low", "recovery-only")):
    path = os.path.join(HERE, "fixtures", f"{fixture}.json")
    p = subprocess.run([sys.executable, ANALYZE, path],
                       capture_output=True, text=True)
    got = json.loads(p.stdout)["readiness_trend"]
    check(f"analyze_regression_{fixture}", got == expected, f"got={got}")

# 10. Vendor need kept separate from the 7h reference.
recs = series("2026-12-07", 7, sleep_need_min_vendor=510)
out = run({"as_of": "2026-12-07", "sleep": recs})
check("vendor_need_separate",
      out["garmin_vendor_need"]["latest_min"] == 510
      and out["sufficiency_7d"]["target_h_reference"] == 7.0)

print("\n%d failure(s)" % len(failures))
sys.exit(1 if failures else 0)
