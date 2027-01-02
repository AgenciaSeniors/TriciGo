#!/usr/bin/env bash
# Rehearsal of 00887 (TG-152), from supabase/tests/00869: the checks, two races between real sessions,
# negative runs of the migration's own checks and a CRLF copy. No PostGIS needed.
#   supabase/tests/00887/run.sh none                                                           -> must FAIL (exit 1)
#   supabase/tests/00887/run.sh supabase/migrations/00887_rescue_undelivered_login_codes.sql  -> migration twice + tests: must PASS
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
  # R: two real sessions at once. A does its part and keeps its transaction open; B has to wait for the row
  # of the code (seen in pg_stat_activity, no fixed sleeps) and then look at it again.
  race() { # $1 name, $2 id of the SMS, $3 phone, $4 what A does
    db -c "DROP TABLE IF EXISTS rehearsal.go; CREATE TABLE rehearsal.go (n int); SELECT rehearsal.texted('$2', '$3'); SELECT rehearsal.failed('$2')" >/dev/null || exit 2
    PGAPPNAME=race_a db -c "BEGIN" -c "$4" \
      -c "DO \$\$ BEGIN FOR i IN 1..400 LOOP EXIT WHEN EXISTS (SELECT 1 FROM rehearsal.go); PERFORM pg_sleep(0.05); END LOOP; END \$\$" -c "COMMIT" > "$OUT/a" 2>&1 & local a=$!
    for i in $(seq 1 200); do [ "$(one "SELECT EXISTS (SELECT 1 FROM pg_stat_activity WHERE application_name = 'race_a' AND wait_event = 'PgSleep')")" = t ] && break; sleep 0.05; done
    PGAPPNAME=race_b db -c "SELECT public.claim_login_code_rescue('$2') ->> 'claimed'" > "$OUT/b" 2>&1 & local b=$!
    local waited=f
    for i in $(seq 1 200); do
      waited=$(one "SELECT EXISTS (SELECT 1 FROM pg_stat_activity WHERE application_name = 'race_b' AND wait_event_type = 'Lock')")
      [ "$waited" = t ] && break; sleep 0.05
    done
    db -c "INSERT INTO rehearsal.go VALUES (1)" >/dev/null || exit 2
    wait "$a"; wait "$b"
    [ "$waited" = t ] || record "$1: the second one waits" "$(head -c 200 "$OUT/b")"
    [ "$(tr -d '\r\n' < "$OUT/b")" = false ] || record "$1" "$(head -c 200 "$OUT/b")"
  }
  race "R1 two receipts at once give the code once" r1 +5355530001 "SELECT public.claim_login_code_rescue('r1') ->> 'claimed'"
  [ "$(tr -d '\r\n' < "$OUT/a")" = true ] || record "R1 the first receipt takes the code" "$(head -c 200 "$OUT/a")"
  race "R2 a receipt does not add an SMS to a resend that started first" r2 +5355530002 "UPDATE public.otp_codes SET expires_at = now() + interval '10 minutes' WHERE phone = '+5355530002'"

  # N: the migration refuses, by itself, what would leave it half done. Each line edits a copy.
  refuses() { # $1 name, $2 text the error has to carry, $3 sed over the file
    local err
    fresh "${MAIN}_neg"
    sed "$3" "$MIG" > "$OUT/copy.sql"
    if cmp -s "$OUT/copy.sql" "$MIG"; then DB="$MAIN"; record "$1" "the edit changed nothing"; return; fi
    if err=$(apply "$OUT/copy.sql" 2>&1); then DB="$MAIN"; record "$1" "it was applied"; return; fi
    DB="$MAIN"
    case "$err" in *"$2"*) ;; *) record "$1" "$(printf '%s' "$err" | grep -m1 ERROR)" ;; esac
  }
  refuses "N1 refuses to end with a function open to clients" "a client can execute" "/^REVOKE ALL ON FUNCTION public.claim_login_code_rescue/d"
  refuses "N2 refuses to end without the GRANT of service_role" "service_role cannot execute" "s/^GRANT \(EXECUTE ON FUNCTION public.record_login_code_rescue.*\) TO service_role;/REVOKE \1 FROM service_role;/"
  refuses "N3 refuses to end as SECURITY DEFINER" "must not be SECURITY DEFINER" "/^CREATE OR REPLACE FUNCTION public.claim_login_code_rescue/,/^AS /s/^ LANGUAGE plpgsql/ LANGUAGE plpgsql SECURITY DEFINER/"
  refuses "N4 refuses a rescue that can be repeated" "the rescue answered" "s/IF v_code.failed_through IS NOT NULL THEN/IF false THEN/"

  refuses "N6 refuses to replace a watch that is not the one it was written from" "start again from the live one" "s/1bb588d9c53255fc52b9623f0ebaea5f/0/"
  refuses "N7 refuses a watch that announces the same outage twice" "does not announce a provider once" "s/IF r.down AND r.provider <> ALL (v_announced) THEN/IF r.down THEN/"
  refuses "N8 refuses to end with the watch open to clients" "a client can execute check_sms_delivery_rate" "s/^REVOKE ALL ON FUNCTION public.check_sms_delivery_rate() FROM PUBLIC, anon, authenticated;/GRANT EXECUTE ON FUNCTION public.check_sms_delivery_rate() TO anon;/"

  # N5: a copy with Windows line endings (pasted into the SQL Editor) passes the same checks.
  fresh "${MAIN}_crlf"; sed 's/$/\r/' "$MIG" > "$OUT/crlf.sql"
  if apply "$OUT/crlf.sql" >/dev/null && run_tests; then
    crlf=$(one "SELECT count(*) || coalesce(' ' || min(name), '') FROM rehearsal._t_fail") || { echo "could not read what the CRLF copy left" >&2; exit 2; }; DB="$MAIN"
    [ "$crlf" = 0 ] || record "N5 a CRLF copy passes the same checks" "$crlf"
  else DB="$MAIN"; record "N5 a CRLF copy applies and its checks run"; fi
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
