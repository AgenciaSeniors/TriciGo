#!/usr/bin/env bash
# Negative tests of 00856: a CRLF copy still passes; an unknown live body stops the migration
# without changing anything; an open helper stops it; the notify bodies that 00855, 00872 and 00873 leave are accepted; a
# function of its own that somebody changed is not written over; a pilot without a chosen, approved
# moto stops it before the list is emptied.
set -u
DIR="$(cd "$(dirname "$0")" && pwd)"
ROOT="$DIR/../../.."
MIG="$ROOT/supabase/migrations/00856_moto_deportiva_sport_motos.sql"
TMP="$(mktemp -d)" || { echo "could not create a temporary folder" >&2; exit 2; }
trap 'rm -rf "$TMP"' EXIT
rc=0
# rehearse <run.sh> <migration>: what it said, in $out, and its exit code. 2 is that it could not run, which
# says nothing of the migration. Call it directly, never inside $( ), where exit only leaves the subshell.
rehearse() {
  local code=0
  out=$(bash "$1" "$2" 2>&1) || code=$?
  [ "$code" -ne 2 ] || { echo "$out" >&2; exit 2; }
  return "$code"
}
sed 's/$/\r/' "$MIG" > "$TMP/crlf.sql"
rehearse "$DIR/run.sh" "$TMP/crlf.sql" && echo "PASS N1 CRLF copy" || { echo "FAIL N1 CRLF copy"; rc=1; }

# N2: another body of get_moto_deportiva_status -> the patch refuses it.
mkdir -p "$TMP/n2"; cp "$DIR"/run.sh "$DIR"/tests.sql "$TMP/n2/"
sed 's/v_status := public._moto_deportiva_raw_status();/v_status := public._moto_deportiva_raw_status(); -- drift/' "$DIR/scaffold.sql" > "$TMP/n2/scaffold.sql"
rehearse "$TMP/n2/run.sh" "$MIG"
echo "$out" | grep -q "FAIL migration" && echo "PASS N2 unknown body refused" || { echo "FAIL N2: $out" | head -3; rc=1; }

# N3: _md_driver_allowed opened to clients -> the final check refuses it.
mkdir -p "$TMP/n3"; cp "$DIR"/run.sh "$DIR"/tests.sql "$TMP/n3/"
{ cat "$DIR/scaffold.sql"; echo "GRANT EXECUTE ON FUNCTION public._md_driver_allowed(uuid, text) TO authenticated;"; } > "$TMP/n3/scaffold.sql"
rehearse "$TMP/n3/run.sh" "$MIG"
echo "$out" | grep -q "FAIL migration" && echo "PASS N3 open helper refused" || { echo "FAIL N3: $out" | head -3; rc=1; }

# N4: PR #2160 (00855) went first and left its own notify_ride_status_change -> still applies.
mkdir -p "$TMP/n4"; cp "$DIR"/run.sh "$DIR"/tests.sql "$TMP/n4/"
cat "$DIR/scaffold.sql" "$DIR/pr2160-notify.sql" > "$TMP/n4/scaffold.sql"
rehearse "$TMP/n4/run.sh" "$MIG"
echo "$out" | tail -1 | grep -q "^PASS" && echo "PASS N4 body of PR 2160 accepted" || { echo "FAIL N4: $out" | tail -3; rc=1; }
# The shipments of a business went first: 00872 (PR #2216), or 00872 and 00873 (PR #2214). Each leaves its own body over that one.
mkdir -p "$TMP/n4b" "$TMP/n4c"; for d in n4b n4c; do cp "$DIR"/run.sh "$DIR"/tests.sql "$TMP/$d/"; done
cat "$DIR/scaffold.sql" "$DIR/pr2160-notify.sql" "$DIR/pr2216-notify.sql" > "$TMP/n4b/scaffold.sql"
cat "$DIR/scaffold.sql" "$DIR/pr2160-notify.sql" "$DIR/pr2216-notify.sql" "$DIR/pr2214-notify.sql" > "$TMP/n4c/scaffold.sql"
for d in n4b:00872 n4c:00873; do
  rehearse "$TMP/${d%:*}/run.sh" "$MIG"
  echo "$out" | tail -1 | grep -q "^PASS" && echo "PASS ${d%:*} body of ${d#*:} accepted" || { echo "FAIL ${d%:*}: $out" | tail -3; rc=1; }
