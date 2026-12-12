#!/usr/bin/env bash
# One account online per confirmed plate, under races (two sessions, the second starts 1 s after the
# first, which holds its transaction 3 s):
#   R1  two accounts with the same confirmed plate go online at the same instant: one gets online;
#   R2  a reviewer confirms Delia's plate (she is online) while Diego goes online with it: Diego waits
#       and is refused;
#   R3  Diego goes online while a reviewer confirms Delia's plate: the confirmation waits and is
#       refused (plate_in_use_elsewhere);
#   R4  two reviewers confirm the same plate on two accounts that are both online: one confirmation
#       is effective, the other is refused;
#   R5  another reviewer verifies a document of a vehicle while its review decides on the card loaded
#       before: the decision waits and is refused as stale;
#   R6  the controls: R1, R2 and R4 against a copy of the migration without the plate lock let both
#       accounts online with the plate, R7 confirms it, R8 decides on the old card, and R5 without the documents' lock approves on
#       the old card, so the results come from the locks and not from the timing;
#   R7  a driver is approved while another account registers the same plate: the approval waits and
#       leaves the plate for a reviewer to confirm;
#   R8  another account removes its vehicle of the same plate, or chooses another, while a review
#       decides on the card loaded before: the decision waits and is refused as stale;
#   R9  two accounts that share two vehicles swap them in opposite orders at the same instant: both
#       swaps go through;
#   R10 a driver who works with a moto becomes a Moto Deportiva pilot while he chooses his auto: in
#       either order one of the two is refused (pilot_needs_moto), never a pilot with an auto;
#   R11 an admin turns a pilot's moto into an auto while he goes online: in either order one of the
#       two is refused, never a pilot online with an auto;
#   R12 an admin moves another account's Confort into a pilot's (taking his moto off) while he goes
#       online: in either order one of the two is refused;
#   R13 an admin moves Delia's auto (plate confirmed) into Doris's account while she is online, and
#       Diego goes online with the same plate: in either order one of the two is refused; without the
#       plate lock both end online with it. The controls (R6): without the pilots'
#       trigger lock R10 ends with a pilot who works with an auto, and without the profile lock of
#       the vehicle guard R11 and R12 end with a pilot online with an auto or a Confort (R12 with going
#       online first needs the plate lock removed too: the moto taken off waits on its plate), and
#       without it R14 leaves an account with 4 vehicles;
#   R14 two admins move a vehicle each into an account that has 2, at the same instant: one move is
#       refused (vehicle_limit).
#   supabase/tests/00745/race.sh supabase/migrations/00745_multi_vehicle_drivers.sql
set -u
export PGCLIENTENCODING=UTF8 LC_MESSAGES=C
DIR="$(cd "$(dirname "$0")" && pwd)"
MIG="${1:?usage: race.sh <migration file>}"
BIN="${PGBIN:-/usr/lib/postgresql/16/bin}"
CONN=(-h "${PGHOST:-127.0.0.1}" -p "${PGPORT:-5433}" -U "${PGUSER:-pgtest}")
DB="rehearsal_00745_race"
db() { "$BIN/psql" "${CONN[@]}" -d "$DB" -qAt -v ON_ERROR_STOP=1 "$@"; }
ADMIN=a0000000-0000-4000-8000-000000000001
DIEGO_USER=a0000000-0000-4000-8000-000000000014; DIEGO=b0000000-0000-4000-8000-000000000004
DELIA_USER=a0000000-0000-4000-8000-000000000015; DELIA=b0000000-0000-4000-8000-000000000005
DIEGO_CAR=c0000000-0000-4000-8000-000000000005; DELIA_CAR=c0000000-0000-4000-8000-000000000006
OPERATOR=a0000000-0000-4000-8000-000000000002
NEW_USER=a0000000-0000-4000-8000-000000000019; NEW_DRIVER=b0000000-0000-4000-8000-000000000009  # not approved yet
NEW_MOTO=c0000000-0000-4000-8000-000000000202
NEW_CAR=c0000000-0000-4000-8000-000000000201; NEW_PHOTO=e0000000-0000-4000-8000-000000000201; NEW_CIRC=e0000000-0000-4000-8000-000000000202
DORIS_USER=a0000000-0000-4000-8000-000000000020; DORIS=b0000000-0000-4000-8000-000000000010
DORIS_MOTO=c0000000-0000-4000-8000-000000000010; DORIS_CAR=c0000000-0000-4000-8000-000000000203
DINO_CONFORT=c0000000-0000-4000-8000-000000000007
as_user() {  # $1 user id, $2 SQL, run inside BEGIN ... COMMIT with that JWT subject
  echo "BEGIN; SET LOCAL ROLE authenticated; SELECT set_config('request.jwt.claim.sub', '$1', true); $2 COMMIT;"
}
online_with_key() {
  db -c "SELECT count(*) FROM public.driver_profiles dp JOIN public.vehicles v ON v.driver_id = dp.id AND v.is_active
         WHERE dp.id IN ('$DIEGO', '$DELIA') AND dp.is_online AND v.plate_key = 'A372819'"
}
fresh() {  # $1 migration file: both autos approved with the same plate, both drivers offline
  "$BIN/psql" "${CONN[@]}" -d postgres -qAt -v ON_ERROR_STOP=1 \
    -c "DROP DATABASE IF EXISTS \"$DB\" WITH (FORCE)" -c "CREATE DATABASE \"$DB\"" >/dev/null || { echo "could not create $DB"; exit 2; }
  db -f "$DIR/scaffold.sql" >/dev/null || { echo "scaffold failed"; exit 2; }
  db -1 -c "SET SESSION AUTHORIZATION postgres" -f "$1" >/dev/null || { echo "migration failed"; exit 2; }
  db -c "UPDATE public.driver_profiles SET is_online = false WHERE id IN ('$DIEGO', '$DELIA');" >/dev/null || { echo "could not prepare"; exit 2; }
}
both_confirmed() { db -c "UPDATE public.vehicles SET plate_key = 'A372819' WHERE id IN ('$DIEGO_CAR', '$DELIA_CAR');" >/dev/null; }
# Delia online with her plate unconfirmed, Diego's confirmed and offline.
delia_online_unconfirmed() {
  db -c "UPDATE public.vehicles SET plate_key = 'A372819' WHERE id = '$DIEGO_CAR';
         UPDATE public.driver_profiles SET is_online = true WHERE id = '$DELIA';" >/dev/null
}
race_online_online() {  # $1 migration: R1
  fresh "$1"; both_confirmed
  db -c "$(as_user "$DIEGO_USER" "UPDATE public.driver_profiles SET is_online = true WHERE id = '$DIEGO'; SELECT pg_sleep(3);")" >/dev/null 2>&1 &
  local a=$!; sleep 1
  local out; out=$(db -c "$(as_user "$DELIA_USER" "UPDATE public.driver_profiles SET is_online = true WHERE id = '$DELIA';")" 2>&1)
  wait "$a"; echo "$(online_with_key)|${out//$'\n'/ }"
}
race_confirm_then_online() {  # $1 migration: R2
  fresh "$1"; delia_online_unconfirmed
  # The card's token is read before (the reviewer loaded the card); the call runs as the admin.
  local tok; tok=$(db -c "SELECT public._vehicle_review_token('$DELIA_CAR')")
  db -c "$(as_user "$ADMIN" "SELECT public.ops_review_vehicle('$DELIA_CAR', 'approve', '$tok'); SELECT pg_sleep(3);")" >/dev/null 2>&1 &
  local a=$!; sleep 1
  local out; out=$(db -c "$(as_user "$DIEGO_USER" "UPDATE public.driver_profiles SET is_online = true WHERE id = '$DIEGO';")" 2>&1)
  wait "$a"; echo "$(online_with_key)|${out//$'\n'/ }"
}
race_online_then_confirm() {  # $1 migration: R3
  fresh "$1"; delia_online_unconfirmed
  local tok; tok=$(db -c "SELECT public._vehicle_review_token('$DELIA_CAR')")
  db -c "$(as_user "$DIEGO_USER" "UPDATE public.driver_profiles SET is_online = true WHERE id = '$DIEGO'; SELECT pg_sleep(3);")" >/dev/null 2>&1 &
  local a=$!; sleep 1
  local out; out=$(db -c "$(as_user "$ADMIN" "SELECT public.ops_review_vehicle('$DELIA_CAR', 'approve', '$tok');")" 2>&1)
  wait "$a"; echo "$(online_with_key)|${out//$'\n'/ }"
}

