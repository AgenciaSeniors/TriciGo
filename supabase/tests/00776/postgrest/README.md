# PostgREST rehearsal of the panel lists (TG-145 C, review reservation R1)

A disposable PostgreSQL database plus a local PostgREST, synthetic rows only. Nothing here talks to
production or to any Supabase project. The real services (`adminService.getUsersPage/getUsersTotal`,
`panelReadService.getRidesPage/getRidesTotal`) build every request through supabase-js, so the URLs,
`or=(...)` groups, quoting and `Prefer: count=exact` HEADs are exactly what the panel sends.

## Files

- `setup.sql`: after `../scaffold.sql` and the 00776 migration. The `authenticator` role, Supabase's
  `auth.uid()` (reads `request.jwt.claims`, which PostgREST 12 sets), `statement_timeout` 8 s on
  `authenticated`, and the rows of the plan's cases U2, U3, T1, R1-R4 plus 1,100 "Masa Persona" people
  with one ride each (a broad term over 1,000 matches).
- `rehearsal.test.ts` + `vitest.config.mts`: the cases. Writes `results.md` and `results.json`
  (every request: method, decoded URL, `Prefer`, HTTP status, `Content-Range`). Not part of `pnpm test`.
- `plans.mjs`: asks PostgREST itself (`db-plan-enabled`) for `EXPLAIN (ANALYZE, BUFFERS)` of the exact
  recorded URLs, as the admin: the row fetch (GET) and the count (the HEAD URL sent as GET with
  `Prefer: count=exact`). Writes `out/plans.txt`.
- `scale.sql` (optional): adds 100,000 users and 100,000 rides to measure how the counts grow.
- `diag.sql` (optional): times the rides search and a users count as the admin, then the same with the
  two users policies that call `is_admin()` per row wrapped in `(SELECT ...)`, inside a transaction
  that is rolled back.
- `run.sh`: builds the database, starts PostgREST, runs the cases and the plans, stops PostgREST.

## Run

Needs PostgreSQL 16 server binaries, a local superuser, the PostgREST binary and `pnpm install`.

```bash
# PostgreSQL (as in CLAUDE.md: a non-root user, data dir in its home)
useradd -m pgtest
su pgtest -c "/usr/lib/postgresql/16/bin/initdb -D ~/data -U pgtest -A trust -E UTF8 --locale=C.UTF-8 && \
  /usr/lib/postgresql/16/bin/pg_ctl -D ~/data -o '-p 5433 -c listen_addresses=127.0.0.1 -c unix_socket_directories=/tmp' -l ~/pg.log -w start"
# PostgREST 12.2.3, the static binary of the official release
curl -sSLO https://github.com/PostgREST/postgrest/releases/download/v12.2.3/postgrest-v12.2.3-linux-static-x64.tar.xz
tar -xf postgrest-v12.2.3-linux-static-x64.tar.xz   # sha256 of the archive used: 9f71269e61ac3a940281e93ff415760f5957e430e475ba4c3889f3ede7d5527c
# The rehearsal (exit 0 = every case passed)
POSTGREST=$PWD/postgrest bash supabase/tests/00776/postgrest/run.sh
# Optional: scale and diagnosis, on the database run.sh left behind
psql -h 127.0.0.1 -p 5433 -U pgtest -d rehearsal_00776_postgrest -f supabase/tests/00776/postgrest/scale.sql
POSTGREST_CONF=supabase/tests/00776/postgrest/out/postgrest.conf; ./postgrest "$POSTGREST_CONF" &
REHEARSAL_JWT_SECRET="rehearsal-$(printf 'x%.0s' $(seq 1 40))" node supabase/tests/00776/postgrest/plans.mjs > supabase/tests/00776/postgrest/out/plans-scale.txt
psql -h 127.0.0.1 -p 5433 -U pgtest -d rehearsal_00776_postgrest -f supabase/tests/00776/postgrest/diag.sql
```

Differences from production to keep in mind: PostgreSQL 16 here (production runs 17), `C.UTF-8`
here (production `en_US.UTF-8`), no Supabase gateway (the test strips `/rest/v1` itself, as Kong
does), and `db-max-rows = 1000` set by hand as on Supabase. The JWT secret is built at run time and
is local only.
