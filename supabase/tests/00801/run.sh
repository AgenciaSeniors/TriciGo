#!/usr/bin/env bash
# Rehearsal of 00801 (contract in supabase/tests/README.md). It needs PostGIS, and 00800, which is
# applied on top of the scaffold: the assistant reads its questions.
#   supabase/tests/00801/run.sh none                                          -> must FAIL (exit 1)
#   supabase/tests/00801/run.sh supabase/migrations/00801_driver_assistant.sql -> must PASS
# After tests.sql come the races (two real sessions) and the migration without each of its locks.
# Exit 0 pass, 1 a check failed or the migration failed, 2 the rehearsal could not run.
# Connection: PGHOST (127.0.0.1), PGPORT (5433), PGUSER (pgtest, a superuser), PGBIN (folder of psql).
set -u
export PGCLIENTENCODING=UTF8 LC_MESSAGES=C
DIR="$(cd "$(dirname "$0")" && pwd)"
MIG="${1:?usage: run.sh none|<migration file>}"
FAQS="$DIR/../../migrations/00800_support_faqs.sql"
BIN="${PGBIN:-/usr/lib/postgresql/16/bin}"
CONN=(-h "${PGHOST:-127.0.0.1}" -p "${PGPORT:-5433}" -U "${PGUSER:-pgtest}")
DB="rehearsal_$(basename "$DIR")"
TMP="$(mktemp -d)"
db() { "$BIN/psql" "${CONN[@]}" -d "$DB" -qAt -v ON_ERROR_STOP=1 "$@"; }
admin() { "$BIN/psql" "${CONN[@]}" -d postgres -qAt -v ON_ERROR_STOP=1 "$@"; }
trap 'admin -c "DROP DATABASE IF EXISTS \"$DB\" WITH (FORCE)" >/dev/null 2>&1; rm -rf "$TMP"' EXIT
# As a migration runs: one transaction, as postgres, which is not a superuser (as in production).
apply() { db -1 -c "SET SESSION AUTHORIZATION postgres" -f "$1" >/dev/null; }
fresh() {
  admin -c "DROP DATABASE IF EXISTS \"$DB\" WITH (FORCE)" -c "CREATE DATABASE \"$DB\"" >/dev/null || { echo "could not create $DB"; exit 2; }
  db -f "$DIR/scaffold.sql" >/dev/null && apply "$FAQS" || { echo "scaffold failed"; exit 2; }
  db -c "CREATE SCHEMA rehearsal; CREATE TABLE rehearsal._t_fail (name text NOT NULL, detail text);
         GRANT USAGE ON SCHEMA rehearsal TO PUBLIC; GRANT INSERT, SELECT ON rehearsal._t_fail TO PUBLIC;" >/dev/null || { echo "could not create rehearsal._t_fail"; exit 2; }
}
fails=0
bad() { echo "FAIL $1"; fails=1; }

fresh
if [ "$MIG" != none ]; then
  for pass in 1 2; do apply "$MIG" || { echo "FAIL migration (pass $pass)"; exit 1; }; done
fi
rc=0; db -f "$DIR/tests.sql" >/dev/null || rc=$?
[ "$rc" -eq 0 ] || [ "$rc" -eq 3 ] || { echo "could not run tests.sql (psql exited $rc)" >&2; exit 2; }
[ "$rc" -eq 0 ] || bad "tests.sql raised an error"
found=$(db -c "SELECT name || coalesce(': ' || detail, '') FROM rehearsal._t_fail ORDER BY 1") || { echo "could not read rehearsal._t_fail"; exit 2; }
while IFS= read -r line; do [ -z "$line" ] || bad "$line"; done <<< "${found//$'\r'/}"
[ "$MIG" != none ] || exit "$fails"

# Races ------------------------------------------------------------------------------------------
# race <first> <second>: the first call holds its transaction open while the second one arrives;
# prints the status that the second one gets. The people are those of tests.sql.
race() {
  # The month row is there before, as on any day but the first: a new row would make the second
  # transaction wait at its INSERT, and the condition of the UPDATE would never be put to the test.
  db -c "SELECT rehearsal.clean(); INSERT INTO public.assistant_spend (month) VALUES (public._assistant_month(now()));
         UPDATE public.platform_config SET value = '0.0015' WHERE key = 'driver_assistant_monthly_usd';" >/dev/null
  db -c "BEGIN; SELECT $1; SELECT pg_sleep(3); COMMIT;" >/dev/null & local first=$!
  local i; for i in $(seq 1 100); do
    [ "$(db -c "SELECT count(*) FROM pg_stat_activity WHERE datname = current_database() AND wait_event = 'PgSleep'")" = 1 ] && break; sleep 0.05
  done
  db -c "SELECT ($2) ->> 'status'"
  wait "$first"
}
second=$(race "rehearsal.start(102, 'r1')" "rehearsal.start(105, 'r2')")
spent=$(db -c "SELECT rehearsal.spent()")
[ "$second" = month_cap ] && [ "$spent" = 1000 ] || bad "K1 two drivers, room for one: the second got $second and $spent was spent"
second=$(race "rehearsal.start(102, 'r3')" "rehearsal.start(102, 'r4')")
[ "$second" = busy ] || bad "K2 two questions of one driver at once: the second got $second"
second=$(race "rehearsal.start(102, 'r5')" "rehearsal.start(102, 'r5')")
[ "$second" = busy ] || bad "K3 the same question twice at once: the second got $second"

# Without each lock ------------------------------------------------------------------------------
# The cap read first and spent after, instead of one conditional UPDATE: the race has to catch it.
# (The INSERT goes too: on a row that another transaction is changing, it waits like the UPDATE.)
sed -e 's/^  INSERT INTO public.assistant_spend (month) VALUES (v_month) ON CONFLICT (month) DO NOTHING;/  SELECT count(*) INTO v_attempts FROM public.assistant_spend s WHERE s.month = v_month AND s.micro_usd + p_reserve_micro_usd <= public._assistant_cap_micro_usd();/' \
    -e 's/WHERE month = v_month AND micro_usd + p_reserve_micro_usd <= public._assistant_cap_micro_usd();/WHERE month = v_month AND v_attempts = 1;/' "$MIG" > "$TMP/cap.sql"
cmp -s "$TMP/cap.sql" "$MIG" && bad "Q1 the mutation changed nothing"
apply "$TMP/cap.sql" || bad "Q1 the mutated migration did not apply"
second=$(race "rehearsal.start(102, 'r6')" "rehearsal.start(105, 'r7')")
[ "$second" = ok ] || bad "Q1 the race does not catch a cap that is read before it is spent ($second)"
# The checks at the end of the migration refuse a copy without a lock.
refuses() { # name, sed script
  sed "$2" "$MIG" > "$TMP/neg.sql"
  if cmp -s "$TMP/neg.sql" "$MIG"; then bad "$1: the mutation changed nothing"; return; fi
  fresh
  if apply "$TMP/neg.sql" 2>/dev/null; then bad "$1: it was applied"; fi
}
refuses "Q2 tables open to the API" '/^REVOKE ALL ON public.assistant_conversations/,/;$/d'
refuses "Q3 functions open to the API" '/REVOKE ALL ON FUNCTION %s FROM PUBLIC/d'
refuses "Q4 an account that is not of the session" "s/SELECT public._assistant_balance(auth.uid())/SELECT public._assistant_balance(NULL)/"
[ "$fails" -eq 0 ] && echo PASS
exit "$fails"
