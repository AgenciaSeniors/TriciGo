# Sourced by run.sh after the migration passed, over the same database. Every refusal runs in one
# transaction, so it leaves the database as it was.
ko() { db -c "INSERT INTO rehearsal._t_fail VALUES (\$k\$$1\$k\$, \$k\$${2:-}\$k\$)" >/dev/null || { echo "could not record $1" >&2; exit 2; }; }
DEFS="SELECT string_agg(pg_get_triggerdef(oid) || tgenabled::text, E'\n' ORDER BY tgname) FROM pg_trigger
       WHERE tgrelid = 'public.rides'::regclass AND tgfoid = 'public.tg_rides_validate_corporate()'::regprocedure"
OLD="CREATE TRIGGER trg_rides_validate_corporate BEFORE INSERT OR UPDATE OF corporate_account_id, payment_method, estimated_fare_trc
  ON public.rides FOR EACH ROW EXECUTE FUNCTION public.tg_rides_validate_corporate()"
want=$(db -c "$DEFS") || { echo "could not read the triggers"; exit 2; }
# refuses <name> <what is different in the database> <text of the error>
refuses() {
  local out rc=0
  out=$(db -1 -c "SET SESSION AUTHORIZATION postgres" -c "$2" -c "SELECT 'changed'" -f "$MIG" 2>&1) || rc=$?
  [ "$rc" -eq 0 ] || [ "$rc" -eq 3 ] || { echo "could not run $1 (psql exited $rc)" >&2; exit 2; }
  [ "$rc" -eq 3 ] || ko "$1: it must stop" "psql exited $rc"
  case "$out" in *changed*"$3"*) ;; *) ko "$1: it must say why" "$out" ;; esac
}
refuses 'N1 the check is off' 'ALTER TABLE public.rides DISABLE TRIGGER trg_rides_validate_corporate' 'is missing, off'
refuses 'N2 the check is missing' 'DROP TRIGGER trg_rides_validate_corporate ON public.rides' 'is missing, off'
refuses 'N3 the check has another shape' 'CREATE OR REPLACE TRIGGER trg_rides_validate_corporate BEFORE UPDATE ON public.rides
  FOR EACH ROW EXECUTE FUNCTION public.tg_rides_validate_corporate()' 'not the one expected'
refuses 'N3 the check looks at one more column' "${OLD/CREATE TRIGGER trg_rides_validate_corporate BEFORE INSERT OR UPDATE OF/CREATE OR REPLACE TRIGGER trg_rides_validate_corporate BEFORE INSERT OR UPDATE OF service_type,}" 'not the one expected'
refuses 'N4 a third trigger still asks on every fare' "${OLD/trg_rides_validate_corporate BEFORE/trg_other BEFORE}" 'exactly the two checks'

refuses 'N5 the fare is not recalculated after a stop' 'ALTER TABLE public.ride_waypoints DISABLE TRIGGER trg_recalc_fare_on_waypoint_change' 'apply 00834 first'
refuses 'N5 nor after an added one' 'CREATE OR REPLACE TRIGGER trg_recalc_fare_on_waypoint_change AFTER UPDATE OR DELETE ON public.ride_waypoints
  FOR EACH ROW EXECUTE FUNCTION public.tg_recalc_fare_on_waypoint_change()' 'apply 00834 first'
refuses 'N5 a body nobody knows' "DO \$e\$ BEGIN EXECUTE replace(pg_get_functiondef('public.tg_recalc_fare_on_waypoint_change()'::regprocedure), 'corporate_', 'other_'); END \$e\$" 'apply 00834 first'

# Production as it is without 00834, and without a transaction around the migration: it stops and
# nothing changes.
# single_trigger <file with functions>: production's one trigger on rides, over the functions of the file.
single_trigger() {
  db -1 -c "SET SESSION AUTHORIZATION postgres" -c "DROP TRIGGER IF EXISTS trg_rides_validate_corporate_change ON public.rides" \
    -c "${OLD/CREATE TRIGGER/CREATE OR REPLACE TRIGGER}" -f "$DIR/$1" >/dev/null || { echo "could not go back to production's trigger"; exit 2; }
}
single_trigger live-bodies.sql
ALL="SELECT md5(($DEFS) || (SELECT string_agg(oid::regprocedure::text || md5(prosrc) || coalesce(obj_description(oid, 'pg_proc'), ''), ',' ORDER BY oid)
       FROM pg_proc WHERE pronamespace = 'public'::regnamespace AND prokind = 'f' AND prolang <> (SELECT oid FROM pg_language WHERE lanname = 'c')))"
before=$(db -c "$ALL") || { echo "could not read the schema"; exit 2; }
rc=0; out=$(db -c "SET SESSION AUTHORIZATION postgres" -f "$MIG" 2>&1) || rc=$?
[ "$rc" -eq 3 ] || ko 'N6 without 00834 it stops' "psql exited $rc"
case "$out" in *'apply 00834 first'*) ;; *) ko 'N6 and says why' "$out" ;; esac
[ "$(db -c "$ALL")" = "$before" ] || ko 'N6 and nothing changed'

# Pasted from Windows (CRLF), over production's single trigger and 00834: the same two.
single_trigger after-00834.sql
TMP="$(mktemp -d)" || { echo "no temporary folder"; exit 2; }
trap 'rm -rf "$TMP"' EXIT
now=$(db -c "$DEFS") || { echo "could not read the triggers"; exit 2; }
[ "$now" != "$want" ] || { echo "it did not go back to production's trigger"; exit 2; }
sed 's/$/\r/' "$MIG" > "$TMP/crlf.sql"
# psql exits 3 when the copy raised an error; any other failure is of the connection or of the machine.
rc=0; db -1 -c "SET SESSION AUTHORIZATION postgres" -f "$TMP/crlf.sql" >/dev/null 2>"$TMP/err" || rc=$?
[ "$rc" -eq 0 ] || [ "$rc" -eq 3 ] || { cat "$TMP/err" >&2; echo "could not apply the CRLF copy (psql exited $rc)" >&2; exit 2; }
[ "$rc" -eq 0 ] || ko 'N7 a CRLF copy applies' "$(cat "$TMP/err")"
now=$(db -c "$DEFS") || { echo "could not read what the CRLF copy left"; exit 2; }
[ "$now" = "$want" ] || ko 'N7 a CRLF copy leaves the same triggers'
