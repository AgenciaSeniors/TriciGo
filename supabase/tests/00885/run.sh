#!/usr/bin/env bash
# Rehearsal of migration 00885, with the two-connection race of 00793 (section C) on submit_fleet_request and
# on change_fleet (D), and the proof that the cases of late.sql find what they are for (N).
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

# C. two connections race on one request id. Session 1 saves the request and holds
# its transaction open; session 2 sends the same id while session 1 is still
# open, so it waits for the lock of their owner. C0 proves that wait happened: session 2
# was seen in a Lock wait with session 1 among its blockers (pg_blocking_pids)
# before session 1 ended. Without that observation the race did not run
# concurrently and C0 fails (RACE_SEQUENTIAL=1 forces that, as a negative
# control). C1 to C3: session 1 commits, session 2 must answer with the same
# account. C4 to C6: session 1 rolls back, session 2 must become the one that
# registers. Both end with one account for the owner.
# Each call of the race prints the account id it got (or ERR) to a file.
RACE="$(mktemp -d)"
HOLD=5 # seconds session 1 keeps its transaction open after the request
submit() { # $1 owner uuid, $2 request id
  echo "SELECT coalesce((public.submit_fleet_request('$1'::uuid, '$2'::uuid, '{\"name\":\"Carrera\",\"contact_phone\":\"+5351111111\"}', '{\"name\":\"Carrera\"}', '[{\"driver_name\":\"Yoel\",\"driver_phone\":\"52345678\"}]'))->>'account_id', 'NOID')"
}
race_call() { # $1 owner uuid, $2 its query, $3 "commit"|"rollback", $4 sleep seconds, $5 out file, $6 application_name
  PGAPPNAME="$6" db -c "BEGIN;
         SET LOCAL ROLE authenticated;
         SELECT set_config('request.jwt.claim.sub', '$1', true);
         $2;
         SELECT pg_sleep($4);
         $3;" > "$5" 2>/dev/null || echo ERR > "$5"
}
# Polls until $1 (a query answering one value) prints $2, up to ~HOLD seconds.
wait_for() {
  local got
  for _ in $(seq 1 $((HOLD * 10 - 5))); do
    got=$(db -c "$1" 2>/dev/null) || got=
    [ "$got" = "$2" ] && return 0
    sleep 0.1
  done
  return 1
}
race_pair() { # $1 owner, $2 query, $3 first session ends with commit|rollback, $4 label, $5 query of the second one ($2)
  race_call "$1" "$2" "$3" "$HOLD" "$RACE/a" "race_a_$4" &
  local a=$!
  # Session 1 holds the lock once it is sleeping (the request came before the sleep).
  local a_ready=no
  wait_for "SELECT count(*) FROM pg_stat_activity WHERE application_name = 'race_a_$4' AND wait_event = 'PgSleep'" 1 && a_ready=yes
  if [ "${RACE_SEQUENTIAL:-0}" = 1 ]; then wait "$a"; fi
  race_call "$1" "${5:-$2}" commit 0 "$RACE/b" "race_b_$4" &
  local b=$!
  # Proof of concurrency: session 2 waits on a lock that session 1 holds.
  local blocked=no
  [ "$a_ready" = yes ] && wait_for "SELECT count(*) FROM pg_stat_activity b, pg_stat_activity a
      WHERE b.application_name = 'race_b_$4' AND a.application_name = 'race_a_$4'
        AND b.wait_event_type = 'Lock' AND a.pid = ANY (pg_blocking_pids(b.pid))" 1 && blocked=yes
  wait "$a" 2>/dev/null; wait "$b"
  echo "$a_ready $blocked" > "$RACE/sync_$4"
}
check_sync() { # $1 label, $2 check name
  local s; s=$(cat "$RACE/sync_$1" 2>/dev/null)
  [ "$s" = "yes yes" ] || record "$2" "session 1 sleeping and session 2 blocked by it: got '${s:-nothing}'"
}
record() { db -c "INSERT INTO rehearsal._t_fail VALUES ($(printf "%s" "$1" | sed "s/'/''/g; s/.*/'&'/"), $(printf "%s" "$2" | sed "s/'/''/g; s/.*/'&'/"))" >/dev/null; }

