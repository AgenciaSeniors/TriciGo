#!/usr/bin/env bash
# Rehearsal of migration 00840 (TG-444): the switch of the business deliveries pilot and the old doors
# it closes. Same contract as supabase/tests/_template/run.sh.
#   supabase/tests/00840/run.sh none                                                  -> must FAIL (exit 1)
#   supabase/tests/00840/run.sh supabase/migrations/00840_business_pilot_switch.sql   -> must PASS:
#     scaffold + migration twice + tests, then a CRLF copy, and broken copies the tests must catch.
# Exit 0 pass, 1 a check failed or the migration failed, 2 the rehearsal could not run.
# Connection: PGHOST (127.0.0.1), PGPORT (5433), PGUSER (pgtest, a superuser), PGBIN (folder of psql).
# No PostGIS needed. The migration is applied as tricigo_owner, the scaffold's owner, which is not a
# superuser (production: postgres).
set -u
export PGCLIENTENCODING=UTF8 LC_MESSAGES=C PGOPTIONS="-c client_min_messages=warning"
DIR="$(cd "$(dirname "$0")" && pwd)"
MIG="${1:?usage: run.sh none|<migration file>}"
BIN="${PGBIN:-/usr/lib/postgresql/16/bin}"
CONN=(-h "${PGHOST:-127.0.0.1}" -p "${PGPORT:-5433}" -U "${PGUSER:-pgtest}")
DB="rehearsal_$(basename "$DIR")"
TMP="$(mktemp -d)" || { echo "could not create a temporary folder" >&2; exit 2; }
trap 'rm -rf "$TMP"; "$BIN/psql" "${CONN[@]}" -d postgres -qAt -c "DROP DATABASE IF EXISTS \"$DB\" WITH (FORCE)" >/dev/null 2>&1' EXIT
db() { "$BIN/psql" "${CONN[@]}" -d "$DB" -qAt -v ON_ERROR_STOP=1 "$@"; }
# psql exits 3 when a statement raised an error: that is a result. Anything else means the rehearsal
# could not run (exit 2). Call these directly, never inside $( ).
sql_rc() { [ "$1" -eq 0 ] || [ "$1" -eq 3 ] || { echo "could not run $2 (psql exited $1)" >&2; exit 2; }; return "$1"; }
fresh() {
  "$BIN/psql" "${CONN[@]}" -d postgres -qAt -v ON_ERROR_STOP=1 \
    -c "DROP DATABASE IF EXISTS \"$DB\" WITH (FORCE)" -c "CREATE DATABASE \"$DB\"" >/dev/null || { echo "could not create $DB" >&2; exit 2; }
  db -f "$DIR/scaffold.sql" >/dev/null || { echo "scaffold failed" >&2; exit 2; }
  db -c "CREATE SCHEMA rehearsal; CREATE TABLE rehearsal._t_fail (name text NOT NULL, detail text);
         GRANT USAGE ON SCHEMA rehearsal TO PUBLIC; GRANT INSERT, SELECT ON rehearsal._t_fail TO PUBLIC;" >/dev/null || { echo "could not create rehearsal._t_fail" >&2; exit 2; }
}
apply() { local rc=0; db -1 -c "SET SESSION AUTHORIZATION tricigo_owner" -f "$1" >/dev/null 2>"$TMP/apply.err" || rc=$?; sql_rc "$rc" "the migration"; }
# Fills FAILS with the checks that did not hold, one per line.
check() { local rc=0; db -f "$DIR/tests.sql" >/dev/null 2>"$TMP/tests.err" || rc=$?
  sql_rc "$rc" tests.sql || { FAILS="tests.sql raised an error: $(grep -m1 ERROR "$TMP/tests.err")"; return; }
  FAILS=$(db -c "SELECT name || coalesce(': ' || detail, '') FROM rehearsal._t_fail ORDER BY name COLLATE \"C\"") || { echo "could not read rehearsal._t_fail" >&2; exit 2; }
  FAILS=${FAILS//$'\r'/}; }
report() { [ -z "$FAILS" ] && return 0; while IFS= read -r line; do echo "FAIL $1$line"; done <<< "$FAILS"; return 1; }

fresh
if [ "$MIG" = none ]; then check; report "" && echo PASS; [ -z "$FAILS" ]; exit $?; fi

for pass in 1 2; do apply "$MIG" || { echo "FAIL migration (pass $pass)"; cat "$TMP/apply.err"; exit 1; }; done
check; report "" || exit 1
echo "PASS the migration, applied twice"

bad=0
sed 's/\r$//; s/$/\r/' "$MIG" > "$TMP/crlf.sql"
fresh; apply "$TMP/crlf.sql" || { echo "FAIL a CRLF copy does not apply"; cat "$TMP/apply.err"; exit 1; }
check; report "CRLF copy: " && echo "PASS a CRLF copy" || bad=1
crs=$(db -c "SELECT count(*) FROM pg_proc WHERE pronamespace = 'public'::regnamespace AND position(chr(13) IN prosrc) > 0") || { echo "could not read what the CRLF copy left" >&2; exit 2; }
[ "${crs//$'\r'/}" = 0 ] \
  || { echo "FAIL a CRLF copy leaves carriage returns in a function"; bad=1; }

# broken NAME EXPECTED SED -> the copy with that line broken has to fail the check EXPECTED, or the
# migration has to refuse it. A copy that sed did not change is a mistake of this script.
broken() {
  sed -E "$3" "$MIG" > "$TMP/broken.sql"
  cmp -s "$MIG" "$TMP/broken.sql" && { echo "could not break the migration: $1" >&2; exit 2; }
  fresh
  if ! apply "$TMP/broken.sql"; then
    grep -q "$2" "$TMP/apply.err" && echo "PASS without $1 the migration refuses to finish" || { echo "FAIL without $1: $(grep -m1 ERROR "$TMP/apply.err")"; bad=1; }
    return
  fi
  check
  if grep -q "^$2 " <<< "$FAILS"; then echo "PASS without $1 the tests fail ($2)"; else echo "FAIL without $1 the tests do not see it"; bad=1; fi
}
broken "the check of who asks"                "S2"  's/^  IF v_uid IS NULL OR NOT public.is_admin\(\) THEN/  IF v_uid IS NULL THEN/'
broken "the check of one's own company"       "S10" 's/^  IF v_owner = v_uid OR EXISTS/  IF false AND EXISTS/'
broken "the approval check"                   "S9"  "s/p_enrolled AND v_status IS DISTINCT FROM 'approved'/false/"
broken "the REVOKE on the table"              "has SELECT on business_pilot_accounts" 's/^REVOKE ALL ON public.business_pilot_accounts.*$//'
broken "the staff trigger"                    "a guard is missing or off" 's/^CREATE OR REPLACE TRIGGER trg_corporate_employees_pilot_guard/CREATE OR REPLACE TRIGGER trg_other/'
broken "the reactivation in the staff guard"  "E5"  's/^     AND NOT \(NEW.is_active AND NOT OLD.is_active\) THEN/     THEN/'
broken "the person in the staff guard"        "E6"  's/^     AND NEW.user_id = OLD.user_id$//'
broken "the company in the staff guard"       "E7"  's/^     AND NEW.corporate_account_id = OLD.corporate_account_id$//'
broken "the caller's own rights in the guard" "must run as its caller" 's/^ RETURNS trigger$/ RETURNS trigger SECURITY DEFINER/'
broken "the REVOKE of the inner function"     "a client can call" 's/^REVOKE ALL ON FUNCTION public._business_pilot_enrolled.*$//; s/^GRANT EXECUTE ON FUNCTION public._business_pilot_enrolled.*$/GRANT EXECUTE ON FUNCTION public._business_pilot_enrolled(uuid) TO authenticated;/'

# A live body nobody knows stops the migration.
fresh
db -c "SET ROLE tricigo_owner; DO \$m\$ BEGIN EXECUTE replace(pg_get_functiondef('public.tg_rides_validate_corporate()'::regprocedure), 'corporate_not_found', 'corporate_not_there'); END \$m\$" >/dev/null || exit 2
if apply "$MIG"; then echo "FAIL an unknown live body is patched"; bad=1
elif grep -q "unknown body" "$TMP/apply.err"; then echo "PASS an unknown live body stops the migration"; else echo "FAIL $(grep -m1 ERROR "$TMP/apply.err")"; bad=1; fi

# Running it again after a later migration changed its function does not undo that one.
fresh; apply "$MIG" || exit 1
db -c "SET ROLE tricigo_owner; DO \$m\$ BEGIN EXECUTE replace(pg_get_functiondef('public.admin_set_business_pilot(uuid,boolean,text)'::regprocedure), 'reason_required', 'reason_needed'); END \$m\$" >/dev/null || exit 2
if apply "$MIG"; then echo "FAIL a later change of its function is undone"; bad=1
elif grep -q "do not run this one again" "$TMP/apply.err"; then echo "PASS a later change of its function is not undone"; else echo "FAIL $(grep -m1 ERROR "$TMP/apply.err")"; bad=1; fi
[ "$bad" -eq 0 ] && echo PASS
exit "$bad"
