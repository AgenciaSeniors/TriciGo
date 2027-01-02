# Driver "Ya terminé el viaje" Implementation Plan

> **Numbering:** this plan says 00693 and 00694. The migration shipped as `00697_driver_finish_ride.sql` (applied in prod as 00694); its rehearsal is `supabase/tests/00697/`.

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A driver who made the trip but whose app still shows an earlier step can finish and charge it from the trip screen, instead of cancelling it.

**Architecture:** One SECURITY DEFINER RPC, `driver_finish_ride`, decides everything on the server: it checks the ride's GPS trail (a point within 100 m of the pickup, then one within 100 m of the destination, both from the current driver), and then either charges now (cash ride, or passenger confirmed) or records a request the passenger answers with `rider_respond_ride_finish`. Without an answer, the driver can collect cash after 60 s. The missing status steps are walked in one go, with the step pushes and SMS silenced, and the charge goes through `complete_ride_and_pay`. The driver app shows a banner near the destination, a confirmation sheet, and a sheet to reach support; the passenger app and the web tracking page show a confirmation card.

**Tech Stack:** Postgres 16 + PostGIS (Supabase), plpgsql; TypeScript; React Native (Expo SDK 55) for the two apps; Next.js 15 for web and admin; vitest.

**Spec:** `docs/superpowers/specs/2026-11-20-driver-finish-ride-design.md`. One change against it, decided while planning: the error for "this ride can't fall back to cash" is `needs_rider` (company rides and card payment methods), not `company_needs_rider`. Task 12 updates the spec.

**Ground rules for this repo** (from `CLAUDE.md`; read the sections named when a task touches them):
- Migration numbers: re-check `git ls-tree origin/master supabase/migrations/` and every open PR's files right before writing and again before applying (§ "Pre-flight para elegir número de migración"). This plan assumes **00694**.
- Never `CREATE OR REPLACE` a live function from a git copy: patch the live body in place with an md5 guard (§ "Patch in-place para cambios de UNA línea"). The three live bodies this plan patches were read on 2026-11-20: `enforce_ride_update_columns` `0b912f46f8ec7e63eca4777c4b28c495`/4278, `notify_ride_status_change` `b99d013d5585771cfd2be51788ae1fa4`/3630, `notify_ride_status_sms` `7d5f465ef54704a7ac2740b13769f26f`/2017. If prod changed, stop and recompute.
- No `DROP` in a migration sent by MCP (it waits for an approval that may never show): use `CREATE OR REPLACE TRIGGER`.
- Copy for users: tuteo, no dash as punctuation, Spanish neutral. Keys with real copy go to es, en and pt.
- Push, PR, applying in prod and the OTA each need Eduardo's explicit OK. Local commits don't.
- In this Windows worktree `node_modules` is shared; don't run `pnpm install` unless `pnpm check-types` can't find `turbo`.

---

## File structure

| File | Responsibility |
|---|---|
| `supabase/migrations/00694_driver_finish_ride.sql` (create) | Columns, trail proof, the two RPCs, the passenger push, three guarded patches |
| `supabase/tests/00694/live-bodies.sql` (create) | The three live bodies plus `can_send_sms`, copied from prod, each with its md5 |
| `supabase/tests/00694/scaffold-extra.sql` (create) | What the 00660 scaffold lacks: columns, `ride_splits`, `sms_log`, stubs, triggers |
| `supabase/tests/00694/run.sh` (create) | Rehearsal: red without the migration, green with it |
| `packages/types/src/ride.ts` (modify) | Four new optional `Ride` fields |
| `packages/utils/src/finishRide.ts` (create) | Pure rules shared by the apps: when to offer the button, whether a request waits on the passenger |
| `packages/utils/src/__tests__/finishRide.test.ts` (create) | Tests for those rules |
| `packages/utils/src/index.ts` (modify) | Export the rules |
| `packages/api/src/services/driver.service.ts` (modify) | `finishRide()` |
| `packages/api/src/services/ride.service.ts` (modify) | `respondRideFinish()` |
| `packages/api/src/services/__tests__/driver.test.ts`, `ride.test.ts` (modify) | Service tests |
| `apps/driver/src/hooks/useFinishRide.ts` (create) | Calls, polling while waiting, the 60 s cash button |
| `apps/driver/src/components/trip/FinishRideBanner.tsx` (create) | "Parece que ya llegaste al destino" |
| `apps/driver/src/components/trip/FinishRideSheet.tsx` (create) | Confirm, waiting, no proof, rejected |
| `apps/driver/src/components/DriverTripView.tsx` (modify) | Mount banner and sheet; ask before cancelling near the destination |
| `apps/client/src/components/RideFinishConfirmCard.tsx` (create) | Passenger card |
| `apps/client/src/components/RideActiveView.tsx` (modify) | Mount the card |
| `apps/web/src/app/track/[id]/page.tsx` (modify) | Same card on the web |
| `apps/admin/src/app/rides/[id]/page.tsx` (modify) | "Cómo terminó" row |
| `packages/i18n/src/locales/{es,en,pt}/{driver,rider,web,admin}.json` (modify) | Copy |
| `CLAUDE.md` (modify) | New section |

---

### Task 1: Rehearsal scaffold and a red runner

**Files:**
- Create: `supabase/tests/00694/live-bodies.sql`
- Create: `supabase/tests/00694/scaffold-extra.sql`
- Create: `supabase/tests/00694/run.sh`

The runner builds on the 00660 rehearsal chain (00659 scaffold, 00659 migration, 00660 scaffold-extra with its live bodies, 00660 migration), which already has `rides`, `ride_location_events` with `received_at`, a `complete_ride_and_pay` stub that charges the snapshot total, the live `notify_ride_status_change` (md5 `b99d013d…`, same as prod) and `_ride_gps_departure_at`.

- [ ] **Step 1: Copy the live bodies from prod**

Run this with the Supabase MCP `execute_sql` (project `lqaufszburqvlslpcuac`). The padding makes the tool save the answer to a file:

```sql
SELECT json_build_object(
  'functions', (SELECT json_agg(json_build_object('name', p.proname, 'md5', md5(p.prosrc), 'def', pg_get_functiondef(p.oid)) ORDER BY p.proname)
                FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace
                  AND p.proname IN ('enforce_ride_update_columns','notify_ride_status_sms','can_send_sms')),
  'triggers', (SELECT json_agg(pg_get_triggerdef(t.oid)) FROM pg_trigger t
               WHERE t.tgrelid = 'public.rides'::regclass AND t.tgname IN ('trg_enforce_ride_update_columns','trg_sms_ride_status')),
  'pad', repeat('#', 120000)) AS out;
```

Write `supabase/tests/00694/live-bodies.sql` with, for each function, a header line `-- live <name>: md5 <md5>` followed by its `def` text verbatim and a `;`. Check the md5s: `enforce_ride_update_columns 0b912f46f8ec7e63eca4777c4b28c495`, `notify_ride_status_sms 7d5f465ef54704a7ac2740b13769f26f`, `can_send_sms 6d9dd4185e713c6627298402c4867420`. Keep the two trigger definitions for Step 2. Save with LF line ends.

- [ ] **Step 2: Write the scaffold additions**

```sql
-- supabase/tests/00694/scaffold-extra.sql
-- Additions to the 00660 rehearsal chain for 00694. Columns and tables mirror prod (2026-11-20).
SET ROLE tricigo_owner;

ALTER TABLE public.users ADD COLUMN IF NOT EXISTS sms_notifications_enabled boolean NOT NULL DEFAULT true;
ALTER TABLE public.rides
  ADD COLUMN IF NOT EXISTS is_split boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS arrived_at_destination_at timestamptz,
  ADD COLUMN IF NOT EXISTS completed_at timestamptz,
  ADD COLUMN IF NOT EXISTS estimated_fare_trc integer,
  ADD COLUMN IF NOT EXISTS final_fare_trc integer,
  ADD COLUMN IF NOT EXISTS cancellation_fee_cup integer,
  ADD COLUMN IF NOT EXISTS cancellation_fee_trc integer,
  ADD COLUMN IF NOT EXISTS pickup_notes text,
  ADD COLUMN IF NOT EXISTS dropoff_notes text,
  ADD COLUMN IF NOT EXISTS actual_distance_m integer,
  ADD COLUMN IF NOT EXISTS actual_duration_s integer,
  ADD COLUMN IF NOT EXISTS surge_multiplier numeric NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS wallet_ratio numeric,
  ADD COLUMN IF NOT EXISTS wallet_amount_cup integer;

CREATE TABLE public.ride_splits (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  ride_id uuid NOT NULL REFERENCES public.rides(id),
  user_id uuid NOT NULL REFERENCES public.users(id),
  accepted_at timestamptz
);
CREATE TABLE public.sms_log (user_id uuid, created_at timestamptz NOT NULL DEFAULT now());

-- 00671's helper; only its "false" matters here (no ops staff in these tests).
CREATE OR REPLACE FUNCTION public._ops_acting_on(p_ride_id uuid) RETURNS boolean
LANGUAGE sql STABLE AS $f$ SELECT false $f$;

\ir live-bodies.sql

-- The two prod triggers, as pg_get_triggerdef printed them in Step 1.
CREATE TRIGGER trg_enforce_ride_update_columns BEFORE UPDATE ON public.rides
  FOR EACH ROW EXECUTE FUNCTION public.enforce_ride_update_columns();
CREATE TRIGGER trg_sms_ride_status AFTER UPDATE OF status ON public.rides
  FOR EACH ROW WHEN (old.status IS DISTINCT FROM new.status) EXECUTE FUNCTION public.notify_ride_status_sms();
RESET ROLE;
```

If Step 1 printed different trigger definitions (another `WHEN`, other columns), use the printed ones.

- [ ] **Step 3: Write the runner**

