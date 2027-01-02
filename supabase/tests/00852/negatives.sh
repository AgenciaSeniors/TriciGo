# Sourced by run.sh after the migration passed, over the same database. Every refusal runs in one
# transaction, so it leaves the database as it was.
ko() { db -c "INSERT INTO rehearsal._t_fail VALUES (\$k\$$1\$k\$, \$k\$${2:-}\$k\$)" >/dev/null || { echo "could not record $1" >&2; exit 2; }; }
MD5="SELECT md5(prosrc) FROM pg_proc WHERE oid = 'public.tg_ride_waypoints_client_guard()'::regprocedure"
want=$(db -c "$MD5") || { echo "could not read the body"; exit 2; }
# refuses <name> <what is different in the database> <text of the error>
refuses() {
  local out rc=0
  out=$(db -1 -c "SET SESSION AUTHORIZATION postgres" -c "$2" -c "SELECT 'changed'" -f "$MIG" 2>&1) || rc=$?
  [ "$rc" -eq 0 ] || [ "$rc" -eq 3 ] || { echo "could not run $1 (psql exited $rc)" >&2; exit 2; }
  [ "$rc" -eq 3 ] || ko "$1: it must stop" "psql exited $rc"
  case "$out" in *changed*"$3"*) ;; *) ko "$1: it must say why" "$out" ;; esac
}
edit() { echo "DO \$e\$ BEGIN EXECUTE replace(pg_get_functiondef('public.tg_ride_waypoints_client_guard()'::regprocedure), $1, $2); END \$e\$"; }

refuses 'N1 an unknown body' "$(edit "'>= 3'" "'>= 4'")" 'has an unknown body'
refuses 'N2 no function' 'DROP FUNCTION public.tg_ride_waypoints_client_guard() CASCADE' 'is missing'
refuses 'N3 the trigger is off' 'ALTER TABLE public.ride_waypoints DISABLE TRIGGER trg_ride_waypoints_client_guard' 'does not guard insert, update and delete'
refuses 'N4 it is SECURITY DEFINER' 'ALTER FUNCTION public.tg_ride_waypoints_client_guard() SECURITY DEFINER' 'is SECURITY DEFINER'
refuses 'N5 a client may call it' 'GRANT EXECUTE ON FUNCTION public.tg_ride_waypoints_client_guard() TO authenticated' 'can be called by a client'

# Pasted from Windows (CRLF), over the body it finds in production, saved with CRLF too: the same
# body, without them.
TMP="$(mktemp -d)" || { echo "no temporary folder"; exit 2; }
trap 'rm -rf "$TMP"' EXIT
db -f "$DIR/../00834/live-bodies.sql" >/dev/null || { echo "could not put the live body back"; exit 2; }
now=$(db -c "$MD5") || { echo "could not read the body"; exit 2; }
[ "$now" = 7435438c4d001ff9e089b1a036b928a0 ] || { echo "the live body is not back"; exit 2; }
db -c "$(edit 'chr(10)' 'chr(13) || chr(10)')" >/dev/null || { echo "could not save the body with CRLF"; exit 2; }
now=$(db -c "$MD5") || { echo "could not read the body"; exit 2; }
[ "$now" != 7435438c4d001ff9e089b1a036b928a0 ] || { echo "the body was not saved with CRLF"; exit 2; }
sed 's/$/\r/' "$MIG" > "$TMP/crlf.sql"
# psql exits 3 when the copy raised an error; any other failure is of the connection or of the machine.
rc=0; db -1 -c "SET SESSION AUTHORIZATION postgres" -f "$TMP/crlf.sql" >/dev/null 2>"$TMP/err" || rc=$?
[ "$rc" -eq 0 ] || [ "$rc" -eq 3 ] || { cat "$TMP/err" >&2; echo "could not apply the CRLF copy (psql exited $rc)" >&2; exit 2; }
[ "$rc" -eq 0 ] || ko 'N6 a CRLF copy applies' "$(cat "$TMP/err")"
now=$(db -c "$MD5") || { echo "could not read what the CRLF copy left"; exit 2; }
[ "$now" = "$want" ] || ko 'N6 a CRLF copy leaves the same body'
