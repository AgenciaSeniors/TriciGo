#!/usr/bin/env bash
# Rehearsal of 00861 (a triciclo takes up to 6 people, and only vehicles with seats get the ride).
#   supabase/tests/00861/run.sh none                         -> must FAIL (exit 1)
#   supabase/tests/00861/run.sh supabase/migrations/<file>   -> migration twice + tests, and on a fresh database:
#     X1 an unknown body of any function it changes stops all of it; X2 it applies over the dispatch_ride that
#     00855 leaves, and keeps that change; X3 a copy with CRLF leaves the same bodies; X4 numbers saved later in
#     the panel stay; X5 a grant to the apps stops it; X6 a trigger of 00781 that is off stops it. Must PASS.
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

"$BIN/psql" "${CONN[@]}" -d postgres -qAt -v ON_ERROR_STOP=1 \
  -c "DROP DATABASE IF EXISTS \"$DB\" WITH (FORCE)" -c "CREATE DATABASE \"$DB\"" >/dev/null || { echo "could not create $DB"; exit 2; }
db -f "$DIR/scaffold.sql" >/dev/null || { echo "scaffold failed"; exit 2; }
db -c "CREATE SCHEMA rehearsal; CREATE TABLE rehearsal._t_fail (name text NOT NULL, detail text);
       GRANT USAGE ON SCHEMA rehearsal TO PUBLIC; GRANT INSERT, SELECT ON rehearsal._t_fail TO PUBLIC;" >/dev/null || { echo "could not create rehearsal._t_fail"; exit 2; }

if [ "$MIG" != none ]; then
  # 1st pass in one transaction (as a migration runs), 2nd to prove it is idempotent. As postgres,
  # the scaffold's owner, which is not a superuser (as in production).
  for pass in 1 2; do
    db -1 -c "SET SESSION AUTHORIZATION postgres" -f "$MIG" >/dev/null || { echo "FAIL migration (pass $pass)"; exit 1; }
  done
fi

