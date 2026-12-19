#!/usr/bin/env bash
# Rehearsal of migration 00793, with a two-connection race (section C).
# Rehearsal of one migration. Copy this folder to supabase/tests/<number>/ and fill scaffold.sql
# (the live objects the migration touches, copied from production) and tests.sql (checks that
# record what does not hold in rehearsal._t_fail, a schema of its own so the table never counts as
# one of the migration's objects in public).
#   supabase/tests/<number>/run.sh none                         -> scaffold + tests: must FAIL (exit 1)
#   supabase/tests/<number>/run.sh supabase/migrations/<file>   -> scaffold + migration twice + tests: must PASS
# Exit 0 pass, 1 a check failed or the migration failed, 2 the rehearsal could not run.
# Connection: PGHOST (127.0.0.1), PGPORT (5433), PGUSER (pgtest, a superuser), PGBIN (folder of psql).
set -u
export PGCLIENTENCODING=UTF8 LC_MESSAGES=C
DIR="$(cd "$(dirname "$0")" && pwd)"
MIG="${1:?usage: run.sh none|<migration file>}"
BIN="${PGBIN:-/usr/lib/postgresql/16/bin}"
CONN=(-h "${PGHOST:-127.0.0.1}" -p "${PGPORT:-5433}" -U "${PGUSER:-pgtest}")
DB="rehearsal_$(basename "$DIR")"
db() { "$BIN/psql" "${CONN[@]}" -d "$DB" -qAt -v ON_ERROR_STOP=1 "$@"; }
# Run tests.sql. psql exits 3 when a statement of it raised an error (ON_ERROR_STOP): that is a
# result, and run_tests returns 3. Any other failure (2: the connection was lost; 1: psql could not
# run the file) means the rehearsal could not run, so it stops the script with exit 2 and the
# message on stderr: exit 1 with a FAIL line is what CI takes as the expected RED. Call it
# directly, never inside $( ), where exit only leaves the subshell.
run_tests() {
  local rc=0
  db -f "$DIR/tests.sql" >/dev/null || rc=$?
  [ "$rc" -eq 0 ] || [ "$rc" -eq 3 ] || { echo "could not run tests.sql (psql exited $rc)" >&2; exit 2; }
  return "$rc"
}

"$BIN/psql" "${CONN[@]}" -d postgres -qAt -v ON_ERROR_STOP=1 \
  -c "DROP DATABASE IF EXISTS \"$DB\" WITH (FORCE)" -c "CREATE DATABASE \"$DB\"" >/dev/null || { echo "could not create $DB"; exit 2; }
db -f "$DIR/scaffold.sql" >/dev/null || { echo "scaffold failed"; exit 2; }
db -c "CREATE SCHEMA rehearsal; CREATE TABLE rehearsal._t_fail (name text NOT NULL, detail text);
       GRANT USAGE ON SCHEMA rehearsal TO PUBLIC; GRANT INSERT, SELECT ON rehearsal._t_fail TO PUBLIC;" >/dev/null || { echo "could not create rehearsal._t_fail"; exit 2; }

if [ "$MIG" != none ]; then
  # 1st pass in one transaction (as a migration runs), 2nd to prove it is idempotent. As postgres,
  # the scaffold's owner, which is not a superuser (as in production).
  for pass in 1 2; do
    db -1 -c "SET SESSION AUTHORIZATION postgres" -f "$MIG" >/dev/null || { echo "FAIL migration (pass $pass)"; exit 1; }
  done
fi

run_tests || { echo "FAIL tests.sql raised an error"; exit 1; }

