# TG-145 C: independent run of the 00776 PostgREST rehearsal (2026-12-18)

The cross-review of PR #1545 asked for someone other than the author to run the disposable PostgREST
rehearsal again. This is that run. It used synthetic data only and a local PostgreSQL. No Supabase
project and no production database was touched.

- Commit tested: `11711d8f00e7c8a7b0c8d3bd87c1ce26b9a28e0b` (branch `claude/tg145c-panel-lists-impl-u46s9s`)
- Where: a fresh Linux cloud container (kernel 6.18), Node v22.23.5, pnpm 9.15.4, PostgreSQL 16 from
  `/usr/lib/postgresql/16/bin`, PostgREST 12.2.3

## Commands

The README (`supabase/tests/00776/postgrest/README.md`) was followed step by step. There was one
difference: the PostgREST archive was downloaded and unpacked in a separate scratch folder, not in
the checkout, and `POSTGREST` pointed there.

```bash
git checkout -B claude/tg145c-postgrest-recheck 11711d8f00e7c8a7b0c8d3bd87c1ce26b9a28e0b

useradd -m pgtest
su pgtest -c "/usr/lib/postgresql/16/bin/initdb -D ~/data -U pgtest -A trust -E UTF8 --locale=C.UTF-8 && \
  /usr/lib/postgresql/16/bin/pg_ctl -D ~/data -o '-p 5433 -c listen_addresses=127.0.0.1 -c unix_socket_directories=/tmp' -l ~/pg.log -w start"
# -> server started

curl -sSLO https://github.com/PostgREST/postgrest/releases/download/v12.2.3/postgrest-v12.2.3-linux-static-x64.tar.xz
sha256sum postgrest-v12.2.3-linux-static-x64.tar.xz
# -> 9f71269e61ac3a940281e93ff415760f5957e430e475ba4c3889f3ede7d5527c (same as the README)
tar -xf postgrest-v12.2.3-linux-static-x64.tar.xz
./postgrest --version   # -> PostgREST 12.2.3

CI=true pnpm install --frozen-lockfile   # exit 0, lockfile unchanged

POSTGREST=<scratch>/postgrest bash supabase/tests/00776/postgrest/run.sh
bash supabase/tests/00776/run.sh none
bash supabase/tests/00776/run.sh supabase/migrations/00776_panel_ride_search.sql
```

## Results

| Command | Exit code | Last line |
|---|---|---|
| `postgrest/run.sh` | **0** | `PASS` (vitest: `Test Files 1 passed (1)`, `Tests 1 passed (1)`) |
| `run.sh none` | **1** | `FAIL 00 the migration creates public.panel_ride_search` |
| `run.sh supabase/migrations/00776_panel_ride_search.sql` | **0** | `PASS` |

The only other output was the `NOTICE: database ... does not exist, skipping` from the first `DROP
DATABASE IF EXISTS` and npm's message about a new version.

## Fresh `results.json` compared with the committed one

- **The files are byte-for-byte identical.** `cmp` found no difference. The run rewrote the file
  (its mtime matches the test run), and `git status` still showed it unchanged. The same is true of
  `results.md`.
- Compared field by field: **148 requests in both** (74 cases). For every request the method,
  URL, `Prefer`, HTTP status and `Content-Range` are the same. The `ids`, `total` and `hasMore` of
  each case are also the same. `results.json` has no timing fields.
- **HEAD requests answered 206: 8.** Their `Content-Range` totals are `0-999/1100`,
  `0-999/1190` and `0-999/1194`. Every other HEAD returned 200.

`out/plans.txt` was also rewritten. Once the lines that only carry timings are removed (`round
trip`, `Time`/`time=`, `Buffers`, `Planning`, `Execution`, `I/O`), it is identical to the
committed file: same queries, same plan nodes. The fresh copy was not committed: only the timings
changed.

## Not done

The optional `scale.sql` and `diag.sql` steps were not run. The task did not ask for them.
