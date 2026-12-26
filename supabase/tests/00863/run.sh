#!/usr/bin/env bash
# Rehearsal of 00863 (a repeated request counts once, TG-499), from supabase/tests/_template, plus races
# between real sessions, negative runs of the migration's own checks and a CRLF copy. No PostGIS needed.
#   supabase/tests/00863/run.sh none -> scaffold + tests: must FAIL (exit 1)
#   supabase/tests/00863/run.sh supabase/migrations/00863_a_repeated_request_counts_once.sql
#                                    -> migration twice + everything: must PASS
# Exit 0 pass, 1 a check failed or the migration failed, 2 the rehearsal could not run.
# Connection: PGHOST (127.0.0.1), PGPORT (5433), PGUSER (pgtest, a superuser), PGBIN (folder of psql).
set -u
export PGCLIENTENCODING=UTF8 LC_MESSAGES=C
DIR="$(cd "$(dirname "$0")" && pwd)"
MIG="${1:?usage: run.sh none|<migration file>}"
BIN="${PGBIN:-/usr/lib/postgresql/16/bin}"
CONN=(-h "${PGHOST:-127.0.0.1}" -p "${PGPORT:-5433}" -U "${PGUSER:-pgtest}")
MAIN="rehearsal_$(basename "$DIR")"
DB="$MAIN"
OUT="$(mktemp -d)"
trap 'rm -rf "$OUT"' EXIT
db() { "$BIN/psql" "${CONN[@]}" -d "$DB" -qAt -v ON_ERROR_STOP=1 "$@"; }
# psql exits 3 when a statement of tests.sql raised an error: a result. Any other failure means the
# rehearsal could not run (supabase/tests/README.md). Never call it inside $( ).
run_tests() {
  local rc=0
  db -f "$DIR/tests.sql" >/dev/null || rc=$?
  [ "$rc" -eq 0 ] || [ "$rc" -eq 3 ] || { echo "could not run tests.sql (psql exited $rc)" >&2; exit 2; }
  return "$rc"
}
fresh() {
  DB="$1"
  "$BIN/psql" "${CONN[@]}" -d postgres -qAt -v ON_ERROR_STOP=1 -c "SET client_min_messages = warning" \
    -c "DROP DATABASE IF EXISTS \"$DB\" WITH (FORCE)" -c "CREATE DATABASE \"$DB\"" >/dev/null || { echo "could not create $DB"; exit 2; }
  db -f "$DIR/scaffold.sql" >/dev/null || { echo "scaffold failed"; exit 2; }
  db -c "CREATE SCHEMA rehearsal; CREATE TABLE rehearsal._t_fail (name text NOT NULL, detail text);
         GRANT USAGE ON SCHEMA rehearsal TO PUBLIC; GRANT INSERT, SELECT ON rehearsal._t_fail TO PUBLIC;" >/dev/null || { echo "could not create rehearsal._t_fail"; exit 2; }
}
# In one transaction, as a migration runs, and as postgres: the owner, which is not a superuser.
apply() { db -1 -c "SET SESSION AUTHORIZATION postgres" -f "$1"; }
quote() { printf "'%s'" "${1//\'/\'\'}"; }
record() { DB="$MAIN" db -c "INSERT INTO rehearsal._t_fail VALUES ($(quote "$1"), $(quote "${2:-}"))" >/dev/null || { echo "could not record a failure" >&2; exit 2; }; }
one() { db -c "$1" | tr -d '\r'; }
expect() { [ "$2" = "$3" ] || record "$1" "expected [$3], got [$2]"; }

