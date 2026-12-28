#!/usr/bin/env bash
# Rehearsal of 00869 (TG-152), from supabase/tests/_template, plus a race between two real sessions,
# negative runs of the migration's own checks and a CRLF copy. No PostGIS needed.
#   supabase/tests/00869/run.sh none                                               -> must FAIL (exit 1)
#   supabase/tests/00869/run.sh supabase/migrations/00869_digits_sms_receipts.sql  -> migration twice + tests: must PASS
# Exit 0 pass, 1 a check failed or the migration failed, 2 the rehearsal could not run.
# Connection: PGHOST (127.0.0.1), PGPORT (5433), PGUSER (pgtest, a superuser), PGBIN (folder of psql).
set -u
export PGCLIENTENCODING=UTF8 LC_MESSAGES=C
DIR="$(cd "$(dirname "$0")" && pwd)"
MIG="${1:?usage: run.sh none|<migration file>}"
BIN="${PGBIN:-/usr/lib/postgresql/16/bin}"
CONN=(-h "${PGHOST:-127.0.0.1}" -p "${PGPORT:-5433}" -U "${PGUSER:-pgtest}")
MAIN="rehearsal_$(basename "$DIR")"; DB="$MAIN"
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

fresh() { # an empty database with the scaffold
  DB="$1"
  "$BIN/psql" "${CONN[@]}" -d postgres -qAt -v ON_ERROR_STOP=1 \
    -c "DROP DATABASE IF EXISTS \"$DB\" WITH (FORCE)" -c "CREATE DATABASE \"$DB\"" >/dev/null || { echo "could not create $DB"; exit 2; }
  db -f "$DIR/scaffold.sql" >/dev/null || { echo "scaffold failed"; exit 2; }
  db -c "CREATE SCHEMA rehearsal; CREATE TABLE rehearsal._t_fail (name text NOT NULL, detail text);
         GRANT USAGE ON SCHEMA rehearsal TO PUBLIC; GRANT INSERT, SELECT ON rehearsal._t_fail TO PUBLIC;" >/dev/null || { echo "could not create rehearsal._t_fail"; exit 2; }
}
# As run_tests: 3 is an error the migration raised; any other failure is of the connection or of the machine.
apply() {
  local rc=0
  db -1 -c "SET SESSION AUTHORIZATION postgres" -f "$1" || rc=$?
  [ "$rc" -eq 0 ] || [ "$rc" -eq 3 ] || { echo "could not apply $(basename "$1") (psql exited $rc)" >&2; exit 2; }
  return "$rc"
}
record() { local why="${2:-}"; db -c "INSERT INTO rehearsal._t_fail VALUES ('$1', '${why//\'/}')" >/dev/null || { echo "could not record a failure" >&2; exit 2; }; }
one() { local v; v=$(db -c "$1") || return; printf '%s' "${v//$'\r'/}"; }
OUT="$(mktemp -d)" || { echo "could not create a temporary folder" >&2; exit 2; }; trap 'rm -rf "$OUT"' EXIT

fresh "$MAIN"
if [ "$MIG" != none ]; then
  # 1st pass in one transaction (as a migration runs), 2nd to prove it is idempotent. As postgres,
  # the scaffold's owner, which is not a superuser (as in production).
  for pass in 1 2; do
    db -1 -c "SET SESSION AUTHORIZATION postgres" -f "$MIG" >/dev/null || { echo "FAIL migration (pass $pass)"; exit 1; }
  done
fi

run_tests || { echo "FAIL tests.sql raised an error"; exit 1; }