run_tests || { echo "FAIL tests.sql raised an error"; exit 1; }
if [ "$MIG" != none ]; then
  NEG="${DB}_neg"; TMP="$(mktemp)" || { echo "could not create a temporary file" >&2; exit 2; }; trap 'rm -f "$TMP" "$TMP.out"' EXIT
  neg() { "$BIN/psql" "${CONN[@]}" -d "$NEG" -qAt -v ON_ERROR_STOP=1 "$@"; }
  ko() { db -c "INSERT INTO rehearsal._t_fail VALUES ('$1', NULL)" >/dev/null || { echo "could not record: $1"; exit 2; }; }
  fresh() {
    "$BIN/psql" "${CONN[@]}" -d postgres -qAt -v ON_ERROR_STOP=1 \
      -c "DROP DATABASE IF EXISTS \"$NEG\" WITH (FORCE)" -c "CREATE DATABASE \"$NEG\"" >/dev/null 2>&1 || { echo "could not create $NEG"; exit 2; }
    neg -f "$DIR/scaffold.sql" >/dev/null 2>&1 || { echo "scaffold failed ($NEG)"; exit 2; }
  }
  apply() { neg -1 -c "SET SESSION AUTHORIZATION postgres" -f "$1" >"$TMP.out" 2>&1; }
  FNS="'dispatch_ride', 'notify_offline_drivers_for_searching_rides', '_ride_service_change_error', '_apply_ride_service_change', 'tg_rides_validate_promo_discount', '_chosen_vehicle_carries',
    'tg_rides_driver_mode_check', 'tg_ride_offers_withdraw_check', 'admin_offer_ride_to_driver'"
  BODIES="SELECT string_agg(proname || md5(prosrc), ',' ORDER BY proname) FROM pg_proc WHERE proname IN ($FNS, '_ride_people', 'tg_vehicles_withdraw_offers')"
  # Puts `$2` in place of `$1` in the body of `$3`.
  change() {
    neg -c "SET ROLE postgres; DO \$d\$ DECLARE d text := pg_get_functiondef((SELECT oid FROM pg_proc WHERE proname = '$3')); BEGIN
              IF position(\$o\$$1\$o\$ IN d) = 0 THEN RAISE EXCEPTION 'nothing to change'; END IF;
              EXECUTE replace(d, \$o\$$1\$o\$, \$o\$$2\$o\$); END \$d\$" >/dev/null || { echo "could not change $3 ($NEG)"; exit 2; }
  }
  fresh
  before=$(neg -c "$BODIES") || exit 2
  for fn in dispatch_ride notify_offline_drivers_for_searching_rides _ride_service_change_error _apply_ride_service_change tg_rides_validate_promo_discount _chosen_vehicle_carries \
      tg_rides_driver_mode_check tg_ride_offers_withdraw_check admin_offer_ride_to_driver; do
    case "$fn" in _chosen_vehicle_carries) last='  SELECT NOT (';; tg_*check) last=$'BEGIN\n';; *) last=$'END;\n';; esac
    change "$last" "/* x */$last" "$fn"
    changed=$(neg -c "$BODIES") || exit 2
    [ "$changed" != "$before" ] || ko "X1 $fn was not changed by the test"
    if apply "$MIG"; then ko "X1 an unknown body of $fn does not stop the migration"; fresh
    elif ! grep -qE "00861: .*(unknown|unexpected) body" "$TMP.out"; then ko "X1 it stops for another reason ($fn)"; fresh
    elif [ "$(neg -c "$BODIES")" != "$changed" ]; then ko "X1 the refused migration left something behind ($fn)"; fresh
    else fresh; fi
  done
  # X2, X4, X5, X6 and X3, each from production's bodies.
  old=$'\'status\',v_ride.status);\n  END IF;\n'
  change "$old" "$old"$'  -- 00855: a ride its company no longer pays is offered to nobody (TG-492).\n  IF public._refuse_unpaid_company_ride(v_ride) THEN\n    RETURN jsonb_build_object(\'error\',\'company_no_longer_pays\');\n  END IF;\n' dispatch_ride
  apply "$MIG" || ko "X2 it does not apply over 00855"
  [ "$(neg -c "SELECT count(*) FROM pg_proc WHERE proname = 'dispatch_ride' AND prosrc LIKE '%_refuse_unpaid_company_ride%' AND prosrc LIKE '%_chosen_vehicle_carries%'")" = 1 ] || ko "X2 one of the two changes of dispatch_ride is lost"
  neg -c "UPDATE public.service_type_configs SET max_passengers = 5 WHERE slug = 'triciclo_basico'; UPDATE public.platform_config SET value = '3' WHERE key = 'shared_ride_seats'" >/dev/null || exit 2
  apply "$MIG" || ko "X4 it does not apply again"
  [ "$(neg -c "SELECT (SELECT max_passengers FROM public.service_type_configs WHERE slug = 'triciclo_basico') || ' ' || (SELECT value FROM public.platform_config WHERE key = 'shared_ride_seats')")" = "5 3" ] || ko "X4 a number saved in the panel is lost"
  fresh
  neg -c "SET ROLE postgres; GRANT EXECUTE ON FUNCTION public.dispatch_ride(uuid, integer) TO authenticated" >/dev/null || exit 2
  if apply "$MIG"; then ko "X5 a grant to the apps does not stop it"; elif ! grep -q "00861: wrong grants" "$TMP.out"; then ko "X5 it stops for another reason"; fi
  fresh
  neg -c "ALTER TABLE public.rides DISABLE TRIGGER rides_driver_mode_check" >/dev/null || exit 2
  if apply "$MIG"; then ko "X6 the trigger it stands on is off and it goes on"; elif ! grep -q "00861: missing or disabled trigger" "$TMP.out"; then ko "X6 it stops for another reason"; fi
  fresh
  sed 's/\r$//; s/$/\r/' "$MIG" > "$TMP"
  rc=0; apply "$TMP" || rc=$?
  [ "$rc" -eq 0 ] || [ "$rc" -eq 3 ] || { echo "could not apply the CRLF copy (psql exited $rc)" >&2; exit 2; }
  [ "$rc" -eq 0 ] || ko "X3 the CRLF copy does not apply"
  got=$(neg -c "$BODIES") && want=$(db -c "$BODIES") || { echo "could not read what the CRLF copy left" >&2; exit 2; }
  [ "$got" = "$want" ] || ko "X3 the CRLF copy leaves other bodies"
  "$BIN/psql" "${CONN[@]}" -d postgres -qAt -c "DROP DATABASE IF EXISTS \"$NEG\" WITH (FORCE)" >/dev/null 2>&1
fi
# No pipe here: a failed read must stop the script, never look like "no failures".
fails=$(db -c "SELECT name || coalesce(': ' || detail, '') FROM rehearsal._t_fail ORDER BY 1") || { echo "could not read rehearsal._t_fail"; exit 2; }
fails=${fails//$'\r'/}
"$BIN/psql" "${CONN[@]}" -d postgres -qAt -c "DROP DATABASE IF EXISTS \"$DB\" WITH (FORCE)" >/dev/null 2>&1
if [ -n "$fails" ]; then
  while IFS= read -r line; do echo "FAIL $line"; done <<< "$fails"
  exit 1
fi
echo "PASS"
