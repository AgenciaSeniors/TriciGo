#!/usr/bin/env bash
# Rehearsal of migration 00729 (TG-97; local Postgres 16 or 17, no PostGIS needed).
#   supabase/tests/00729/run.sh none                         -> scaffold + tests: must FAIL (exit 1)
#   supabase/tests/00729/run.sh supabase/migrations/<file>   -> scaffold + migration twice + tests, then
#       a CRLF copy and negative tests of the migration's own guards: must PASS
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

# A fresh database with the scaffold and the failure table.
fresh() {
  "$BIN/psql" "${CONN[@]}" -d postgres -qAt -v ON_ERROR_STOP=1 \
    -c "DROP DATABASE IF EXISTS \"$DB\" WITH (FORCE)" -c "CREATE DATABASE \"$DB\"" >/dev/null || { echo "could not create $DB"; exit 2; }
  db -f "$DIR/scaffold.sql" >/dev/null || { echo "scaffold failed"; exit 2; }
  db -c "CREATE SCHEMA rehearsal; CREATE TABLE rehearsal._t_fail (name text NOT NULL, detail text);
         GRANT USAGE ON SCHEMA rehearsal TO PUBLIC; GRANT INSERT, SELECT ON rehearsal._t_fail TO PUBLIC;" >/dev/null || { echo "could not create rehearsal._t_fail"; exit 2; }
}
# Apply a migration file as postgres, the scaffold's owner, which is not a superuser (as in production).
apply() { db -1 -c "SET SESSION AUTHORIZATION postgres" -f "$1"; }
# The failures recorded by tests.sql, without carriage returns. No pipe: a failed read must stop the
# script, never look like "no failures". The message goes to stderr: on stdout it would be captured
# and printed as a FAIL line, which CI would take as the expected RED.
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

fresh
if [ "$MIG" != none ]; then
  # 1st pass in one transaction (as a migration runs), 2nd to prove it is idempotent.
  for pass in 1 2; do
    apply "$MIG" >/dev/null || { echo "FAIL migration (pass $pass)"; exit 1; }
  done
fi
run_tests || { echo "FAIL tests.sql raised an error"; exit 1; }
fails=$(read_fails) || exit 2

if [ "$MIG" != none ]; then
  want_txns=$(sed -nE "s/.*c_md5 constant text := '([0-9a-f]{32})'.*/\1/p" "$MIG")
  want_trend=$(sed -nE "s/.*c_new_md5 +constant text := '([0-9a-f]{32})'.*/\1/p" "$MIG")
  [ -n "$want_txns" ] && [ -n "$want_trend" ] || { echo "could not read the expected md5s from $MIG"; exit 2; }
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
    got=$(body_md5 'get_my_wallet_transactions(uuid, integer, integer)') || exit 2
    [ "$got" = "$want_txns" ] || fails+=$'\n'"N1 a CRLF copy leaves get_my_wallet_transactions at md5 $want_txns: $got"
    got=$(body_md5 'get_driver_performance_trend(uuid, integer)') || exit 2
    [ "$got" = "$want_trend" ] || fails+=$'\n'"N1 a CRLF copy leaves get_driver_performance_trend at md5 $want_trend: $got"
  else
    fails+=$'\n'"N1 a CRLF copy applies"
  fi

  # N2: a trend body the migration does not know stops it, and the wallet function goes with it.
  fresh
  db -c "SET ROLE postgres; CREATE OR REPLACE FUNCTION public.get_driver_performance_trend(p_driver_id uuid, p_days integer DEFAULT 30)
         RETURNS TABLE(day date, completed_count integer, canceled_count integer, accepted_count integer, avg_response_time_s numeric)
         LANGUAGE sql STABLE SET search_path TO 'public', 'extensions', 'pg_catalog'
         AS \$f\$ SELECT NULL::date, 0, 0, 0, NULL::numeric \$f\$" >/dev/null || { echo "could not set up N2"; exit 2; }
  out=$(apply "$MIG" 2>&1) && fails+=$'\n'"N2 an unknown trend body stops the migration (it applied)"
  case "$out" in *"get_driver_performance_trend(uuid,integer) has an unknown body"*) ;; *) fails+=$'\n'"N2 an unknown trend body stops the migration with its own message";; esac
  got=$(body_md5 'get_my_wallet_transactions(uuid, integer, integer)') || exit 2
  [ -z "$got" ] || fails+=$'\n'"N2 a stopped migration leaves no get_my_wallet_transactions"

  # N3: a wallet function body that is not the expected one stops the migration (the md5 check).
  fresh
  sed "s/'kind', lt.metadata -> 'kind'/'kind', lt.metadata/" "$MIG" > "$tmp"
  out=$(apply "$tmp" 2>&1) && fails+=$'\n'"N3 a changed wallet function stops the migration (it applied)"
  case "$out" in *"get_my_wallet_transactions(uuid,integer,integer) has md5"*) ;; *) fails+=$'\n'"N3 a changed wallet function stops the migration with its own message";; esac

  # N4: a migration that left anon able to run the wallet function stops.
  fresh
  sed "s/FROM PUBLIC, anon;/FROM PUBLIC;\nGRANT EXECUTE ON FUNCTION public.get_my_wallet_transactions(uuid, integer, integer) TO anon;/" "$MIG" > "$tmp"
  out=$(apply "$tmp" 2>&1) && fails+=$'\n'"N4 anon allowed to run the wallet function stops the migration (it applied)"
  case "$out" in *"anon can run"*) ;; *) fails+=$'\n'"N4 anon allowed to run the wallet function stops the migration with its own message";; esac
fi

"$BIN/psql" "${CONN[@]}" -d postgres -qAt -c "DROP DATABASE IF EXISTS \"$DB\" WITH (FORCE)" >/dev/null 2>&1
fails="${fails#$'\n'}"
if [ -n "$fails" ]; then
  while IFS= read -r line; do [ -n "$line" ] && echo "FAIL $line"; done <<< "$fails"
  exit 1
fi
echo "PASS"