if [ "$MIG" != none ]; then
  # R: two receipts of one message at once. A stores the newest and keeps its transaction open; B, older,
  # has to wait for it (seen in pg_stat_activity, no fixed sleeps) and then leaves the row as it is.
  db -c "SELECT rehearsal.sent('race', '+5355530001'); CREATE TABLE rehearsal.go (n int)" >/dev/null || exit 2
  PGAPPNAME=race_a db -c "BEGIN" -c "SELECT public.apply_digits_sms_receipt('race', 2, '2026-12-26T19:00:02.000000000Z', '{}')" \
    -c "DO \$\$ BEGIN FOR i IN 1..400 LOOP EXIT WHEN EXISTS (SELECT 1 FROM rehearsal.go); PERFORM pg_sleep(0.05); END LOOP; END \$\$" -c "COMMIT" > "$OUT/a" 2>&1 & a=$!
  for i in $(seq 1 200); do [ "$(one "SELECT EXISTS (SELECT 1 FROM pg_stat_activity WHERE application_name = 'race_a' AND wait_event = 'PgSleep')")" = t ] && break; sleep 0.05; done
  PGAPPNAME=race_b db -c "SELECT public.apply_digits_sms_receipt('race', 6, '2026-12-26T19:00:01.000000000Z', '{}')" > "$OUT/b" 2>&1 & b=$!
  waited=f
  for i in $(seq 1 200); do
    waited=$(one "SELECT EXISTS (SELECT 1 FROM pg_stat_activity WHERE application_name = 'race_b' AND wait_event_type = 'Lock')")
    [ "$waited" = t ] && break; sleep 0.05
  done
  db -c "INSERT INTO rehearsal.go VALUES (1)" >/dev/null || exit 2
  wait "$a"; wait "$b"
  [ "$waited" = t ] || record "R1 the second receipt waits for the first" "$(head -c 200 "$OUT/b")"
  [ "$(one "SELECT status FROM public.sms_deliveries WHERE request_id = 'race'")" = delivered ] || record "R2 an older receipt that waited does not replace the newer one" "$(head -c 200 "$OUT/b")"

  # N: the migration refuses, by itself, what would leave it half done. Each line edits a copy.
  refuses() { # $1 name, $2 text the error has to carry, $3 SQL before (as postgres), $4 sed over the file
    local err
    fresh "${MAIN}_neg"
    db -c "SET ROLE postgres; $3" >/dev/null || { echo "could not prepare $1"; exit 2; }
    sed "$4" "$MIG" > "$OUT/copy.sql"
    if [ -n "$4" ] && cmp -s "$OUT/copy.sql" "$MIG"; then DB="$MAIN"; record "$1" "the edit changed nothing"; return; fi
    if err=$(apply "$OUT/copy.sql" 2>&1); then DB="$MAIN"; record "$1" "it was applied"; return; fi
    DB="$MAIN"
    case "$err" in *"$2"*) ;; *) record "$1" "$(printf '%s' "$err" | grep -m1 ERROR)" ;; esac
  }
  refuses "N1 refuses another body of the watchdog" "is not the body" "DO \$x\$ BEGIN EXECUTE replace(pg_get_functiondef('public.check_sms_delivery_rate()'::regprocedure), 'LIMIT 50', 'LIMIT 51'); END \$x\$" ""
  refuses "N2 refuses to end with the function open to clients" "a client can execute" "" "/^REVOKE ALL ON FUNCTION public.apply_digits_sms_receipt/d"
  refuses "N3 refuses to end without the GRANT of service_role" "service_role cannot execute" "" "s/^GRANT \(EXECUTE ON FUNCTION public.apply_digits_sms_receipt.*\) TO service_role;/REVOKE \1 FROM service_role;/"
  refuses "N4 refuses to end as SECURITY DEFINER" "must not be SECURITY DEFINER" "" "s/^ LANGUAGE plpgsql/ LANGUAGE plpgsql SECURITY DEFINER/"
  refuses "N5 refuses a function that does not answer as it should" "apply_digits_sms_receipt answered" "" "s/WHEN 6 THEN 'un_delivered' END;/WHEN 5 THEN 'un_delivered' END;/"

  # N6: a copy with Windows line endings (pasted into the SQL Editor) passes the same checks.
  fresh "${MAIN}_crlf"; sed 's/$/\r/' "$MIG" > "$OUT/crlf.sql"
  if apply "$OUT/crlf.sql" >/dev/null && run_tests; then
    crlf=$(one "SELECT count(*) || coalesce(' ' || min(name), '') FROM rehearsal._t_fail") || { echo "could not read what the CRLF copy left" >&2; exit 2; }; DB="$MAIN"
    [ "$crlf" = 0 ] || record "N6 a CRLF copy passes the same checks" "$crlf"
  else DB="$MAIN"; record "N6 a CRLF copy applies and its checks run"; fi
  "$BIN/psql" "${CONN[@]}" -d postgres -qAt -c "DROP DATABASE IF EXISTS \"${MAIN}_neg\" WITH (FORCE)" -c "DROP DATABASE IF EXISTS \"${MAIN}_crlf\" WITH (FORCE)" >/dev/null 2>&1
fi
# No pipe here: a failed read must stop the script, never look like "no failures".
fails=$(db -c "SELECT name || coalesce(': ' || detail, '') FROM rehearsal._t_fail ORDER BY 1") || { echo "could not read rehearsal._t_fail"; exit 2; }
fails=${fails//$'\r'/}
"$BIN/psql" "${CONN[@]}" -d postgres -qAt -c "DROP DATABASE IF EXISTS \"$DB\" WITH (FORCE)" >/dev/null 2>&1
if [ -n "$fails" ]; then
  while IFS= read -r line; do echo "FAIL $line"; done <<< "$fails"
  exit 1
fi
echo "PASS"
