# Migration rehearsals

Every new file `supabase/migrations/<number>_<name>.sql` comes with `supabase/tests/<number>/run.sh`.
CI (`.github/workflows/migration-rehearsal.yml`) runs it on Postgres 17 + PostGIS, as production:

- `run.sh none` must exit **1** and print at least one line starting with `FAIL`: the checks see
  what the migration fixes. The template exits 2 when the rehearsal cannot run (scaffold failed,
  no server, a failed read of `rehearsal._t_fail`), so an infrastructure error does not count as a
  good RED. Its `run_tests` keeps psql's exit code: 3 (a statement of `tests.sql` raised an error,
  with `ON_ERROR_STOP`) prints `FAIL tests.sql raised an error` and exits 1; any other failure (2,
  the connection was lost; 1, psql could not run the file) exits 2, with the message on stderr. A
  copy of the template runs `tests.sql` only through `run_tests`, also in a second pass such as a
  CRLF copy. An error the server raises inside a statement (a statement timeout, out of memory)
  still makes psql exit 3, so it still prints that `FAIL` line.
  A CRLF copy of the migration goes to a temporary file, never into this folder, and is removed on
  every way out:
  `tmp="$(mktemp)" || { echo "could not create a temporary file" >&2; exit 2; }; trap 'rm -f "$tmp"' EXIT`,
  before the copy is written (the same with `mktemp -d` and `rm -rf`), and never a later
  `trap ... EXIT` without it (bash keeps one, the last). Every `exit 2` between the copy and an `rm`
  at the end would leave it. Applying the copy keeps psql's exit code, as `run_tests` does: 3 is a
  `FAIL`, any other failure is exit 2. So does reading what the copy left and writing down a failure:
  a lost read is never "nothing found". The rule is of the rehearsals from 00698 on; the older ones
  were written before it.
  Older runners (their own `val`/`ok`/`ko` helpers) also preserve psql's exit status:
  a failed scaffold, exit 2 (no connection or a lost connection), or exit 126 or higher
  (the client could not execute or was killed) stops the rehearsal with exit 2 and a diagnostic
  on stderr. Exit 0 or 1 from a `-c` check remains an ordinary result: some checks deliberately
  expect SQL errors, such as permission denied. CI runs an older runner only when its migration
  or folder changes; new runners copy the template. The local-only `poi` and `streets` scripts
  predate this contract and still suppress their test pipeline's status; CI does not run them.
- `run.sh supabase/migrations/<file>` must exit **0**: applied twice (idempotent), every check holds.

Before each planned RED or GREEN run, the CI driver drops extra databases and roles so each
runner starts with a clean cluster. **Use a disposable cluster locally** and reset it between
runs if you invoke `run.sh` directly, since roles are shared across databases.

The cleanup only touches a local host (`127.0.0.1`, `localhost` or `::1`) whose `postgres`
database carries the disposable mark; anywhere else the driver exits 2 before sending any
DROP. The workflow marks its container when it starts. To run the driver against a local
disposable cluster, mark it once:

```sh
psql -h 127.0.0.1 -p 5433 -U pgtest -d postgres -c "COMMENT ON DATABASE postgres IS 'tricigo-rehearsal-disposable'"
```

What else CI runs:

- a migration the PR **changes** (allowed by the PR gate with a `Migration edit:` line) and a
  rehearsal folder it touches for an older migration: GREEN only;
- a **pure rename** (same content, the renumbering of a collision): nothing;
- every PR: the template itself, RED and GREEN, as a control of the server and the client;
- every PR: the template and every runner that defines `run_tests`, with a substitute `psql`
  (`scripts/ci/rehearse-changed-migrations.test.mjs`, no server needed): psql failing to run
  `tests.sql` (1, 2, 137) is exit 2 with no `FAIL` line, an error raised by `tests.sql` (3) is a
  `FAIL`. Every script from 00698 on that writes a CRLF copy, by any name and in any file of its
  folder, must check `mktemp` and set the trap above. The trap has to be in that script,
  or in one it loads or that loads it. They also run with no place for a temporary file, and with
  the connection lost just before, at and after the call that gets the copy, for good or for that
  call only: exit 2, no `FAIL` nor `PASS` line of its own, and nothing left behind. 00814, 00834,
  00844, 00851, 00852 and 00855 do not: they need the answers of a real server to get to their copy.

A file under `supabase/migrations/` whose name is not `<number>_<name>.sql` fails the check: no
other check would see it.

To start one, copy `_template/` to `<number>/`, paste the live objects into `scaffold.sql`
(`scripts/sql/live-definitions.sql` prints them through the Supabase MCP), and write the checks in
`tests.sql`; a failed check inserts a row into `rehearsal._t_fail`. Do not start from a runner
written in the older style (its own `val`/`ok`/`ko` helpers); use the shared template structure
for new rehearsals.

A migration that really has nothing to rehearse starts with `-- rehearsal-exempt: <reason>`; the
reviewers judge the reason. When the runner exists, it runs anyway.

## Collation: CI and production sort text as en_US

Production databases use `en_US.UTF-8` (measured 2026-11-20), and so does the CI image. The local
clusters CLAUDE.md describes are created with `initdb --no-locale` (collation `C`), which sorts text
differently (en_US ignores `_` and case at the first level). A check that depends on the order of
text must either use `COLLATE "C"` explicitly or be tried on an `en_US.UTF-8` cluster
(`initdb --locale=en_US.UTF-8` on Linux), or it can pass locally and fail in CI.

## Locally

Windows: Postgres portable binaries as in CLAUDE.md, then
`PGBIN=<dir> PGPORT=<port> bash supabase/tests/<number>/run.sh none`.
`node scripts/ci/rehearse-changed-migrations.mjs --base origin/master --head HEAD` runs what CI
would run for the checked-out branch.
