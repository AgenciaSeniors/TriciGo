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
  [ "$rc" -eq 3 ] || ko "$1: it must stop" "psql exited $rc"
  case "$out" in *changed*"$3"*) ;; *) ko "$1: it must say why" "$out" ;; esac
}
refuses 'N1 the check is off' 'ALTER TABLE public.rides DISABLE TRIGGER trg_rides_validate_corporate' 'is missing, off'
refuses 'N2 the check is missing' 'DROP TRIGGER trg_rides_validate_corporate ON public.rides' 'is missing, off'
refuses 'N3 the check has another shape' 'CREATE OR REPLACE TRIGGER trg_rides_validate_corporate BEFORE UPDATE ON public.rides
  FOR EACH ROW EXECUTE FUNCTION public.tg_rides_validate_corporate()' 'not the one expected'
refuses 'N3 the check looks at one more column' "${OLD/CREATE TRIGGER trg_rides_validate_corporate BEFORE INSERT OR UPDATE OF/CREATE OR REPLACE TRIGGER trg_rides_validate_corporate BEFORE INSERT OR UPDATE OF service_type,}" 'not the one expected'
refuses 'N4 a third trigger still asks on every fare' "${OLD/trg_rides_validate_corporate BEFORE/trg_other BEFORE}" 'exactly the two checks'

# Pasted from Windows (CRLF), over production's single trigger: the same two.
TMP="$(mktemp -d)" || { echo "no temporary folder"; exit 2; }
trap 'rm -rf "$TMP"' EXIT
db -1 -c "SET SESSION AUTHORIZATION postgres" -c "DROP TRIGGER trg_rides_validate_corporate_change ON public.rides" \
  -c "${OLD/CREATE TRIGGER/CREATE OR REPLACE TRIGGER}" >/dev/null || { echo "could not go back to production's trigger"; exit 2; }
[ "$(db -c "$DEFS")" != "$want" ] || { echo "it did not go back to production's trigger"; exit 2; }
sed 's/$/\r/' "$MIG" > "$TMP/crlf.sql"
db -1 -c "SET SESSION AUTHORIZATION postgres" -f "$TMP/crlf.sql" >/dev/null 2>"$TMP/err" || ko 'N5 a CRLF copy applies' "$(cat "$TMP/err")"
[ "$(db -c "$DEFS")" = "$want" ] || ko 'N5 a CRLF copy leaves the same triggers'
