#!/usr/bin/env bash
# Rehearsal of 00799 (TG-142: the review of a referral, and quests that a client can only turn off).
#   supabase/tests/00799/run.sh none                     -> scaffold + tests.sql: must FAIL (exit 1)
#   supabase/tests/00799/run.sh supabase/migrations/00799_referral_review_and_frozen_quests.sql
#        -> scaffold + migration twice + tests.sql, then a CRLF copy and a database without
#           driver_quests (no migration creates that table): must PASS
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
# A statement of tests.sql that raises an error makes psql exit 3: that is a result. Any other
# failure means the rehearsal could not run.
run_tests() {
  local rc=0
  db -f "$DIR/tests.sql" >/dev/null || rc=$?
  [ "$rc" -eq 0 ] || [ "$rc" -eq 3 ] || { echo "could not run tests.sql (psql exited $rc)" >&2; exit 2; }
  return "$rc"
}
build() {
  "$BIN/psql" "${CONN[@]}" -d postgres -qAt -v ON_ERROR_STOP=1 \
    -c "DROP DATABASE IF EXISTS \"$DB\" WITH (FORCE)" -c "CREATE DATABASE \"$DB\"" >/dev/null || { echo "could not create $DB" >&2; exit 2; }
  db -f "$DIR/scaffold.sql" >/dev/null || { echo "scaffold failed" >&2; exit 2; }
  db -c "CREATE SCHEMA rehearsal; CREATE TABLE rehearsal._t_fail (name text NOT NULL, detail text);
         GRANT USAGE ON SCHEMA rehearsal TO PUBLIC; GRANT INSERT, SELECT ON rehearsal._t_fail TO PUBLIC;" >/dev/null \
    || { echo "could not create rehearsal._t_fail" >&2; exit 2; }
}
apply() { db -1 -c "SET SESSION AUTHORIZATION postgres" -f "$1"; }
# finish: print what failed and stop there.
finish() {
  local fails
  fails=$(db -c "SELECT name || coalesce(': ' || detail, '') FROM rehearsal._t_fail ORDER BY 1") || { echo "could not read rehearsal._t_fail" >&2; exit 2; }
  fails=${fails//$'\r'/}
  if [ -n "$fails" ]; then
    while IFS= read -r line; do echo "FAIL $line"; done <<< "$fails"
    exit 1
  fi
}

build
if [ "$MIG" != none ]; then
  for pass in 1 2; do
    apply "$MIG" >/dev/null || { echo "FAIL migration (pass $pass)"; exit 1; }
  done
fi
run_tests || { echo "FAIL tests.sql raised an error"; exit 1; }
finish

if [ "$MIG" != none ]; then
  # A copy with Windows line endings applies twice and passes the same checks.
  build
  # The copy is removed on every way out, and only an error of the copy itself (psql exits 3) is a FAIL.
  crlf="$(mktemp)" || { echo "could not create a temporary file" >&2; exit 2; }; trap 'rm -f "$crlf"' EXIT; sed 's/$/\r/' "$MIG" > "$crlf"
  for pass in 1 2; do
    rc=0; apply "$crlf" >/dev/null || rc=$?
    [ "$rc" -eq 0 ] || [ "$rc" -eq 3 ] || { echo "could not apply the CRLF copy (psql exited $rc)" >&2; exit 2; }
    [ "$rc" -eq 0 ] || { echo "FAIL N1 a CRLF copy applies (pass $pass)"; exit 1; }
  done
  run_tests || { echo "FAIL N1 tests.sql raised an error after the CRLF copy"; exit 1; }
  finish

  # A database rebuilt from the migrations has no driver_quests: the rest still applies.
  build
  db -c "DROP TABLE public.driver_quest_progress, public.driver_quests" >/dev/null || { echo "could not drop driver_quests" >&2; exit 2; }
  apply "$MIG" >/dev/null 2>&1 || { echo "FAIL N2 the migration applies without driver_quests"; exit 1; }
  has=$(db -c "SELECT to_regprocedure('public.admin_referral_review(uuid[])') IS NOT NULL") || exit 2
  [ "$has" = t ] || { echo "FAIL N2 without driver_quests the review is still created"; exit 1; }
fi

"$BIN/psql" "${CONN[@]}" -d postgres -qAt -c "DROP DATABASE IF EXISTS \"$DB\" WITH (FORCE)" >/dev/null 2>&1
echo "PASS"
