#!/usr/bin/env bash
# Rehearsal of 00886 (contract in supabase/tests/README.md). It needs PostGIS, and stands on 00800 and
# 00801: the scaffold and the checks of 00801 are used as they are.
#   supabase/tests/00886/run.sh none                                         -> must FAIL (exit 1)
#   supabase/tests/00886/run.sh supabase/migrations/00886_rider_assistant.sql -> must PASS
# With the migration, first the checks of 00801 (the drivers' assistant has not changed), then its own,
# then two passengers at once for the last money, and the migration without what holds it.
# Exit 0 pass, 1 a check failed or the migration failed, 2 the rehearsal could not run.
# Connection: PGHOST (127.0.0.1), PGPORT (5433), PGUSER (pgtest, a superuser), PGBIN (folder of psql).
set -u
export PGCLIENTENCODING=UTF8 LC_MESSAGES=C
DIR="$(cd "$(dirname "$0")" && pwd)"
MIG="${1:?usage: run.sh none|<migration file>}"
OLD="$DIR/../00801"
BIN="${PGBIN:-/usr/lib/postgresql/16/bin}"
CONN=(-h "${PGHOST:-127.0.0.1}" -p "${PGPORT:-5433}" -U "${PGUSER:-pgtest}")
DB="rehearsal_$(basename "$DIR")"
TMP="$(mktemp -d)" || { echo "could not create a temporary folder" >&2; exit 2; }
db() { "$BIN/psql" "${CONN[@]}" -d "$DB" -qAt -v ON_ERROR_STOP=1 "$@"; }
admin() { "$BIN/psql" "${CONN[@]}" -d postgres -qAt -v ON_ERROR_STOP=1 "$@"; }
trap 'admin -c "DROP DATABASE IF EXISTS \"$DB\" WITH (FORCE)" >/dev/null 2>&1; rm -rf "$TMP"' EXIT
# As a migration runs: one transaction, as postgres, which is not a superuser (as in production). psql exits 3 when
# the SQL raised an error; anything else says nothing of the migration.
apply() {
  local rc=0
  db -1 -c "SET SESSION AUTHORIZATION postgres" -f "$1" >/dev/null || rc=$?
  [ "$rc" -eq 0 ] || [ "$rc" -eq 3 ] || { echo "could not run $1 (psql exited $rc)" >&2; exit 2; }
  return "$rc"
}
fresh() {
  admin -c "DROP DATABASE IF EXISTS \"$DB\" WITH (FORCE)" -c "CREATE DATABASE \"$DB\"" >/dev/null || { echo "could not create $DB"; exit 2; }
  db -f "$OLD/scaffold.sql" >/dev/null && db -f "$DIR/scaffold.sql" >/dev/null && apply "$DIR/../../migrations/00800_support_faqs.sql" \
    && apply "$DIR/../../migrations/00801_driver_assistant.sql" || { echo "scaffold failed"; exit 2; }
  db -c "CREATE SCHEMA rehearsal; CREATE TABLE rehearsal._t_fail (name text NOT NULL, detail text);
         GRANT USAGE ON SCHEMA rehearsal TO PUBLIC; GRANT INSERT, SELECT ON rehearsal._t_fail TO PUBLIC;" >/dev/null || { echo "could not create the results table"; exit 2; }
}
fails=0
bad() { echo "FAIL $1"; fails=1; }
# check <label> <file>: runs a file of checks and prints what failed.
check() {
  local rc=0 line found
  db -f "$2" >/dev/null || rc=$?
  [ "$rc" -eq 0 ] || [ "$rc" -eq 3 ] || { echo "could not run $2 (psql exited $rc)" >&2; exit 2; }
  [ "$rc" -eq 0 ] || bad "$1: it raised an error"
  found=$(db -c "SELECT name || coalesce(': ' || detail, '') FROM rehearsal._t_fail ORDER BY 1") || { echo "could not read rehearsal._t_fail"; exit 2; }
  while IFS= read -r line; do [ -z "$line" ] || bad "$1: $line"; done <<< "${found//$'\r'/}"
  db -c "DELETE FROM rehearsal._t_fail" >/dev/null
}

