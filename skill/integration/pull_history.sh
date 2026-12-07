#!/bin/bash
# Read-only Garmin CN history pull: summary + sleep per day. Skips files that exist.
# Adjust these three paths to your checkout layout (or set the env vars).
PY=${GARMIN_CN_PY:-../../connectors/garmin-cn/.venv/bin/python}
HELPER=${GARMIN_CN_HELPER:-../../connectors/garmin-cn/bin/garmin_cn.py}
RAW=${ADAPTIVE_FITNESS_RAW:-./raw}
mkdir -p "$RAW"
d=${1:-2026-01-01}          # start date (YYYY-MM-DD)
end=$(date -d "$d + 59 days" +%F)
while [ "$d" != "$(date -d "$end + 1 day" +%F)" ]; do
  for kind in summary sleep; do
    f="$RAW/$kind-$d.json"
    if [ ! -s "$f" ]; then
      timeout 120 "$PY" "$HELPER" $kind --date "$d" > "$f" 2>>"$RAW/pull-errors.log" || echo "FAIL $kind $d" >> "$RAW/pull-errors.log"
    fi
  done
  d=$(date -d "$d + 1 day" +%F)
done
echo "PULL DONE $(ls $RAW/summary-*.json | wc -l) summaries, $(ls $RAW/sleep-*.json | wc -l) sleeps"
