#!/usr/bin/env bash
# TG-65 local rehearsal: real dependency bodies + 00726, then 00753 twice, functional assertions,
# a fresh CRLF apply, independent unknown-body guards, ACLs and coordinated two-session races.
# Connection contract matches the repository template: PGHOST, PGPORT, PGUSER and PGBIN.
# No migration is ever applied outside the disposable rehearsal databases.
set -eu
export PGCLIENTENCODING=UTF8 LC_MESSAGES=C
DIR="$(cd "$(dirname "$0")" && pwd)"
ROOT="$(cd "$DIR/../../.." && pwd)"
MIG="${1:?usage: run.sh none|<migration file>}"
case "$MIG" in none|/*) ;; *) MIG="$ROOT/$MIG" ;; esac
BIN="${PGBIN:-/usr/lib/postgresql/16/bin}"
CONN=(-h "${PGHOST:-127.0.0.1}" -p "${PGPORT:-5433}" -U "${PGUSER:-pgtest}")
DB=rehearsal_00753
MAIN_DB="$DB"
TMP="$(mktemp -d)"
PASS=0
sql() { "$BIN/psql" "${CONN[@]}" -d "$DB" -qAt -v ON_ERROR_STOP=1 "$@"; }
cluster() { "$BIN/psql" "${CONN[@]}" -d postgres -qAt -v ON_ERROR_STOP=1 "$@"; }
cleanup() {
  for name in "$MAIN_DB" "${MAIN_DB}_crlf" "${MAIN_DB}_guard" "${MAIN_DB}_after00745"; do
    cluster -c "DROP DATABASE IF EXISTS \"$name\" WITH (FORCE)" >/dev/null 2>&1 || true
  done
  rm -rf "$TMP"
}
trap cleanup EXIT
fail() { echo "FAIL $*"; exit 1; }
pass() { PASS=$((PASS+1)); echo "PASS $*"; }
setup() {
  cluster -c "DROP DATABASE IF EXISTS \"$DB\" WITH (FORCE)" -c "CREATE DATABASE \"$DB\"" >/dev/null || { echo 'could not create local rehearsal'; exit 2; }
  sql -f "$DIR/scaffold.sql" >/dev/null || { echo 'scaffold failed'; exit 2; }
  sql -c "CREATE TABLE rehearsal._t_fail(name text NOT NULL,detail text);
    GRANT USAGE ON SCHEMA rehearsal TO PUBLIC;
    GRANT INSERT,SELECT ON rehearsal._t_fail TO PUBLIC" >/dev/null || exit 2
}
apply() { sql -c 'SET SESSION AUTHORIZATION postgres' -f "$1" >"$TMP/apply.log" 2>&1; }
assertions() {
  local rc=0 failures counts
  sql -f "$DIR/tests.sql" >"$TMP/tests.log" 2>&1 || rc=$?
  if [ "$rc" -ne 0 ]; then
    cat "$TMP/tests.log"
    [ "$rc" -eq 3 ] && fail 'tests.sql raised an error'
    echo "could not run tests.sql (psql exited $rc)" >&2; exit 2
  fi
  failures="$(sql -c "SELECT name || coalesce(': ' || detail,'') FROM rehearsal._t_fail ORDER BY 1")" || exit 2
  counts="$(sql -c 'SELECT count(*) FILTER(WHERE ok) || chr(47) || count(*) FROM rehearsal._t_result')" || exit 2
  if [ -n "$failures" ]; then
    while IFS= read -r line; do echo "FAIL $line"; done <<< "$failures"
    echo "FAIL functional assertions ($counts passed)"; exit 1
  fi
  pass "functional assertions $counts"
}
setup
if [ "$MIG" != none ]; then
  for n in 1 2; do
    apply "$MIG" || { cat "$TMP/apply.log"; fail "migration pass $n"; }
    pass "migration pass $n"
  done
fi
assertions
[ "$MIG" != none ] || fail '00726 alone must not satisfy TG-65'

# 00745 runs before 00753 and patches _reclaim_released_ride too: 00753 has to take that body.
DB="${MAIN_DB}_after00745"
setup
sql -c 'SET ROLE postgres' -f "$DIR/reclaim-after-00745.sql" >/dev/null || fail '00745 reclaim body'
[ "$(sql -c "SELECT md5(prosrc) FROM pg_proc WHERE oid='public._reclaim_released_ride(uuid)'::regprocedure")" = 9d51a1b2e70d44c87c19f21c3c3591c6 ]   || fail 'the 00745 reclaim body is not the one 00745 leaves'
sql -c "UPDATE rehearsal.body_inventory SET starting_md5='9d51a1b2e70d44c87c19f21c3c3591c6',
  final_md5='046c5e1c2aff7bdded4cf73b244ed575' WHERE signature='public._reclaim_released_ride(uuid)'" >/dev/null || exit 2
for n in 1 2; do
  apply "$MIG" || { cat "$TMP/apply.log"; fail "migration pass $n after 00745"; }
done
assertions
pass 'applies after 00745'
cluster -c "DROP DATABASE IF EXISTS \"$DB\" WITH (FORCE)" >/dev/null 2>&1 || true

# An independent fresh database proves the CRLF copy installs exactly the same bodies.
DB="${MAIN_DB}_crlf"
setup
awk '{ sub(/\r$/, ""); printf "%s\r\n", $0 }' "$MIG" > "$TMP/crlf.sql"
apply "$TMP/crlf.sql" || { cat "$TMP/apply.log"; fail 'CRLF migration'; }
assertions
pass 'fresh CRLF application'

# A mutation of each complete starting body, not just the marker comment, must abort atomically.
DB="$MAIN_DB"
sql -c 'SELECT signature FROM rehearsal.body_inventory ORDER BY signature' > "$TMP/signatures"
while IFS= read -r signature; do
  DB="${MAIN_DB}_guard"
  setup
  # New functions have no predecessor: test their drift after one successful installation.
  case "$signature" in
    'public.cancel_ride(uuid,text,public.ride_status,uuid,timestamptz)'|'public.tg_rides_redispatch_notice()')
      apply "$MIG" || fail 'guard prerequisite apply' ; existed=true ;;
    *) existed=false ;;
  esac
  sql -v fn="$signature" <<'SQL' >/dev/null
SET ROLE postgres;
SELECT set_config('rehearsal.guard_function', :'fn', false);
DO $drift$
DECLARE fn regprocedure:=current_setting('rehearsal.guard_function')::regprocedure; s text;
BEGIN
 SELECT prosrc INTO s FROM pg_proc WHERE oid=fn;
 EXECUTE replace(pg_get_functiondef(fn),s,s||E'\n-- synthetic unknown body\n');
END $drift$;
SQL
  before_fingerprint="$(sql -c "SELECT md5(string_agg(oid::text || prosrc, '|' ORDER BY oid)) FROM pg_proc WHERE pronamespace='public'::regnamespace")"
  if apply "$MIG"; then fail "unknown body accepted: $signature"; fi
  after_fingerprint="$(sql -c "SELECT md5(string_agg(oid::text || prosrc, '|' ORDER BY oid)) FROM pg_proc WHERE pronamespace='public'::regnamespace")"
  [ "$before_fingerprint" = "$after_fingerprint" ] || fail "partial function changes survived guard $signature"
  # Both the function name and observed hash are required; no silent marker-based bypass.
  name="${signature#public.}"; name="${name%%(*}"
  if ! grep -Eq "$name.*(unknown md5|unknown body)" "$TMP/apply.log"; then cat "$TMP/apply.log"; fail "guard did not identify $signature"; fi
  actual="$(sql -c "SELECT to_regclass('public.ride_driver_exclusions') IS NOT NULL")"
  if [ "$existed" = false ] && [ "$actual" != f ]; then fail "partial schema survived guard $signature"; fi
  pass "unknown-body guard $signature"
done < "$TMP/signatures"
# Explicitly refuse the pre-00726 cancel RPC as well.
DB="${MAIN_DB}_guard"
setup
sql -c 'SET ROLE postgres' -f "$DIR/../00726/live-bodies.sql" >/dev/null
if apply "$MIG"; then fail 'pre-00726 cancel body accepted'; fi
grep -Eq 'cancel_ride.*unknown md5' "$TMP/apply.log" || fail 'pre-00726 prerequisite error missing'
[ "$(sql -c "SELECT to_regclass('public.ride_driver_exclusions') IS NULL")" = t ] || fail 'pre-00726 refusal left partial schema'
pass 'pre-00726 body refused atomically'

DB="$MAIN_DB"
# Shared sql/connection functions and the exact migration fixtures remain available to the races.
source "$DIR/concurrency.sh"
echo "PASS $PASS runner checks (functional assertion counts printed above)"

echo "PASS"
