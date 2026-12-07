#!/usr/bin/env python3
"""Garmin activity quality checks + missed-session advisory signals.

Design rules (user requirements, 2026-12-07):
- Flags are questions to the user, never silent corrections. The system
  does not infer the "real" duration or type of a suspect activity.
- Zero Garmin activities does NOT mean zero training: it means
  "no_record" until the user says otherwise. Record states are kept
  distinct: confirmed / no_record / incomplete / anomaly_pending.
- Daily intensity signals (intensity minutes, max HR from the day
  summary) may suggest a possibly missed session, but never create a
  training record on their own.

Used by adapter.py; stdlib only. Thresholds are engineering heuristics
pending personal calibration, same status as the readiness thresholds.
"""

from datetime import datetime, timedelta

LONG_DURATION_MIN = 180        # any single activity over 3 h is suspect
LONG_LOW_ACTIVITY_MIN = 90     # >90 min with very low avg HR / no distance
LOW_AVG_HR = 90                # bpm; below this a "workout" looks idle
ENDURANCE_KEYS = {"running", "cycling", "swimming", "hiking", "walking"}


def _mins(a):
    return (a.get("duration") or 0) / 60.0


def check_activities(activities):
    """Return anomaly flags for a list of Garmin activity dicts."""
    flags = []
    acts = sorted(activities, key=lambda x: x.get("startTimeLocal") or "")
    spans = []
    for a in acts:
        try:
            start = datetime.fromisoformat(a["startTimeLocal"])
        except Exception:
            continue
        end = start + timedelta(seconds=a.get("duration") or 0)
        spans.append((start, end, a))
        dur = _mins(a)
        tkey = ((a.get("activityType") or {}).get("typeKey") or "").lower()
        if dur > LONG_DURATION_MIN and tkey not in ENDURANCE_KEYS:
            flags.append({"activity_id": a.get("activityId"),
                          "date": a["startTimeLocal"][:10],
                          "flag": "duration_outlier",
                          "detail": f"duration {dur:.0f} min for type {tkey or '?'}; "
                                    "possibly a forgotten stop — ask the user, do not infer"})
        elif dur > 360:
            flags.append({"activity_id": a.get("activityId"),
                          "date": a["startTimeLocal"][:10],
                          "flag": "duration_outlier",
                          "detail": f"duration {dur:.0f} min; ask the user to confirm"})
        avg_hr = a.get("averageHR")
        if (dur > LONG_LOW_ACTIVITY_MIN and avg_hr is not None
                and avg_hr < LOW_AVG_HR and not (a.get("distance") or 0)):
            flags.append({"activity_id": a.get("activityId"),
                          "date": a["startTimeLocal"][:10],
                          "flag": "long_low_activity",
                          "detail": f"{dur:.0f} min at avg HR {avg_hr} with no distance; "
                                    "possibly left recording while idle — ask the user"})
    for i in range(len(spans)):
        for j in range(i + 1, len(spans)):
            s1, e1, a1 = spans[i]
            s2, e2, a2 = spans[j]
            if s2 < e1 and s1 < e2:
                flags.append({"activity_id": a2.get("activityId"),
                              "date": a2["startTimeLocal"][:10],
                              "flag": "overlap",
                              "detail": f"overlaps activity {a1.get('activityId')} "
                                        f"({a1['startTimeLocal']}); ask the user which is valid"})
    return flags


def missed_session_signals(day_summaries):
    """Advisory only: days whose intensity signals suggest training that
    no activity and no logged session accounts for.

    day_summaries: list of dicts {date, moderate_min, vigorous_min,
    max_hr, has_activity, has_session}. Returns candidate dates; the
    caller must ask the user, never auto-create a record.
    """
    out = []
    for s in day_summaries:
        if s.get("has_activity") or s.get("has_session"):
            continue
        vig = s.get("vigorous_min") or 0
        mod = s.get("moderate_min") or 0
        if vig >= 10 or (mod + 2 * vig) >= 40:
            out.append({"date": s["date"], "flag": "possible_missed_session",
                        "detail": f"intensity minutes moderate {mod} / vigorous {vig} "
                                  "with no activity or session logged; ask the user"})
    return out


def classify_session(rows):
    """Completeness grade for one session's set rows (contract vocabulary).

    complete: working sets carry weight, reps and RIR.
    partial:  weight/reps present, RIR missing (or vice versa).
    minimal:  session-level only (type/muscle/duration, no set detail).
    Analyses must degrade accordingly; missing stays null, never invented.
    """
    sets = [r for r in rows if r.get("set_index") is not None]
    if not sets:
        return "minimal"
    work = [r for r in sets if not r.get("is_warmup")]
    if not work:
        return "minimal"
    def has(r, k):
        return r.get(k) is not None
    if all(has(r, "weight_kg") and has(r, "reps") and has(r, "rir") for r in work):
        return "complete"
    if any(has(r, "weight_kg") and has(r, "reps") for r in work):
        return "partial"
    return "minimal"
