#!/usr/bin/env bash
# Composite rehearsal of 00739 (TG-90) and 00781 (TG-4) in the production order. 00769 and 00781 are
# applied in production (00781 on 2026-12-18) and 00781 is not edited; 00739 runs on top of the bodies
# 00781 left (it knows them), then 00740. Both 00739 and 00781 patch admin_offer_ride_to_driver,
# admin_assign_ride_to_driver and notify_offline_drivers_for_searching_rides with md5 guards.
#   supabase/tests/00739/composite.sh   -> 00781, then 00739 twice, then 00740 twice; the final bodies
#                                          keep the "-- 00739" and "-- 00781" lines; then composite.sql
# Exit 0 pass, 1 a check or a migration failed, 2 the rehearsal could not run.
# Connection: PGHOST (127.0.0.1), PGPORT (5433), PGUSER (pgtest, a superuser), PGBIN (folder of psql).
set -u
export PGCLIENTENCODING=UTF8 LC_MESSAGES=C
DIR="$(cd "$(dirname "$0")" && pwd)"
ROOT="$(cd "$DIR/../../.." && pwd)"
BIN="${PGBIN:-/usr/lib/postgresql/16/bin}"
CONN=(-h "${PGHOST:-127.0.0.1}" -p "${PGPORT:-5433}" -U "${PGUSER:-pgtest}")
DB=rehearsal_00739_composite
BASE="$DIR/../00683"
M="$ROOT/supabase/migrations"
M739="$M/00739_scheduled_rides_search_at_their_time.sql"
M781="$M/00781_cargo_only_mode_and_bicycle_dispatch.sql"
M740="$M/00740_scheduled_rides_search_early.sql"
B740="$DIR/../00740"
TMP="$(mktemp -d)" || { echo "could not create a temporary folder" >&2; exit 2; }
trap 'rm -rf "$TMP"' EXIT
db() { "$BIN/psql" "${CONN[@]}" -d "$DB" -qAt -v ON_ERROR_STOP=1 "$@"; }
OWNER=(-1 -c "SET SESSION AUTHORIZATION postgres" -c "SET search_path = ''")
SHARED="'public.admin_offer_ride_to_driver(uuid,uuid)'::regprocedure, 'public.admin_assign_ride_to_driver(uuid,uuid,text)'::regprocedure, 'public.notify_offline_drivers_for_searching_rides()'::regprocedure"

# The 00781 bodies, without the three the 00739 scaffold already has (same production md5).
python3 - "$DIR/../00781/live-bodies.sql" > "$TMP/bodies-00781.sql" <<'PY'
import re, sys
text = open(sys.argv[1], encoding='utf-8').read()
parts = re.split(r'(?m)^(?=CREATE (?:OR REPLACE )?FUNCTION )', text)
skip = ('admin_offer_ride_to_driver', 'admin_assign_ride_to_driver', 'notify_offline_drivers_for_searching_rides')
out = [p for p in parts if not any(re.match(r'CREATE (?:OR REPLACE )?FUNCTION public\.' + s + r'\(', p) for s in skip)]
sys.stdout.write(''.join(out))
PY

# 00726's no-show check, as that migration creates it (00740 patches it).
awk '/^CREATE OR REPLACE FUNCTION public._driver_cancellation_assess/{f=1} f{print} f&&/^\$fn\$;/{exit}' \
  "$M/00726_driver_cancellation_pause.sql" > "$TMP/assess.sql"
[ -s "$TMP/assess.sql" ] || { echo "could not find _driver_cancellation_assess in 00726"; exit 2; }