```bash
#!/usr/bin/env bash
# Rehearsal runner for migration 00694 (local Postgres 16 + PostGIS).
#   supabase/tests/00694/run.sh none                                              -> RED
#   supabase/tests/00694/run.sh supabase/migrations/00694_driver_finish_ride.sql  -> GREEN (+ x2, CRLF, negatives)
# Base: the 00660 chain (00659 scaffold + migration, 00660 scaffold-extra + migration), then scaffold-extra.sql.
set -u
DIR="$(cd "$(dirname "$0")" && pwd)"
ROOT="$(cd "$DIR/../../.." && pwd)"
MIG="${1:-none}"
BIN="${PGBIN:-/usr/lib/postgresql/16/bin}"
CONN="-h 127.0.0.1 -p ${PGPORT:-5433} -U pgtest"
export PGCLIENTENCODING=UTF8 LC_MESSAGES=C
DB=pr693
AS_OWNER="SET SESSION AUTHORIZATION tricigo_owner; SET search_path = ''"
PASS=0; FAIL=0
ok(){ echo "PASS  $1"; PASS=$((PASS+1)); }
ko(){ echo "FAIL  $1  -- $2"; FAIL=$((FAIL+1)); }
run(){ $BIN/psql $CONN -d "$1" -qAt -v ON_ERROR_STOP=1 -c "$2" 2>&1 | tr -d '\r' | sed '/^$/d' | paste -sd';' -; }
val(){ local r; r=$(run "${4:-$DB}" "$2"); if [ "$r" = "$3" ]; then ok "$1"; else ko "$1" "expected [$3], got [$r]"; fi; }
err(){ local r; r=$(run "${4:-$DB}" "$2"); if echo "$r" | grep -q "$3"; then ok "$1"; else ko "$1" "expected an error like [$3], got [$r]"; fi; }

RIDER=a0000000-0000-4000-8000-000000000001
DIEGO=d0000000-0000-4000-8000-000000000001
ANA=d0000000-0000-4000-8000-000000000002
DP_DIEGO=dd000000-0000-4000-8000-000000000001
DP_ANA=dd000000-0000-4000-8000-000000000002
R=33333333-0000-4000-8000-000000000001
PT_A="ST_SetSRID(ST_MakePoint(-82.3666,23.1357),4326)::geography"   # pickup (Capitolio)
PT_B="ST_SetSRID(ST_MakePoint(-82.3816,23.1418),4326)::geography"   # dropoff (Hotel Nacional)
PT_NEAR_A="ST_SetSRID(ST_MakePoint(-82.3670,23.1358),4326)::geography"  # ~40 m from the pickup
PT_NEAR_B="ST_SetSRID(ST_MakePoint(-82.3813,23.1418),4326)::geography"  # ~30 m from the dropoff
PT_MID="ST_SetSRID(ST_MakePoint(-82.3740,23.1390),4326)::geography"     # far from both

# A ride for one test: RIDE <status> <payment_method> [extra SET list]
RIDE(){ echo "INSERT INTO public.rides (id, customer_id, driver_id, status, payment_method, pickup_location, dropoff_location, accepted_at)
  VALUES ('$R', '$RIDER', '$DP_DIEGO', '$1', '$2', $PT_A, $PT_B, now() - interval '40 minutes');
  INSERT INTO public.ride_pricing_snapshots (ride_id, snapshot_type, total) VALUES ('$R', 'estimate', 3000);
  ${3:+UPDATE public.rides SET $3 WHERE id = '$R';}"; }
PT(){ echo "INSERT INTO public.ride_location_events (ride_id, driver_id, location, recorded_at) VALUES ('$R', '$2', $1, now() - interval '$3 minutes');"; }
TRIP="$(PT "$PT_NEAR_A" $DP_DIEGO 30) $(PT "$PT_MID" $DP_DIEGO 20) $(PT "$PT_NEAR_B" $DP_DIEGO 10)"
# BEGIN; <setup as owner>; act as <uid>; <sql>; ROLLBACK
case_(){ printf "BEGIN; %s SET LOCAL request.jwt.claim.sub = '%s'; SET LOCAL ROLE authenticated; %s ROLLBACK;" "$1" "$2" "$3"; }
FIN(){ echo "SELECT public.driver_finish_ride('$R', '$1'${2:+, $2})"; }
# The call without printing its answer.
QUIET(){ echo "SELECT 1 WHERE ($(FIN $1 ${2:-})) IS NULL;"; }

fresh(){ $BIN/psql $CONN -d postgres -qAt -c "DROP DATABASE IF EXISTS $1" -c "CREATE DATABASE $1" >/dev/null 2>&1
  $BIN/psql $CONN -d "$1" -qAt -v ON_ERROR_STOP=1 -f "$ROOT/supabase/tests/00659/scaffold.sql" >/dev/null 2>&1 || return 1
  $BIN/psql $CONN -d "$1" -qAt -v ON_ERROR_STOP=1 -1 -c "$AS_OWNER" -f "$ROOT/supabase/migrations/00659_ride_trail_guards.sql" >/dev/null 2>&1 || return 1
  (cd "$ROOT/supabase/tests/00660" && $BIN/psql $CONN -d "$1" -qAt -v ON_ERROR_STOP=1 -f scaffold-extra.sql >/dev/null 2>&1) || return 1
  $BIN/psql $CONN -d "$1" -qAt -v ON_ERROR_STOP=1 -1 -c "$AS_OWNER" -f "$ROOT/supabase/migrations/00660_stuck_ride_support.sql" >/dev/null 2>&1 || return 1
  (cd "$DIR" && $BIN/psql $CONN -d "$1" -qAt -v ON_ERROR_STOP=1 -f scaffold-extra.sql >/dev/null 2>&1) || return 1
  $BIN/psql $CONN -d "$1" -qAt -v ON_ERROR_STOP=1 -c "
  INSERT INTO public.users (id, role, full_name, phone) VALUES
    ('$RIDER','customer','Rider','+5355550001'), ('$DIEGO','driver','Diego','+5355550002'), ('$ANA','driver','Ana','+5355550003');
  INSERT INTO public.driver_profiles (id, user_id, is_online, last_heartbeat_at) VALUES
    ('$DP_DIEGO','$DIEGO', true, now()), ('$DP_ANA','$ANA', true, now());" >/dev/null 2>&1 || return 1; }

apply(){ $BIN/psql $CONN -d "$1" -qAt -v ON_ERROR_STOP=1 -1 -c "$AS_OWNER" -f "$2" 2>&1 | tr -d '\r' | grep -v '^$'; return ${PIPESTATUS[0]}; }

fresh $DB || { echo "scaffold failed"; exit 1; }
LIVE_MD5=$(sed -n "s/^-- live \([a-z_]*\): md5 \([0-9a-f]*\)$/('\1','\2')/p" "$DIR/live-bodies.sql" | paste -sd, -)
val "S1 the live bodies load with their prod md5" \
  "SELECT count(*) FILTER (WHERE md5(p.prosrc) = v.m) || '/' || count(*) FROM (VALUES $LIVE_MD5) v(n, m)
   LEFT JOIN pg_proc p ON p.proname = v.n AND p.pronamespace = 'public'::regnamespace;" "3/3"
val "S2 notify_ride_status_change is prod's" \
  "SELECT md5(prosrc) FROM pg_proc WHERE proname = 'notify_ride_status_change';" "b99d013d5585771cfd2be51788ae1fa4"

if [ "$MIG" != "none" ]; then
  apply $DB "$MIG" >/dev/null || { echo "migration failed"; exit 1; }
  apply $DB "$MIG" >/dev/null || { echo "migration NOT idempotent"; exit 1; }
fi

echo "== cash ride =="
val "C1 a cash ride with the whole trail is completed by its driver" \
  "$(case_ "$(RIDE accepted cash) $TRIP" $DIEGO "SELECT ($(FIN accepted))->>'status';")" "completed"
val "C2 it is marked driver_trail, charged once, at the agreed price" \
  "$(case_ "$(RIDE accepted cash) $TRIP" $DIEGO "$(QUIET accepted) RESET ROLE;
   SELECT finished_via || '|' || final_fare_cup || '|' || (SELECT count(*) FROM public.complete_calls WHERE ride_id = '$R') FROM public.rides WHERE id = '$R';")" "driver_trail|3000|1"
val "C3 the walk sends no push for the steps it skips, and one for completed" \
  "$(case_ "$(RIDE accepted cash) $TRIP DELETE FROM net.calls;" $DIEGO "$(QUIET accepted) RESET ROLE;
   SELECT count(*) FILTER (WHERE body->'data'->>'status' <> 'completed') || '|' || count(*) FILTER (WHERE body->'data'->>'status' = 'completed')
   FROM net.calls WHERE url LIKE '%send-push%';")" "0|1"
val "C4 and no SMS for the arrival it skips" \
  "$(case_ "$(RIDE accepted cash) $TRIP DELETE FROM net.calls;" $DIEGO "$(QUIET accepted) RESET ROLE;
   SELECT count(*) FROM net.calls WHERE url LIKE '%send-sms%' AND body::text LIKE '%llego al punto de recogida%';")" "0"
val "C5 a wait the driver did not mark is not charged (arrival = start)" \
  "$(case_ "$(RIDE accepted cash) $TRIP" $DIEGO "$(QUIET accepted) RESET ROLE;
   SELECT driver_arrived_at = pickup_at FROM public.rides WHERE id = '$R';")" "t"
val "C6 a wait the driver marked keeps its arrival" \
  "$(case_ "$(RIDE arrived_at_pickup cash "driver_arrived_at = now() - interval '25 minutes'") $(PT "$PT_NEAR_A" $DP_DIEGO 26) $(PT "$PT_MID" $DP_DIEGO 20) $(PT "$PT_NEAR_B" $DP_DIEGO 10)" $DIEGO "$(QUIET arrived_at_pickup) RESET ROLE;
   SELECT driver_arrived_at = now() - interval '25 minutes' AND pickup_at > driver_arrived_at FROM public.rides WHERE id = '$R';")" "t"
val "C7 from in_progress only the destination point is needed" \
  "$(case_ "$(RIDE in_progress cash "driver_arrived_at = now() - interval '30 minutes', pickup_at = now() - interval '28 minutes'") $(PT "$PT_NEAR_B" $DP_DIEGO 5)" $DIEGO "SELECT ($(FIN in_progress))->>'status';")" "completed"

echo "== refusals =="
val "R1 no point near the pickup" \
  "$(case_ "$(RIDE accepted cash) $(PT "$PT_MID" $DP_DIEGO 20) $(PT "$PT_NEAR_B" $DP_DIEGO 10)" $DIEGO "SELECT ($(FIN accepted))->>'reason';")" "no_pickup_point"
val "R2 the destination point before the pickup point does not count" \
  "$(case_ "$(RIDE accepted cash) $(PT "$PT_NEAR_B" $DP_DIEGO 30) $(PT "$PT_NEAR_A" $DP_DIEGO 10)" $DIEGO "SELECT ($(FIN accepted))->>'reason';")" "no_dropoff_point"
val "R3 points of another driver do not count" \
  "$(case_ "$(RIDE accepted cash) $(PT "$PT_NEAR_A" $DP_ANA 30) $(PT "$PT_NEAR_B" $DP_ANA 10)" $DIEGO "SELECT ($(FIN accepted))->>'error';")" "no_trail_proof"
val "R4 another driver cannot finish it" \
  "$(case_ "$(RIDE accepted cash) $TRIP" $ANA "SELECT ($(FIN accepted))->>'error';")" "not_your_ride"
val "R5 a stale status is refused" \
  "$(case_ "$(RIDE driver_en_route cash) $TRIP" $DIEGO "SELECT ($(FIN accepted))->>'error';")" "ride_changed"
val "R6 not a cargo ride" \
  "$(case_ "$(RIDE accepted cash "ride_mode = 'cargo'") $TRIP" $DIEGO "SELECT ($(FIN accepted))->>'error';")" "cargo_not_supported"
val "R7 not a split ride with an accepted invitee" \
  "$(case_ "$(RIDE accepted cash "is_split = true") $TRIP INSERT INTO public.ride_splits (ride_id, user_id, accepted_at) VALUES ('$R', '$ANA', now());" $DIEGO "SELECT ($(FIN accepted))->>'error';")" "split_not_supported"
val "R8 every refusal is logged" \
  "$(case_ "$(RIDE accepted cash) $(PT "$PT_MID" $DP_DIEGO 20)" $DIEGO "$(QUIET accepted) RESET ROLE;
   SELECT outcome FROM public.rpc_attempt_log WHERE rpc_name = 'driver_finish_ride' AND target_id = '$R';")" "no_trail_proof"

echo "== wallet ride =="
val "W1 the first call asks the passenger and pushes to them" \
  "$(case_ "$(RIDE accepted tricicoin) $TRIP DELETE FROM net.calls;" $DIEGO "SELECT ($(FIN accepted))->>'status'; RESET ROLE;
   SELECT (SELECT finish_requested_at IS NOT NULL FROM public.rides WHERE id = '$R') || '|' || (SELECT count(*) FROM net.calls WHERE url LIKE 'driver-finish-request%');")" "awaiting_rider;true|1"
val "W2 the passenger confirms, the next call charges it" \
  "$(case_ "$(RIDE accepted tricicoin "finish_requested_at = now() - interval '10 seconds'") $TRIP" $RIDER "SELECT public.rider_respond_ride_finish('$R', true)->>'status';
   SET LOCAL request.jwt.claim.sub = '$DIEGO'; SELECT ($(FIN accepted))->>'finished_via';")" "confirmed;driver_trail_rider_confirmed"
val "W3 the passenger says no" \
  "$(case_ "$(RIDE accepted tricicoin "finish_requested_at = now() - interval '10 seconds'") $TRIP" $RIDER "SELECT public.rider_respond_ride_finish('$R', false)->>'status';
   SET LOCAL request.jwt.claim.sub = '$DIEGO'; SELECT ($(FIN accepted))->>'error';")" "rejected;rider_rejected"
val "W4 cash before 60 s is too soon" \
  "$(case_ "$(RIDE accepted tricicoin "finish_requested_at = now() - interval '10 seconds'") $TRIP" $DIEGO "SELECT ($(FIN accepted true))->>'error';")" "too_soon"
val "W5 cash after 60 s closes it as a cash ride" \
  "$(case_ "$(RIDE accepted tricicoin "finish_requested_at = now() - interval '2 minutes'") $TRIP" $DIEGO "SELECT ($(FIN accepted true))->>'status'; RESET ROLE;
   SELECT payment_method || '|' || finished_via FROM public.rides WHERE id = '$R';")" "completed;cash|driver_trail_cash_fallback"
val "W6 a company ride never falls back to cash" \
  "$(case_ "$(RIDE accepted cash "corporate_account_id = gen_random_uuid(), finish_requested_at = now() - interval '2 minutes'") $TRIP" $DIEGO "SELECT ($(FIN accepted true))->>'error';")" "needs_rider"
val "W7 only the passenger answers" \
  "$(case_ "$(RIDE accepted tricicoin "finish_requested_at = now()") $TRIP" $ANA "SELECT public.rider_respond_ride_finish('$R', true)->>'error';")" "not_your_ride"
val "W8 no answer without a request" \
  "$(case_ "$(RIDE accepted tricicoin) $TRIP" $RIDER "SELECT public.rider_respond_ride_finish('$R', true)->>'error';")" "no_request"

echo "== payment_method stays locked =="
err "P1 a driver still cannot change payment_method directly" \
  "$(case_ "$(RIDE accepted tricicoin)" $DIEGO "UPDATE public.rides SET payment_method = 'cash' WHERE id = '$R';")" "cannot modify payment_method"
err "P2 the flag allows only tricicoin or mixed to cash" \
  "$(case_ "$(RIDE accepted cash)" $DIEGO "SELECT set_config('app.ride_payment_to_cash', '1', true); UPDATE public.rides SET payment_method = 'tricicoin' WHERE id = '$R';")" "cannot modify payment_method"

echo "== permissions =="
val "G1 anon cannot run the RPCs, clients cannot run the helpers" \
  "SELECT has_function_privilege('anon', 'public.driver_finish_ride(uuid, text, boolean)', 'EXECUTE')
       OR has_function_privilege('anon', 'public.rider_respond_ride_finish(uuid, boolean)', 'EXECUTE')
       OR has_function_privilege('authenticated', 'public._ride_trail_finish_proof(uuid)', 'EXECUTE')
       OR has_function_privilege('authenticated', 'public._driver_finish_log(uuid, uuid, jsonb)', 'EXECUTE');" "f"

if [ "$MIG" != "none" ]; then
  echo "== a copy with Windows line ends applies the same =="
  CRLF_DB=pr693crlf; fresh $CRLF_DB || { echo "scaffold failed"; exit 1; }
  sed 's/$/\r/' "$MIG" > "$DIR/.crlf.sql"; apply $CRLF_DB "$DIR/.crlf.sql" >/dev/null && ok "X1 CRLF copy applies" || ko "X1 CRLF copy applies" "failed"
  rm -f "$DIR/.crlf.sql"
  val "X2 and leaves the same bodies" \
    "SELECT string_agg(proname || ':' || md5(prosrc), ' ' ORDER BY proname) FROM pg_proc WHERE proname IN ('enforce_ride_update_columns','notify_ride_status_change','notify_ride_status_sms');" \
    "enforce_ride_update_columns:2291e64eda11e941e0d2903af2c4b5d1 notify_ride_status_change:ad07cfa2447b827c44e29da6fb6ff0f0 notify_ride_status_sms:0e6bcd37e0800aebe598eb47cefbf3c3" $CRLF_DB
  echo "== a live body the migration does not know stops it =="
  NEG_DB=pr693neg; fresh $NEG_DB || { echo "scaffold failed"; exit 1; }
  run $NEG_DB "CREATE OR REPLACE FUNCTION public.notify_ride_status_sms() RETURNS trigger LANGUAGE plpgsql AS \$f\$ BEGIN RETURN NEW; END \$f\$;" >/dev/null
  if apply $NEG_DB "$MIG" >/dev/null 2>&1; then ko "N1 unknown body aborts" "it applied"; else ok "N1 unknown body aborts"; fi
fi

echo "PASS=$PASS FAIL=$FAIL"; [ "$FAIL" -eq 0 ]
```