race_confirm_confirm() {  # $1 migration: R4
  fresh "$1"
  db -c "UPDATE public.driver_profiles SET is_online = true WHERE id IN ('$DIEGO', '$DELIA');" >/dev/null
  local tok_a tok_b
  tok_a=$(db -c "SELECT public._vehicle_review_token('$DIEGO_CAR')"); tok_b=$(db -c "SELECT public._vehicle_review_token('$DELIA_CAR')")
  db -c "$(as_user "$ADMIN" "SELECT public.ops_review_vehicle('$DIEGO_CAR', 'approve', '$tok_a'); SELECT pg_sleep(3);")" >/dev/null 2>&1 &
  local a=$!; sleep 1
  local out; out=$(db -c "$(as_user "$OPERATOR" "SELECT public.ops_review_vehicle('$DELIA_CAR', 'approve', '$tok_b');")" 2>&1)
  wait "$a"; echo "$(online_with_key)|${out//$'\n'/ }"
}
race_document_review() {  # $1 migration: R5
  fresh "$1"
  db -c "$(as_user "$DIEGO_USER" "INSERT INTO public.vehicles (id, driver_id, type, plate_number) VALUES ('$NEW_CAR', '$DIEGO', 'auto', 'K505050');
           INSERT INTO public.driver_documents (id, driver_id, document_type, storage_path, file_name, vehicle_id) VALUES
             ('$NEW_PHOTO', '$DIEGO', 'vehicle_photo', 'driver-docs/$DIEGO/vehicle_photo/5-a.jpg', 'a.jpg', '$NEW_CAR'),
             ('$NEW_CIRC', '$DIEGO', 'vehicle_registration', 'driver-docs/$DIEGO/vehicle_registration/5-c.jpg', 'c.jpg', '$NEW_CAR');")" >/dev/null \
    || { echo "could not add the vehicle"; exit 2; }
  local tok; tok=$(db -c "SELECT public._vehicle_review_token('$NEW_CAR')")
  db -c "BEGIN; UPDATE public.driver_documents SET is_verified = false, rejection_reason = 'Borrosa' WHERE id = '$NEW_PHOTO'; SELECT pg_sleep(3); COMMIT;" >/dev/null 2>&1 &
  local a=$!; sleep 1
  local out; out=$(db -c "$(as_user "$OPERATOR" "SELECT public.ops_review_vehicle('$NEW_CAR', 'approve', '$tok');")" 2>&1)
  wait "$a"; echo "$(db -c "SELECT review_status FROM public.vehicles WHERE id = '$NEW_CAR'")|${out//$'\n'/ }"
}
race_register_approve() {  # $1 migration: R7
  fresh "$1"
  db -c "$(as_user "$NEW_USER" "INSERT INTO public.vehicles (id, driver_id, type, plate_number) VALUES ('$NEW_MOTO', '$NEW_DRIVER', 'moto', 'K707070');")" >/dev/null     || { echo "could not register the moto"; exit 2; }
  db -c "$(as_user "$DIEGO_USER" "INSERT INTO public.vehicles (id, driver_id, type, plate_number) VALUES ('$NEW_CAR', '$DIEGO', 'auto', 'K707070'); SELECT pg_sleep(3);")" >/dev/null 2>&1 &
  local a=$!; sleep 1
  local out; out=$(db -c "UPDATE public.driver_profiles SET status = 'approved' WHERE id = '$NEW_DRIVER';" 2>&1)
  wait "$a"
  echo "$(db -c "SELECT review_status || ':' || coalesce(plate_key, 'unconfirmed') FROM public.vehicles WHERE id = '$NEW_MOTO'")|$(db -c "SELECT count(*) FROM public.vehicles WHERE id = '$NEW_CAR'")|${out//$'\n'/ }"
}
race_other_account_review() {  # $1 migration, $2 SQL Delia runs: R8
  fresh "$1"
  db -c "$(as_user "$DELIA_USER" "INSERT INTO public.vehicles (id, driver_id, type, plate_number) VALUES ('$NEW_CAR', '$DELIA', 'moto', 'K808080');")" \
     -c "UPDATE public.vehicles SET review_status = 'approved', plate_key = 'K808080' WHERE id = '$NEW_CAR';" >/dev/null || { echo "could not prepare R8"; exit 2; }
  local tok; tok=$(db -c "SELECT public._vehicle_review_token('$DIEGO_CAR')")
  db -c "$(as_user "$DELIA_USER" "$2 SELECT pg_sleep(3);")" >/dev/null 2>&1 &
  local a=$!; sleep 1
  local out; out=$(db -c "$(as_user "$ADMIN" "SELECT public.ops_review_vehicle('$DIEGO_CAR', 'approve', '$tok');")" 2>&1)
  wait "$a"; echo "$(db -c "SELECT coalesce(plate_key, 'unconfirmed') FROM public.vehicles WHERE id = '$DIEGO_CAR'")|${out//$'\n'/ }"
}
race_opposite_swaps() {  # $1 migration: R9
  fresh "$1"
  # Both accounts have the auto A372819 and the moto K909090; Diego works with the auto, Delia with the moto.
  db -c "$(as_user "$DIEGO_USER" "INSERT INTO public.vehicles (id, driver_id, type, plate_number) VALUES ('$NEW_CAR', '$DIEGO', 'moto', 'K909090');")" \
     -c "$(as_user "$DELIA_USER" "INSERT INTO public.vehicles (id, driver_id, type, plate_number) VALUES ('$NEW_MOTO', '$DELIA', 'moto', 'K909090');")" \
     -c "UPDATE public.vehicles SET review_status = 'approved' WHERE id IN ('$NEW_CAR', '$NEW_MOTO');" \
     -c "$(as_user "$DELIA_USER" "SELECT public.set_current_vehicle('$NEW_MOTO');")" >/dev/null || { echo "could not prepare R9"; exit 2; }
  # A pause between the two writes of a swap, so the swaps overlap.
  db -c "CREATE FUNCTION public.zz_pause() RETURNS trigger LANGUAGE plpgsql AS 'BEGIN PERFORM pg_sleep(2); RETURN NULL; END';
         CREATE TRIGGER zz_pause AFTER UPDATE ON public.vehicles FOR EACH ROW WHEN (OLD.is_active AND NOT NEW.is_active) EXECUTE FUNCTION public.zz_pause();" >/dev/null
  db -c "$(as_user "$DIEGO_USER" "SELECT public.set_current_vehicle('$NEW_CAR');")" >/dev/null 2>&1 &
  local a=$!; sleep 1
  db -c "$(as_user "$DELIA_USER" "SELECT public.set_current_vehicle('$DELIA_CAR');")" >/dev/null 2>&1
  wait "$a"; db -c "SELECT count(*) FROM public.vehicles WHERE id IN ('$NEW_CAR', '$DELIA_CAR') AND is_active"
}
pilot_setup() {  # $1 migration, $2 "pilot" to make Doris a pilot: she works with her moto, offline, and has an approved auto
  fresh "$1"
  db -c "INSERT INTO public.vehicles (id, driver_id, type, plate_number, is_active, review_status) VALUES ('$DORIS_CAR', '$DORIS', 'auto', 'K313131', false, 'approved');" >/dev/null \
    || { echo "could not prepare the pilot"; exit 2; }
  if [ "${2:-}" = pilot ]; then
    db -c "INSERT INTO public.moto_deportiva_pilots (driver_profile_id) VALUES ('$DORIS');" >/dev/null || { echo "could not make Doris a pilot"; exit 2; }
  fi
}
pilot_state() {  # the type she works with | is she a pilot | is she online
  echo "$(db -c "SELECT type::text FROM public.vehicles WHERE driver_id = '$DORIS' AND is_active")|$(db -c "SELECT count(*) FROM public.moto_deportiva_pilots WHERE driver_profile_id = '$DORIS'")|$(db -c "SELECT is_online FROM public.driver_profiles WHERE id = '$DORIS'")"
}
race_pilot_then_choose() {  # $1 migration: R10, the pilot first
  pilot_setup "$1"
  db -c "BEGIN; INSERT INTO public.moto_deportiva_pilots (driver_profile_id) VALUES ('$DORIS'); SELECT pg_sleep(3); COMMIT;" >/dev/null 2>&1 &
  local a=$!; sleep 1
  local out; out=$(db -c "$(as_user "$DORIS_USER" "SELECT public.set_current_vehicle('$DORIS_CAR');")" 2>&1)
  wait "$a"; echo "$(pilot_state)|${out//$'\n'/ }"
}
race_choose_then_pilot() {  # $1 migration: R10, the choice first
  pilot_setup "$1"
  db -c "$(as_user "$DORIS_USER" "SELECT public.set_current_vehicle('$DORIS_CAR'); SELECT pg_sleep(3);")" >/dev/null 2>&1 &
  local a=$!; sleep 1
  local out; out=$(db -c "INSERT INTO public.moto_deportiva_pilots (driver_profile_id) VALUES ('$DORIS');" 2>&1)
  wait "$a"; echo "$(pilot_state)|${out//$'\n'/ }"
}
# For R11's control: the vehicle guard without its lock of the profile, edited in the database after
# the migration (the migration refuses a guard body that is not the one of git).
unlock_guard() {
  db -c "DO \$x\$ DECLARE d text := pg_get_functiondef('public.tg_vehicles_client_guard()'::regprocedure); BEGIN
           IF position('WHERE dp.id = NEW.driver_id FOR UPDATE;' IN d) = 0 THEN RAISE EXCEPTION 'no lock to remove'; END IF;
           EXECUTE replace(d, 'WHERE dp.id = NEW.driver_id FOR UPDATE;', 'WHERE dp.id = NEW.driver_id;'); END \$x\$;" >/dev/null     || { echo "could not remove the guard's lock"; exit 2; }
}
race_retype_then_online() {  # $1 migration, $2 "unlock" for the control: R11, the admin's write first
  pilot_setup "$1" pilot; [ "${2:-}" = unlock ] && unlock_guard
  db -c "BEGIN; UPDATE public.vehicles SET type = 'auto' WHERE id = '$DORIS_MOTO'; SELECT pg_sleep(3); COMMIT;" >/dev/null 2>&1 &
  local a=$!; sleep 1
  local out; out=$(db -c "$(as_user "$DORIS_USER" "UPDATE public.driver_profiles SET is_online = true WHERE id = '$DORIS';")" 2>&1)
  wait "$a"; echo "$(pilot_state)|${out//$'\n'/ }"
}
race_online_then_retype() {  # $1 migration, $2 "unlock" for the control: R11, going online first
  pilot_setup "$1" pilot; [ "${2:-}" = unlock ] && unlock_guard
  db -c "$(as_user "$DORIS_USER" "UPDATE public.driver_profiles SET is_online = true WHERE id = '$DORIS'; SELECT pg_sleep(3);")" >/dev/null 2>&1 &
  local a=$!; sleep 1
  local out; out=$(db -c "UPDATE public.vehicles SET type = 'auto' WHERE id = '$DORIS_MOTO';" 2>&1)
  wait "$a"; echo "$(pilot_state)|${out//$'\n'/ }"
}
TRANSFER="UPDATE public.vehicles SET is_active = false WHERE id = '$DORIS_MOTO'; UPDATE public.vehicles SET driver_id = '$DORIS' WHERE id = '$DINO_CONFORT';"
race_transfer_then_online() {  # $1 migration, $2 "unlock" for the control: R12, the admin's transfer first
  pilot_setup "$1" pilot; [ "${2:-}" = unlock ] && unlock_guard
  db -c "BEGIN; $TRANSFER SELECT pg_sleep(3); COMMIT;" >/dev/null 2>&1 &
  local a=$!; sleep 1
  local out; out=$(db -c "$(as_user "$DORIS_USER" "UPDATE public.driver_profiles SET is_online = true WHERE id = '$DORIS';")" 2>&1)
  wait "$a"; echo "$(pilot_state)|${out//$'\n'/ }"
}
race_online_then_transfer() {  # $1 migration, $2 "unlock" for the control: R12, going online first
  pilot_setup "$1" pilot; [ "${2:-}" = unlock ] && unlock_guard
  db -c "$(as_user "$DORIS_USER" "UPDATE public.driver_profiles SET is_online = true WHERE id = '$DORIS'; SELECT pg_sleep(3);")" >/dev/null 2>&1 &
  local a=$!; sleep 1
  local out; out=$(db -c "BEGIN; $TRANSFER COMMIT;" 2>&1)
  wait "$a"; echo "$(pilot_state)|${out//$'\n'/ }"
}
MOVE_PLATE="UPDATE public.vehicles SET is_active = false WHERE id = '$DORIS_MOTO'; UPDATE public.vehicles SET driver_id = '$DORIS' WHERE id = '$DELIA_CAR';"
plate_move_setup() {  # $1 migration: both autos confirmed, Doris online with her moto, Diego and Delia offline
  fresh "$1"; both_confirmed
  db -c "UPDATE public.driver_profiles SET is_online = true WHERE id = '$DORIS';" >/dev/null || { echo "could not prepare R13"; exit 2; }
}
online_with_plate() {
  db -c "SELECT count(*) FROM public.vehicles v JOIN public.driver_profiles d ON d.id = v.driver_id
         WHERE v.plate_key = 'A372819' AND v.is_active AND d.is_online"
}
race_move_then_online() {  # $1 migration: R13, the admin's move first
  plate_move_setup "$1"
  db -c "BEGIN; $MOVE_PLATE SELECT pg_sleep(3); COMMIT;" >/dev/null 2>&1 &
  local a=$!; sleep 1
  local out; out=$(db -c "$(as_user "$DIEGO_USER" "UPDATE public.driver_profiles SET is_online = true WHERE id = '$DIEGO';")" 2>&1)
  wait "$a"; echo "$(online_with_plate)|${out//$'\n'/ }"
}
race_online_then_move() {  # $1 migration: R13, Diego going online first
  plate_move_setup "$1"
  db -c "$(as_user "$DIEGO_USER" "UPDATE public.driver_profiles SET is_online = true WHERE id = '$DIEGO'; SELECT pg_sleep(3);")" >/dev/null 2>&1 &
  local a=$!; sleep 1
  local out; out=$(db -c "BEGIN; $MOVE_PLATE COMMIT;" 2>&1)
  wait "$a"; echo "$(online_with_plate)|${out//$'\n'/ }"
}
LIMIT_CAR=c0000000-0000-4000-8000-000000000204
LIMIT_IN_A=c0000000-0000-4000-8000-000000000205; LIMIT_IN_B=c0000000-0000-4000-8000-000000000206
limit_setup() {  # $1 migration, $2 "unlock" for the control: Diego has 2 vehicles; Delia and Doris one more each, not chosen
  fresh "$1"; [ "${2:-}" = unlock ] && unlock_guard
  db -c "INSERT INTO public.vehicles (id, driver_id, type, plate_number, is_active, review_status) VALUES
           ('$LIMIT_CAR', '$DIEGO', 'moto', 'L140401', false, 'approved'),
           ('$LIMIT_IN_A', '$DELIA', 'moto', 'L140402', false, 'approved'),
           ('$LIMIT_IN_B', '$DORIS', 'moto', 'L140403', false, 'approved');" >/dev/null || { echo "could not prepare R14"; exit 2; }
}
race_two_moves_in() {  # $1 migration, $2 "unlock" for the control: R14
  limit_setup "$1" "${2:-}"
  db -c "BEGIN; UPDATE public.vehicles SET driver_id = '$DIEGO' WHERE id = '$LIMIT_IN_A'; SELECT pg_sleep(3); COMMIT;" >/dev/null 2>&1 &
  local a=$!; sleep 1
  local out; out=$(db -c "UPDATE public.vehicles SET driver_id = '$DIEGO' WHERE id = '$LIMIT_IN_B';" 2>&1)
  wait "$a"
  echo "$(db -c "SELECT count(*) FROM public.vehicles WHERE driver_id = '$DIEGO' AND removed_at IS NULL")|${out//$'\n'/ }"
}

