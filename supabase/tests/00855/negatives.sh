# Sourced by run.sh after the migration passed, over the same database. Every refusal runs in one
# transaction, so it leaves the database as it was.
ko() { db -c "INSERT INTO rehearsal._t_fail VALUES (\$k\$$1\$k\$, \$k\$${2:-}\$k\$)" >/dev/null || { echo "could not record $1" >&2; exit 2; }; }
PATCHED="'notify_ride_status_change', '_missed_rider_summary', 'grant_missed_ride_apologies', 'notify_ride_status_sms',
  'dispatch_ride', 'accept_ride_v2'"
NEW="'_company_pays_for', '_company_stopped_paying_text', '_ride_silent_driver', '_refuse_unpaid_company_ride', '_cancel_unpaid_company_ride', 'cancel_unpaid_company_rides',
  'tg_corporate_employees_cancel_rides', 'tg_corporate_accounts_cancel_rides', 'tg_rides_company_still_pays',
  'corporate_open_rides', 'remove_corporate_employee', $PATCHED"
BODIES="SELECT string_agg(proname || ' ' || md5(prosrc), ',' ORDER BY proname) FROM pg_proc WHERE proname IN ($NEW)"
want=$(db -c "$BODIES") || { echo "could not read the bodies"; exit 2; }
# refuses <name> <what is different in the database> <text of the error>
refuses() {
  local out rc=0
  out=$(db -1 -c "SET SESSION AUTHORIZATION postgres" -c "$2" -c "SELECT 'changed'" -f "$MIG" 2>&1) || rc=$?
  [ "$rc" -eq 0 ] || [ "$rc" -eq 3 ] || { echo "could not run $1 (psql exited $rc)" >&2; exit 2; }
  [ "$rc" -eq 3 ] || ko "$1: it must stop" "psql exited $rc"
  case "$out" in *changed*"$3"*) ;; *) ko "$1: it must say why" "$out" ;; esac
}
edit() { echo "DO \$e\$ BEGIN EXECUTE replace(pg_get_functiondef('public.$1'::regprocedure), $2, $3); END \$e\$"; }

refuses 'N1 an unknown notice' "$(edit 'notify_ride_status_change()' "'fue cancelado'" "'se cancelo'")" 'notify_ride_status_change() has an unknown body'
refuses 'N2 an unknown "Sin chofer"' "$(edit '_missed_rider_summary(uuid)' "'DISTINCT ON'" "'DISTINCT  ON'")" '_missed_rider_summary(uuid) has an unknown body'
refuses 'N3 no "Sin chofer"' 'DROP FUNCTION public._missed_rider_summary(uuid)' '_missed_rider_summary(uuid) is missing'
refuses 'N7 an unknown dispatch' "$(edit 'dispatch_ride(uuid,integer)' "'ride_not_found'" "'no_ride'")" 'dispatch_ride(uuid, integer) has an unknown body'
refuses 'N8 the SMS is off' 'ALTER TABLE public.rides DISABLE TRIGGER trg_sms_ride_status' 'trg_sms_ride_status is not on public.rides'
refuses 'N4 the notice is off' 'ALTER TABLE public.rides DISABLE TRIGGER trg_push_ride_status' 'trg_push_ride_status is not on public.rides'

# Over the bodies saved with CRLF, a copy pasted from Windows: the same bodies as git.
db -c "DO \$e\$ DECLARE r record; BEGIN FOR r IN SELECT oid FROM pg_proc WHERE proname IN ($PATCHED) LOOP
  EXECUTE replace(pg_get_functiondef(r.oid), chr(10), chr(13) || chr(10)); END LOOP; END \$e\$" >/dev/null || { echo "could not save the bodies with CRLF"; exit 2; }
now=$(db -c "$BODIES") || { echo "could not read the bodies"; exit 2; }
[ "$now" != "$want" ] || { echo "the bodies were not saved with CRLF"; exit 2; }
# psql exits 3 when the copy raised an error; any other failure is of the connection or of the machine.
rc=0; out=$(sed 's/$/\r/' "$MIG" | db -1 -c "SET SESSION AUTHORIZATION postgres" -f - 2>&1) || rc=$?
[ "$rc" -eq 0 ] || [ "$rc" -eq 3 ] || { echo "could not apply the CRLF copy (psql exited $rc): $out" >&2; exit 2; }
[ "$rc" -eq 0 ] || ko 'N5 a CRLF copy applies' "$out"
now=$(db -c "$BODIES") || { echo "could not read what the CRLF copy left"; exit 2; }
[ "$now" = "$want" ] || ko 'N6 a CRLF copy leaves the same bodies' "$now"
