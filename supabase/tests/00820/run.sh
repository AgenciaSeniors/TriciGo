#!/usr/bin/env bash
# Rehearsal of migration 00820 (local Postgres 16 or 17, no PostGIS needed). It starts from the
# scaffold of 00778 and from 00778 itself, as it is in production.
#   supabase/tests/00820/run.sh none                         -> 00778 + tests: must FAIL (exit 1)
#   supabase/tests/00820/run.sh supabase/migrations/<file>   -> 00778 + migration twice + tests, then
#       a CRLF copy and negative tests of the migration's own checks: must PASS
# Exit 0 pass, 1 a check failed or the migration failed, 2 the rehearsal could not run.
# Connection: PGHOST (127.0.0.1), PGPORT (5433), PGUSER (pgtest, a superuser), PGBIN (folder of psql).
set -u
export PGCLIENTENCODING=UTF8 LC_MESSAGES=C PGOPTIONS="-c client_min_messages=warning"
DIR="$(cd "$(dirname "$0")" && pwd)"
MIG="${1:?usage: run.sh none|<migration file>}"
BASE="$DIR/../../migrations/00778_wallet_history.sql"
BIN="${PGBIN:-/usr/lib/postgresql/16/bin}"
CONN=(-h "${PGHOST:-127.0.0.1}" -p "${PGPORT:-5433}" -U "${PGUSER:-pgtest}")
DB="rehearsal_$(basename "$DIR")"
FN='get_my_wallet_movements(uuid, text, integer, timestamptz, uuid, uuid)'
db() { "$BIN/psql" "${CONN[@]}" -d "$DB" -qAt -v ON_ERROR_STOP=1 "$@"; }
# psql exits 3 when a statement of tests.sql raised an error: that is a result. Any other failure
# means the rehearsal could not run (exit 2). Call it directly, never inside $( ).
run_tests() {
  local rc=0
  db -f "$DIR/tests.sql" >/dev/null || rc=$?
  [ "$rc" -eq 0 ] || [ "$rc" -eq 3 ] || { echo "could not run tests.sql (psql exited $rc)" >&2; exit 2; }
  return "$rc"
}
# Apply a migration file as postgres, the scaffold's owner, which is not a superuser (as in production).
apply() { db -1 -c "SET SESSION AUTHORIZATION postgres" -f "$1"; }
# The scaffold, 00778, the data, and what every person reads with the function of 00778.
fresh() {
  "$BIN/psql" "${CONN[@]}" -d postgres -qAt -v ON_ERROR_STOP=1 \
    -c "DROP DATABASE IF EXISTS \"$DB\" WITH (FORCE)" -c "CREATE DATABASE \"$DB\"" >/dev/null || { echo "could not create $DB"; exit 2; }
  db -f "$DIR/../00778/scaffold.sql" >/dev/null || { echo "scaffold failed"; exit 2; }
  # As in production, a new function is born open to every role of the API: what a DROP and CREATE has to close again.
  db -c "ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public GRANT EXECUTE ON FUNCTIONS TO anon, authenticated, service_role" >/dev/null || { echo "defaults failed"; exit 2; }
  apply "$BASE" >/dev/null || { echo "00778 failed"; exit 2; }
  db -f "$DIR/data.sql" >/dev/null || { echo "data failed"; exit 2; }
}
read_fails() {
  local out
  out=$(db -c "SELECT name || coalesce(': ' || detail, '') FROM rehearsal._t_fail ORDER BY 1") || { echo "could not read rehearsal._t_fail" >&2; exit 2; }
  printf '%s' "${out//$'\r'/}"
}
# The body, the owner, the grants and the settings of the function, and of the list of places that it reads.
state() {
  local out
  out=$(db -c "SELECT concat_ws('|', proname, md5(prosrc), length(prosrc), pg_get_function_result(oid), pg_get_userbyid(proowner), proacl, proconfig, prosecdef, provolatile) FROM pg_proc WHERE oid IN (to_regprocedure('public.$FN'), to_regprocedure('public._wallet_movement_text(text, text)')) ORDER BY proname DESC") || { echo "could not read the function" >&2; exit 2; }
  printf '%s' "${out//$'\r'/}"
}

fresh
if [ "$MIG" != none ]; then
  for pass in 1 2; do
    apply "$MIG" >/dev/null || { echo "FAIL migration (pass $pass)"; exit 1; }
  done
  want=$(state) || exit 2
fi
run_tests || { echo "FAIL tests.sql raised an error"; exit 1; }
fails=$(read_fails) || exit 2