# ── Races: the same request from two sessions ──
# A writes and keeps its transaction open. B sends the same, and A ends only once Postgres says that A
# is blocking B. A race in which B never had to wait fails (R0), because it proved nothing.
wait_for() { # a query that answers t when it is time; up to 20 s
  local i
  for i in $(seq 1 400); do [ "$(one "$1" 2>/dev/null)" = t ] && return 0; sleep 0.05; done
  return 1
}
race() { # $1 label, $2 how A ends, $3 the request, as SQL that answers with one value
  local label="$1" a b who="SELECT set_config('request.jwt.claim.sub', rehearsal.person('ana')::text, false)"
  PGAPPNAME="race_a_$label" db -c "$who" -c "SET ROLE authenticated" -c "BEGIN" -c "SELECT 'answer ' || ($3)" -c "RESET ROLE" -c "SELECT rehearsal.hold('$label')" -c "$2" > "$OUT/$label.a" 2>&1 &
  a=$!
  wait_for "SELECT EXISTS (SELECT 1 FROM pg_stat_activity WHERE application_name = 'race_a_$label' AND wait_event = 'PgSleep')" \
    || record "R0 $label: the first session got to hold its transaction" "$(head -c 300 "$OUT/$label.a")"
  PGAPPNAME="race_b_$label" db -c "$who" -c "SET ROLE authenticated" -c "SELECT 'answer ' || ($3)" > "$OUT/$label.b" 2>&1 &
  b=$!
  wait_for "SELECT EXISTS (SELECT 1 FROM pg_stat_activity b JOIN pg_stat_activity a ON a.pid = ANY (pg_blocking_pids(b.pid))
                            WHERE b.application_name = 'race_b_$label' AND a.application_name = 'race_a_$label' AND b.wait_event_type = 'Lock')" \
    || record "R0 $label: the second session had to wait for the first" "$(head -c 300 "$OUT/$label.b")"
  db -c "INSERT INTO rehearsal.go VALUES ('$label')" >/dev/null || exit 2
  wait "$a"; wait "$b"
}
answer() { tr -d '\r' < "$OUT/$1" | sed -n 's/^answer //p' | tail -1; }
races() {
  local lost ride company stop
  db -c "CREATE TABLE rehearsal.go (label text PRIMARY KEY);
         CREATE FUNCTION rehearsal.hold(p text) RETURNS void LANGUAGE plpgsql AS \$f\$
         DECLARE v boolean; BEGIN
           FOR i IN 1..600 LOOP
             SELECT EXISTS (SELECT 1 FROM rehearsal.go WHERE label = p) INTO v;
             EXIT WHEN v; PERFORM pg_sleep(0.05);
           END LOOP; END \$f\$;
         CREATE FUNCTION rehearsal.write(p text) RETURNS text LANGUAGE plpgsql AS \$f\$
         DECLARE v text; BEGIN EXECUTE p || ' RETURNING id' INTO v; RETURN coalesce(v, 'nothing');
         EXCEPTION WHEN OTHERS THEN RETURN SQLSTATE || ' ' || SQLERRM; END \$f\$;
         DELETE FROM public.ride_waypoints;
         UPDATE public.rides SET status = 'canceled' WHERE scheduled_at IS NOT NULL" >/dev/null || exit 2
  lost="rehearsal.write(\$q\$INSERT INTO public.lost_items (ride_id, reporter_id, description) VALUES (rehearsal.ride(6), rehearsal.person('ana'), 'LABEL')\$q\$)"
  race lost COMMIT "${lost/LABEL/Gorra}"
  expect "R1 a lost item sent twice at once is one report" "$(answer lost.b) $(one "SELECT count(*) FROM public.lost_items WHERE description = 'Gorra'")" "$(answer lost.a) 1"
  expect "R1 the driver is told once" "$(one "SELECT count(*) FROM public.outbox WHERE detail = 'Gorra'")" 1
  race undone ROLLBACK "${lost/LABEL/Libro}"
  expect "R2 when the first one is undone, the second is written" "$(answer undone.b)" "$(one "SELECT id FROM public.lost_items WHERE description = 'Libro'")"
  ride="rehearsal.write(\$q\$INSERT INTO public.rides (customer_id, service_type, pickup_location, pickup_address, dropoff_location, dropoff_address, scheduled_at) VALUES (rehearsal.person('ana'), 'moto_standard', 'POINT(-82.3 23.1)', 'Uno', 'POINT(-82.4 23.1)', 'Dos', date_trunc('hour', now() + interval '3 days'))\$q\$)"
  race ride COMMIT "$ride"
  expect "R3 a scheduled ride sent twice at once is one ride" "$(answer ride.b | cut -d: -f1) $(one "SELECT count(*) FROM public.rides WHERE pickup_address = 'Uno'")" "P0001 Ese viaje ya quedó programado 1"
  stop="rehearsal.write(\$q\$INSERT INTO public.ride_waypoints (ride_id, sort_order, location, address) VALUES ('c0000000-0000-4000-8000-000000000001', 0, 'POINT(-82.37 23.136)', 'Parque')\$q\$)"
  race stop COMMIT "$stop"
  expect "R4 a stop sent twice at once is one stop" "$(answer stop.b) $(one "SELECT count(*) FROM public.ride_waypoints")" "nothing 1"
  company="public.register_corporate_account('a0000000-0000-4000-8000-0000000000a1', 'Flota de noche', '+5355550001') ->> 'id'"
  race company COMMIT "$company"
  expect "R5 a company sent twice at once is one account" "$(answer company.b) $(one "SELECT count(*) FROM public.corporate_accounts WHERE name = 'Flota de noche'")" "$(answer company.a) 1"
}

fresh "$MAIN"
if [ "$MIG" != none ]; then
  # 1st pass in one transaction, 2nd to prove it is idempotent.
  for pass in 1 2; do apply "$MIG" >/dev/null || { echo "FAIL migration (pass $pass)"; exit 1; }; done
