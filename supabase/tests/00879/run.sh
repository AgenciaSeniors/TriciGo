#!/usr/bin/env bash
# Rehearsal of 00879 (the notices and the reports of the server, and the texts of an old claim), from supabase/tests/_template. Needs PostGIS.
#   supabase/tests/00879/run.sh none                                                        -> must FAIL (exit 1)
#   supabase/tests/00879/run.sh supabase/migrations/00879_team_notices_say_what_is_true.sql -> must PASS: migration twice +
#     tests, a CRLF copy with the same tests, a body that it does not know of each function, and a database without 00875.
# The three reports are checked apart, over the business account of 00875 (reports-scaffold.sql, reports-tests.sql).
# Exit 0 pass, 1 a check failed or the migration failed, 2 the rehearsal could not run.
# Connection: PGHOST (127.0.0.1), PGPORT (5433), PGUSER (pgtest, a superuser), PGBIN (folder of psql).
set -u
export PGCLIENTENCODING=UTF8 LC_MESSAGES=C
DIR="$(cd "$(dirname "$0")" && pwd)"
MIG="${1:?usage: run.sh none|<migration file>}"
[ "$MIG" = none ] || MIG="$(cd "$(dirname "$MIG")" && pwd)/$(basename "$MIG")"
cd "$DIR" || exit 2  # the scaffold cuts functions out of other migrations
BIN="${PGBIN:-/usr/lib/postgresql/16/bin}"
CONN=(-h "${PGHOST:-127.0.0.1}" -p "${PGPORT:-5433}" -U "${PGUSER:-pgtest}")
DB="rehearsal_$(basename "$DIR")"
db() { "$BIN/psql" "${CONN[@]}" -d "$DB" -qAt -v ON_ERROR_STOP=1 "$@"; }
TMP="$(mktemp -d)" || { echo "could not create a temporary folder" >&2; exit 2; }; trap 'rm -rf "$TMP"' EXIT
# apply FILE [OWNER] -> 0 applied, 1 refused. Anything else: the rehearsal could not run.
apply() { local rc=0; db -1 -c "SET SESSION AUTHORIZATION ${2:-postgres}" -f "$1" >/dev/null 2>"$TMP/err" || rc=$?
  [ "$rc" -eq 0 ] || [ "$rc" -eq 3 ] || { echo "could not apply $1 (psql exited $rc)" >&2; exit 2; }
  [ "$rc" -eq 0 ]; }