if [ "$MIG" != none ]; then
  # Removed on every way out: the checks below can stop the script with exit 2.
  tmp="$(mktemp)" || { echo "could not create a temporary file" >&2; exit 2; }; trap 'rm -f "$tmp"' EXIT
  # N1: a copy with Windows line ends applies, passes the same tests and leaves the same function.
  fresh
  before=$(state) || exit 2
  sed 's/$/\r/' "$MIG" > "$tmp"
  rc=0; apply "$tmp" >/dev/null 2>&1 || rc=$?
  [ "$rc" -eq 0 ] || [ "$rc" -eq 3 ] || { echo "could not apply the CRLF copy (psql exited $rc)" >&2; exit 2; }
  if [ "$rc" -eq 0 ]; then
    run_tests || fails+=$'\n'"N1 tests.sql raised an error after a CRLF copy"
    crlf_fails=$(read_fails) || exit 2
    [ -n "$crlf_fails" ] && fails+=$'\n'"N1 a CRLF copy passes the tests: ${crlf_fails//$'\n'/; }"
    got=$(state) || exit 2
    [ "$got" = "$want" ] || fails+=$'\n'"N1 a CRLF copy leaves the same function: $got"
  else
    fails+=$'\n'"N1 a CRLF copy applies"
  fi

  # A migration that must stop: with its own message, and with the function of before in place.
  stops() { # name, message, state expected
    local out got
    out=$(apply "$tmp" 2>&1) && fails+=$'\n'"$1 (it applied)"
    case "$out" in *"$2"*) ;; *) fails+=$'\n'"$1 with its own message: $out";; esac
    got=$(state) || exit 2
    [ "$got" = "$3" ] || fails+=$'\n'"$1 and leaves the function as it was: $got"
  }

  # N2: a function that is not the one of 00778 is never replaced.
  fresh
  db -c "SET SESSION AUTHORIZATION postgres" -c "DO \$n2\$ BEGIN EXECUTE replace(pg_get_functiondef('public.$FN'::regprocedure), 'Esa billetera no es tuya.', 'Otra.'); END \$n2\$" >/dev/null || { echo "could not set up N2"; exit 2; }
  other=$(state) || exit 2
  [ "$other" != "$before" ] || { echo "could not set up N2"; exit 2; }
  cp "$MIG" "$tmp"
  stops "N2 an unknown body stops the migration" "unknown body" "$other"

  # N3 and N4: a migration that left anon or the service role able to run it stops.
  for role in anon service_role; do
    fresh
    sed "s/^GRANT EXECUTE ON FUNCTION public.get_my_wallet_movements(.*) TO authenticated;/&\nGRANT EXECUTE ON FUNCTION public.$FN TO $role;/" "$MIG" > "$tmp"
    cmp -s "$MIG" "$tmp" && { echo "could not set up N3/N4"; exit 2; }
    stops "N3 $role allowed to run it stops the migration" "$role can run" "$before"
  done

  # N6: without its REVOKE it stops: the function was born open to anon and the service role.
  fresh
  sed '/^REVOKE ALL ON FUNCTION public.get_my_wallet_movements/d' "$MIG" > "$tmp"
  cmp -s "$MIG" "$tmp" && { echo "could not set up N6"; exit 2; }
  stops "N6 without its REVOKE the migration stops" "anon can run" "$before"

  # N7: a list of places that a client can run, or that shows a place it does not know, stops.
  fresh
  sed '/^REVOKE ALL ON FUNCTION public._wallet_movement_text(/d' "$MIG" > "$tmp"
  cmp -s "$MIG" "$tmp" && { echo "could not set up N7"; exit 2; }
  stops "N7 a list that a client can run stops the migration" "a client can run" "$before"
  fresh
  sed "s/^   WHERE o.place = ANY (ARRAY\\[/   WHERE o.place IS NOT NULL OR p_key = ANY (ARRAY[/" "$MIG" > "$tmp"
  cmp -s "$MIG" "$tmp" && { echo "could not set up N8"; exit 2; }
  stops "N8 a list that shows every place stops the migration" "hide a place it does not know" "$before"

  # N9: a list that shows what the team wrote for itself stops.
  fresh
  sed "s/(reset\\[\\[:space:\\]\\]+bono|/(/" "$MIG" > "$tmp"
  cmp -s "$MIG" "$tmp" && { echo "could not set up N9"; exit 2; }
  stops "N9 a list that shows the team's own notes stops the migration" "wrote for itself" "$before"

  # N10: a slip of the copy that no sample call sees: one place more in the list.
  fresh
  sed "s/^     'admin_adjust', 'admin_gift'$/     'admin_adjust', 'admin_gift', 'cargo_bonus'/" "$MIG" > "$tmp"
  cmp -s "$MIG" "$tmp" && { echo "could not set up N10"; exit 2; }
  stops "N10 a list with one place more stops the migration" "has md5" "$before"

  # N11: run again after a later migration added its place: it does not put the old list back.
  fresh
  apply "$MIG" >/dev/null || { echo "could not set up N11"; exit 2; }
  db -c "SET SESSION AUTHORIZATION postgres" -c "DO \$n11\$ BEGIN EXECUTE replace(pg_get_functiondef('public._wallet_movement_text(text, text)'::regprocedure), '''admin_adjust'', ''admin_gift''' || chr(10), '''admin_adjust'', ''admin_gift'', ''a_later_place''' || chr(10)); END \$n11\$" >/dev/null || { echo "could not set up N11"; exit 2; }
  later=$(state) || exit 2
  [ "$later" != "$want" ] || { echo "could not set up N11"; exit 2; }
  cp "$MIG" "$tmp"
  stops "N11 a list that a later migration changed stops it" "a later migration changed it" "$later"

  # N5: without 00778 there is nothing to start from.
  fresh
  db -c "DROP FUNCTION public.$FN" >/dev/null || { echo "could not set up N5"; exit 2; }
  cp "$MIG" "$tmp"
  stops "N5 without the function of 00778 the migration stops" "does not exist" ""
fi

"$BIN/psql" "${CONN[@]}" -d postgres -qAt -c "DROP DATABASE IF EXISTS \"$DB\" WITH (FORCE)" >/dev/null 2>&1
fails="${fails#$'\n'}"
if [ -n "$fails" ]; then
  while IFS= read -r line; do [ -n "$line" ] && echo "FAIL $line"; done <<< "$fails"
  exit 1
fi
echo "PASS"
