# Shared by the rehearsals of the business account, the quote and the holds (00845 to 00847). Same
# contract as supabase/tests/_template/run.sh: exit 0 pass, 1 a check failed or the migration failed,
# 2 the rehearsal could not run. The caller sets DIR (its folder) and MIG (none, or the migration).
# Connection: PGHOST (127.0.0.1), PGPORT (5433), PGUSER (pgtest, a superuser), PGBIN (folder of psql).
# The migration is applied as tricigo_owner, the scaffold's owner, not a superuser (production: postgres).
export PGCLIENTENCODING=UTF8 LC_MESSAGES=C PGOPTIONS="-c client_min_messages=warning"
BIN="${PGBIN:-/usr/lib/postgresql/16/bin}"
CONN=(-h "${PGHOST:-127.0.0.1}" -p "${PGPORT:-5433}" -U "${PGUSER:-pgtest}")
DB="rehearsal_$(basename "$DIR")"
TMP="$(mktemp -d)" || { echo "could not create a temporary folder" >&2; exit 2; }
trap 'rm -rf "$TMP"; "$BIN/psql" "${CONN[@]}" -d postgres -qAt -c "DROP DATABASE IF EXISTS \"$DB\" WITH (FORCE)" >/dev/null 2>&1' EXIT
bad=0
db() { "$BIN/psql" "${CONN[@]}" -d "$DB" -qAt -v ON_ERROR_STOP=1 "$@"; }
# psql exits 3 when a statement raised an error: that is a result. Anything else means the rehearsal
# could not run (exit 2). Call these directly, never inside $( ).
sql_rc() { [ "$1" -eq 0 ] || [ "$1" -eq 3 ] || { echo "could not run $2 (psql exited $1)" >&2; exit 2; }; return "$1"; }
fresh() {
  "$BIN/psql" "${CONN[@]}" -d postgres -qAt -v ON_ERROR_STOP=1 \
    -c "DROP DATABASE IF EXISTS \"$DB\" WITH (FORCE)" -c "CREATE DATABASE \"$DB\"" >/dev/null || { echo "could not create $DB" >&2; exit 2; }
  db -f "$DIR/scaffold.sql" >/dev/null || { echo "scaffold failed" >&2; exit 2; }
  db -c "CREATE SCHEMA rehearsal; CREATE TABLE rehearsal._t_fail (name text NOT NULL, detail text);
         GRANT USAGE ON SCHEMA rehearsal TO PUBLIC; GRANT INSERT, SELECT ON rehearsal._t_fail TO PUBLIC;" \
     -f "$(dirname "${BASH_SOURCE[0]}")/helper.sql" >/dev/null || { echo "could not create the helper" >&2; exit 2; }
}
apply() { local rc=0; db -1 -c "SET SESSION AUTHORIZATION tricigo_owner" -f "$1" >/dev/null 2>"$TMP/apply.err" || rc=$?; sql_rc "$rc" "the migration"; }
# Fills FAILS with the checks that did not hold, one per line.
check() { local rc=0; db -f "$DIR/tests.sql" >/dev/null 2>"$TMP/tests.err" || rc=$?
  sql_rc "$rc" tests.sql || { FAILS="tests.sql raised an error: $(grep -m1 ERROR "$TMP/tests.err")"; return; }
  FAILS=$(db -c "SELECT name || coalesce(': ' || detail, '') FROM rehearsal._t_fail ORDER BY name COLLATE \"C\"") || { echo "could not read rehearsal._t_fail" >&2; exit 2; }
  FAILS=${FAILS//$'\r'/}; }
report() { [ -z "$FAILS" ] && return 0; while IFS= read -r line; do echo "FAIL $1$line"; done <<< "$FAILS"; return 1; }
red() { fresh; check; report "" && echo PASS; [ -z "$FAILS" ]; exit $?; }
green() { fresh
  for pass in 1 2; do apply "$MIG" || { echo "FAIL migration (pass $pass)"; cat "$TMP/apply.err"; exit 1; }; done
  check; report "" || exit 1; echo "PASS the migration, applied twice"; }
crlf() { sed 's/\r$//; s/$/\r/' "$MIG" > "$TMP/crlf.sql"
  fresh; apply "$TMP/crlf.sql" || { echo "FAIL a CRLF copy does not apply"; cat "$TMP/apply.err"; exit 1; }
  check; report "CRLF copy: " && echo "PASS a CRLF copy" || bad=1
  local crs; crs=$(db -c "SELECT count(*) FROM pg_proc WHERE pronamespace = 'public'::regnamespace AND position(chr(13) IN prosrc) > 0") || { echo "could not read what the CRLF copy left" >&2; exit 2; }
  [ "${crs//$'\r'/}" = 0 ] \
    || { echo "FAIL a CRLF copy leaves carriage returns in a function"; bad=1; }; }
# broken NAME EXPECTED SED -> the copy with that line broken has to fail the check EXPECTED, or the
# migration has to refuse it with that text. A copy sed did not change is a mistake of the caller.
broken() {
  sed -E "$3" "$MIG" > "$TMP/broken.sql"
  cmp -s "$MIG" "$TMP/broken.sql" && { echo "could not break the migration: $1" >&2; exit 2; }
  fresh
  if ! apply "$TMP/broken.sql"; then
    if grep -q "$2" "$TMP/apply.err"; then echo "PASS without $1 the migration refuses to finish"; else echo "FAIL without $1: $(grep -m1 ERROR "$TMP/apply.err")"; bad=1; fi
    return
  fi
  check
  if grep -q "^$2 " <<< "$FAILS"; then echo "PASS without $1 the tests fail ($2)"; else echo "FAIL without $1 the tests do not see it"; bad=1; fi
}
# unknown FUNCTION OLD NEW -> a live body nobody knows stops the migration.
unknown() { fresh
  db -c "SET ROLE tricigo_owner; DO \$m\$ BEGIN EXECUTE replace(pg_get_functiondef('$1'::regprocedure), '$2', '$3'); END \$m\$" >/dev/null || exit 2
  if apply "$MIG"; then echo "FAIL an unknown body of $1 is patched"; bad=1
  elif grep -q "unknown body" "$TMP/apply.err"; then echo "PASS an unknown body of $1 stops the migration"; else echo "FAIL $(grep -m1 ERROR "$TMP/apply.err")"; bad=1; fi; }
