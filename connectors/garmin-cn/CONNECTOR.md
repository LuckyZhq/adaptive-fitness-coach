# Garmin Connect CN (custom.garmin-cn)

Read-only access to a China-region Garmin Connect account
(`connect.garmin.cn`) via `garminconnect==0.3.11` with `is_cn=True`.
Verified working on 2026-12-07.

## Auth

- No password is stored. OAuth tokens live in `private/garth/garmin_tokens.json`
  (dir `private/` is mode 700, file 600, both gitignored).
- Tokens are generated once on the user's own PC with `make_garmin_token.py`
  (local hidden password input), then the token folder is copied into this
  connector's `private/garth/` directory.
- If reads start failing with auth errors, the tokens have likely expired:
  re-run `make_garmin_token.py` and replace `private/garth/` with the fresh
  token folder. Never ask for the account password in chat.
- Cloud-browser login to `sso.garmin.cn` does not work: Cloudflare bot check
  loops on datacenter IPs (verified 2026-12-07). Do not retry that route.

## Helper

Run from this connector's directory with its venv:

```text
.venv/bin/python bin/garmin_cn.py status
.venv/bin/python bin/garmin_cn.py summary --date YYYY-MM-DD
.venv/bin/python bin/garmin_cn.py sleep --date YYYY-MM-DD
.venv/bin/python bin/garmin_cn.py activities --start YYYY-MM-DD --end YYYY-MM-DD
```

- `summary`: user summary (steps, distance, kcal, resting HR, stress, Body
  Battery), stats, heart rates, body battery for one day.
- `sleep`: sleep DTO, HRV summary, training readiness for one date. Sleep for
  date D is the night ending on D.
- `activities`: slim activity list for a date range.
- Output is raw JSON and can be large; save to a file and extract fields.
- Each call resumes from tokens and may take 5-20 seconds. Read-only only:
  never call write methods from the library.