fi
run_tests || { echo "FAIL tests.sql raised an error"; exit 1; }

if [ "$MIG" != none ]; then
  races
  # N: the migration refuses, by itself, what would leave it half done.
  refuses() { # $1 name, $2 text the error has to carry, $3 SQL before (as postgres), $4 sed over a copy of the file
    local err
    fresh "${MAIN}_neg"
    db -c "SET ROLE postgres; $3" >/dev/null || { echo "could not prepare: $1"; exit 2; }
    sed "$4" "$MIG" > "$OUT/copy.sql"
    if [ -n "$4" ] && cmp -s "$OUT/copy.sql" "$MIG"; then record "$1" "the edit changed nothing"
    elif err=$(apply "$OUT/copy.sql" 2>&1); then record "$1" "it was applied"
    else case "$err" in *"$2"*) ;; *) record "$1" "$(printf '%s' "$err" | grep -m1 ERROR)" ;; esac; fi
    DB="$MAIN"
  }
  refuses "N1 refuses a register_corporate_account that is not the one of 00601" "is not the one this was written on" \
    "DO \$x\$ BEGIN EXECUTE replace(pg_get_functiondef('public.register_corporate_account(uuid,text,text,text,text)'::regprocedure), '''admin''', '''owner'''); END \$x\$" ""
  refuses "N2 refuses to run without register_corporate_account" "is missing" "DROP FUNCTION public.register_corporate_account(uuid,text,text,text,text)" ""
  refuses "N3 refuses a push of lost items that is not the one of 00041" "is not the trigger of 00041" \
    "DROP TRIGGER trg_lost_item_notifications ON public.lost_items; CREATE TRIGGER trg_lost_item_notifications AFTER INSERT ON public.lost_items FOR EACH ROW EXECUTE FUNCTION public.notify_lost_item_change()" ""
  refuses "N4 refuses to end with another trigger after the one that compares" "has to be the last BEFORE INSERT trigger of support_tickets" \
    "CREATE TRIGGER zzz_later BEFORE INSERT ON public.support_tickets FOR EACH ROW EXECUTE FUNCTION public.tg_support_tickets_client_guard()" ""
  refuses "N5 refuses to end with a trigger before the one of the stops" "has to be the first BEFORE INSERT trigger of ride_waypoints" \
    "CREATE TRIGGER a_earlier BEFORE INSERT ON public.ride_waypoints FOR EACH ROW EXECUTE FUNCTION public.tg_ride_waypoints_client_guard()" ""
  refuses "N6 refuses to run before 00814" "has to fire right after rides_client_insert_time" "DROP TRIGGER rides_client_insert_time ON public.rides" ""
  refuses "N7 refuses to end with a function a client can call" "has the wrong grants" "" "/^REVOKE ALL ON FUNCTION public.tg_same_row_again/d"
  refuses "N8 refuses a function that is not SECURITY DEFINER" "is not SECURITY DEFINER" "" "0,/^ SECURITY DEFINER/{/^ SECURITY DEFINER/d}"
  refuses "N9 refuses a patched body that is not the one of the file" "came out with md5" "" "s/interval '10 minutes'/interval '9 minutes'/"

  # N10: a copy with Windows line endings (pasted into the SQL Editor) passes the same checks.
  fresh "${MAIN}_crlf"
  sed 's/$/\r/' "$MIG" > "$OUT/crlf.sql"
  if apply "$OUT/crlf.sql" >/dev/null && run_tests; then
    crlf=$(one "SELECT count(*) || coalesce(' ' || min(name), '') FROM rehearsal._t_fail")
    [ "$crlf" = 0 ] || record "N10 a CRLF copy passes the same checks" "$crlf"
  else record "N10 a CRLF copy applies and its checks run"; fi
  DB="$MAIN"
  "$BIN/psql" "${CONN[@]}" -d postgres -qAt -c "DROP DATABASE IF EXISTS \"${MAIN}_neg\" WITH (FORCE)" -c "DROP DATABASE IF EXISTS \"${MAIN}_crlf\" WITH (FORCE)" >/dev/null 2>&1
fi

# No pipe here: a failed read must stop the script, never look like "no failures".
fails=$(db -c "SELECT name || coalesce(': ' || nullif(detail, ''), '') FROM rehearsal._t_fail ORDER BY 1") || { echo "could not read rehearsal._t_fail"; exit 2; }
fails=${fails//$'\r'/}
"$BIN/psql" "${CONN[@]}" -d postgres -qAt -c "DROP DATABASE IF EXISTS \"$MAIN\" WITH (FORCE)" >/dev/null 2>&1
if [ -n "$fails" ]; then
  while IFS= read -r line; do echo "FAIL $line"; done <<< "$fails"
  exit 1
fi
echo "PASS"