- [ ] **Step 4: Run it red**

Start the local Postgres 16 + PostGIS (`CLAUDE.md` § "En Windows, sin sandbox"; set `PGBIN` and `PGPORT`). Run:

```bash
PGBIN=<path to pgsql/bin> PGPORT=<port> bash supabase/tests/00694/run.sh none
```

Expected: S1 and S2 pass, almost every other test fails (the functions don't exist), and P1 passes (the lock exists already). If S1 or S2 fail, fix the scaffold before going on.

- [ ] **Step 5: Commit**

```bash
git add supabase/tests/00694
git commit -m "test(db): rehearsal for the driver finish-ride RPC (00694), red"
```

---

### Task 2: The migration

**Files:**
- Create: `supabase/migrations/00694_driver_finish_ride.sql`

- [ ] **Step 1: Write the migration**

```sql
-- 00694_driver_finish_ride.sql
--
-- "Ya terminé el viaje": a driver whose app still shows an earlier step finishes
-- the ride from its GPS trail. Spec: docs/superpowers/specs/2026-11-20-driver-finish-ride-design.md.
--
-- driver_finish_ride proves the trip from the current driver's trail (a point within
-- 100 m of the pickup, then one within 100 m of the destination), walks the missing
-- steps and charges the agreed price through complete_ride_and_pay. A cash ride is
-- charged on the trail alone. Any other ride also needs the passenger's OK
-- (rider_respond_ride_finish); without an answer, after 60 s the driver may collect
-- cash and the ride is closed as a cash ride. A company ride never falls back to cash.
--
-- Three live functions are patched in place, each with an md5 guard:
--   enforce_ride_update_columns  lets the cash fallback change payment_method
--   notify_ride_status_change    no push for the steps the walk skips
--   notify_ride_status_sms       no SMS for the arrival the walk skips

SET LOCAL lock_timeout = '5s';

-- 1. Columns. Clients cannot write them: tg_rides_client_write_guard (00634) only
--    lets a client change its allowlist.
ALTER TABLE public.rides
  ADD COLUMN IF NOT EXISTS finish_requested_at timestamptz,
  ADD COLUMN IF NOT EXISTS finish_confirmed_at timestamptz,
  ADD COLUMN IF NOT EXISTS finish_rejected_at timestamptz,
  ADD COLUMN IF NOT EXISTS finished_via text;
DO $c$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint
                 WHERE conrelid = 'public.rides'::regclass AND conname = 'rides_finished_via_chk') THEN
    ALTER TABLE public.rides ADD CONSTRAINT rides_finished_via_chk CHECK (finished_via IS NULL OR finished_via IN
      ('driver_trail', 'driver_trail_rider_confirmed', 'driver_trail_cash_fallback'));
  END IF;
END
$c$;

-- 2. Trail proof. Points are ordered by recorded_at, the phone's clock: it can run an
--    hour ahead in Cuba, but every point comes from the same phone. pickup_point_at is
--    that point's time capped by when the server got it.
CREATE OR REPLACE FUNCTION public._ride_trail_finish_proof(p_ride_id uuid)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = public, extensions, pg_catalog
AS $f$
DECLARE
  v_ride        public.rides%ROWTYPE;
  v_pickup_rec  timestamptz;
  v_pickup_at   timestamptz;
  v_dropoff_rec timestamptz;
  c_radius      CONSTANT integer := 100;
BEGIN
  SELECT * INTO v_ride FROM public.rides WHERE id = p_ride_id;
  IF NOT FOUND OR v_ride.driver_id IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'no_driver');
  END IF;
  IF v_ride.status IN ('in_progress', 'arrived_at_destination') THEN
    v_pickup_rec := '-infinity';
  ELSE
    SELECT le.recorded_at, LEAST(le.recorded_at, COALESCE(le.received_at, le.recorded_at))
      INTO v_pickup_rec, v_pickup_at
    FROM public.ride_location_events le
    WHERE le.ride_id = p_ride_id
      AND le.driver_id = v_ride.driver_id
      AND ST_Distance(le.location, v_ride.pickup_location) <= c_radius
    ORDER BY le.recorded_at, le.id
    LIMIT 1;
    IF v_pickup_rec IS NULL THEN
      RETURN jsonb_build_object('ok', false, 'reason', 'no_pickup_point');
    END IF;
  END IF;
  SELECT le.recorded_at INTO v_dropoff_rec
  FROM public.ride_location_events le
  WHERE le.ride_id = p_ride_id
    AND le.driver_id = v_ride.driver_id
    AND le.recorded_at > v_pickup_rec
    AND ST_Distance(le.location, v_ride.dropoff_location) <= c_radius
  ORDER BY le.recorded_at, le.id
  LIMIT 1;
  IF v_dropoff_rec IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'no_dropoff_point');
  END IF;
  RETURN jsonb_build_object('ok', true, 'pickup_point_at', v_pickup_at);
END
$f$;
REVOKE ALL ON FUNCTION public._ride_trail_finish_proof(uuid) FROM PUBLIC, anon, authenticated;

-- 3. Every answer of driver_finish_ride goes to rpc_attempt_log.
CREATE OR REPLACE FUNCTION public._driver_finish_log(p_ride_id uuid, p_caller uuid, p_result jsonb)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, pg_catalog
AS $f$
BEGIN
  PERFORM public.log_rpc_attempt('driver_finish_ride', p_caller, p_ride_id,
                                 COALESCE(p_result->>'error', p_result->>'status'), p_result);
  RETURN p_result;
END
$f$;
REVOKE ALL ON FUNCTION public._driver_finish_log(uuid, uuid, jsonb) FROM PUBLIC, anon, authenticated;

-- 4. The driver's RPC.
CREATE OR REPLACE FUNCTION public.driver_finish_ride(p_ride_id uuid, p_expected_status text,
                                                     p_cash_fallback boolean DEFAULT false)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, extensions, pg_catalog
AS $f$
DECLARE
  v_uid         uuid := auth.uid();
  v_ride        public.rides%ROWTYPE;
  v_driver_user uuid;
  v_proof       jsonb;
  v_company     boolean;
  v_via         text;
  v_arr         timestamptz;
  v_pick        timestamptz;
  v_status      text;
  v_final       integer;
  v_method      text;
  v_row_cash    integer;
  v_cash        integer;
  v_wallet      integer;
  c_fallback_after CONSTANT interval := interval '60 seconds';
BEGIN
  IF v_uid IS NULL THEN
    RETURN jsonb_build_object('error', 'unauthenticated');
  END IF;
  -- The ride first, as complete_ride_and_pay does.
  SELECT * INTO v_ride FROM public.rides WHERE id = p_ride_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN public._driver_finish_log(p_ride_id, v_uid, jsonb_build_object('error', 'ride_not_found'));
  END IF;
  SELECT dp.user_id INTO v_driver_user FROM public.driver_profiles dp WHERE dp.id = v_ride.driver_id;
  IF v_driver_user IS DISTINCT FROM v_uid THEN
    RETURN public._driver_finish_log(p_ride_id, v_uid, jsonb_build_object('error', 'not_your_ride'));
  END IF;
  IF v_ride.status::text IS DISTINCT FROM p_expected_status THEN
    RETURN public._driver_finish_log(p_ride_id, v_uid,
      jsonb_build_object('error', 'ride_changed', 'status', v_ride.status::text));
  END IF;
  IF v_ride.status NOT IN ('accepted', 'driver_en_route', 'arrived_at_pickup', 'in_progress', 'arrived_at_destination') THEN
    RETURN public._driver_finish_log(p_ride_id, v_uid,
      jsonb_build_object('error', 'ride_not_active', 'status', v_ride.status::text));
  END IF;
  IF COALESCE(v_ride.ride_mode::text = 'cargo', false) THEN
    RETURN public._driver_finish_log(p_ride_id, v_uid, jsonb_build_object('error', 'cargo_not_supported'));
  END IF;
  IF COALESCE(v_ride.is_split, false) AND EXISTS (
       SELECT 1 FROM public.ride_splits s WHERE s.ride_id = p_ride_id AND s.accepted_at IS NOT NULL) THEN
    RETURN public._driver_finish_log(p_ride_id, v_uid, jsonb_build_object('error', 'split_not_supported'));
  END IF;

  v_proof := public._ride_trail_finish_proof(p_ride_id);
  IF NOT COALESCE((v_proof->>'ok')::boolean, false) THEN
    RETURN public._driver_finish_log(p_ride_id, v_uid,
      jsonb_build_object('error', 'no_trail_proof', 'reason', v_proof->>'reason'));
  END IF;

  IF v_ride.finish_requested_at IS NOT NULL AND v_ride.finish_rejected_at >= v_ride.finish_requested_at
     AND NOT COALESCE(v_ride.finish_confirmed_at > v_ride.finish_rejected_at, false) THEN
    RETURN public._driver_finish_log(p_ride_id, v_uid, jsonb_build_object('error', 'rider_rejected'));
  END IF;

  v_company := v_ride.corporate_account_id IS NOT NULL OR v_ride.payment_method::text = 'corporate';
  IF v_ride.payment_method::text = 'cash' AND NOT v_company THEN
    v_via := 'driver_trail';
  ELSIF v_ride.finish_requested_at IS NOT NULL AND v_ride.finish_confirmed_at >= v_ride.finish_requested_at THEN
    v_via := 'driver_trail_rider_confirmed';
  ELSIF p_cash_fallback AND v_ride.finish_requested_at IS NOT NULL THEN
    IF v_company OR v_ride.payment_method::text NOT IN ('tricicoin', 'mixed') THEN
      RETURN public._driver_finish_log(p_ride_id, v_uid, jsonb_build_object('error', 'needs_rider'));
    END IF;
    IF now() - v_ride.finish_requested_at < c_fallback_after THEN
      RETURN public._driver_finish_log(p_ride_id, v_uid, jsonb_build_object('error', 'too_soon',
        'retry_after_s', ceil(extract(epoch FROM c_fallback_after - (now() - v_ride.finish_requested_at)))::integer));
    END IF;
    v_via := 'driver_trail_cash_fallback';
  ELSE
    IF v_ride.finish_requested_at IS NULL THEN
      UPDATE public.rides SET finish_requested_at = now(), updated_at = now() WHERE id = p_ride_id;
    END IF;
    RETURN public._driver_finish_log(p_ride_id, v_uid, jsonb_build_object('status', 'awaiting_rider',
      'requested_at', COALESCE(v_ride.finish_requested_at, now())));
  END IF;

  IF v_via = 'driver_trail_cash_fallback' THEN
    PERFORM set_config('app.ride_payment_to_cash', '1', true);
    UPDATE public.rides SET payment_method = 'cash', updated_at = now() WHERE id = p_ride_id;
    PERFORM set_config('app.ride_payment_to_cash', '', true);
  END IF;

  -- Arrival and start: the driver's own taps win. When this function fills the
  -- arrival, the start is the same instant, so a wait nobody marked is not charged.
  v_arr := COALESCE(v_ride.driver_arrived_at,
                    LEAST(GREATEST((v_proof->>'pickup_point_at')::timestamptz,
                                   COALESCE(v_ride.accepted_at, '-infinity'::timestamptz)), now()),
                    now());
  v_pick := COALESCE(v_ride.pickup_at,
                     CASE WHEN v_ride.driver_arrived_at IS NOT NULL
                          THEN LEAST(COALESCE(public._ride_gps_departure_at(p_ride_id, v_ride.driver_arrived_at),
                                              v_ride.driver_arrived_at), now())
                     END,
                     v_arr);

  -- The missing steps, one UPDATE each, so enforce_ride_transition checks every one.
  PERFORM set_config('app.ride_finish_walk', '1', true);
  IF v_ride.status = 'accepted' THEN
    UPDATE public.rides SET status = 'driver_en_route', updated_at = now() WHERE id = p_ride_id;
  END IF;
  IF v_ride.status IN ('accepted', 'driver_en_route') THEN
    UPDATE public.rides SET status = 'arrived_at_pickup', driver_arrived_at = v_arr, updated_at = now()
     WHERE id = p_ride_id;
  END IF;
  IF v_ride.status IN ('accepted', 'driver_en_route', 'arrived_at_pickup') THEN
    UPDATE public.rides SET status = 'in_progress', pickup_at = v_pick, updated_at = now() WHERE id = p_ride_id;
  END IF;
  IF v_ride.status <> 'arrived_at_destination' THEN
    UPDATE public.rides SET status = 'arrived_at_destination',
           arrived_at_destination_at = COALESCE(arrived_at_destination_at, now()), updated_at = now()
     WHERE id = p_ride_id;
  END IF;
  PERFORM set_config('app.ride_finish_walk', '', true);
  UPDATE public.rides SET finished_via = v_via WHERE id = p_ride_id;

  -- The snapshot sets the price; the distance is only recorded.
  PERFORM public.complete_ride_and_pay(p_ride_id, v_ride.driver_id,
                                       v_ride.estimated_distance_m, v_ride.estimated_duration_s);
  SELECT status::text, final_fare_cup, payment_method::text, COALESCE(cash_amount_cup, 0)
    INTO v_status, v_final, v_method, v_row_cash
  FROM public.rides WHERE id = p_ride_id;
  -- Worked out from the row, as admin_complete_active_ride does (00660).
  v_cash := CASE v_method WHEN 'cash' THEN v_final WHEN 'mixed' THEN v_row_cash ELSE 0 END;
  v_wallet := CASE WHEN v_method IN ('tricicoin', 'mixed') THEN GREATEST(v_final - v_cash, 0) ELSE 0 END;

  RETURN public._driver_finish_log(p_ride_id, v_uid, jsonb_build_object(
    'status', v_status, 'finished_via', v_via, 'final_fare_cup', v_final, 'payment_method', v_method,
    'cash_amount_cup', v_cash, 'wallet_amount_cup', v_wallet));
END
$f$;
REVOKE ALL ON FUNCTION public.driver_finish_ride(uuid, text, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.driver_finish_ride(uuid, text, boolean) TO authenticated, service_role;

-- 5. The passenger's answer. It never charges: the driver's next call does.
CREATE OR REPLACE FUNCTION public.rider_respond_ride_finish(p_ride_id uuid, p_confirm boolean)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, pg_catalog
AS $f$
DECLARE
  v_uid  uuid := auth.uid();
  v_ride public.rides%ROWTYPE;
  v_out  text := CASE WHEN p_confirm THEN 'confirmed' ELSE 'rejected' END;
BEGIN
  IF v_uid IS NULL THEN
    RETURN jsonb_build_object('error', 'unauthenticated');
  END IF;
  SELECT * INTO v_ride FROM public.rides WHERE id = p_ride_id FOR UPDATE;
  IF NOT FOUND OR v_ride.customer_id IS DISTINCT FROM v_uid THEN
    RETURN jsonb_build_object('error', 'not_your_ride');
  END IF;
  IF v_ride.status NOT IN ('accepted', 'driver_en_route', 'arrived_at_pickup', 'in_progress', 'arrived_at_destination') THEN
    RETURN jsonb_build_object('error', 'ride_not_active', 'status', v_ride.status::text);
  END IF;
  IF v_ride.finish_requested_at IS NULL THEN
    RETURN jsonb_build_object('error', 'no_request');
  END IF;
  IF p_confirm THEN
    UPDATE public.rides SET finish_confirmed_at = now(), updated_at = now() WHERE id = p_ride_id;
  ELSE
    UPDATE public.rides SET finish_rejected_at = now(), updated_at = now() WHERE id = p_ride_id;
  END IF;
  PERFORM public.log_rpc_attempt('rider_respond_ride_finish', v_uid, p_ride_id, v_out, '{}'::jsonb);
  RETURN jsonb_build_object('status', v_out);
END
$f$;
REVOKE ALL ON FUNCTION public.rider_respond_ride_finish(uuid, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rider_respond_ride_finish(uuid, boolean) TO authenticated, service_role;

-- 6. Push to the passenger when the driver asks. A failure never blocks the request.
CREATE OR REPLACE FUNCTION public.notify_rider_finish_request()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, pg_catalog
AS $f$
DECLARE
  v_key text;
BEGIN
  v_key := public.get_service_role_key();
  IF v_key IS NULL OR v_key = '' THEN
    RETURN NEW;
  END IF;
  PERFORM public.cron_http_post('driver-finish-request',
    url     := 'https://lqaufszburqvlslpcuac.supabase.co/functions/v1/send-push',
    headers := jsonb_build_object('Content-Type', 'application/json',
                                  'Authorization', 'Bearer ' || v_key, 'apikey', v_key),
    body    := jsonb_build_object(
      'user_id',  NEW.customer_id::text,
      'title',    '¿Llegaste a tu destino?',
      'body',     'Tu chofer dice que el viaje terminó. Abre la app y confírmalo.',
      'category', 'ride',
      'data',     jsonb_build_object('type', 'ride', 'ride_id', NEW.id::text, 'status', NEW.status::text)));
  RETURN NEW;
EXCEPTION WHEN OTHERS THEN
  PERFORM public.log_rpc_attempt('notify_rider_finish_request', NULL, NEW.id, 'push_failed',
                                 jsonb_build_object('sqlstate', SQLSTATE, 'error', SQLERRM));
  RETURN NEW;
END
$f$;
REVOKE ALL ON FUNCTION public.notify_rider_finish_request() FROM PUBLIC, anon, authenticated;
CREATE OR REPLACE TRIGGER trg_notify_rider_finish_request
  AFTER UPDATE OF finish_requested_at ON public.rides
  FOR EACH ROW
  WHEN (NEW.finish_requested_at IS NOT NULL AND OLD.finish_requested_at IS NULL)
  EXECUTE FUNCTION public.notify_rider_finish_request();

-- 7. Guarded patches of three live bodies (same helper as 00692).
CREATE OR REPLACE FUNCTION pg_temp.patch_fn(p_fn regprocedure, p_old_md5 text, p_new_md5 text,
                                            p_from text, p_to text)
RETURNS text
LANGUAGE plpgsql
AS $p$
DECLARE
  v_from text := replace(p_from, chr(13), '');
  v_to   text := replace(p_to, chr(13), '');
  v_md5  text;
  v_src  text;
  v_def  text;
BEGIN
  SELECT md5(prosrc), prosrc INTO v_md5, v_src FROM pg_proc WHERE oid = p_fn;
  IF v_md5 = p_new_md5 THEN
    RETURN 'already';
  END IF;
  IF v_md5 IS DISTINCT FROM p_old_md5 THEN
    RAISE EXCEPTION '00694: % has an unknown body (md5 %), expected %', p_fn, v_md5, p_old_md5;
  END IF;
  IF (length(v_src) - length(replace(v_src, v_from, ''))) / length(v_from) <> 1 THEN
    RAISE EXCEPTION '00694: % does not contain the text to replace exactly once', p_fn;
  END IF;
  v_def := pg_get_functiondef(p_fn);
  EXECUTE replace(v_def, v_from, v_to);
  SELECT md5(prosrc) INTO v_md5 FROM pg_proc WHERE oid = p_fn;
  IF v_md5 IS DISTINCT FROM p_new_md5 THEN
    RAISE EXCEPTION '00694: % ended with md5 %, expected %', p_fn, v_md5, p_new_md5;
  END IF;
  RETURN 'patched';
END
$p$;

SELECT pg_temp.patch_fn('public.enforce_ride_update_columns()'::regprocedure,
  '0b912f46f8ec7e63eca4777c4b28c495', '2291e64eda11e941e0d2903af2c4b5d1',
$from1$              AND COALESCE(current_setting('app.ride_payment_to_mixed', true), '') = '1') THEN$from1$,
$to1$              AND COALESCE(current_setting('app.ride_payment_to_mixed', true), '') = '1')
     -- 00694: driver_finish_ride's cash fallback, while the ride is still active.
     AND NOT (OLD.status IN ('accepted', 'driver_en_route', 'arrived_at_pickup', 'in_progress', 'arrived_at_destination')
              AND OLD.payment_method IN ('tricicoin', 'mixed') AND NEW.payment_method = 'cash'
              AND COALESCE(current_setting('app.ride_payment_to_cash', true), '') = '1') THEN$to1$);

SELECT pg_temp.patch_fn('public.notify_ride_status_change()'::regprocedure,
  'b99d013d5585771cfd2be51788ae1fa4', 'ad07cfa2447b827c44e29da6fb6ff0f0',
$from2$BEGIN
  v_data := jsonb_build_object($from2$,
$to2$BEGIN
  -- 00694: driver_finish_ride walks the missing steps in one go; only 'completed' is news.
  IF COALESCE(current_setting('app.ride_finish_walk', true), '') = '1' AND NEW.status <> 'completed' THEN
    RETURN NEW;
  END IF;
  v_data := jsonb_build_object($to2$);

SELECT pg_temp.patch_fn('public.notify_ride_status_sms()'::regprocedure,
  '7d5f465ef54704a7ac2740b13769f26f', '0e6bcd37e0800aebe598eb47cefbf3c3',
$from3$BEGIN
  CASE NEW.status
$from3$,
$to3$BEGIN
  -- 00694: driver_finish_ride walks the missing steps in one go; only 'completed' is news.
  IF COALESCE(current_setting('app.ride_finish_walk', true), '') = '1' AND NEW.status <> 'completed' THEN
    RETURN NEW;
  END IF;
  CASE NEW.status
$to3$);
```

Then, last in the file, rebuild the new functions without carriage returns when the migration is pasted from a CRLF copy (the pattern of 00660):

```sql
-- 8. A copy with Windows line ends puts \r in the new bodies. Rebuild them from the catalog.
DO $crlf$
DECLARE
  r record;
BEGIN
  FOR r IN
    SELECT p.oid FROM pg_proc p
    WHERE p.pronamespace = 'public'::regnamespace
      AND p.proname IN ('_ride_trail_finish_proof', '_driver_finish_log', 'driver_finish_ride',
                        'rider_respond_ride_finish', 'notify_rider_finish_request')
      AND position(chr(13) IN p.prosrc) > 0
  LOOP
    EXECUTE replace(pg_get_functiondef(r.oid), chr(13), '');
  END LOOP;
END
$crlf$;
```

The comment above holds a backslash: write the file with an editor, not with a shell heredoc (memory `reference_bash_tool_backslash_collapse`).

The three patched md5s (`2291e64e…/4667`, `ad07cfa2…/3854`, `0e6bcd37…/2241`) were computed on 2026-11-20 from the live bodies with these exact replacements. If Task 1 found a different live md5, recompute them with the same replacements (the `patch.py` approach of 00692: read the body between the `$function$` markers, `assert body.count(from) == 1`, md5 of `body.replace(from, to)`).

`pg_temp` functions vanish with the session, so the migration has no `DROP`.

- [ ] **Step 2: Run the rehearsal green**

```bash
PGBIN=<path> PGPORT=<port> bash supabase/tests/00694/run.sh supabase/migrations/00694_driver_finish_ride.sql
```

Expected: `FAIL=0`, every test passes (S1–S2, C1–C7, R1–R8, W1–W8, P1–P2, G1, X1–X2, N1).

- [ ] **Step 3: Check copy and grants**

```bash
pnpm exec vitest run packages/utils/src/__tests__/copyTuteo.test.ts
pnpm -s check:migration-grants
```

Expected: both pass (the migration creates no table).

- [ ] **Step 4: Commit**

```bash
git add supabase/migrations/00694_driver_finish_ride.sql
git commit -m "feat(db): driver_finish_ride, finish a ride from its GPS trail (00694)"
```

---

### Task 3: Trial in prod, then apply

**Files:** none.

- [ ] **Step 1: Trial in a rolled-back block**

With MCP `execute_sql`, run one `DO $probe$ … $probe$` block that: holds the migration text (without its last line if it ever gains one with `DROP`) in a `$mig$` literal and checks its md5 against the file's; builds a cash ride and a TriciCoin ride for QA Pasajero (`ebdf285e-5016-4a86-9d52-013da2eadb25`) with QA Moto (`defc7431-e647-4f66-972d-468416624750`, profile `2cde9fb0-8d2c-4a4d-9d3f-5310a3771a3f`) as in the 00692 trial (scheduled an hour ahead, then accepted), with trail points near the pickup and the destination; runs `EXECUTE c_mig` twice; acts as QA Moto (`set_config('request.jwt.claim.sub', …)`, `SET LOCAL ROLE authenticated`) to call `driver_finish_ride`; acts as QA Pasajero to answer; and ends with `RAISE EXCEPTION 'PROBE %', r` so nothing stays. Record: cash ride `completed` with one `ledger_transactions` row for its commission; no `net.http_request_queue` row for the skipped steps; the wallet ride `awaiting_rider`, then `completed` after the passenger confirms; the six bodies' md5. Afterwards confirm the probe rides are gone and the three live md5s are the old ones.

- [ ] **Step 2: Ask Eduardo for the OK to apply** (AskUserQuestion with an explicit "Sí, autorizo aplicar la 00694 en prod" option).

- [ ] **Step 3: Re-check the number and apply**

Run the migration-number check of the ground rules. Then `apply_migration` with name `00694_driver_finish_ride` and the file content. Verify by object:

```sql
SELECT p.proname, md5(p.prosrc), length(p.prosrc), position(chr(13) IN p.prosrc) > 0 AS has_cr,
       has_function_privilege('anon', p.oid, 'EXECUTE') AS anon_x
FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace AND p.proname IN
  ('driver_finish_ride','rider_respond_ride_finish','_ride_trail_finish_proof','_driver_finish_log',
   'notify_rider_finish_request','enforce_ride_update_columns','notify_ride_status_change','notify_ride_status_sms');
SELECT tgname FROM pg_trigger WHERE tgname = 'trg_notify_rider_finish_request';
```

Expected: the three patched md5s from Task 2, no `\r`, `anon_x` false for the new ones, the trigger present.

---

### Task 4: Types and shared rules

**Files:**
- Modify: `packages/types/src/ride.ts` (next to `gps_override_confirmed_at`, around line 210)
- Create: `packages/utils/src/finishRide.ts`
- Create: `packages/utils/src/__tests__/finishRide.test.ts`
- Modify: `packages/utils/src/index.ts`

- [ ] **Step 1: Add the fields**

In `packages/types/src/ride.ts`, after `gps_check_distance_m?: number | null;`:

```ts
  // 00694: "Ya terminé el viaje". driver_finish_ride sets finish_requested_at on a ride that
  // needs the passenger's OK; rider_respond_ride_finish sets one of the two answers.
  finish_requested_at?: string | null;
  finish_confirmed_at?: string | null;
  finish_rejected_at?: string | null;
  /** How driver_finish_ride closed the ride; null for every other ride. */
  finished_via?: 'driver_trail' | 'driver_trail_rider_confirmed' | 'driver_trail_cash_fallback' | null;
```

- [ ] **Step 2: Write the failing tests**

```ts
// packages/utils/src/__tests__/finishRide.test.ts
import { describe, it, expect } from 'vitest';
import { shouldOfferFinishRide, isFinishAwaitingRider, FINISH_RIDE_RADIUS_M } from '../finishRide';

const dropoff = { latitude: 23.1418, longitude: -82.3816 };
const near = { latitude: 23.1418, longitude: -82.3813 }; // ~30 m
const far = { latitude: 23.1357, longitude: -82.3666 };  // ~1.6 km

describe('shouldOfferFinishRide', () => {
  it('offers it near the destination while an earlier step shows', () => {
    for (const status of ['accepted', 'driver_en_route', 'arrived_at_pickup', 'in_progress'] as const) {
      expect(shouldOfferFinishRide({ status, rideMode: 'passenger', driver: near, dropoff })).toBe(true);
    }
  });
  it('not far from the destination', () => {
    expect(shouldOfferFinishRide({ status: 'accepted', rideMode: 'passenger', driver: far, dropoff })).toBe(false);
  });
  it('not once the app already shows the destination step', () => {
    expect(shouldOfferFinishRide({ status: 'arrived_at_destination', rideMode: 'passenger', driver: near, dropoff })).toBe(false);
  });
  it('not for cargo', () => {
    expect(shouldOfferFinishRide({ status: 'accepted', rideMode: 'cargo', driver: near, dropoff })).toBe(false);
  });
  it('not without a position', () => {
    expect(shouldOfferFinishRide({ status: 'accepted', rideMode: 'passenger', driver: null, dropoff })).toBe(false);
    expect(shouldOfferFinishRide({ status: 'accepted', rideMode: 'passenger', driver: near, dropoff: null })).toBe(false);
  });
  it('uses the server radius', () => {
    expect(FINISH_RIDE_RADIUS_M).toBe(100);
  });
});

describe('isFinishAwaitingRider', () => {
  it('true while asked and unanswered', () => {
    expect(isFinishAwaitingRider({ finish_requested_at: '2026-11-20T10:00:00Z' })).toBe(true);
  });
  it('false once answered after the request', () => {
    expect(isFinishAwaitingRider({ finish_requested_at: '2026-11-20T10:00:00Z', finish_confirmed_at: '2026-11-20T10:00:20Z' })).toBe(false);
    expect(isFinishAwaitingRider({ finish_requested_at: '2026-11-20T10:00:00Z', finish_rejected_at: '2026-11-20T10:00:20Z' })).toBe(false);
  });
  it('false without a request', () => {
    expect(isFinishAwaitingRider({})).toBe(false);
  });
});
```

- [ ] **Step 3: Run them to see them fail**

Run: `pnpm exec vitest run packages/utils/src/__tests__/finishRide.test.ts`
Expected: FAIL, "Failed to resolve import ../finishRide".

- [ ] **Step 4: Write the rules**

```ts
// packages/utils/src/finishRide.ts
// "Ya terminé el viaje" (00694). The phone only decides when to show the button: the
// server checks the GPS trail before charging anything.
import type { GeoPoint } from './geo';
import { haversineDistance } from './geo';

/** Same radius driver_finish_ride and update_ride_status_v2 use for an arrival. */
export const FINISH_RIDE_RADIUS_M = 100;

const EARLIER_STEPS = new Set(['accepted', 'driver_en_route', 'arrived_at_pickup', 'in_progress']);

export interface FinishRideOfferInput {
  status: string;
  rideMode?: string | null;
  driver: GeoPoint | null;
  dropoff: GeoPoint | null;
}

export function shouldOfferFinishRide({ status, rideMode, driver, dropoff }: FinishRideOfferInput): boolean {
  if (!EARLIER_STEPS.has(status) || rideMode === 'cargo' || !driver || !dropoff) return false;
  return haversineDistance(driver, dropoff) <= FINISH_RIDE_RADIUS_M;
}

export interface FinishRideRequestState {
  finish_requested_at?: string | null;
  finish_confirmed_at?: string | null;
  finish_rejected_at?: string | null;
}

/** The driver asked and the passenger has not answered since. */
export function isFinishAwaitingRider(ride: FinishRideRequestState): boolean {
  if (!ride.finish_requested_at) return false;
  const asked = Date.parse(ride.finish_requested_at);
  const answered = [ride.finish_confirmed_at, ride.finish_rejected_at]
    .filter((t): t is string => !!t)
    .some((t) => Date.parse(t) >= asked);
  return !answered;
}
```

If `GeoPoint` is not exported from `./geo`, import it from where `haversineDistance`'s signature takes it (`packages/utils/src/geo.ts:105`).

In `packages/utils/src/index.ts`, next to the other single-module exports:

```ts
export { shouldOfferFinishRide, isFinishAwaitingRider, FINISH_RIDE_RADIUS_M } from './finishRide';
export type { FinishRideOfferInput, FinishRideRequestState } from './finishRide';
```

- [ ] **Step 5: Run them to see them pass**

Run: `pnpm exec vitest run packages/utils/src/__tests__/finishRide.test.ts`
Expected: PASS, 9 tests.

- [ ] **Step 6: Commit**

```bash
git add packages/types/src/ride.ts packages/utils/src/finishRide.ts packages/utils/src/__tests__/finishRide.test.ts packages/utils/src/index.ts
git commit -m "feat(utils): rules for the driver finish-ride button"
```

---

### Task 5: API services

**Files:**
- Modify: `packages/api/src/services/driver.service.ts` (after `updateRideStatus`, around line 700)
- Modify: `packages/api/src/services/ride.service.ts` (after `riderRespondToGpsUnavailable`, around line 1261)
- Test: `packages/api/src/services/__tests__/driver.test.ts`, `packages/api/src/services/__tests__/ride.test.ts`

- [ ] **Step 1: Write the failing driver tests**

Append inside `describe('driverService', …)` in `driver.test.ts`:

```ts
  // ==================== finishRide (00694) ====================
  describe('finishRide', () => {
    it('calls driver_finish_ride and returns a completed ride', async () => {
      mockRpc.mockResolvedValueOnce({
        data: { status: 'completed', finished_via: 'driver_trail', final_fare_cup: 2142,
                payment_method: 'cash', cash_amount_cup: 2142, wallet_amount_cup: 0 },
        error: null,
      });
      const result = await driverService.finishRide('r-1', 'accepted');
      expect(mockRpc).toHaveBeenCalledWith('driver_finish_ride', {
        p_ride_id: 'r-1', p_expected_status: 'accepted', p_cash_fallback: false,
      });
      expect(result).toMatchObject({ status: 'completed', cash_amount_cup: 2142 });
    });

    it('returns awaiting_rider as a result, not an error', async () => {
      mockRpc.mockResolvedValueOnce({ data: { status: 'awaiting_rider', requested_at: '2026-11-20T10:00:00Z' }, error: null });
      await expect(driverService.finishRide('r-1', 'accepted')).resolves.toMatchObject({ status: 'awaiting_rider' });
    });

    it('maps an error answer to a typed AppError', async () => {
      mockRpc.mockResolvedValueOnce({ data: { error: 'no_trail_proof', reason: 'no_pickup_point' }, error: null });
      await expect(driverService.finishRide('r-1', 'accepted')).rejects.toMatchObject({
        code: 'FINISH_NO_TRAIL_PROOF', details: { reason: 'no_pickup_point' },
      });
    });

    it('sends p_cash_fallback when asked', async () => {
      mockRpc.mockResolvedValueOnce({ data: { status: 'completed', finished_via: 'driver_trail_cash_fallback' }, error: null });
      await driverService.finishRide('r-1', 'accepted', { cashFallback: true });
      expect(mockRpc).toHaveBeenCalledWith('driver_finish_ride', expect.objectContaining({ p_cash_fallback: true }));
    });

    it('throws the PostgREST error as is', async () => {
      mockRpc.mockResolvedValueOnce({ data: null, error: { message: 'Failed to fetch' } });
      await expect(driverService.finishRide('r-1', 'accepted')).rejects.toThrow('Failed to fetch');
    });
  });
```

- [ ] **Step 2: Run them to see them fail**

Run: `pnpm exec vitest run packages/api/src/services/__tests__/driver.test.ts -t finishRide`
Expected: FAIL, "driverService.finishRide is not a function".

- [ ] **Step 3: Implement `finishRide`**

In `driver.service.ts`, add next to `updateRideStatus`:

```ts
  /**
   * 00694 "Ya terminé el viaje". The server proves the trip from the GPS trail and charges it, or
   * answers 'awaiting_rider' when the passenger has to confirm. Business refusals come back as
   * AppError codes FINISH_<ERROR> (FINISH_NO_TRAIL_PROOF, FINISH_RIDER_REJECTED, FINISH_TOO_SOON,
   * FINISH_NEEDS_RIDER, FINISH_RIDE_CHANGED, ...); a network or PostgREST failure is thrown as is.
   */
  async finishRide(
    rideId: string,
    expectedStatus: RideStatus,
    opts?: { cashFallback?: boolean },
  ): Promise<
    | { status: 'completed'; finished_via: string; final_fare_cup: number; payment_method: string;
        cash_amount_cup: number; wallet_amount_cup: number }
    | { status: 'awaiting_rider'; requested_at: string }
  > {
    const supabase = getSupabaseClient();
    const { data, error } = await supabase.rpc('driver_finish_ride', {
      p_ride_id: rideId,
      p_expected_status: expectedStatus,
      p_cash_fallback: opts?.cashFallback ?? false,
    });
    if (error) throw new Error(error.message || JSON.stringify(error));
    const result = (data ?? {}) as Record<string, unknown>;
    if (typeof result.error === 'string') {
      const { error: code, ...details } = result;
      throw new AppError(code, `FINISH_${code.toUpperCase()}`, 400, details);
    }
    return result as never;
  },
```

Check `AppError`'s constructor in `packages/api/src/errors.ts` (message, code, status, details) and adjust the argument order if it differs.

- [ ] **Step 4: Write the failing ride test**

Append inside the top-level `describe` of `ride.test.ts` (use the file's existing `mockRpc`):

```ts
  describe('respondRideFinish (00694)', () => {
    it('calls rider_respond_ride_finish and returns the answer', async () => {
      mockRpc.mockResolvedValueOnce({ data: { status: 'confirmed' }, error: null });
      await expect(rideService.respondRideFinish('r-1', true)).resolves.toBe('confirmed');
      expect(mockRpc).toHaveBeenCalledWith('rider_respond_ride_finish', { p_ride_id: 'r-1', p_confirm: true });
    });
    it('maps an error answer to an AppError', async () => {
      mockRpc.mockResolvedValueOnce({ data: { error: 'no_request' }, error: null });
      await expect(rideService.respondRideFinish('r-1', false)).rejects.toMatchObject({ code: 'FINISH_RESPONSE_NO_REQUEST' });
    });
  });
```

- [ ] **Step 5: Implement `respondRideFinish`**

In `ride.service.ts`, after `riderRespondToGpsUnavailable`:

```ts
  /** 00694: the passenger answers "Tu chofer dice que el viaje terminó". It never charges. */
  async respondRideFinish(rideId: string, confirm: boolean): Promise<'confirmed' | 'rejected'> {
    const supabase = getSupabaseClient();
    const { data, error } = await supabase.rpc('rider_respond_ride_finish', {
      p_ride_id: rideId,
      p_confirm: confirm,
    });
    if (error) throw new Error(error.message || JSON.stringify(error));
    const result = (data ?? {}) as { status?: 'confirmed' | 'rejected'; error?: string };
    if (result.error) {
      throw new AppError(result.error, `FINISH_RESPONSE_${result.error.toUpperCase()}`, 400);
    }
    return result.status ?? (confirm ? 'confirmed' : 'rejected');
  },
```

Import `AppError` from `'../errors'` if `ride.service.ts` doesn't already.

- [ ] **Step 6: Run the tests**

Run: `pnpm exec vitest run packages/api/src/services/__tests__/driver.test.ts packages/api/src/services/__tests__/ride.test.ts`
Expected: PASS, including the 7 new tests.

- [ ] **Step 7: Commit**

```bash
git add packages/api/src/services/driver.service.ts packages/api/src/services/ride.service.ts packages/api/src/services/__tests__/driver.test.ts packages/api/src/services/__tests__/ride.test.ts
git commit -m "feat(api): finishRide and respondRideFinish for the finish-ride button"
```

---

### Task 6: Driver hook

**Files:**
- Create: `apps/driver/src/hooks/useFinishRide.ts`

- [ ] **Step 1: Write the hook**

```ts
// apps/driver/src/hooks/useFinishRide.ts
// 00694 "Ya terminé el viaje": the calls, the wait for the passenger and the 60 s cash option.
import { useCallback, useEffect, useRef, useState } from 'react';
import { driverService, rideService } from '@tricigo/api';
import { isNetworkError, logger, triggerHaptic } from '@tricigo/utils';
import i18next from 'i18next';
import Toast from 'react-native-toast-message';
import type { RideStatus } from '@tricigo/types';
import { useDriverRideStore } from '@/stores/ride.store';
import { withServerCompletion } from '@/utils/completedTrip';

export type FinishRidePhase =
  | 'idle' | 'confirm' | 'sending' | 'awaiting_rider' | 'no_proof' | 'rider_rejected' | 'needs_support' | 'error';

const POLL_MS = 5000;
const CASH_AFTER_MS = 60_000;

export function useFinishRide() {
  const [phase, setPhase] = useState<FinishRidePhase>('idle');
  const [cashAvailable, setCashAvailable] = useState(false);
  const askedAtRef = useRef<number | null>(null);
  const inFlightRef = useRef(false);

  const finishWith = useCallback(async (cashFallback: boolean) => {
    const trip = useDriverRideStore.getState().activeTrip;
    if (!trip || inFlightRef.current) return;
    inFlightRef.current = true;
    try {
      const result = await driverService.finishRide(trip.id, trip.status as RideStatus, { cashFallback });
      if (result.status === 'awaiting_rider') {
        askedAtRef.current ??= Date.parse(result.requested_at) || Date.now();
        setPhase('awaiting_rider');
        return;
      }
      triggerHaptic('success');
      const row = await rideService.getRideWithDriver(trip.id).catch(() => null);
      useDriverRideStore.getState().updateActiveTrip(withServerCompletion(trip, row ?? result));
      setPhase('idle');
    } catch (err) {
      const code = (err as { code?: string }).code;
      logger.warn('[FinishRide] refused', { code, rideId: trip.id });
      // A charge is never queued offline (see advanceStatus): tell the driver to try again.
      if (isNetworkError(err)) {
        Toast.show({ type: 'info', text1: i18next.t('driver:trip.finish_offline', { defaultValue: 'Sin conexión, prueba de nuevo' }) });
        setPhase((p) => (p === 'awaiting_rider' ? p : 'confirm'));
        return;
      }
      if (code === 'FINISH_NO_TRAIL_PROOF') setPhase('no_proof');
      else if (code === 'FINISH_RIDER_REJECTED') setPhase('rider_rejected');
      else if (code === 'FINISH_NEEDS_RIDER') setPhase('needs_support');
      else if (code === 'FINISH_TOO_SOON') setPhase('awaiting_rider');
      else setPhase('error');
    } finally {
      inFlightRef.current = false;
    }
  }, []);

  // While the passenger has not answered, ask again every 5 s: the RPC charges as soon as they confirm.
  useEffect(() => {
    if (phase !== 'awaiting_rider') return;
    const tick = () => {
      const asked = askedAtRef.current ?? Date.now();
      setCashAvailable(Date.now() - asked >= CASH_AFTER_MS);
      void finishWith(false);
    };
    const id = setInterval(tick, POLL_MS);
    tick();
    return () => clearInterval(id);
  }, [phase, finishWith]);

  return {
    phase,
    cashAvailable,
    open: () => setPhase('confirm'),
    close: () => { setPhase('idle'); askedAtRef.current = null; setCashAvailable(false); },
    confirm: () => { setPhase('sending'); void finishWith(false); },
    collectCash: () => { setPhase('sending'); void finishWith(true); },
  };
}
```

`withServerCompletion` takes `Partial<Ride>`; the RPC result has the fields it reads (`final_fare_cup`, `payment_method`, `cash_amount_cup`, `wallet_amount_cup`). If `rideService.getRideWithDriver` doesn't exist under that name, use the fetcher `useDriverRide.ts` uses at line ~434.

- [ ] **Step 2: Typecheck the driver app**

Run: `pnpm --filter driver exec tsc --noEmit` (or `pnpm check-types`)
Expected: no new errors.

- [ ] **Step 3: Commit**

```bash
git add apps/driver/src/hooks/useFinishRide.ts
git commit -m "feat(driver): useFinishRide hook"
```

---

### Task 7: Driver banner, sheet and trip screen

**Files:**
- Create: `apps/driver/src/components/trip/FinishRideBanner.tsx`
- Create: `apps/driver/src/components/trip/FinishRideSheet.tsx`
- Modify: `apps/driver/src/components/DriverTripView.tsx` (imports; `handleCancel` ~line 779; above the action button ~line 987; before `</DraggableSheet>`)

Before writing UI code, tell Eduardo that UI work starts so the UI skill is on (memory `feedback_ui_ux_skill_signal`), and follow the trip screen's existing dark style (`midnightEmber`).

- [ ] **Step 1: The banner**

```tsx
// apps/driver/src/components/trip/FinishRideBanner.tsx
import React from 'react';
import { View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { Text } from '@tricigo/ui/Text';
import { Button } from '@tricigo/ui/Button';
import { useTranslation } from '@tricigo/i18n';
import { midnightEmber } from '@tricigo/theme';

export function FinishRideBanner({ onPress }: { onPress: () => void }) {
  const { t } = useTranslation('driver');
  return (
    <View
      style={{
        marginBottom: 10, padding: 12, borderRadius: midnightEmber.radius.input,
        backgroundColor: 'rgba(245,158,11,0.14)', borderWidth: 1, borderColor: midnightEmber.state.warning,
      }}
      accessibilityRole="summary"
    >
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, marginBottom: 4 }}>
        <Ionicons name="flag-outline" size={16} color={midnightEmber.state.warning} />
        <Text variant="body" style={{ color: midnightEmber.state.warning, fontWeight: '700' }}>
          {t('trip.finish_banner_title', { defaultValue: 'Parece que ya llegaste al destino' })}
        </Text>
      </View>
      <Text variant="bodySmall" style={{ color: midnightEmber.map.text.secondary, marginBottom: 8 }}>
        {t('trip.finish_banner_body', { defaultValue: 'Si ya hiciste el viaje, termínalo y cobra.' })}
      </Text>
      <Button title={t('trip.finish_button', { defaultValue: 'Ya terminé el viaje' })} size="md" fullWidth onPress={onPress} />
    </View>
  );
}
```

Use the import path of `midnightEmber` that `DriverTripView.tsx` already uses (check its imports at lines 31–50) instead of `@tricigo/theme` if they differ; same for `midnightEmber.map.text.secondary` (use the key DriverTripView uses for secondary text).

- [ ] **Step 2: The sheet**

```tsx
// apps/driver/src/components/trip/FinishRideSheet.tsx
import React from 'react';
import { Linking, Modal, View } from 'react-native';
import { Text } from '@tricigo/ui/Text';
import { Button } from '@tricigo/ui/Button';
import { useTranslation } from '@tricigo/i18n';
import { formatCUP, orderSupportPhones, primarySupportPhone, supportWhatsAppUrl } from '@tricigo/utils';
import { useSupportPhones } from '@tricigo/api';
import { useSupportPhone } from '@/hooks/useSupportPhone';
import { midnightEmber } from '@tricigo/theme';
import type { FinishRidePhase } from '@/hooks/useFinishRide';

interface Props {
  phase: FinishRidePhase;
  cashAvailable: boolean;
  /** From the cancel button: "No, cancelar igual" goes back to the cancel flow. */
  fromCancel: boolean;
  pickupAddress: string;
  dropoffAddress: string;
  fareCup: number;
  isCompany: boolean;
  rideShortCode: string;
  onConfirm: () => void;
  onCollectCash: () => void;
  onClose: () => void;
  onCancelAnyway: () => void;
}

export function FinishRideSheet(p: Props) {
  const { t } = useTranslation('driver');
  const { phone } = useSupportPhone();
  const configPhones = useSupportPhones();
  const supportPhone = primarySupportPhone(orderSupportPhones(phone, configPhones));
  const openSupport = () => {
    const msg = t('trip.finish_support_msg', {
      defaultValue: `Hice el viaje ${p.rideShortCode} pero la app no me deja terminarlo.`,
      code: p.rideShortCode,
    });
    void Linking.openURL(supportWhatsAppUrl(supportPhone, msg));
  };
  if (p.phase === 'idle') return null;

  const body = (() => {
    switch (p.phase) {
      case 'confirm':
      case 'sending':
        return (
          <>
            <Text variant="h4">{t('trip.finish_confirm_title', { defaultValue: '¿Terminaste el viaje?' })}</Text>
            <Text variant="bodySmall">{p.pickupAddress}</Text>
            <Text variant="bodySmall">{p.dropoffAddress}</Text>
            <Text variant="caption">{t('trip.finish_confirm_amount', { defaultValue: 'Precio acordado' })}</Text>
            <Text variant="h3">{formatCUP(p.fareCup)}</Text>
            <Text variant="caption">{t('trip.finish_confirm_note', { defaultValue: 'Se cobra el precio acordado, sin espera. El pasajero recibe su recibo.' })}</Text>
            <Button title={t('trip.finish_confirm_yes', { defaultValue: 'Sí, terminar y cobrar' })} size="lg" fullWidth
              loading={p.phase === 'sending'} disabled={p.phase === 'sending'} onPress={p.onConfirm} />
            <Button title={p.fromCancel
                ? t('trip.finish_cancel_anyway', { defaultValue: 'No, cancelar igual' })
                : t('trip.finish_confirm_no', { defaultValue: 'Todavía no' })}
              variant="outline" size="lg" fullWidth onPress={p.fromCancel ? p.onCancelAnyway : p.onClose} />
          </>
        );
      case 'awaiting_rider':
        return (
          <>
            <Text variant="h4">{t('trip.finish_waiting_title', { defaultValue: 'Esperando que el pasajero confirme' })}</Text>
            <Text variant="bodySmall">{t('trip.finish_waiting_body', { defaultValue: 'Le llegó un aviso en su app. Cuando confirme, el viaje se cobra solo.' })}</Text>
            {p.cashAvailable && !p.isCompany && (
              <Button title={t('trip.finish_collect_cash', { defaultValue: `Cobrar ${formatCUP(p.fareCup)} en efectivo`, amount: formatCUP(p.fareCup) })}
                size="lg" fullWidth onPress={p.onCollectCash} />
            )}
            {p.cashAvailable && p.isCompany && (
              <Button title={t('trip.finish_write_support', { defaultValue: 'Escribir a soporte' })} size="lg" fullWidth onPress={openSupport} />
            )}
            <Button title={t('trip.finish_back', { defaultValue: 'Volver al viaje' })} variant="outline" size="lg" fullWidth onPress={p.onClose} />
          </>
        );
      default:
        return (
          <>
            <Text variant="h4">
              {p.phase === 'rider_rejected'
                ? t('trip.finish_rejected_title', { defaultValue: 'El pasajero dice que el viaje no terminó' })
                : p.phase === 'no_proof'
                  ? t('trip.finish_no_proof_title', { defaultValue: 'No pudimos confirmar el recorrido' })
                  : t('trip.finish_error_title', { defaultValue: 'No se pudo terminar el viaje' })}
            </Text>
            <Text variant="bodySmall">
              {p.phase === 'no_proof'
                ? t('trip.finish_no_proof_body', { defaultValue: 'El GPS no te muestra pasando por la recogida y el destino. Escríbele a soporte: ellos lo revisan y lo terminan desde el panel.' })
                : t('trip.finish_support_body', { defaultValue: 'Escríbele a soporte: ellos lo revisan y lo terminan desde el panel.' })}
            </Text>
            <Text variant="caption" style={{ color: midnightEmber.state.warning }}>
              {t('trip.finish_dont_cancel', { defaultValue: 'No canceles: un viaje cancelado ya no se puede cobrar.' })}
            </Text>
            <Button title={t('trip.finish_write_support', { defaultValue: 'Escribir a soporte' })} size="lg" fullWidth onPress={openSupport} />
            <Button title={t('trip.finish_back', { defaultValue: 'Volver al viaje' })} variant="outline" size="lg" fullWidth onPress={p.onClose} />
          </>
        );
    }
  })();

  return (
    <Modal transparent animationType="slide" visible onRequestClose={p.onClose}>
      <View style={{ flex: 1, justifyContent: 'flex-end', backgroundColor: 'rgba(0,0,0,0.5)' }}>
        <View style={{ gap: 10, padding: 20, borderTopLeftRadius: 20, borderTopRightRadius: 20, backgroundColor: midnightEmber.surface.sheet }}>
          {body}
        </View>
      </View>
    </Modal>
  );
}
```

Use the theme keys `DriverTripView.tsx` uses for the sheet background and text (replace `midnightEmber.surface.sheet` with its real key). `rideShortCode`: the first 8 characters of the ride id, as support's WhatsApp texts use (`74de3d0c`).

- [ ] **Step 3: Wire them into the trip screen**

In `DriverTripView.tsx`:

```tsx
import { shouldOfferFinishRide } from '@tricigo/utils';
import { useFinishRide } from '@/hooks/useFinishRide';
import { FinishRideBanner } from '@/components/trip/FinishRideBanner';
import { FinishRideSheet } from '@/components/trip/FinishRideSheet';
```

Inside the component, after `const driverLocation = …` (~line 350):

```tsx
  const finish = useFinishRide();
  const [finishFromCancel, setFinishFromCancel] = useState(false);
  const offerFinish = !!activeTrip && shouldOfferFinishRide({
    status: activeTrip.status,
    rideMode: (activeTrip as { ride_mode?: string | null }).ride_mode,
    driver: driverLocation,
    dropoff: activeTrip.dropoff_location ?? null,
  });
```

Replace `handleCancel` (~line 779):

```tsx
  const handleCancel = () => {
    triggerHaptic('warning');
    // 00694: near the destination the trip was most likely made; finishing it charges it,
    // cancelling loses it.
    if (offerFinish) {
      setFinishFromCancel(true);
      finish.open();
      return;
    }
    setCancelReasonVisible(true);
  };
```

Right before `{/* 1. Action button — …` (~line 987):

```tsx
      {offerFinish && (
        <FinishRideBanner onPress={() => { setFinishFromCancel(false); finish.open(); }} />
      )}
```

Before the closing `</DraggableSheet>`:

```tsx
      <FinishRideSheet
        phase={finish.phase}
        cashAvailable={finish.cashAvailable}
        fromCancel={finishFromCancel}
        pickupAddress={activeTrip.pickup_address ?? ''}
        dropoffAddress={activeTrip.dropoff_address ?? ''}
        fareCup={Math.max((activeTrip.estimated_fare_cup ?? 0) - (activeTrip.discount_amount_cup ?? 0), 0)}
        isCompany={!!activeTrip.corporate_account_id}
        rideShortCode={activeTrip.id.slice(0, 8)}
        onConfirm={finish.confirm}
        onCollectCash={finish.collectCash}
        onClose={finish.close}
        onCancelAnyway={() => { finish.close(); setCancelReasonVisible(true); }}
      />
```

The fare shown is what the passenger pays, discount taken off (same rule as `riderExpectedFareCup` of PR #1216; use that helper from `@tricigo/utils` if it is exported).

- [ ] **Step 4: Typecheck and lint**

Run: `pnpm check-types` and `pnpm --filter driver lint`
Expected: no new errors (the 12 known `react-hooks/exhaustive-deps` warnings in `(tabs)/index.tsx` stay as they are).

- [ ] **Step 5: Commit**

```bash
git add apps/driver/src/components/trip/FinishRideBanner.tsx apps/driver/src/components/trip/FinishRideSheet.tsx apps/driver/src/components/DriverTripView.tsx
git commit -m "feat(driver): Ya terminé el viaje banner and sheet"
```

---

### Task 8: Passenger card in the app

**Files:**
- Create: `apps/client/src/components/RideFinishConfirmCard.tsx`
- Modify: `apps/client/src/components/RideActiveView.tsx` (next to the BUG-244 card, ~line 1024)

- [ ] **Step 1: The card**

```tsx
// apps/client/src/components/RideFinishConfirmCard.tsx
// 00694: the driver says the trip is over; the passenger confirms or says no.
import React, { useState } from 'react';
import { View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import Toast from 'react-native-toast-message';
import { Text } from '@tricigo/ui/Text';
import { Button } from '@tricigo/ui/Button';
import { useTranslation } from '@tricigo/i18n';
import { rideService } from '@tricigo/api';
import { formatCUP } from '@tricigo/utils';

interface Props {
  rideId: string;
  driverName: string;
  fareCup: number;
  isDark: boolean;
  onAnswered: () => void;
}

export function RideFinishConfirmCard({ rideId, driverName, fareCup, isDark, onAnswered }: Props) {
  const { t } = useTranslation('rider');
  const [busy, setBusy] = useState<'yes' | 'no' | null>(null);
  const answer = async (confirm: boolean) => {
    setBusy(confirm ? 'yes' : 'no');
    try {
      await rideService.respondRideFinish(rideId, confirm);
      Toast.show({ type: 'success', text1: confirm
        ? t('ride.finish_thanks_yes', { defaultValue: 'Listo, tu viaje se cierra en unos segundos' })
        : t('ride.finish_thanks_no', { defaultValue: 'Le avisamos a tu chofer' }) });
      onAnswered();
    } catch {
      Toast.show({ type: 'error', text1: t('ride.finish_error', { defaultValue: 'No se pudo enviar tu respuesta. Prueba de nuevo.' }) });
    } finally {
      setBusy(null);
    }
  };
  return (
    <View style={{
      marginHorizontal: 16, marginTop: 12, marginBottom: 8, padding: 16, borderRadius: 16,
      backgroundColor: isDark ? 'rgba(255,77,0,0.12)' : '#FFF5F0', borderWidth: 1, borderColor: '#FF4D00',
    }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', marginBottom: 8 }}>
        <Ionicons name="flag" size={20} color="#FF4D00" />
        <Text variant="body" style={{ fontWeight: '700', marginLeft: 8 }}>
          {t('ride.finish_title', { defaultValue: '¿Llegaste a tu destino?' })}
        </Text>
      </View>
      <Text variant="caption" color="secondary" className="mb-3">
        {t('ride.finish_body', {
          defaultValue: `${driverName} dice que el viaje terminó. Si confirmas, se cobran ${formatCUP(fareCup)}.`,
          driverName, amount: formatCUP(fareCup),
        })}
      </Text>
      <View style={{ flexDirection: 'row', gap: 8 }}>
        <Button title={t('ride.finish_yes', { defaultValue: 'Sí, llegué' })} size="md" loading={busy === 'yes'}
          disabled={busy !== null} onPress={() => void answer(true)} />
        <Button title={t('ride.finish_no', { defaultValue: 'No, todavía no' })} size="md" variant="outline"
          loading={busy === 'no'} disabled={busy !== null} onPress={() => void answer(false)} />
      </View>
    </View>
  );
}
```

- [ ] **Step 2: Mount it**

In `RideActiveView.tsx`, import `RideFinishConfirmCard` and `isFinishAwaitingRider` (from `@tricigo/utils`), and right before the BUG-244 card (`{/* BUG-244: rider confirmation modal.`):

```tsx
      {isFinishAwaitingRider(activeRide) && (
        <RideFinishConfirmCard
          rideId={activeRide.id}
          driverName={rideWithDriver?.driver_name ?? t('ride.your_driver', { defaultValue: 'Tu chofer' })}
          fareCup={riderExpectedFareCup(activeRide)}
          isDark={isDark}
          onAnswered={async () => {
            if (!userId) return;
            try {
              const fresh = await rideService.getActiveRide(userId);
              if (fresh) useRideStore.getState().updateRideFromRealtime(fresh);
            } catch { /* the 3 s poll catches up */ }
          }}
        />
      )}
```

`riderExpectedFareCup` comes from PR #1216 (`@tricigo/utils`); if it isn't there, use `Math.max((activeRide.estimated_fare_cup ?? 0) - (activeRide.discount_amount_cup ?? 0), 0)`. The passenger's ride poll already selects `*`, so the new columns arrive without other changes.

- [ ] **Step 3: Typecheck**

Run: `pnpm check-types`
Expected: no new errors.

- [ ] **Step 4: Commit**

```bash
git add apps/client/src/components/RideFinishConfirmCard.tsx apps/client/src/components/RideActiveView.tsx
git commit -m "feat(client): passenger confirms a ride the driver finished"
```

---

### Task 9: Passenger card on the web

**Files:**
- Modify: `apps/web/src/app/track/[id]/page.tsx` (next to the GPS card, ~line 1005)

- [ ] **Step 1: Add the card**

Import `isFinishAwaitingRider` from `@tricigo/utils`. Add state next to `gpsCheckSaidNo`: `const [finishBusy, setFinishBusy] = useState(false);`. Right before the GPS card comment (`{/* Confirmar llegada del conductor —`):

```tsx
          {isFinishAwaitingRider(ride) && (
            <div className="track-card" style={{ background: 'rgba(255,77,0,0.08)', border: '1px solid var(--primary, #FF4D00)' }}>
              <div style={{ fontSize: '0.9rem', color: 'var(--text-primary)', fontWeight: 700, marginBottom: 8 }}>
                {t('track.finish_title', { defaultValue: '¿Llegaste a tu destino?' })}
              </div>
              <p style={{ fontSize: '0.82rem', color: 'var(--text-secondary)', margin: '0 0 0.75rem' }}>
                {t('track.finish_body', {
                  driverName: ride.driver_name ?? 'Tu chofer',
                  amount: formatCUP(riderChargedTotal(ride)),
                  defaultValue: `${ride.driver_name ?? 'Tu chofer'} dice que el viaje terminó. Si confirmas, se cobran ${formatCUP(riderChargedTotal(ride))}.`,
                })}
              </p>
              <div style={{ display: 'flex', gap: '0.5rem' }}>
                {[true, false].map((confirm) => (
                  <button key={String(confirm)} type="button" disabled={finishBusy}
                    onClick={() => {
                      setFinishBusy(true);
                      rideService.respondRideFinish(rideId, confirm).then(() => fetchRide()).catch(() => {}).finally(() => setFinishBusy(false));
                    }}
                    style={confirm
                      ? { flex: 1, padding: '0.6rem', borderRadius: '0.6rem', border: 'none', background: 'var(--primary, #FF4D00)', color: '#fff', cursor: 'pointer', fontSize: '0.82rem', fontWeight: 700 }
                      : { flex: 1, padding: '0.6rem', borderRadius: '0.6rem', border: '1px solid var(--border)', background: 'var(--bg-card)', cursor: 'pointer', fontSize: '0.82rem', fontWeight: 600, color: 'var(--text-primary)' }}>
                    {confirm ? t('track.finish_yes', { defaultValue: 'Sí, llegué' }) : t('track.finish_no', { defaultValue: 'No, todavía no' })}
                  </button>
                ))}
              </div>
            </div>
          )}
```

`riderChargedTotal` already gives the net fare before completion since PR #1216.

- [ ] **Step 2: Typecheck and run the web locally**

Run: `pnpm check-types`. Then copy `apps/web/.env.local` from the main checkout (§ "Lo mismo aplica a `apps/web`") and check the page renders (`preview_start` on the web config). The card only shows with a pending request, so seed one inside a rolled-back trial is not possible for a browser check: verify the build and the layout with `finish_requested_at` forced in React DevTools, or skip and say so.

- [ ] **Step 3: Commit**

```bash
git add "apps/web/src/app/track/[id]/page.tsx"
git commit -m "feat(web): passenger confirms a ride the driver finished"
```

---

### Task 10: Admin ride detail

**Files:**
- Modify: `apps/admin/src/app/rides/[id]/page.tsx` (after the payment method row, ~line 270)

- [ ] **Step 1: Add the row**

```tsx
              {ride.finished_via && (
                <>
                  <dt className="text-sm text-ink-muted">{t('rides.label_finished_via')}</dt>
                  <dd className="text-sm font-medium">{t(`rides.finished_via_${ride.finished_via}`)}</dd>
                </>
              )}
```

Match the surrounding markup (the `dt`/`dd` pair of `label_payment_method`). If the page types the ride with its own interface, add `finished_via?: string | null` there.

- [ ] **Step 2: Typecheck and commit**

Run: `pnpm check-types`

```bash
git add "apps/admin/src/app/rides/[id]/page.tsx"
git commit -m "feat(admin): show how a ride finished"
```

---

### Task 11: Copy in three languages

**Files:**
- Modify: `packages/i18n/src/locales/{es,en,pt}/driver.json` (inside `"trip"`)
- Modify: `packages/i18n/src/locales/{es,en,pt}/rider.json` (inside `"ride"`)
- Modify: `packages/i18n/src/locales/{es,en,pt}/web.json` (inside `"track"`)
- Modify: `packages/i18n/src/locales/{es,en,pt}/admin.json` (inside `"rides"`)

- [ ] **Step 1: Add the keys**

es (the `defaultValue`s above), en and pt:

| Key | es | en | pt |
|---|---|---|---|
| `trip.finish_banner_title` | Parece que ya llegaste al destino | Looks like you reached the destination | Parece que você chegou ao destino |
| `trip.finish_banner_body` | Si ya hiciste el viaje, termínalo y cobra. | If you made the trip, finish it and get paid. | Se você já fez a viagem, finalize e receba. |
| `trip.finish_button` | Ya terminé el viaje | I finished the trip | Já terminei a viagem |
| `trip.finish_confirm_title` | ¿Terminaste el viaje? | Did you finish the trip? | Você terminou a viagem? |
| `trip.finish_confirm_amount` | Precio acordado | Agreed price | Preço combinado |
| `trip.finish_confirm_note` | Se cobra el precio acordado, sin espera. El pasajero recibe su recibo. | The agreed price is charged, with no waiting fee. The rider gets a receipt. | É cobrado o preço combinado, sem espera. O passageiro recebe o recibo. |
| `trip.finish_confirm_yes` | Sí, terminar y cobrar | Yes, finish and charge | Sim, finalizar e cobrar |
| `trip.finish_confirm_no` | Todavía no | Not yet | Ainda não |
| `trip.finish_cancel_anyway` | No, cancelar igual | No, cancel anyway | Não, cancelar mesmo assim |
| `trip.finish_waiting_title` | Esperando que el pasajero confirme | Waiting for the rider to confirm | Esperando o passageiro confirmar |
| `trip.finish_waiting_body` | Le llegó un aviso en su app. Cuando confirme, el viaje se cobra solo. | They got a notice in their app. When they confirm, the trip is charged. | Ele recebeu um aviso no app. Quando confirmar, a viagem é cobrada. |
| `trip.finish_collect_cash` | Cobrar {{amount}} en efectivo | Collect {{amount}} in cash | Cobrar {{amount}} em dinheiro |
| `trip.finish_back` | Volver al viaje | Back to the trip | Voltar para a viagem |
| `trip.finish_rejected_title` | El pasajero dice que el viaje no terminó | The rider says the trip isn't over | O passageiro diz que a viagem não terminou |
| `trip.finish_no_proof_title` | No pudimos confirmar el recorrido | We couldn't confirm the route | Não conseguimos confirmar o percurso |
| `trip.finish_no_proof_body` | El GPS no te muestra pasando por la recogida y el destino. Escríbele a soporte: ellos lo revisan y lo terminan desde el panel. | The GPS doesn't show you at the pickup and the destination. Write to support: they check it and finish it from the panel. | O GPS não mostra você na coleta e no destino. Escreva para o suporte: eles verificam e finalizam pelo painel. |
| `trip.finish_error_title` | No se pudo terminar el viaje | The trip couldn't be finished | Não foi possível finalizar a viagem |
| `trip.finish_support_body` | Escríbele a soporte: ellos lo revisan y lo terminan desde el panel. | Write to support: they check it and finish it from the panel. | Escreva para o suporte: eles verificam e finalizam pelo painel. |
| `trip.finish_dont_cancel` | No canceles: un viaje cancelado ya no se puede cobrar. | Don't cancel: a cancelled trip can't be charged. | Não cancele: uma viagem cancelada não pode ser cobrada. |
| `trip.finish_write_support` | Escribir a soporte | Write to support | Escrever para o suporte |
| `trip.finish_support_msg` | Hice el viaje {{code}} pero la app no me deja terminarlo. | I made trip {{code}} but the app won't let me finish it. | Fiz a viagem {{code}} mas o app não me deixa finalizar. |
| `trip.finish_offline` | Sin conexión, prueba de nuevo | No connection, try again | Sem conexão, tente de novo |
| `ride.finish_title` / `track.finish_title` | ¿Llegaste a tu destino? | Did you reach your destination? | Você chegou ao destino? |
| `ride.finish_body` / `track.finish_body` | {{driverName}} dice que el viaje terminó. Si confirmas, se cobran {{amount}}. | {{driverName}} says the trip is over. If you confirm, {{amount}} is charged. | {{driverName}} diz que a viagem terminou. Se você confirmar, são cobrados {{amount}}. |
| `ride.finish_yes` / `track.finish_yes` | Sí, llegué | Yes, I'm here | Sim, cheguei |
| `ride.finish_no` / `track.finish_no` | No, todavía no | No, not yet | Não, ainda não |
| `ride.finish_thanks_yes` | Listo, tu viaje se cierra en unos segundos | Done, your trip closes in a few seconds | Pronto, sua viagem fecha em alguns segundos |
| `ride.finish_thanks_no` | Le avisamos a tu chofer | We told your driver | Avisamos seu motorista |
| `ride.finish_error` | No se pudo enviar tu respuesta. Prueba de nuevo. | Your answer couldn't be sent. Try again. | Não foi possível enviar sua resposta. Tente de novo. |
| `rides.label_finished_via` | Cómo terminó | How it ended | Como terminou |
| `rides.finished_via_driver_trail` | Terminado por el chofer con el GPS | Finished by the driver from the GPS | Finalizada pelo motorista com o GPS |
| `rides.finished_via_driver_trail_rider_confirmed` | Terminado por el chofer, con confirmación del pasajero | Finished by the driver, confirmed by the rider | Finalizada pelo motorista, com confirmação do passageiro |
| `rides.finished_via_driver_trail_cash_fallback` | Cobrado en efectivo: el pasajero no respondió | Collected in cash: the rider didn't answer | Cobrada em dinheiro: o passageiro não respondeu |

- [ ] **Step 2: Run the copy tests**

Run: `pnpm exec vitest run packages/utils/src/__tests__/copyTuteo.test.ts packages/utils/src/__tests__/copyAccents.test.ts`
Expected: PASS.

- [ ] **Step 3: Commit**

```bash
git add packages/i18n/src/locales
git commit -m "feat(i18n): copy for the finish-ride button"
```

---

### Task 12: Verify, document, ship

**Files:**
- Modify: `CLAUDE.md` (new section after "El rastro de un viaje es el de su chofer actual (00692 …)")
- Modify: `docs/superpowers/specs/2026-11-20-driver-finish-ride-design.md`

- [ ] **Step 1: Full checks**

```bash
pnpm check-types > /tmp/types.log 2>&1; echo "exit=$?"
pnpm exec turbo run test --force --filter @tricigo/utils --filter @tricigo/api > /tmp/tests.log 2>&1; echo "exit=$?"
```

Expected: both `exit=0` (read the log files; never trust an exit code through a pipe).

- [ ] **Step 2: End-to-end on the emulator**

Follow `CLAUDE.md` § "Rondas de prueba en el emulador". With the driver app on Metro (`--no-dev`, `EXPO_NO_METRO_LAZY=1`), sign in as a QA driver is not possible (QA accounts are SQL-only), so drive the ride by SQL as in the 00692 trial and check the driver screens with the store demo driver only if Eduardo signs in. At minimum: build a cash ride for QA Pasajero with QA Moto, insert trail points near the pickup and the destination, call `driver_finish_ride` as QA Moto, and check the passenger app (María, signed in on the emulator) shows the completed ride and receipt. For a TriciCoin ride, check María sees the card, confirm it, and check the ride completes on the next driver call. Cancel any test ride left open with `admin_cancel_ride`.

- [ ] **Step 3: Document**

Add to `CLAUDE.md` a section "### "Ya terminé el viaje" (00694, 2026-11-20)" covering: when the button shows; the server rules (trail proof, cash now, passenger OK otherwise, cash fallback after 60 s, company and cargo and split rides go to support); that the walk silences step pushes and SMS with `app.ride_finish_walk`; the patched bodies' md5s (`enforce_ride_update_columns` `2291e64e…/4667`, `notify_ride_status_change` `ad07cfa2…/3854`, `notify_ride_status_sms` `0e6bcd37…/2241`) and that a migration redefining them must keep the 00694 lines; the diagnosis query:

```sql
SELECT outcome, count(*) FROM rpc_attempt_log
WHERE rpc_name IN ('driver_finish_ride', 'rider_respond_ride_finish') AND created_at > now() - interval '7 days'
GROUP BY 1 ORDER BY 2 DESC;
```

In the spec, set "Status: approved, built in 00694", change `company_needs_rider` to `needs_rider` (company rides and card payment methods), and note that a driver-marked arrival keeps its wait while a function-filled arrival does not.

- [ ] **Step 4: Commit, then ask for push and PR**

```bash
git add CLAUDE.md docs/superpowers/specs/2026-11-20-driver-finish-ride-design.md
git commit -m "docs: Ya terminé el viaje (00694)"
```

Ask Eduardo for the OK to push and open the PR (PR body follows `.github/pull_request_template.md`; check it locally with `scripts/lib/pr-gate.mjs` as done for #1230). Tick "JavaScript only: can ship by OTA". After the merge, ask for the OTA of both apps (`eas-update.yml`, runtime 1.8.0); the web and admin deploy with the merge.