# Run tests.sql, or the file it is given. psql exits 3 when a statement of it raised an error (ON_ERROR_STOP): that is a
# result, and run_tests returns 3. Any other failure (2: the connection was lost; 1: psql could not
# run the file) means the rehearsal could not run, so it stops the script with exit 2 and the
# message on stderr: exit 1 with a FAIL line is what CI takes as the expected RED. Call it
# directly, never inside $( ), where exit only leaves the subshell.
run_tests() {
  local rc=0
  db -f "$DIR/${1:-tests.sql}" >/dev/null || rc=$?
  [ "$rc" -eq 0 ] || [ "$rc" -eq 3 ] || { echo "could not run ${1:-tests.sql} (psql exited $rc)" >&2; exit 2; }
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

# After GREEN, on a database of their own: a CRLF copy (pasted from Windows into the SQL Editor) passes the same tests, and a
# body nobody knows stops the migration, with nothing changed.
if [ "$MIG" != none ]; then
  MAIN="$DB"
  note() { "$BIN/psql" "${CONN[@]}" -d "$MAIN" -qAt -v ON_ERROR_STOP=1 -v n="$1" <<< "INSERT INTO rehearsal._t_fail VALUES (:'n', NULL)" >/dev/null || { echo "could not record a failure" >&2; exit 2; }; }
  fresh() {
    DB="${MAIN}_neg"
    "$BIN/psql" "${CONN[@]}" -d postgres -qAt -v ON_ERROR_STOP=1 \
      -c "DROP DATABASE IF EXISTS \"$DB\" WITH (FORCE)" -c "CREATE DATABASE \"$DB\"" >/dev/null || { echo "could not create $DB" >&2; exit 2; }
    db -f "$DIR/scaffold.sql" >/dev/null || { echo "scaffold failed ($DB)" >&2; exit 2; }
    db -c "CREATE SCHEMA rehearsal; CREATE TABLE rehearsal._t_fail (name text NOT NULL, detail text)" >/dev/null || { echo "could not prepare $DB" >&2; exit 2; }
  }

  fresh; sed 's/$/\r/' "$MIG" > "$TMP/crlf.sql"
  if ! apply "$TMP/crlf.sql"; then note "N1 a CRLF copy applies: $(grep -m1 ERROR "$TMP/err")"
  else
    run_tests || note "N1 tests.sql raised an error after a CRLF copy"
    n="$(db -c "SELECT count(*) FROM rehearsal._t_fail")" || { echo "could not read the checks of the CRLF copy" >&2; exit 2; }
    [ "${n%$'\r'}" = 0 ] || note "N1 a CRLF copy does not pass the tests"
  fi

  bodies="SELECT md5(string_agg(md5(prosrc), ' ' ORDER BY oid::regprocedure::text)) FROM pg_proc WHERE pronamespace = 'public'::regnamespace"
  for one in "public._business_parcel_tell_team(uuid,text)" \
    "public.open_business_claim(uuid,text,text,uuid)" \
    "public._admin_money_claim(uuid,text,jsonb)" \
    "public.check_sms_login_flow()" \
    "public.check_sms_delivery_health()" \
    "public.alert_sms_insufficient_credit(text,numeric)" \
    "public.get_platform_earnings()" \
    "public.get_admin_dashboard_metrics()" \
    "public._team_digest_totals(date)" \
    "public.anonymize_old_rides()"; do
    fresh
    db -c "SET ROLE postgres; DO \$m\$ BEGIN EXECUTE replace(pg_get_functiondef('$one'::regprocedure), 'BEGIN', E'-- another\nBEGIN'); END \$m\$" >/dev/null || { echo "could not change $one" >&2; exit 2; }
    was="$(db -c "$bodies")" || { echo "could not read the bodies" >&2; exit 2; }
    if apply "$MIG"; then note "N2 an unknown body of $one is patched"
    elif ! grep -q "00879: $one has a body this migration does not know" "$TMP/err"; then note "N2 $one stops it for another reason: $(grep -m1 ERROR "$TMP/err")"
    fi
    now="$(db -c "$bodies")" || { echo "could not read the bodies" >&2; exit 2; }
    [ "$now" = "$was" ] || note "N2 with an unknown body of $one it leaves something changed"
  done
  fresh; db -c "DROP FUNCTION public.open_business_claim(uuid, text, text, uuid)" >/dev/null || { echo "could not take 00875 away" >&2; exit 2; }
  was="$(db -c "$bodies")" || { echo "could not read the bodies" >&2; exit 2; }
  if apply "$MIG"; then note "N3 it runs before 00875"
  elif ! grep -q "00879: apply 00875 first" "$TMP/err"; then note "N3 before 00875 it stops for another reason: $(grep -m1 ERROR "$TMP/err")"; fi
  now="$(db -c "$bodies")" || { echo "could not read the bodies" >&2; exit 2; }
  [ "$now" = "$was" ] || note "N3 before 00875 it leaves something changed"
  "$BIN/psql" "${CONN[@]}" -d postgres -qAt -c "DROP DATABASE IF EXISTS \"$DB\" WITH (FORCE)" >/dev/null 2>&1
  DB="$MAIN"
fi

# The reports, over the business account.
MAIN="$DB"; DB="${MAIN}_reports"
"$BIN/psql" "${CONN[@]}" -d postgres -qAt -v ON_ERROR_STOP=1 \
  -c "DROP DATABASE IF EXISTS \"$DB\" WITH (FORCE)" -c "CREATE DATABASE \"$DB\"" >/dev/null || { echo "could not create $DB" >&2; exit 2; }
db -f "$DIR/reports-scaffold.sql" >/dev/null || { echo "reports-scaffold failed" >&2; exit 2; }
db -c "CREATE SCHEMA rehearsal; CREATE TABLE rehearsal._t_fail (name text NOT NULL, detail text);
       GRANT USAGE ON SCHEMA rehearsal TO PUBLIC; GRANT INSERT, SELECT ON rehearsal._t_fail TO PUBLIC;" -f "$DIR/../00845/helper.sql" >/dev/null || { echo "could not prepare $DB" >&2; exit 2; }
if [ "$MIG" != none ]; then
  for pass in 1 2; do
    apply "$MIG" tricigo_owner || { echo "FAIL migration over the business account (pass $pass): $(grep -m1 ERROR "$TMP/err")"; exit 1; }
  done
fi
run_tests reports-tests.sql || { echo "FAIL reports-tests.sql raised an error"; exit 1; }
reports=$(db -c "SELECT name || coalesce(': ' || detail, '') FROM rehearsal._t_fail ORDER BY 1") || { echo "could not read rehearsal._t_fail of the reports" >&2; exit 2; }
"$BIN/psql" "${CONN[@]}" -d postgres -qAt -c "DROP DATABASE IF EXISTS \"$DB\" WITH (FORCE)" >/dev/null 2>&1
DB="$MAIN"

# No pipe here: a failed read must stop the script, never look like "no failures".
fails=$(db -c "SELECT name || coalesce(': ' || detail, '') FROM rehearsal._t_fail ORDER BY 1") || { echo "could not read rehearsal._t_fail"; exit 2; }
fails="$fails${reports:+${fails:+$'\n'}$reports}"
fails=${fails//$'\r'/}
"$BIN/psql" "${CONN[@]}" -d postgres -qAt -c "DROP DATABASE IF EXISTS \"$DB\" WITH (FORCE)" >/dev/null 2>&1
if [ -n "$fails" ]; then
  while IFS= read -r line; do echo "FAIL $line"; done <<< "$fails"
  exit 1
fi
echo "PASS"