failed=0
check() {  # $1 name, $2 result, $3 shell pattern the result must match
  case "$2" in $3) echo "ok $1" ;; *) echo "FAIL $1: $2"; failed=1 ;; esac
}
check "R1 at the same instant only one account gets online" "$(race_online_online "$MIG")" "1|*vehicle_in_use_elsewhere*"
check "R2 a confirmation in flight keeps the other account offline" "$(race_confirm_then_online "$MIG")" "1|*vehicle_in_use_elsewhere*"
check "R3 going online in flight keeps the plate unconfirmed" "$(race_online_then_confirm "$MIG")" "1|*plate_in_use_elsewhere*"
res=$(race_confirm_confirm "$MIG")
case "$res" in "1|"*vehicle_changed*|"1|"*plate_in_use_elsewhere*) echo "ok R4 two confirmations at once: one is effective" ;; *) echo "FAIL R4 two confirmations at once: one is effective: $res"; failed=1 ;; esac
check "R5 a document verified during the decision makes it stale" "$(race_document_review "$MIG")" "pending|*vehicle_changed*"
check "R7 a registration in flight keeps the plate of a driver being approved unconfirmed" "$(race_register_approve "$MIG")" "approved:unconfirmed|1|"
REMOVE="SELECT public.remove_my_vehicle('$DELIA_CAR');"; CHOOSE="SELECT public.set_current_vehicle('$NEW_CAR');"
check "R8 another account removing its vehicle during the decision makes it stale" "$(race_other_account_review "$MIG" "$REMOVE")" "unconfirmed|*vehicle_changed*"
check "R8 another account choosing another vehicle during the decision makes it stale" "$(race_other_account_review "$MIG" "$CHOOSE")" "unconfirmed|*vehicle_changed*"
check "R9 two accounts swapping the same two vehicles at once both go through" "$(race_opposite_swaps "$MIG")" "2"
check "R10 becoming a pilot first: choosing the auto is refused" "$(race_pilot_then_choose "$MIG")" "moto|1|f|*pilot_needs_moto*"
check "R10 choosing the auto first: becoming a pilot is refused" "$(race_choose_then_pilot "$MIG")" "auto|0|f|*pilot_needs_moto*"
check "R11 the admin's write first: going online is refused" "$(race_retype_then_online "$MIG")" "auto|1|f|*pilot_needs_moto*"
check "R11 going online first: the admin's write is refused" "$(race_online_then_retype "$MIG")" "moto|1|t|*pilot_needs_moto*"
check "R12 the admin's transfer first: going online is refused" "$(race_transfer_then_online "$MIG")" "confort|1|f|*pilot_needs_moto*"
check "R12 going online first: the admin's transfer is refused" "$(race_online_then_transfer "$MIG")" "moto|1|t|*pilot_needs_moto*"
check "R13 the admin's move first: Diego going online with the plate is refused" "$(race_move_then_online "$MIG")" "1|*vehicle_in_use_elsewhere*"
check "R13 Diego online first: the admin's move is refused" "$(race_online_then_move "$MIG")" "1|*vehicle_in_use_elsewhere*"
check "R14 two admins moving a vehicle each into an account with 2 at once: one move is refused" "$(race_two_moves_in "$MIG")" "3|*vehicle_limit*"