# C. two connections race on one request id. Session 1 claims the id and holds
# its transaction open; session 2 sends the same id while session 1 is still
# open, so it waits on the unique index. C1 to C3: session 1 commits, session 2
# must answer with the same account. C4 to C6: session 1 rolls back, session 2
# must become the one that registers. Both end with one account for the owner.
# Each call of the race prints the account id it got (or ERR) to a file.
RACE="$(mktemp -d)"
race_call() { # $1 owner uuid, $2 request id, $3 "commit"|"rollback", $4 sleep seconds, $5 out file
  db -c "BEGIN;
         SET LOCAL ROLE authenticated;
         SELECT set_config('request.jwt.claim.sub', '$1', true);
         SELECT coalesce((public.submit_corporate_client_request_keyed('$1'::uuid, '$2'::uuid, 'Carrera', '+5351111111', NULL, NULL, '08:00', '18:00', '{\"sector\":\"salud\"}'::jsonb))->>'id', 'NOID');
         SELECT pg_sleep($4);
         $3;" > "$5" 2>/dev/null || echo ERR > "$5"
}
race_pair() { # $1 owner, $2 request id, $3 first session ends with commit|rollback
  race_call "$1" "$2" "$3" 2 "$RACE/a" &
  local a=$!
  # Session 2 starts once session 1 holds the claim (its pg_sleep is running).
  for _ in $(seq 1 50); do
    held=$(db -c "SELECT count(*) FROM pg_stat_activity WHERE datname = current_database() AND query LIKE '%pg_sleep(2)%' AND pid <> pg_backend_pid()") || held=0
    [ "$held" = "1" ] && break
    sleep 0.1
  done
  race_call "$1" "$2" commit 0 "$RACE/b" &
  local b=$!
  wait "$a"; wait "$b"
}
record() { db -c "INSERT INTO rehearsal._t_fail VALUES ($(printf "%s" "$1" | sed "s/'/''/g; s/.*/'&'/"), $(printf "%s" "$2" | sed "s/'/''/g; s/.*/'&'/"))" >/dev/null; }

# Two fresh customers, so the counts below only see the race.
db -c "INSERT INTO public.users (id, role, full_name) VALUES
         ('eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee', 'customer', 'Eva'),
         ('ffffffff-ffff-4fff-8fff-ffffffffffff', 'customer', 'Fede')
       ON CONFLICT DO NOTHING" >/dev/null 2>&1 || { echo "could not seed the race users"; exit 2; }

race_pair eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee 11111111-1111-4111-8111-111111111111 commit
a=$(grep -Eo '[0-9a-f-]{36}|ERR|NOID' "$RACE/a" | tail -1); b=$(grep -Eo '[0-9a-f-]{36}|ERR|NOID' "$RACE/b" | tail -1)
[ -n "$a" ] && [ "$a" != ERR ] && [ "$a" != NOID ] || record "C1 the first racing session registered an account" "got ${a:-nothing}"
[ "$b" = "$a" ] || record "C2 the second session, which waited, got the same account" "first ${a:-nothing}, second ${b:-nothing}"
n=$(db -c "SELECT count(*) FROM public.corporate_accounts WHERE created_by = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee'") || n=?
[ "$n" = 1 ] || record "C3 the race left exactly one account" "got $n"

race_pair ffffffff-ffff-4fff-8fff-ffffffffffff 22222222-2222-4222-8222-222222222222 rollback
b=$(grep -Eo '[0-9a-f-]{36}|ERR|NOID' "$RACE/b" | tail -1)
[ -n "$b" ] && [ "$b" != ERR ] && [ "$b" != NOID ] || record "C4 after the first session rolled back, the second registered" "got ${b:-nothing}"
n=$(db -c "SELECT count(*) FROM public.corporate_accounts WHERE created_by = 'ffffffff-ffff-4fff-8fff-ffffffffffff'") || n=?
[ "$n" = 1 ] || record "C5 the rolled-back race left exactly one account" "got $n"
r=$(db -c "SELECT count(*) FROM public.corporate_request_receipts r JOIN public.corporate_accounts a ON a.id = r.account_id
           WHERE r.owner_id = 'ffffffff-ffff-4fff-8fff-ffffffffffff' AND r.request_id = '22222222-2222-4222-8222-222222222222'" 2>/dev/null) || r=0
[ "$r" = 1 ] || record "C6 the surviving receipt points at that account" "got $r"
rm -rf "$RACE"
# No pipe here: a failed read must stop the script, never look like "no failures".
fails=$(db -c "SELECT name || coalesce(': ' || detail, '') FROM rehearsal._t_fail ORDER BY 1") || { echo "could not read rehearsal._t_fail"; exit 2; }
fails=${fails//$'\r'/}
"$BIN/psql" "${CONN[@]}" -d postgres -qAt -c "DROP DATABASE IF EXISTS \"$DB\" WITH (FORCE)" >/dev/null 2>&1
if [ -n "$fails" ]; then
  while IFS= read -r line; do echo "FAIL $line"; done <<< "$fails"
  exit 1
fi
echo "PASS"
