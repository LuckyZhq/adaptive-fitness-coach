#!/usr/bin/env python3
"""Append-only advice log for adaptive-fitness-coach (v0.2).

Restored from the original technical plan: every recommendation the
coach makes is logged with the inputs it rested on, the script flags,
the skill and plan versions, and — later — what the user actually did.
Starts at shadow-running, not at go-live. Contract: references/data-contract.md.

Usage:
  advice_log.py --file advice.jsonl add '<json entry>'
  advice_log.py --file advice.jsonl list [--open]   # --open = no user_action yet

Stdlib only. Entries are never edited; a follow-up is a new entry with
"followup_of": "<advice_id>".
"""

import json
import os
import sys
import uuid
from datetime import datetime, timezone

REQUIRED = ("skill_version", "recommendation")


def load(path):
    if not os.path.exists(path):
        return []
    out = []
    with open(path, encoding="utf-8") as f:
        for line in f:
            line = line.strip()
            if line:
                out.append(json.loads(line))
    return out


def main():
    args = sys.argv[1:]
    if "--file" not in args or len(args) < 3:
        print(__doc__)
        return 2
    path = args[args.index("--file") + 1]
    cmd = args[-1] if args[-1] in ("list",) else args[args.index("--file") + 2]
    if cmd == "add":
        entry = json.loads(args[-1])
        missing = [k for k in REQUIRED if k not in entry]
        if missing:
            print(f"missing required fields: {missing}")
            return 2
        entry.setdefault("advice_id", uuid.uuid4().hex[:12])
        entry.setdefault("logged_at", datetime.now(timezone.utc).isoformat())
        os.makedirs(os.path.dirname(os.path.abspath(path)), exist_ok=True)
        with open(path, "a", encoding="utf-8") as f:
            f.write(json.dumps(entry, ensure_ascii=False) + "\n")
        print(entry["advice_id"])
        return 0
    if cmd == "list":
        entries = load(path)
        if "--open" in args:
            closed = {e.get("followup_of") for e in entries}
            entries = [e for e in entries
                       if not e.get("user_action") and e["advice_id"] not in closed]
        print(json.dumps(entries, ensure_ascii=False, indent=2))
        return 0
    print(__doc__)
    return 2


if __name__ == "__main__":
    sys.exit(main())