nolock="$(mktemp)"
sed '/PERFORM pg_advisory_xact_lock(hashtextextended(.vehicle_plate_online:/d' "$MIG" > "$nolock"
if cmp -s "$MIG" "$nolock"; then echo "FAIL R6: the edit changed nothing"; failed=1
else
  check "R6 without the plate lock, R1 lets both online" "$(race_online_online "$nolock")" "2|*"
  check "R6 without the plate lock, R2 lets both online" "$(race_confirm_then_online "$nolock")" "2|*"
  check "R6 without the plate lock, R4 confirms both" "$(race_confirm_confirm "$nolock")" "2|*"
  check "R6 without the plate lock, R7 confirms the plate" "$(race_register_approve "$nolock")" "approved:K707070|1|"
  check "R6 without the plate lock, R8 decides on the old card" "$(race_other_account_review "$nolock" "$CHOOSE")" "A372819|*success*"
  check "R6 without the plate lock, R13 (move first) leaves two accounts online with the plate" "$(race_move_then_online "$nolock")" "2|*"
  check "R6 without the plate lock, R13 (online first) leaves two accounts online with the plate" "$(race_online_then_move "$nolock")" "2|*"
fi
rm -f "$nolock"
noshare="$(mktemp)"
sed 's/^     FOR SHARE;$/     ;/' "$MIG" > "$noshare"
if cmp -s "$MIG" "$noshare"; then echo "FAIL R6: the documents edit changed nothing"; failed=1
else
  check "R6 without the documents' lock, R5 approves on the old card" "$(race_document_review "$noshare")" "approved|*success*"