# Two people of the scaffold who have nothing else.
race_pair a8850000-0000-4000-8000-000000000004 "$(submit a8850000-0000-4000-8000-000000000004 11111111-1111-4111-8111-111111111111)" commit c
check_sync c "C0 the commit race ran concurrently: the second session waited on the first one's lock"
a=$(grep -Eo '[0-9a-f-]{36}|ERR|NOID' "$RACE/a" | tail -1); b=$(grep -Eo '[0-9a-f-]{36}|ERR|NOID' "$RACE/b" | tail -1)
[ -n "$a" ] && [ "$a" != ERR ] && [ "$a" != NOID ] || record "C1 the first racing session registered an account" "got ${a:-nothing}"
[ "$b" = "$a" ] || record "C2 the second session, which waited, got the same account" "first ${a:-nothing}, second ${b:-nothing}"
n=$(db -c "SELECT count(*) FROM public.corporate_accounts WHERE created_by = 'a8850000-0000-4000-8000-000000000004'") || n=?
[ "$n" = 1 ] || record "C3 the race left exactly one account" "got $n"
d=$(db -c "SELECT count(*) FROM public.fleet_members fm JOIN public.driver_fleets df ON df.id = fm.fleet_id JOIN public.corporate_accounts ca ON ca.id = df.corporate_account_id WHERE ca.created_by = 'a8850000-0000-4000-8000-000000000004'") || d=?
[ "$d" = 1 ] || record "C3 with its driver once" "got $d"

race_pair a8850000-0000-4000-8000-000000000005 "$(submit a8850000-0000-4000-8000-000000000005 22222222-2222-4222-8222-222222222222)" rollback r
check_sync r "C0 the rollback race ran concurrently: the second session waited on the first one's lock"
b=$(grep -Eo '[0-9a-f-]{36}|ERR|NOID' "$RACE/b" | tail -1)
[ -n "$b" ] && [ "$b" != ERR ] && [ "$b" != NOID ] || record "C4 after the first session rolled back, the second registered" "got ${b:-nothing}"
n=$(db -c "SELECT count(*) FROM public.corporate_accounts WHERE created_by = 'a8850000-0000-4000-8000-000000000005'") || n=?
[ "$n" = 1 ] || record "C5 the rolled-back race left exactly one account" "got $n"
r=$(db -c "SELECT count(*) FROM public.corporate_request_receipts r JOIN public.corporate_accounts a ON a.id = r.account_id
           WHERE r.owner_id = 'a8850000-0000-4000-8000-000000000005' AND r.request_id = '22222222-2222-4222-8222-222222222222'" 2>/dev/null) || r=0
[ "$r" = 1 ] || record "C6 the surviving receipt points at that account" "got $r"

if [ "$MIG" != none ]; then
  # D. two changes of one fleet on the same version, at the same time. The second one waits for the first, and
  # then it is on an old version: it writes nothing.
  fleet=$(db -c "SELECT df.id FROM public.driver_fleets df JOIN public.corporate_accounts ca ON ca.id = df.corporate_account_id WHERE ca.created_by = 'a8850000-0000-4000-8000-000000000004'")
  seen=$(db -c "SELECT last_change FROM public.driver_fleets WHERE id = '$fleet'")
  city() { echo "SELECT coalesce(r ->> 'error', 'done') FROM public.change_fleet('$fleet', gen_random_uuid(), ARRAY['$seen']::uuid[], 'details', NULL, '{\"city\":\"$1\"}') r"; }
  race_pair a8850000-0000-4000-8000-000000000004 "$(city Primera)" commit d "$(city Segunda)"
  check_sync d "D0 the race of two changes ran concurrently: the second waited on the first one's lock"
  a=$(grep -Eo 'done|changed|ERR' "$RACE/a" | tail -1); b=$(grep -Eo 'done|changed|ERR' "$RACE/b" | tail -1)
  c=$(db -c "SELECT city FROM public.driver_fleets WHERE id = '$fleet'") || c=?
  [ "$a $b $c" = "done changed Primera" ] || record "D1 of two changes at once on one version only the first is written" "got ${a:-nothing}, ${b:-nothing}, $c"

  # N. without the comparison of versions, the late copy undoes what came after it: late.sql has to see it.
  before=$(db -c "SELECT count(*) FROM rehearsal._t_fail") || { echo "could not read rehearsal._t_fail"; exit 2; }
  if [ "$before" = 0 ]; then
    db -c "DO \$n\$ DECLARE d text := pg_get_functiondef('public.change_fleet(uuid,uuid,uuid[],text,uuid,jsonb)'::regprocedure);
             g constant text := 'IF (v_fleet.last_change = ANY (p_seen)) IS NOT TRUE THEN';
           BEGIN ASSERT length(d) - length(replace(d, g, '')) = length(g), 'the comparison is not there once'; EXECUTE replace(d, g, 'IF false THEN'); END \$n\$" >/dev/null || { echo "could not take the comparison out"; exit 2; }
    db -f "$DIR/late.sql" >/dev/null || { echo "could not run late.sql without the comparison"; exit 2; }
    saw=$(db -c "SELECT string_agg(DISTINCT left(name, 2), ' ' ORDER BY left(name, 2)) FROM rehearsal._t_fail WHERE name LIKE '%A arrives the last and B stays%'") || saw=?
    db -c "TRUNCATE rehearsal._t_fail" >/dev/null
    # L7 and L8 are safe by themselves too: who was taken out is not there any more.
    [ "$saw" = "L1 L2 L3 L4 L5 L6" ] || record "N1 without the comparison of versions the late copy is written" "seen in: ${saw:-nothing}"
  fi
fi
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
