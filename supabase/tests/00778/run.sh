#!/usr/bin/env bash
# Rehearsal of migration 00778 (TG-122; local Postgres 16 or 17, no PostGIS needed).
#   supabase/tests/00778/run.sh none                         -> scaffold + tests: must FAIL (exit 1)
#   supabase/tests/00778/run.sh supabase/migrations/<file>   -> scaffold + migration twice + tests, then
#       a CRLF copy and negative tests of the migration's own checks: must PASS
# Exit 0 pass, 1 a check failed or the migration failed, 2 the rehearsal could not run.
# Connection: PGHOST (127.0.0.1), PGPORT (5433), PGUSER (pgtest, a superuser), PGBIN (folder of psql).
set -u
export PGCLIENTENCODING=UTF8 LC_MESSAGES=C PGOPTIONS="-c client_min_messages=warning"
DIR="$(cd "$(dirname "$0")" && pwd)"
MIG="${1:?usage: run.sh none|<migration file>}"
BIN="${PGBIN:-/usr/lib/postgresql/16/bin}"
CONN=(-h "${PGHOST:-127.0.0.1}" -p "${PGPORT:-5433}" -U "${PGUSER:-pgtest}")
DB="rehearsal_$(basename "$DIR")"
db() { "$BIN/psql" "${CONN[@]}" -d "$DB" -qAt -v ON_ERROR_STOP=1 "$@"; }
# psql exits 3 when a statement of tests.sql raised an error: that is a result. Any other failure
# means the rehearsal could not run (exit 2). Call it directly, never inside $( ).
run_tests() {
  local rc=0
  db -f "$DIR/tests.sql" >/dev/null || rc=$?
  [ "$rc" -eq 0 ] || [ "$rc" -eq 3 ] || { echo "could not run tests.sql (psql exited $rc)" >&2; exit 2; }
  return "$rc"
}
fresh() {
  "$BIN/psql" "${CONN[@]}" -d postgres -qAt -v ON_ERROR_STOP=1 \
    -c "DROP DATABASE IF EXISTS \"$DB\" WITH (FORCE)" -c "CREATE DATABASE \"$DB\"" >/dev/null || { echo "could not create $DB"; exit 2; }
  db -f "$DIR/scaffold.sql" >/dev/null || { echo "scaffold failed"; exit 2; }
  db -c "CREATE SCHEMA rehearsal; CREATE TABLE rehearsal._t_fail (name text NOT NULL, detail text);
         CREATE TABLE rehearsal.kinds_raw (line text);
         GRANT USAGE ON SCHEMA rehearsal TO PUBLIC; GRANT INSERT, SELECT ON rehearsal._t_fail TO PUBLIC;" >/dev/null \
    || { echo "could not create the rehearsal schema"; exit 2; }
  # The kind fixtures shared with packages/utils (one line per row; '|' separates the fields).
  tr -d '\r' < "$DIR/kinds.psv" | db -c "COPY rehearsal.kinds_raw (line) FROM STDIN WITH (FORMAT text, DELIMITER E'\x01')" >/dev/null \
    || { echo "could not load kinds.psv"; exit 2; }
}
# Apply a migration file as postgres, the scaffold's owner, which is not a superuser (as in production).
apply() { db -1 -c "SET SESSION AUTHORIZATION postgres" -f "$1"; }
read_fails() {
  local out
  out=$(db -c "SELECT name || coalesce(': ' || detail, '') FROM rehearsal._t_fail ORDER BY 1") || { echo "could not read rehearsal._t_fail" >&2; exit 2; }
  printf '%s' "${out//$'\r'/}"
}
body_md5() {
  local out
  out=$(db -c "SELECT md5(prosrc) FROM pg_proc WHERE oid = to_regprocedure('public.$1')") || { echo "could not read the body of $1" >&2; exit 2; }
  printf '%s' "${out//$'\r'/}"
}
FNS=('get_my_wallet_movements(uuid, text, integer, timestamptz, uuid, uuid)' 'get_my_wallet_history_accounts()'
     'get_my_month_ride_value()' '_wallet_movement_kind(text, text, text)' '_wallet_movement_group(text)')

fresh
if [ "$MIG" != none ]; then
  for pass in 1 2; do
    apply "$MIG" >/dev/null || { echo "FAIL migration (pass $pass)"; exit 1; }
  done
  want=()
  for f in "${FNS[@]}"; do want+=("$(body_md5 "$f")") || exit 2; done