fi
rm -f "$noshare"
unordered="$(mktemp)"
sed '/PERFORM public._vehicle_plate_lock(VARIADIC (/,/)));$/d' "$MIG" > "$unordered"
if cmp -s "$MIG" "$unordered"; then echo "FAIL R6: the order edit changed nothing"; failed=1
else
  check "R6 without both plates locked in order, R9 loses a swap" "$(race_opposite_swaps "$unordered")" "1"
fi
rm -f "$unordered"
nopilotlock="$(mktemp)"
sed '/^  PERFORM 1 FROM driver_profiles WHERE id = NEW.driver_profile_id FOR UPDATE;$/d' "$MIG" > "$nopilotlock"
if cmp -s "$MIG" "$nopilotlock"; then echo "FAIL R6: the pilots' lock edit changed nothing"; failed=1
else
  check "R6 without the pilots' trigger lock, R10 makes a pilot who works with an auto" "$(race_choose_then_pilot "$nopilotlock")" "auto|1|f|"
fi
rm -f "$nopilotlock"
check "R6 without the guard's profile lock, R11 (write first) leaves a pilot online with an auto" "$(race_retype_then_online "$MIG" unlock)" "auto|1|t|$DORIS_USER"
check "R6 without the guard's profile lock, R11 (online first) leaves a pilot online with an auto" "$(race_online_then_retype "$MIG" unlock)" "auto|1|t|"
check "R6 without the guard's profile lock, R14 leaves the account with 4 vehicles" "$(race_two_moves_in "$MIG" unlock)" "4|"
check "R6 without the guard's profile lock, R12 (transfer first) leaves a pilot online with a Confort" "$(race_transfer_then_online "$MIG" unlock)" "confort|1|t|$DORIS_USER"
# Going online first, the transfer also waits on the plate of the moto it takes off (going online
# holds it): the control removes both locks.
bothlocks="$(mktemp)"
sed '/PERFORM pg_advisory_xact_lock(hashtextextended(.vehicle_plate_online:/d' "$MIG" > "$bothlocks"
check "R6 without the guard's profile lock and the plate lock, R12 (online first) leaves a pilot online with a Confort" "$(race_online_then_transfer "$bothlocks" unlock)" "confort|1|t|"
rm -f "$bothlocks"
"$BIN/psql" "${CONN[@]}" -d postgres -qAt -c "DROP DATABASE IF EXISTS \"$DB\" WITH (FORCE)" >/dev/null 2>&1
exit $failed
