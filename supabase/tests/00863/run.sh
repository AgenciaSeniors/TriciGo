#!/usr/bin/env bash
# Rehearsal of 00863 (a repeated request counts once, TG-499), from supabase/tests/_template, plus races
# between real sessions, negative runs of the migration's own checks and a CRLF copy. Needs PostGIS (00852).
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
OUT="$(mktemp -d)" || { echo "could not create a temporary folder" >&2; exit 2; }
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
# As run_tests: 3 is an error the migration raised; any other failure is of the connection or of the machine.
apply() {
  local rc=0
  db -1 -c "SET SESSION AUTHORIZATION postgres" -f "$1" || rc=$?
  [ "$rc" -eq 0 ] || [ "$rc" -eq 3 ] || { echo "could not apply $(basename "$1") (psql exited $rc)" >&2; exit 2; }
  return "$rc"
}
quote() { printf "'%s'" "${1//\'/\'\'}"; }
record() { DB="$MAIN" db -c "INSERT INTO rehearsal._t_fail VALUES ($(quote "$1"), $(quote "${2:-}"))" >/dev/null || { echo "could not record a failure" >&2; exit 2; }; }
one() { local v; v=$(db -c "$1") || return; printf '%s' "${v//$'\r'/}"; }
expect() { [ "$2" = "$3" ] || record "$1" "expected [$3], got [$2]"; }

