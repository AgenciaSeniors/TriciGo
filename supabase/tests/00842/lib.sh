# Shared by the rehearsals of the people of a business (00842 and 00843). Same contract as
# supabase/tests/_template/run.sh: exit 0 pass, 1 a check failed or the migration failed, 2 the
# rehearsal could not run. The caller sets DIR (its folder) and MIG (none, or the migration).
# Connection: PGHOST (127.0.0.1), PGPORT (5433), PGUSER (pgtest, a superuser), PGBIN (folder of psql).
# The migration is applied as tricigo_owner, the scaffold's owner, not a superuser (production: postgres).
export PGCLIENTENCODING=UTF8 LC_MESSAGES=C PGOPTIONS="-c client_min_messages=warning"
BIN="${PGBIN:-/usr/lib/postgresql/16/bin}"
CONN=(-h "${PGHOST:-127.0.0.1}" -p "${PGPORT:-5433}" -U "${PGUSER:-pgtest}")
DB="rehearsal_$(basename "$DIR")"
LIB="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
TMP="$(mktemp -d)" || { echo "could not create a temporary folder" >&2; exit 2; }
trap 'rm -rf "$TMP"; "$BIN/psql" "${CONN[@]}" -d postgres -qAt -c "DROP DATABASE IF EXISTS \"$DB\" WITH (FORCE)" >/dev/null 2>&1' EXIT
bad=0
db() { "$BIN/psql" "${CONN[@]}" -d "$DB" -qAt -v ON_ERROR_STOP=1 "$@"; }
# psql exits 3 when a statement raised an error: that is a result. Anything else means the rehearsal
# could not run (exit 2). Call these directly, never inside $( ).
sql_rc() { [ "$1" -eq 0 ] || [ "$1" -eq 3 ] || { echo "could not run $2 (psql exited $1)" >&2; exit 2; }; return "$1"; }
# The body of a live function, from the last migration that defines it: no copy to keep up to date.
live_function() { awk -v start="CREATE OR REPLACE FUNCTION public.$2(" \
  'index($0, start) == 1 { on = 1 } on { print } on && /^\$[a-z]*\$;/ { exit }' "$LIB"/../../migrations/"$1"_*.sql; }
fresh() {
  "$BIN/psql" "${CONN[@]}" -d postgres -qAt -v ON_ERROR_STOP=1 \
    -c "DROP DATABASE IF EXISTS \"$DB\" WITH (FORCE)" -c "CREATE DATABASE \"$DB\"" >/dev/null || { echo "could not create $DB" >&2; exit 2; }
  db -f "$LIB/scaffold.sql" >/dev/null || { echo "scaffold failed" >&2; exit 2; }
  { echo "SET ROLE tricigo_owner;"
    live_function 00487 _normalize_cuban_phone; live_function 00598 _user_id_by_verified_phone
    live_function 00717 _normalize_recipient_phone; live_function 00635 _third_party_person_name
    live_function 00496 anonymize_user_references
    echo "REVOKE ALL ON FUNCTION public._user_id_by_verified_phone(text), public._third_party_person_name(text), public.anonymize_user_references(uuid) FROM PUBLIC;"
  } | db >/dev/null || { echo "could not create the live functions" >&2; exit 2; }
  if [ "$DIR" != "$LIB" ]; then
    db -1 -c "SET SESSION AUTHORIZATION tricigo_owner" -f "$(echo "$LIB"/../../migrations/00842_*.sql)" >/dev/null || { echo "00842 does not apply" >&2; exit 2; }
    db -f "$DIR/scaffold.sql" >/dev/null || { echo "scaffold of $(basename "$DIR") failed" >&2; exit 2; }
  fi
  db -c "CREATE SCHEMA rehearsal; CREATE TABLE rehearsal._t_fail (name text NOT NULL, detail text);
         GRANT USAGE ON SCHEMA rehearsal TO PUBLIC; GRANT INSERT, SELECT ON rehearsal._t_fail TO PUBLIC;" \
     -f "$LIB/helper.sql" >/dev/null || { echo "could not create the helper" >&2; exit 2; }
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

# ── Races: two real sessions. The first one keeps its transaction open until the second one waits. ──
person() { echo "SELECT set_config('request.jwt.claim.sub', '$1', true); SET LOCAL ROLE authenticated;"; }
# race FIRST SECOND -> the two transactions, the second one asked while the first is open.
race() {
  { echo "BEGIN; $1"; for _ in $(seq 100); do
      [ "$(db -c "SELECT count(*) FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock'")" != 0 ] && break; sleep 0.05
    done; echo "COMMIT;"; } | db -o "$TMP/first" 2>"$TMP/first.err" &
  local first=$!; for _ in $(seq 100); do
    [ "$(db -c "SELECT count(*) FROM pg_stat_activity WHERE datname = current_database() AND state = 'idle in transaction'")" != 0 ] && break; sleep 0.05; done
  db -v VERBOSITY=verbose -c "BEGIN; $2 COMMIT;" >"$TMP/second" 2>"$TMP/second.err"; wait "$first"
}
use() { fresh; apply "$1" || { cat "$TMP/apply.err"; exit 1; }; }
# nolock SED -> a database with the migration without one of its locks: the race has to fail there.
nolock() { sed -E "$1" "$MIG" > "$TMP/nolock.sql"; cmp -s "$MIG" "$TMP/nolock.sql" && { echo "could not take a lock out" >&2; exit 2; }; use "$TMP/nolock.sql"; }
# says NAME CONDITION
says() { if eval "$2"; then echo "PASS $1"; else echo "FAIL $1: $(cat "$TMP/second.err")"; bad=1; fi; }