fresh() {
  "$BIN/psql" "${CONN[@]}" -d postgres -qAt -v ON_ERROR_STOP=1 \
    -c "DROP DATABASE IF EXISTS \"$DB\" WITH (FORCE)" -c "CREATE DATABASE \"$DB\"" >/dev/null 2>&1 || { echo "could not create $DB"; exit 2; }
  { db -1 -f "$BASE/scaffold.sql" -f "$BASE/tables.sql" -f "$BASE/live-bodies.sql" &&
    db "${OWNER[@]}" -f "$M/00683_support_ride_owner.sql" &&
    db "${OWNER[@]}" -f "$M/00688_support_help_email_now.sql" &&
    db "${OWNER[@]}" -f "$M/00695_support_alert_pickup_in_title.sql" &&
    db -f "$DIR/scaffold-extra.sql" &&
    db -1 -c "SET SESSION AUTHORIZATION postgres" -f "$DIR/before-00769.sql" &&
    db "${OWNER[@]}" -f "$M/00769_guest_ride_slots.sql" &&
    db -1 -c "SET SESSION AUTHORIZATION postgres" -f "$DIR/live-bodies.sql" &&
    db -f "$DIR/triggers.sql" &&
    db -1 -c "SET SESSION AUTHORIZATION postgres" -f "$DIR/after-00753.sql" &&
    db -f "$DIR/with-00781.sql" &&
    db -1 -c "SET SESSION AUTHORIZATION postgres" -c "SET check_function_bodies = off" -f "$TMP/bodies-00781.sql" &&
    db -f "$B740/scaffold-extra.sql" &&
    db -1 -c "SET SESSION AUTHORIZATION postgres" -f "$B740/live-bodies.sql" &&
    db -1 -c "SET SESSION AUTHORIZATION postgres" -f "$TMP/assess.sql"; } \
    >/dev/null 2>"$TMP/err" || { grep -v NOTICE "$TMP/err" | head -5; echo "scaffold failed"; exit 2; }
  # The production bodies both migrations start from.
  local bad
  bad=$(db -c "SELECT string_agg(p.proname || ' ' || md5(p.prosrc), ', ') FROM pg_proc p
    JOIN (VALUES ('admin_offer_ride_to_driver', '1ad34cdaf337de25bcaab755cf3b1b7d'),
                 ('admin_assign_ride_to_driver', 'f5e0a0a60d22890ed01e7559e8d51da0'),
                 ('notify_offline_drivers_for_searching_rides', '169dbc8b959c8366565eca55a08ab6fc'),
                 ('find_best_drivers', 'f64ea326afba4021f716970f2b3f92fc'),
                 ('_driver_can_serve_ride', '770b020e687a712eb87d29237bcf0b4f'),
                 ('_md_driver_allowed', 'f8e411514956d0ccaf0484363a4154f9')) v(fn, want)
      ON v.fn = p.proname AND p.pronamespace = 'public'::regnamespace
    WHERE md5(p.prosrc) <> v.want") || exit 2
  [ -z "$bad" ] || { echo "scaffold: not the production bodies: $bad"; exit 2; }
}
apply739() { db "${OWNER[@]}" -f "$M739" >/dev/null 2>"$TMP/err" || { echo "FAIL 00739 ($1): $(grep -m1 ERROR "$TMP/err")"; exit 1; }; }
apply781() { db -1 -c "SET SESSION AUTHORIZATION postgres" -f "$M781" >/dev/null 2>"$TMP/err" || { echo "FAIL 00781 ($1): $(grep -m1 ERROR "$TMP/err")"; exit 1; }; }
shared_md5() { db -c "SELECT string_agg(oid::regprocedure::text || '=' || md5(prosrc), ' ' ORDER BY oid::regprocedure::text) FROM pg_proc WHERE oid IN ($SHARED)"; }

apply740() { db "${OWNER[@]}" -f "$M740" >/dev/null 2>"$TMP/err" || { echo "FAIL 00740 ($1): $(grep -m1 ERROR "$TMP/err")"; exit 1; }; }

# The production order: 00769 (in the scaffold) and 00781 applied, then 00739, then 00740. The order
# 00739 then 00781 no longer happens (00781 is applied and is not edited).
fresh
apply781 "00781 in production"
apply739 "pass 1"; apply739 "pass 2"
apply740 "pass 1"; apply740 "pass 2"
fails=""
final=$(shared_md5) || exit 2
want="admin_assign_ride_to_driver(uuid,uuid,text)=71499ed45801a9d1fa7f3140ef9b4691 admin_offer_ride_to_driver(uuid,uuid)=bb359cab986b094fbc92888df330af6a notify_offline_drivers_for_searching_rides()=4cd079f1748e2e78648c2a8b4a64456b"
[ "$final" = "$want" ] || fails="O1 not the expected bodies after 00781, 00739, 00740: $final"

# The dispatch stand-in of the 00739 scaffold, back in place of production's (PostGIS) body.
db -1 -c "SET SESSION AUTHORIZATION postgres" \
  -c "DROP FUNCTION public.find_best_drivers(double precision, double precision, text, integer, integer, boolean, integer, text, numeric, integer, integer, integer, uuid)" \
  -c "$(sed -n '/^CREATE FUNCTION public.find_best_drivers/,/^\$f\$;/p' "$DIR/scaffold-extra.sql")" >/dev/null || { echo "could not restore find_best_drivers"; exit 2; }

db -c "CREATE SCHEMA rehearsal; CREATE TABLE rehearsal._t_fail (name text NOT NULL, detail text);
       GRANT USAGE ON SCHEMA rehearsal TO PUBLIC; GRANT INSERT, SELECT ON rehearsal._t_fail TO PUBLIC;" >/dev/null || { echo "could not create rehearsal._t_fail"; exit 2; }
rc=0
db -f "$DIR/composite.sql" >/dev/null 2>"$TMP/err" || rc=$?
[ "$rc" -eq 0 ] || [ "$rc" -eq 3 ] || { echo "could not run composite.sql (psql exited $rc)"; exit 2; }
[ "$rc" -eq 0 ] || fails="$fails"$'\n'"composite.sql raised: $(grep -m1 ERROR "$TMP/err")"
more=$(db -c "SELECT name || coalesce(': ' || detail, '') FROM rehearsal._t_fail ORDER BY name COLLATE \"C\"") || exit 2
fails="$fails"$'\n'"${more//$'\r'/}"

# Two bookings of the same rider assigned early at the same time: one wins, the other is refused.
r1=$(db -c "SELECT rehearsal.ask(now() + interval '1 hour')" | tr -d '\r')
r2=$(db -c "SELECT rehearsal.ask(now() + interval '90 minutes')" | tr -d '\r')
assign() { db -c "BEGIN; SELECT set_config('request.jwt.claim.sub', 'a7390000-0000-4000-8000-000000000003', true);
  SELECT public.admin_assign_ride_to_driver('$1', '$2', 'prueba'); SELECT pg_sleep(2); COMMIT;" 2>&1 | grep -v '^$' | grep -v '^a739' | tr -d '\r'; }
assign "$r1" d7390000-0000-4000-8000-000000000001 > "$TMP/a1" &
p1=$!
sleep 0.5
assign "$r2" "$(db -c "SELECT rehearsal.second_driver()" | tr -d '\r')" > "$TMP/a2" &
p2=$!
wait "$p1"; wait "$p2"
own=$(db -c "SELECT rehearsal.own_active()" | tr -d '\r')
grep -q '"error"' "$TMP/a1" && fails="$fails"$'\n'"K1 the first assignment failed: $(cat "$TMP/a1")"
grep -q 'rider_busy' "$TMP/a2" || fails="$fails"$'\n'"K1 the concurrent second assignment was not refused: $(cat "$TMP/a2")"
[ "$own" = 1 ] || fails="$fails"$'\n'"K1 the rider holds $own rides"

"$BIN/psql" "${CONN[@]}" -d postgres -qAt -c "DROP DATABASE IF EXISTS \"$DB\" WITH (FORCE)" >/dev/null 2>&1
fails="$(sed '/^$/d' <<< "$fails")"
if [ -n "$fails" ]; then
  while IFS= read -r line; do echo "FAIL $line"; done <<< "$fails"
  exit 1
fi
echo "PASS"