# ── Races: the same request from two sessions ──
# A writes and keeps its transaction open. B sends the same, and A ends only once Postgres says that A
# is blocking B. A race in which B never had to wait fails (R0), because it proved nothing.
wait_for() { # a query that answers t when it is time; up to 20 s
  local i
  for i in $(seq 1 400); do [ "$(one "$1" 2>/dev/null)" = t ] && return 0; sleep 0.05; done
  return 1
}
race() { # $1 label, $2 how A ends, $3 the request, as SQL that answers with one value, $4 what A does instead, as the server
  local label="$1" a b role=authenticated who="SELECT set_config('request.jwt.claim.sub', rehearsal.person('ana')::text, false)"
  [ -z "${4:-}" ] || role=postgres
  PGAPPNAME="race_a_$label" db -c "$who" -c "SET ROLE $role" -c "BEGIN" -c "${4:-SELECT 'answer ' || ($3)}" -c "RESET ROLE" -c "SELECT rehearsal.hold('$label')" -c "$2" > "$OUT/$label.a" 2>&1 &
  a=$!
  wait_for "SELECT EXISTS (SELECT 1 FROM pg_stat_activity WHERE application_name = 'race_a_$label' AND wait_event = 'PgSleep')" \
    || record "R0 $label: the first session got to hold its transaction" "$(head -c 300 "$OUT/$label.a")"
  PGAPPNAME="race_b_$label" db -c "$who" -c "SET ROLE authenticated" -c "SELECT 'answer ' || ($3)" > "$OUT/$label.b" 2>&1 &
  b=$!
  wait_for "SELECT EXISTS (SELECT 1 FROM pg_stat_activity b JOIN pg_stat_activity a ON a.pid = ANY (pg_blocking_pids(b.pid))
                            WHERE b.application_name = 'race_b_$label' AND a.application_name = 'race_a_$label' AND b.wait_event_type = 'Lock')" \
    || record "R0 $label: the second session had to wait for the first" "$(head -c 300 "$OUT/$label.b")"
  if [ "$label" = arrival ]; then # R8: the driver goes third
    go driver
    wait_for "SELECT EXISTS (SELECT 1 FROM pg_stat_activity WHERE application_name = 'race_driver' AND wait_event_type = 'Lock')" \
      || record "R0 driver: had to wait too" "$(head -c 300 "$OUT/driver.b")"
  fi
  go "$label"
  wait "$a"; wait "$b"
}
go() { db -c "INSERT INTO rehearsal.go VALUES ('$1')" >/dev/null || exit 2; }
answer() { tr -d '\r' < "$OUT/$1" | sed -n 's/^answer //p' | tail -1; }
races() {
  local ticket dispute stop company other
  local ana="SELECT set_config('request.jwt.claim.sub', rehearsal.person('ana')::text, false)" trip=c0000000-0000-4000-8000-000000000001
  db -c "CREATE TABLE rehearsal.go (label text PRIMARY KEY);
         CREATE FUNCTION rehearsal.hold(p text) RETURNS void LANGUAGE plpgsql SECURITY DEFINER AS \$f\$
         DECLARE v boolean; BEGIN
           FOR i IN 1..600 LOOP
             SELECT EXISTS (SELECT 1 FROM rehearsal.go WHERE label = p) INTO v;
             EXIT WHEN v; PERFORM pg_sleep(0.05);
           END LOOP; END \$f\$;
         CREATE FUNCTION rehearsal.write(p text) RETURNS text LANGUAGE plpgsql AS \$f\$
         DECLARE v text; BEGIN EXECUTE p || ' RETURNING id' INTO v; RETURN v;
         EXCEPTION WHEN OTHERS THEN RETURN SQLSTATE || ' ' || SQLERRM; END \$f\$;
         DELETE FROM public.ride_waypoints" >/dev/null || exit 2
  ticket="rehearsal.write(\$q\$INSERT INTO public.support_tickets (user_id, category, subject, description) VALUES (rehearsal.person('ana'), 'other', 'LABEL', 'Uno')\$q\$)"
  race sent COMMIT "${ticket/LABEL/Gorra}"
  expect "R1 a ticket sent twice at once is one ticket" "$(answer sent.b) $(one "SELECT count(*) FROM public.support_tickets WHERE subject = 'Gorra'")" "$(answer sent.a) 1"
  race undone ROLLBACK "${ticket/LABEL/Libro}"
  expect "R2 when the first one is undone, the second is written" "$(answer undone.b)" "$(one "SELECT id FROM public.support_tickets WHERE subject = 'Libro'")"
  # Somebody is answering the first one when the repeat arrives.
  race answered COMMIT "${ticket/LABEL/Libro}" "WITH t AS (UPDATE public.support_tickets SET status = 'in_progress' WHERE subject = 'Libro' RETURNING id)
    INSERT INTO public.ticket_messages (ticket_id, sender_id, message, is_admin) SELECT id, rehearsal.person('admin'), 'Ya lo vimos', true FROM t"
  expect "R6 what support was answering stays" "$(one "SELECT count(*) || ' ' || min(t.status) FROM public.ticket_messages m JOIN public.support_tickets t ON t.id = m.ticket_id WHERE m.message = 'Ya lo vimos'")" "1 in_progress"
  dispute="rehearsal.write(\$q\$INSERT INTO public.ride_disputes (ride_id, opened_by, reason, description) VALUES (rehearsal.ride(7), rehearsal.person('ana'), 'wrong_fare', 'Me cobraron otra cosa')\$q\$)"
  db -c "$ana" -c "SET ROLE authenticated" -c "SELECT $dispute" >/dev/null || exit 2
  race refund COMMIT "$dispute" "UPDATE public.ride_disputes SET status = 'resolved_rider', refund_amount_trc = 1500 WHERE ride_id = rehearsal.ride(7)"
  expect "R7 a refund that was being made stays" "$(one "SELECT status || ' ' || refund_amount_trc FROM public.ride_disputes WHERE ride_id = rehearsal.ride(7)") $(answer refund.b | cut -c1-5)" "resolved_rider 1500 23505"
  stop="rehearsal.write(\$q\$INSERT INTO public.ride_waypoints (ride_id, sort_order, location, address) VALUES ('c0000000-0000-4000-8000-000000000001', 0, 'POINT(-82.37 23.136)', 'Parque')\$q\$)"
  race stop COMMIT "$stop"
  expect "R4 a stop sent twice at once is one stop" "$(answer stop.b) $(one "SELECT count(*) FROM public.ride_waypoints")" "$(answer stop.a) 1"
  # The copy that began first can write second. Another place, so after the one that is there (00852).
  stop="${stop/, 0, \'POINT/, 1, \'POINT}"
  PGAPPNAME=race_late db -c "$ana" -c "SET ROLE authenticated" -c "BEGIN" -c "SELECT now()" -c "SELECT rehearsal.hold('late')" \
    -c "SELECT 'answer ' || (${stop/Parque/Cine})" -c "COMMIT" > "$OUT/late.a" 2>&1 &
  other=$!
  wait_for "SELECT EXISTS (SELECT 1 FROM pg_stat_activity WHERE application_name = 'race_late' AND wait_event = 'PgSleep')" || record "R0 late: got to begin" "$(head -c 300 "$OUT/late.a")"
  db -c "$ana" -c "SET ROLE authenticated" -c "SELECT 'answer ' || (${stop/Parque/Cine})" > "$OUT/late.b" 2>&1
  go late; wait "$other"
  expect "R3 the copy that began first and wrote second is the same stop" "$(answer late.a) $(one "SELECT count(*) FROM public.ride_waypoints WHERE address = 'Cine'")" "$(answer late.b) 1"
  # The driver marks a stop: the stop is locked and then the ride. The repeat: the ride and then the stop.
  # Here both wait for somebody who has the ride. The repeat does not wait for the driver: it arrives as
  # another stop in the same position, which 00852 refuses.
  one "UPDATE public.rides SET driver_id = 'd1000000-0000-4000-8000-0000000000d4', status = 'in_progress' WHERE id = '$trip'" >/dev/null
  PGAPPNAME=race_driver db -c "SELECT set_config('request.jwt.claim.sub', rehearsal.person('driver')::text, false)" -c "SET ROLE authenticated" \
    -c "SELECT rehearsal.hold('driver')" -c "UPDATE public.ride_waypoints SET arrived_at = now() WHERE address = 'Cine' RETURNING 'answer arrived'" > "$OUT/driver.b" 2>&1 &
  other=$!
  race arrival COMMIT "${stop/Parque/Cine}" "UPDATE public.rides SET estimated_fare_cup = estimated_fare_cup WHERE id = '$trip'"
  wait "$other"
  expect "R8 the driver marks a stop while it arrives again: the mark stays, one stop, and no deadlock" "$(answer driver.b) $(answer arrival.b | cut -c1-23) $(one "SELECT count(*) FROM public.ride_waypoints WHERE address = 'Cine'")" "arrived P0001 Las paradas de es 1"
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
  refuses "N3 refuses a recalc of the stops that is not the one of 00341" "is not the trigger of 00341" \
    "DROP TRIGGER trg_recalc_fare_on_waypoint_change ON public.ride_waypoints; CREATE TRIGGER trg_recalc_fare_on_waypoint_change AFTER INSERT ON public.ride_waypoints FOR EACH ROW EXECUTE FUNCTION public.tg_recalc_fare_on_waypoint_change()" ""
  refuses "N4 refuses to end with another trigger after the one that compares" "has to be the last BEFORE INSERT trigger of support_tickets" \
    "CREATE TRIGGER zzz_later BEFORE INSERT ON public.support_tickets FOR EACH ROW EXECUTE FUNCTION public.tg_support_tickets_client_guard()" ""
  refuses "N5 refuses to end with a trigger before the one of the stops" "has to be the first BEFORE INSERT trigger of ride_waypoints" \
    "CREATE TRIGGER a_earlier BEFORE INSERT ON public.ride_waypoints FOR EACH ROW EXECUTE FUNCTION public.tg_ride_waypoints_client_guard()" ""
  refuses "N6 refuses to run before 00793" "(00793) is missing" "DROP TABLE public.corporate_request_receipts" ""
  refuses "N7 refuses to end with a function a client can call" "has the wrong grants" "" "/^REVOKE ALL ON FUNCTION public.tg_same_row_again/d"
  refuses "N8 refuses a function that is not SECURITY DEFINER" "is not SECURITY DEFINER" "" "0,/^ SECURITY DEFINER/{/^ SECURITY DEFINER/d}"
  refuses "N9 refuses a patched body that is not the one of the file" "came out with md5" "" "s/interval '10 minutes'/interval '9 minutes'/"

  # N10: a copy with Windows line endings (pasted into the SQL Editor) passes the same checks.
  fresh "${MAIN}_crlf"
  sed 's/$/\r/' "$MIG" > "$OUT/crlf.sql"
  if apply "$OUT/crlf.sql" >/dev/null && run_tests; then
    crlf=$(one "SELECT count(*) || coalesce(' ' || min(name), '') FROM rehearsal._t_fail") || { echo "could not read what the CRLF copy left" >&2; exit 2; }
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