done
# A body that nobody knows is still refused.
mkdir -p "$TMP/n4d"; cp "$DIR"/run.sh "$DIR"/tests.sql "$TMP/n4d/"
{ cat "$DIR/scaffold.sql" "$DIR/pr2216-notify.sql" 2>/dev/null | sed "s/<> '934ad92bb7e19e4387441d025ad8dd20'/= 'none'/"; } > "$TMP/n4d/scaffold.sql"
rehearse "$TMP/n4d/run.sh" "$MIG"
echo "$out" | grep -q "notify_ride_status_change() is not the expected body" && echo "PASS n4d 00872 without 00855 refused" || { echo "FAIL n4d: $out" | tail -3; rc=1; }

# refused <name> <what the error says> <SQL added to the scaffold>
refused() {
  local dir="$TMP/$1"; mkdir -p "$dir"; cp "$DIR"/run.sh "$DIR"/tests.sql "$dir/"
  { cat "$DIR/scaffold.sql"; echo "$3"; } > "$dir/scaffold.sql"
  rehearse "$dir/run.sh" "$MIG"
  if echo "$out" | grep -q "$2" && echo "$out" | grep -q "FAIL migration (pass 1)"; then echo "PASS $1"; else echo "FAIL $1: $(echo "$out" | tail -3)"; rc=1; fi
}
# N5: the functions this migration creates, already there with another body.
AS="LANGUAGE sql AS 'SELECT"
refused n5_has_sport_motos "_moto_deportiva_has_sport_motos() is not the expected body" "CREATE FUNCTION public._moto_deportiva_has_sport_motos() RETURNS boolean $AS true';"
refused n5_review "ops_review_vehicle_sport(uuid,text,text,text) is not the expected body" \
  "CREATE FUNCTION public.ops_review_vehicle_sport(p_vehicle_id uuid, p_decision text, p_expected_token text, p_reason text DEFAULT NULL) RETURNS jsonb $AS ''{}''::jsonb';"
for f in tg_vehicles_sport tg_driver_documents_sport_photo; do
  refused "n5_$f" "$f() is not the expected body" "CREATE FUNCTION public.$f() RETURNS trigger LANGUAGE plpgsql AS 'BEGIN RETURN NEW; END';"
done
# N6: pilots that the backfill cannot turn into one approved sport moto each.
E3="id = '00000000-0000-0000-0000-0000000000e3'"
refused n6_no_chosen_moto "1 pilots and 0 chosen approved motos" "UPDATE public.vehicles SET is_active = false, removed_at = now() WHERE $E3;"
refused n6_moto_in_review "1 pilots and 0 chosen approved motos" "UPDATE public.vehicles SET review_status = 'pending' WHERE $E3;"
refused n6_one_of_two "2 pilots and 1 chosen approved motos" "INSERT INTO public.moto_deportiva_pilots (driver_profile_id) VALUES ('00000000-0000-0000-0000-0000000000d1');
  UPDATE public.vehicles SET type = 'auto' WHERE id = '00000000-0000-0000-0000-0000000000e1';"
# N7: before 00861, or with its trigger off.
refused n7_carries "_chosen_vehicle_carries(public.rides,uuid) is not the expected body" \
  "CREATE OR REPLACE FUNCTION public._chosen_vehicle_carries(p_ride public.rides, p_driver_id uuid) RETURNS boolean LANGUAGE sql STABLE AS 'SELECT true';"
refused n7_trigger_off "missing, disabled or old trigger: rides_driver_mode_check" "ALTER TABLE public.rides DISABLE TRIGGER rides_driver_mode_check;"
exit $rc
