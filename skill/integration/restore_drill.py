#!/usr/bin/env python3
"""Restore drill: load a fitness-space backup into an ISOLATED sqlite mirror
(never the production space), validate rows against the importdailyhealth
action schema ranges, read everything back and compare hashes."""
import hashlib, json, sqlite3, sys, os
src = sys.argv[1]
outdir = os.path.dirname(os.path.abspath(src)) + "/../restore-drill2"
os.makedirs(outdir, exist_ok=True)
db = os.path.join(outdir, "restored.sqlite")
if os.path.exists(db): os.remove(db)
data = json.load(open(src, encoding="utf-8"))
RANGES = {"avgStress":(-100,100),"awakeSec":(0,86400),"bbCharged":(0,100),"bbDrained":(0,100),
"bbHigh":(0,100),"bbLow":(0,100),"deepSec":(0,86400),"distanceM":(0,500000),"garminSteps":(0,200000),
"hrvMs":(0,500),"hrvWeeklyMs":(0,500),"lightSec":(0,86400),"maxHr":(20,240),"remSec":(0,86400),
"restingHr":(20,220),"sleepScore":(0,100),"sleepSec":(0,86400),"activeKcal":(0,20000),"totalKcal":(0,20000)}
errors = []
for row in data["health"]:
    for k,(lo,hi) in RANGES.items():
        v = row.get(k)
        if v is not None and not (lo <= v <= hi): errors.append(f"{row['date']}.{k}={v} out of [{lo},{hi}]")
con = sqlite3.connect(db)
TABLES = ("health", "measurements", "checkins",
          "exerciseSets", "feedback", "adviceLog")
for tbl in TABLES:
    con.execute(f'CREATE TABLE "{tbl}" (k TEXT PRIMARY KEY, payload TEXT)')
def rowkey(tbl, r):
    if tbl in ("health", "measurements", "checkins"):
        return r["date"]
    if tbl in ("exerciseSets", "feedback"):
        return r["record_id"]
    if tbl == "adviceLog":
        return r["advice_id"]
    return json.dumps(r, sort_keys=True)
for tbl in TABLES:
    for r in data.get(tbl) or []:
        con.execute(f'INSERT INTO "{tbl}" VALUES (?,?)',
                    (rowkey(tbl, r), json.dumps(r, sort_keys=True)))
con.commit()
def canon(rows): return hashlib.sha256(json.dumps(rows, sort_keys=True, ensure_ascii=False).encode()).hexdigest()
back = {}
for tbl in TABLES:
    back[tbl] = [json.loads(p) for (p,) in con.execute(f'SELECT payload FROM "{tbl}" ORDER BY k')]
orig = {t: sorted((data.get(t) or []), key=lambda r: rowkey(t, r)) for t in TABLES}
result = {"backup_file": os.path.basename(src), "schema_range_errors": errors,
          "tables": {t: {"rows": len(back[t]), "hash_match": canon(back[t]) == canon(orig[t])} for t in orig},
          "restore_db": db}
print(json.dumps(result, ensure_ascii=False, indent=2))