fi
run_tests || { echo "FAIL tests.sql raised an error"; exit 1; }
fails=$(read_fails) || exit 2

if [ "$MIG" != none ]; then
  # Removed on every way out: the checks below can stop the script with exit 2.
  tmp="$(mktemp)" || { echo "could not create a temporary file" >&2; exit 2; }; trap 'rm -f "$tmp"' EXIT
  # N1: a copy with Windows line ends applies, passes the same tests and leaves the same bodies.
  fresh
  sed 's/$/\r/' "$MIG" > "$tmp"
  rc=0; apply "$tmp" >/dev/null 2>&1 || rc=$?
  [ "$rc" -eq 0 ] || [ "$rc" -eq 3 ] || { echo "could not apply the CRLF copy (psql exited $rc)" >&2; exit 2; }
  if [ "$rc" -eq 0 ]; then
    run_tests || fails+=$'\n'"N1 tests.sql raised an error after a CRLF copy"
    crlf_fails=$(read_fails) || exit 2
    [ -n "$crlf_fails" ] && fails+=$'\n'"N1 a CRLF copy passes the tests: ${crlf_fails//$'\n'/; }"
    i=0
    for f in "${FNS[@]}"; do
      got=$(body_md5 "$f") || exit 2
      [ "$got" = "${want[$i]}" ] || fails+=$'\n'"N1 a CRLF copy leaves $f at md5 ${want[$i]}: $got"
      i=$((i + 1))
    done
  else
    fails+=$'\n'"N1 a CRLF copy applies"
  fi

  # N2: a migration that left anon able to run the movements stops.
  fresh
  sed "s/^GRANT EXECUTE ON FUNCTION public.get_my_wallet_movements(uuid, text, integer, timestamptz, uuid, uuid) TO authenticated;/&\nGRANT EXECUTE ON FUNCTION public.get_my_wallet_movements(uuid, text, integer, timestamptz, uuid, uuid) TO anon;/" "$MIG" > "$tmp"
  out=$(apply "$tmp" 2>&1) && fails+=$'\n'"N2 anon allowed to run the movements stops the migration (it applied)"
  case "$out" in *"anon can run"*) ;; *) fails+=$'\n'"N2 anon allowed to run the movements stops the migration with its own message";; esac
  got=$(body_md5 'get_my_wallet_movements(uuid, text, integer, timestamptz, uuid, uuid)') || exit 2
  [ -z "$got" ] || fails+=$'\n'"N2 a stopped migration leaves no get_my_wallet_movements"

  # N3: a function with a wider search_path stops the migration.
  fresh
  awk '/^CREATE OR REPLACE FUNCTION public.get_my_wallet_movements\(/ { f = 1 }
       f && /^SET search_path = pg_catalog, pg_temp$/ { $0 = "SET search_path = public, pg_temp"; f = 0 } { print }' "$MIG" > "$tmp"
  grep -q 'SET search_path = public, pg_temp' "$tmp" || { echo "could not set up N3"; exit 2; }
  out=$(apply "$tmp" 2>&1) && fails+=$'\n'"N3 a wider search_path stops the migration (it applied)"
  case "$out" in *"has search_path"*) ;; *) fails+=$'\n'"N3 a wider search_path stops the migration with its own message";; esac

  # N4: a helper left runnable by clients stops the migration.
  fresh
  sed "s/^REVOKE ALL ON FUNCTION public._wallet_movement_group(text) FROM PUBLIC, anon, authenticated, service_role;/&\nGRANT EXECUTE ON FUNCTION public._wallet_movement_group(text) TO authenticated;/" "$MIG" > "$tmp"
  out=$(apply "$tmp" 2>&1) && fails+=$'\n'"N4 a client-runnable helper stops the migration (it applied)"
  case "$out" in *"a client can run"*) ;; *) fails+=$'\n'"N4 a client-runnable helper stops the migration with its own message";; esac
fi

"$BIN/psql" "${CONN[@]}" -d postgres -qAt -c "DROP DATABASE IF EXISTS \"$DB\" WITH (FORCE)" >/dev/null 2>&1
fails="${fails#$'\n'}"
if [ -n "$fails" ]; then
  while IFS= read -r line; do [ -n "$line" ] && echo "FAIL $line"; done <<< "$fails"
  exit 1
fi
echo "PASS"
