# Sourced by run.sh after the migration passed. NEG is a database as the migration finds it. Every
# refusal runs in one transaction, so it leaves the database so.
NEG="${DB}_neg"
neg() { "$BIN/psql" "${CONN[@]}" -d "$NEG" -qAt -v ON_ERROR_STOP=1 "$@"; }
ko() { db -c "INSERT INTO rehearsal._t_fail VALUES (\$k\$$1\$k\$, \$k\$${2:-}\$k\$)" >/dev/null || { echo "could not record $1" >&2; exit 2; }; }
"$BIN/psql" "${CONN[@]}" -d postgres -qAt -v ON_ERROR_STOP=1 \
  -c "DROP DATABASE IF EXISTS \"$NEG\" WITH (FORCE)" -c "CREATE DATABASE \"$NEG\"" >/dev/null || { echo "could not create $NEG"; exit 2; }
neg -f "$DIR/scaffold.sql" >/dev/null || { echo "scaffold failed ($NEG)"; exit 2; }
BODIES="SELECT string_agg(p.proname || ' ' || md5(p.prosrc), ', ' ORDER BY p.proname) FROM pg_proc p
         WHERE p.proname IN ('tg_rides_client_insert_time', 'tg_ride_waypoints_client_guard')"
before=$(neg -c "$BODIES") || { echo "could not read the bodies"; exit 2; }
want=$(db -c "$BODIES") || { echo "could not read the bodies"; exit 2; }

# refuses <name> <what is different in the database> <text of the error>
refuses() {
  local out rc=0
  out=$(neg -1 -c "SET SESSION AUTHORIZATION postgres" -c "$2" -c "SELECT 'changed'" -f "$MIG" 2>&1) || rc=$?
  [ "$rc" -eq 3 ] || ko "$1: it must stop" "psql exited $rc"
  case "$out" in *changed*"$3"*) ;; *) ko "$1: it must say why" "$out" ;; esac
  [ "$(neg -c "$BODIES")" = "$before" ] || ko "$1: it must leave nothing"
}
# The live guard with one text (an SQL expression) replaced by another.
edit() { echo "DO \$e\$ BEGIN EXECUTE replace(pg_get_functiondef('public.tg_ride_waypoints_client_guard()'::regprocedure), $1, $2); END \$e\$"; }

refuses 'N1 an unknown body of the stops guard' "$(edit "'>= 3'" "'>= 4'")" 'tg_ride_waypoints_client_guard() has an unknown body'
refuses 'N2 an unknown tg_rides_client_insert_time' \
  "CREATE FUNCTION public.tg_rides_client_insert_time() RETURNS trigger LANGUAGE plpgsql AS 'BEGIN RETURN NEW; END'" 'already exists with an unknown body'
refuses 'N3 no stops guard' 'DROP FUNCTION public.tg_ride_waypoints_client_guard() CASCADE' 'tg_ride_waypoints_client_guard() is missing'
refuses 'N4 the stops guard is off' 'ALTER TABLE public.ride_waypoints DISABLE TRIGGER trg_ride_waypoints_client_guard' 'does not guard insert, update and delete'
refuses 'N5 a trigger on rides that fires first' \
  'CREATE TRIGGER a_first BEFORE INSERT ON public.rides FOR EACH ROW EXECUTE FUNCTION public.tg_rides_normalize_scheduling()' 'a_first fires before it'
refuses 'N6 clients without an UPDATE policy on rides' 'DROP POLICY r_update ON public.rides' 'need the UPDATE policy of 00001 on rides'
refuses 'N7 the stops guard is SECURITY DEFINER' 'ALTER FUNCTION public.tg_ride_waypoints_client_guard() SECURITY DEFINER' 'is SECURITY DEFINER'
refuses 'N8 a client may call the stops guard' 'GRANT EXECUTE ON FUNCTION public.tg_ride_waypoints_client_guard() TO authenticated' 'can be called by a client'
refuses 'N9 the driver may only update an accepted ride' \
  "ALTER POLICY r_update ON public.rides USING (customer_id = (SELECT auth.uid()) OR (driver_id IN (SELECT id FROM public.driver_profiles WHERE user_id = (SELECT auth.uid())) AND status = 'accepted') OR public.is_admin())" 'need the UPDATE policy of 00001 on rides'
refuses 'N10 another policy narrows the updates of rides' \
  "CREATE POLICY r_narrow ON public.rides AS RESTRICTIVE FOR UPDATE USING (status = 'accepted')" 'need the UPDATE policy of 00001 on rides'
refuses 'N11 the UPDATE policy is not for the clients' 'ALTER POLICY r_update ON public.rides TO service_role' 'need the UPDATE policy of 00001 on rides'

# A CRLF copy (pasted from Windows into the SQL Editor), over a guard saved with CRLF too, applies
# twice and leaves the same bodies.
neg -c "$(edit 'chr(10)' 'chr(13) || chr(10)')" >/dev/null || { echo "could not save the guard with CRLF"; exit 2; }
now=$(neg -c "$BODIES") || { echo "could not read the guard"; exit 2; }
[ "$now" != "$before" ] || { echo "the guard was not saved with CRLF"; exit 2; }
sed 's/$/\r/' "$MIG" > "$OUT/crlf.sql"
# psql exits 3 when the copy raised an error; any other failure is of the connection or of the machine.
for pass in 1 2; do
  rc=0; neg -1 -c "SET SESSION AUTHORIZATION postgres" -f "$OUT/crlf.sql" >/dev/null 2>"$OUT/err" || rc=$?
  [ "$rc" -eq 0 ] || [ "$rc" -eq 3 ] || { cat "$OUT/err" >&2; echo "could not apply the CRLF copy (psql exited $rc)" >&2; exit 2; }
  [ "$rc" -eq 0 ] || ko "N12 a CRLF copy applies (pass $pass)" "$(cat "$OUT/err")"
done
now=$(neg -c "$BODIES") || { echo "could not read what the CRLF copy left"; exit 2; }
[ "$now" = "$want" ] || ko 'N13 a CRLF copy leaves the same bodies'
"$BIN/psql" "${CONN[@]}" -d postgres -qAt -c "DROP DATABASE IF EXISTS \"$NEG\" WITH (FORCE)" >/dev/null 2>&1
