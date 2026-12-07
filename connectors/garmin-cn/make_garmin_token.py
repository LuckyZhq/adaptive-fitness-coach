"""Run ONCE on your own Windows PC to create a Garmin Connect CN tokenstore.

Usage:
    pip install garminconnect==0.3.11
    python make_garmin_token.py

It asks for your Garmin CN account and password locally (password input is
hidden, never saved, never printed). On success it writes OAuth tokens to
./garmin-token/ next to this script and verifies them with one read of
yesterday's stats. The token folder IS a login state: keep it private,
never commit it to Git, never post it in a public place.
"""
import getpass
import json
import os
import sys
from datetime import date, timedelta

HERE = os.path.dirname(os.path.abspath(__file__))
TOKENSTORE = os.path.join(HERE, "garmin-token")


def main():
    try:
        from garminconnect import Garmin
    except ImportError:
        print("Missing dependency. Run first:  pip install garminconnect==0.3.11")
        return 1

    account = input("Garmin CN account (phone or email): ").strip()
    password = getpass.getpass("Password (hidden, not saved): ")
    mfa = lambda: input("MFA code (leave empty if not asked): ").strip() or None

    client = Garmin(email=account, password=password, is_cn=True, prompt_mfa=mfa)
    os.makedirs(TOKENSTORE, exist_ok=True)
    client.login(TOKENSTORE)

    yesterday = (date.today() - timedelta(days=1)).isoformat()
    stats = client.get_stats(yesterday)
    print(json.dumps({
        "logged_in_as": client.get_full_name(),
        "tokenstore": TOKENSTORE,
        "test_date": yesterday,
        "test_total_steps": (stats or {}).get("totalSteps"),
    }, ensure_ascii=False))
    print("Done. Keep the garmin-token folder private; it replaces your password for reads.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
