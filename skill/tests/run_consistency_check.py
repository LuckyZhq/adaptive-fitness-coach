#!/usr/bin/env python3
"""Consistency regression: sleep_analyze.py (reference) vs space getState.

Usage: python3 run_consistency_check.py <getstate.json>
where getstate.json is a saved getState response (full envelope or data).
Compares every overlapping sleepAnalysis field. Exit 1 on any mismatch.
Rule changes must keep both implementations in sync; rerun after edits.
"""
import json, subprocess, sys, os

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)

def main() -> int:
    ref = json.loads(subprocess.run(
        [sys.executable, os.path.join(ROOT, "scripts/sleep_analyze.py"),
         os.path.join(ROOT, "integration/out/sleep-analyze-input.json")],
        capture_output=True, text=True, check=True).stdout)
    raw = json.load(open(sys.argv[1]))
    srv = (raw.get("data") or raw)["sleepAnalysis"]
    fails = []
    def cmp(name, a, b, tol=0.011):
        ok = (a == b) if isinstance(a, (str, bool, type(None))) else abs(a - b) <= tol
        print(("PASS" if ok else "FAIL"), name, "ref=", a, "srv=", b)
        if not ok:
            fails.append(name)
    cmp("version", ref["script_version"], srv["version"])
    cmp("valid_nights", ref["data_quality"]["valid_nights"], srv["validNights"])
    for w, rk, sk in [("7d", "sufficiency_7d", "sufficiency7d"),
                      ("28d", "sufficiency_28d", "sufficiency28d")]:
        r, s = ref[rk], srv[sk]
        cmp(w + ".mean", r["mean_tst_h"], s["meanTstH"])
        cmp(w + ".below", r["nights_below_target"], s["nightsBelowTarget"])
        cmp(w + ".shortfall", r["cumulative_shortfall_h"], s["cumulativeShortfallH"])
        cmp(w + ".valid", r["valid_nights"], s["validNights"])
    r, s = ref["regularity_28d"], srv["regularity28d"]
    cmp("reg.timed", r["valid_timed_nights"], s["timedNights"])
    cmp("reg.onset_sd", r["onset_sd_min"], s["onsetSdMin"], 0.11)
    cmp("reg.wake_sd", r["wake_sd_min"], s["wakeSdMin"], 0.11)
    cmp("reg.mid_sd", r["midpoint_sd_min"], s["midpointSdMin"], 0.11)
    cmp("reg.we_wd", r["weekend_minus_weekday_midpoint_min"],
        s["weekendMinusWeekdayMidpointMin"], 0.11)
    cmp("reg.wd_n", r["weekday_midpoints_n"], s["weekdayNights"])
    cmp("reg.we_n", r["weekend_midpoints_n"], s["weekendNights"])
    lp, ls = ref["per_night"][-1], srv["latestNight"]
    cmp("latest.date", lp["date"], ls["date"])
    cmp("latest.tst_h", lp["tst_h"], ls["tstSec"] / 3600, 0.01)
    cmp("latest.ratio", lp["sleep_interval_sleep_ratio_pct"], ls["intervalRatioPct"], 0.11)
    cmp("latest.onset", lp["onset_clock"], ls["onsetClock"])
    cmp("latest.wake", lp["wake_clock"], ls["wakeClock"])
    print("RESULT:", "ALL PASS" if not fails else f"FAILURES {fails}")
    return 1 if fails else 0

if __name__ == "__main__":
    sys.exit(main())