fresh
if [ "$MIG" != none ]; then
  for pass in 1 2; do apply "$MIG" || { echo "FAIL migration (pass $pass)"; exit 1; }; done
fi
check "the drivers, as in 00801" "$OLD/tests.sql"
check "the passengers" "$DIR/tests.sql"
[ "$MIG" != none ] || exit "$fails"

# Two passengers, room for one: the second one waits for the row of the month and sees the new sum.
db -c "SELECT rehearsal.clean(); INSERT INTO public.assistant_spend (month, audience) VALUES (public._assistant_month(now()), 'rider');
       UPDATE public.platform_config SET value = '0.0015' WHERE key = 'rider_assistant_monthly_usd';" >/dev/null
db -c "BEGIN; SELECT rehearsal.ask(121, 'k1'); SELECT pg_sleep(3); COMMIT;" >/dev/null & first=$!
for i in $(seq 1 100); do
  [ "$(db -c "SELECT count(*) FROM pg_stat_activity WHERE datname = current_database() AND wait_event = 'PgSleep'")" = 1 ] && break; sleep 0.05
done
second=$(db -c "SELECT rehearsal.ask(122, 'k2') ->> 'status'"); wait "$first"
spent=$(db -c "SELECT string_agg(audience || ':' || micro_usd, ' ') FROM public.assistant_spend")
[ "$second" = month_cap ] && [ "$spent" = "rider:1000" ] || bad "K1 two passengers, room for one: the second got $second, and $spent"

refuses() { # name, sed script
  sed "$2" "$MIG" > "$TMP/neg.sql"
  if cmp -s "$TMP/neg.sql" "$MIG"; then bad "$1: the mutation changed nothing"; return; fi
  fresh
  if apply "$TMP/neg.sql" 2>/dev/null; then bad "$1: it was applied"; fi
}
refuses "N1 functions open to the API" '/REVOKE ALL ON FUNCTION %s FROM PUBLIC/d'
refuses "N2 an account that is not of the session" 's/THEN public._assistant_wallet(auth.uid()) END/THEN public._assistant_wallet(NULL) END/; s/CASE WHEN auth.uid() IS NOT NULL/CASE WHEN true/'
refuses "N3 the address of a trip" "s/'vehicle', p_ride.service_type,/'vehicle', p_ride.service_type, 'from', p_ride.pickup_address,/"
fresh
db -c "CREATE OR REPLACE FUNCTION public._assistant_mode() RETURNS text LANGUAGE sql STABLE AS 'SELECT ''on''::text'" >/dev/null
apply "$MIG" 2> "$TMP/body" && bad "N4 it was applied over a body it does not know"
grep -q '_assistant_mode()' "$TMP/body" || bad "N4 it does not say which one: $(head -1 "$TMP/body")"
fresh
apply "$MIG" || bad "N5 over the bodies of 00800 and 00801"
db -c "CREATE OR REPLACE FUNCTION public._assistant_mode() RETURNS text LANGUAGE sql STABLE SET search_path TO 'public', 'pg_catalog' AS '
  -- 00886, and a change of later
  SELECT ''on''::text'" >/dev/null
apply "$MIG" 2> "$TMP/later" && bad "N5 it was applied over a later change that keeps its mark"
grep -q '_assistant_mode()' "$TMP/later" || bad "N5 it does not say which one: $(head -1 "$TMP/later")"
fresh
sed 's/$/\r/' "$MIG" > "$TMP/crlf.sql"
apply "$TMP/crlf.sql" && apply "$MIG" || bad "N6 a copy with Windows line endings, and then the good one"
[ "$fails" -eq 0 ] && echo PASS
exit "$fails"
