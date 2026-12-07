#!/usr/bin/env python3
"""Read-only Garmin Connect CN reader.

Login state lives in the tokenstore under ../private/ (garth OAuth tokens).
The account password is never stored: `login` reads one JSON object
{"email": ..., "password": ...} from stdin, logs in once with is_cn=True,
and dumps only the resulting tokens. All other commands resume from the
tokenstore and never need the password.
"""
import argparse
import json
import os
import sys

BASE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
TOKENSTORE = os.path.join(BASE, "private", "garth")


def make_client():
    from garminconnect import Garmin
    return Garmin(is_cn=True)


def cmd_status(_args):
    exists = os.path.isdir(TOKENSTORE) and bool(os.listdir(TOKENSTORE))
    print(json.dumps({"tokenstore_present": exists, "region": "CN (garmin.cn)"}))
    return 0 if exists else 2


def cmd_login(_args):
    creds = json.load(sys.stdin)
    from garminconnect import Garmin
    client = Garmin(email=creds["email"], password=creds["password"], is_cn=True)
    os.makedirs(TOKENSTORE, exist_ok=True)
    client.login(TOKENSTORE)
    print(json.dumps({"logged_in": True, "full_name": client.get_full_name()}))
    return 0


def resumed_client():
    client = make_client()
    display_name, _ = client.login(TOKENSTORE)
    return client, display_name


def cmd_summary(args):
    client, _ = resumed_client()
    out = {
        "date": args.date,
        "user_summary": client.get_user_summary(args.date),
        "stats": client.get_stats(args.date),
        "heart_rates": client.get_heart_rates(args.date),
        "body_battery": client.get_body_battery(args.date, args.date),
    }
    print(json.dumps(out, ensure_ascii=False, default=str))
    return 0


def cmd_sleep(args):
    client, _ = resumed_client()
    out = {
        "date": args.date,
        "sleep": client.get_sleep_data(args.date),
        "hrv": client.get_hrv_data(args.date),
        "training_readiness": client.get_training_readiness(args.date),
    }
    print(json.dumps(out, ensure_ascii=False, default=str))
    return 0


def cmd_activities(args):
    client, _ = resumed_client()
    acts = client.get_activities_by_date(args.start, args.end)
    keep = ("activityId", "activityName", "activityType", "startTimeLocal",
            "distance", "duration", "averageHR", "maxHR", "calories", "averageSpeed")
    slim = [{k: a.get(k) for k in keep} for a in acts]
    print(json.dumps({"count": len(slim), "activities": slim}, ensure_ascii=False, default=str))
    return 0


def main():
    parser = argparse.ArgumentParser()
    sub = parser.add_subparsers(dest="cmd", required=True)
    sub.add_parser("status")
    sub.add_parser("login")
    p = sub.add_parser("summary"); p.add_argument("--date", required=True)
    p = sub.add_parser("sleep"); p.add_argument("--date", required=True)
    p = sub.add_parser("activities")
    p.add_argument("--start", required=True); p.add_argument("--end", required=True)
    args = parser.parse_args()
    funcs = {"status": cmd_status, "login": cmd_login, "summary": cmd_summary,
             "sleep": cmd_sleep, "activities": cmd_activities}
    try:
        return funcs[args.cmd](args)
    except Exception as exc:
        print(json.dumps({"error": type(exc).__name__, "detail": str(exc)[:300]}))
        return 1


if __name__ == "__main__":
    sys.exit(main())
