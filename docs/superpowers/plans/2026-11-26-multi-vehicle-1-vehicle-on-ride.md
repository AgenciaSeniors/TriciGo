# Multi-vehicle drivers, delivery 1: the ride records its vehicle — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** every ride offer and every ride record the vehicle that serves it, and the passenger, the shared tracking link, the delivery link and the admin read that vehicle instead of "an active vehicle of the driver".

**Architecture:** two nullable columns (`rides.vehicle_id`, `ride_offers.vehicle_id`) filled by two SECURITY DEFINER triggers that use one helper (`_driver_vehicle_for_service`), so every path that sets a driver (accept, support assignment, reclaim, release) and every path that re-arms an offer (dispatch's `ON CONFLICT DO UPDATE`, support's re-offer) is covered without touching `accept_ride_v2`, `dispatch_ride` or `find_best_drivers`. A new assignment never takes a vehicle that is no longer active, and a ride that keeps its driver keeps the vehicle it recorded. Four reader functions are patched in place (md5-guarded) and the `v_select` policy is altered so a passenger can only read the vehicles recorded on their own rides. The installed passenger apps read `vehicles` by `driver_id` + `is_active` + `limit 1`: with the new policy that is the driver's active vehicle when the passenger rode it. The model chosen on 2026-12-03 keeps one active (chosen) vehicle per driver, changed only offline and without a ride, so during a ride it is the ride's vehicle (§ "Before a driver can have two vehicles"). Three code changes: `rideService.getRideWithDriver`, the passenger receipt (`getReceiptData`) and the SOS message (`broadcast-emergency`, through a shared helper).

**Tech Stack:** Postgres 17 (Supabase), plpgsql, the migration rehearsal harness (`supabase/tests/`), TypeScript, vitest.

**Spec:** `docs/superpowers/specs/2026-11-26-multi-vehicle-drivers-design.md` (delivery 1). Deliveries 2 and 3 get their own plans once this one is applied, because they start from the bodies this one changes.

**Number:** written as 00707 and renumbered to 00713 on 2026-12-03, after master took 00707 on 2026-11-28 (`00707_campaign_segments_never_rode_missed_lapsed`). Commits before that date name it 00707.

**Review before code:** this plan touches dispatch (`ride_offers`) and access (`v_select`). CLAUDE.md asks for `cross-plan-tricigo` on it before implementing. The `cross-review` runner and Codex were installed on this PC (Luis Manuel's) on 2026-11-27; the review result goes in the "Plan review" section at the end.

**Measured in prod on 2026-11-26** (the numbers the migration and the tests rely on):
- 340 approved drivers, each with exactly one active vehicle; 126 rides with a driver out of 453.
- Live bodies (md5 of `prosrc` / length): `get_shared_ride_by_token(text)` `1d7c2393b23815fdcc7f32060444cde9`/1037, `get_public_delivery_by_token(text)` `fcc1b33723bb0b9bbd2368db29021873`/1042, `admin_list_deliveries(text,text,text,timestamptz,timestamptz,integer,integer)` `c065b9a2ca22fbecf51eec77fb18aa37`/2383, `admin_active_ride_context(uuid)` `200497cb339a889966af5794ddda2fad`/5609, `_vehicle_types_for_service(text)` `5299ab645064c495257109e7e53c6e4e`/554.
- The text to replace appears exactly once in the first three (`ON v.driver_id = r.driver_id AND v.is_active = true` in the first, `... = TRUE` in the other two) and exactly twice in `admin_active_ride_context` (`v.driver_id = dp.id AND v.is_active ORDER BY v.created_at DESC LIMIT 1`). `admin_active_ride_context` declares `v_ride public.rides%ROWTYPE` and fills it with `SELECT *`.
- BEFORE UPDATE triggers of `rides`, by name: `rides_client_write_guard` first (00634 requires it), `rides_enforce_active_city`, `rides_finish_state_reset`, `rides_sync_coords_trg`, `rides_validate_promo_discount`, `trg_*`. `enforce_ride_update_columns` is a deny list and does not mention `vehicle_id`. `rides_client_write_guard` is an allow list without `vehicle_id`, so a client cannot write it.

**Re-measured on 2026-11-27, before the plan review:** the five md5 values above are unchanged; the number then planned, 00707, was still free (master ended at 00704, open PRs held 00705, 00706, 00662, 00569); 471 approved drivers, none with two or more active vehicles; 127 rides with a driver out of 458, none whose driver lacks an active vehicle. Functions whose body updates `rides` and assigns `driver_id` (regex over `prosrc`): `_reclaim_released_ride`, `accept_ride_v2`, `admin_assign_ride_to_driver`, `admin_release_active_ride`, `anonymize_old_rides`, `complete_ride_and_pay`, `release_rides_from_dead_drivers`, `update_ride_status_v2`, all SECURITY DEFINER. Functions that insert into `ride_offers`: `dispatch_ride`, `admin_offer_ride_to_driver`.

## Verification commands for the reviewer

There is no Postgres on this PC, so the migration cannot be rehearsed before it is written. The live definitions it depends on were exported from prod (read-only) on 2026-11-27 to a folder outside the repository; its path is in the review note (`$LIVE` below). Each file starts with its `md5(prosrc)/length`.

```bash
# The text each reader patch replaces appears the expected number of times in the live body (1, 1, 1, 2).
grep -ciE 'ON v.driver_id = r.driver_id AND v.is_active = true' "$LIVE/get_shared_ride_by_token.sql" "$LIVE/get_public_delivery_by_token.sql" "$LIVE/admin_list_deliveries.sql"
grep -o 'v.driver_id = dp.id AND v.is_active ORDER BY v.created_at DESC LIMIT 1' "$LIVE/admin_active_ride_context.sql" | wc -l
grep -n 'v_ride' "$LIVE/admin_active_ride_context.sql" | head
# BEFORE UPDATE triggers of rides in name order; rides_set_vehicle would sort after rides_client_write_guard.
grep -E 'BEFORE (INSERT OR )?UPDATE.* ON public.rides ' "$LIVE/vehicles-policies-and-triggers.txt" | sed -E 's/CREATE (CONSTRAINT )?TRIGGER ([^ ]+).*/\2/' | sort
# What a client may write in rides (allow list) and what the deny list blocks.
grep -n "c_client_columns\|ARRAY\[" "$LIVE/tg_rides_client_write_guard.sql"
grep -n "driver_id\|vehicle" "$LIVE/enforce_ride_update_columns.sql"
# Who writes rides.driver_id and who inserts ride_offers, and the current v_select.
cat "$LIVE/writers-and-counts.txt"
grep '"v_select"' "$LIVE/vehicles-policies-and-triggers.txt"
# The passenger's current vehicle read (driver_id + is_active + limit 1), the one Task 4 changes.
sed -n '1135,1165p' packages/api/src/services/ride.service.ts
# The receipt plate (Task 4 Step 6) and the SOS plate (Task 4 Step 8), both read by driver today.
sed -n '2821,2836p' packages/api/src/services/ride.service.ts
sed -n '146,156p' supabase/functions/broadcast-emergency/index.ts
# How offers are re-armed (the trigger has to cover both): dispatch's ON CONFLICT DO UPDATE and
# support's two UPDATEs. trg_notify_driver_reoffer (AFTER UPDATE OF status) already fires on both.
grep -n -A7 'ON CONFLICT (ride_id, driver_profile_id) DO UPDATE' supabase/migrations/00524_driver_network_expansion.sql
sed -n '964,976p' supabase/migrations/00628_support_assisted_matching.sql
grep 'trg_notify_driver_reoffer' "$LIVE/vehicles-policies-and-triggers.txt"
# How a vehicle gets replaced before (re-)approval: a new registration deactivates the older one (00650).
sed -n '270,282p' supabase/migrations/00650_driver_vehicle_review.sql
# The rehearsal template the plan copies, and the suites that pass today.
ls supabase/tests/_template/
pnpm --filter @tricigo/api exec vitest run src/services/__tests__/ride.test.ts   # 151 passed on 2026-11-27
pnpm -s check:migration-grants                                                   # passes on 2026-11-27
```

## Files

- Create: `supabase/migrations/00713_vehicle_on_ride.sql` — the migration.
- Create: `supabase/tests/00713/run.sh` — copy of `supabase/tests/_template/run.sh`.
- Create: `supabase/tests/00713/scaffold.sql` — the live objects the migration touches, with test data.
- Create: `supabase/tests/00713/tests.sql` — the checks.
- Create: `supabase/tests/00713/negative.sh` — negative tests of the migration's self-checks.
- Modify: `packages/types/src/ride.ts` (`interface Ride`, after `driver_id`).
- Modify: `packages/api/src/services/ride.service.ts` (`getRideWithDriver`, the "Fetch vehicle" block, around line 1145, and `getReceiptData`, the passenger plate, around line 2834).
- Modify: `packages/api/src/services/__tests__/ride.test.ts` (new `describe` at the end).
- Create: `supabase/functions/_shared/ride-vehicle.ts` — the plate of the vehicle that serves a ride, for Edge Functions.
- Create: `supabase/functions/_shared/ride-vehicle.test.ts` (already inside the vitest include `../../supabase/functions/_shared/**/*.test.ts`).
- Modify: `supabase/functions/broadcast-emergency/index.ts` (the plate in the SOS message).
- Modify: `docs/superpowers/specs/2026-11-26-multi-vehicle-drivers-design.md` (the passenger section and the deliveries, after the plan review).
- Modify: `CLAUDE.md` (a short section after the migration is applied).

## Before a driver can have two vehicles

Not part of this delivery's code, but this delivery is what makes it possible, and the plan review (round 1, R1) showed the policy alone does not cover it:

- **Installed passenger builds.** A build without Task 4 reads `vehicles` by `driver_id` + `is_active` + `limit 1`. With the new `v_select` it sees only vehicles recorded on the passenger's own rides. Under the first design (2026-11-26) a driver could have several active vehicles at once, and that query could show another plate; the plan then asked delivery 3 to wait until those builds were gone. **On 2026-12-03 the model changed** (Eduardo in TG-6, confirmed by Luis): the driver chooses one vehicle, a unique index keeps one active vehicle per driver, and he can change it only offline and without a ride. During a ride the active vehicle is the ride's vehicle, so those builds show the right plate. On a past ride they show the vehicle chosen now if the passenger also rode in it, or none: accepted in the spec. Task 4 is JS only (`packages/api`), so it reaches the installed binaries by OTA and the web by deploy.
- **Readers that pick "a vehicle of the driver" for something other than a ride** (`find_best_drivers`, `find_nearby_vehicles`, `admin_get_online_drivers`, `admin_ride_assist_candidates`, `driver_heartbeat`, `notify_offline_drivers_for_searching_rides`, the admin fleet map in `admin.service.ts`, `generate-driver-contract`) are dispatch, eligibility and fleet views. With one chosen vehicle they keep reading the active vehicle; delivery 2 adds the per-vehicle review. Listed from prod on 2026-11-27 (`prosrc` that reads `vehicles`).

---

### Task 0: Preflight

**Files:** none.

- [ ] **Step 1: Work in the worktree of the branch**

```bash
cd "C:/SENORES/TriciGo-actual/.claude/worktrees/multi-vehicle-drivers"
git branch --show-current
```
Expected: `feat/multi-vehicle-drivers`.

- [ ] **Step 2: Confirm 00713 is still free**

```bash
git fetch origin master -q
git ls-tree origin/master supabase/migrations/ | awk -F'\t' '{print $2}' | sort -r | head -5
for pr in $(gh pr list --state open --json number --jq '.[].number'); do gh pr view $pr --json files --jq '.files[].path' | grep supabase/migrations && echo "  ^ #$pr"; done
```
On 2026-12-03 master ended at `00712` and open PRs held `00706`, `00709`, `00711`, `00662`, `00569`. If anything holds `00713`, use the next free number everywhere in this plan (file names, the `00713:` prefixes in messages, `supabase/tests/<number>/`).

- [ ] **Step 3: Install dependencies (once per worktree)**

```bash
pnpm install --frozen-lockfile
git status --short pnpm-lock.yaml
```
Expected: no change to `pnpm-lock.yaml` (if there is one: `git checkout HEAD -- pnpm-lock.yaml`).

- [ ] **Step 4: Decide where the rehearsal runs**

This PC has no Postgres (checked 2026-11-26). Either push the branch and read the "Migration rehearsal" check of the PR (it runs `run.sh none`, which must fail, and `run.sh <migration>`, which must pass), or get the portable EnterpriseDB binaries as CLAUDE.md describes (§ "En Windows, sin sandbox"), which is a ~330 MB download: ask the owner first. With local binaries, every `run.sh` call below takes `PGBIN=<folder>/pgsql/bin PGPORT=<free port>`.

---

### Task 1: Rehearsal scaffold and failing checks

**Files:**
- Create: `supabase/tests/00713/run.sh`
- Create: `supabase/tests/00713/scaffold.sql`
- Create: `supabase/tests/00713/tests.sql`

- [ ] **Step 1: Copy the template runner**

```bash
mkdir -p supabase/tests/00713
cp supabase/tests/_template/run.sh supabase/tests/00713/run.sh
chmod +x supabase/tests/00713/run.sh
```

- [ ] **Step 2: Capture the five live function definitions**

Run through the Supabase MCP (`execute_sql`, read-only) the query in `scripts/sql/live-definitions.sql`, with its first CTE replaced by:

```sql
WITH names(name) AS (VALUES ('public._vehicle_types_for_service'), ('public.get_shared_ride_by_token'),
  ('public.get_public_delivery_by_token'), ('public.admin_list_deliveries'), ('public.admin_active_ride_context')),
```

Keep the `definition` column of the five `function` rows. Check that their `md5` column matches the md5/length list at the top of this plan; if one differs, prod changed since 2026-11-26: stop and update the migration's guard values (Task 2) after reading what changed.

- [ ] **Step 3: Write `supabase/tests/00713/scaffold.sql`**

The five definitions from Step 2 go where the file says, in the order shown. Each one ends in `$function$` with no semicolon: add `;` after each (CLAUDE.md, "el texto de `pg_get_functiondef` termina en `$function$` sin punto y coma"). Creating a plpgsql function compiles its declarations: if `admin_list_deliveries` or `admin_active_ride_context` fails because a `%TYPE` or `%ROWTYPE` names a table or column the scaffold lacks, add that column (or a minimal table) above, never edit the pasted body.

```sql
-- Scaffold of the rehearsal of migration 00713: the objects the migration touches, copied from
-- production on 2026-11-26 (tables reduced to the columns the migration, the five functions and
-- tests.sql read), plus test data.
SET client_min_messages = warning;

DO $roles$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'postgres') THEN CREATE ROLE postgres NOLOGIN; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN CREATE ROLE anon NOLOGIN; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN CREATE ROLE authenticated NOLOGIN; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN CREATE ROLE service_role NOLOGIN; END IF;
END
$roles$;
GRANT CREATE, USAGE ON SCHEMA public TO postgres;
GRANT USAGE ON SCHEMA public TO anon, authenticated, service_role;

CREATE SCHEMA IF NOT EXISTS auth AUTHORIZATION postgres;
CREATE OR REPLACE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS
$$ SELECT nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
GRANT USAGE ON SCHEMA auth TO anon, authenticated, service_role;

SET ROLE postgres;

CREATE TYPE public.vehicle_type AS ENUM ('triciclo', 'moto', 'auto', 'confort');
CREATE TYPE public.ride_status AS ENUM ('searching', 'accepted', 'driver_en_route', 'arrived_at_pickup',
  'in_progress', 'arrived_at_destination', 'completed', 'canceled', 'disputed');

CREATE TABLE public.users (id uuid PRIMARY KEY, full_name text, avatar_url text);
CREATE TABLE public.driver_profiles (
  id uuid PRIMARY KEY, user_id uuid NOT NULL REFERENCES public.users(id), rating_avg numeric);
CREATE TABLE public.vehicles (
  id uuid PRIMARY KEY,
  driver_id uuid NOT NULL REFERENCES public.driver_profiles(id) ON DELETE CASCADE,
  type public.vehicle_type NOT NULL, make text NOT NULL, model text NOT NULL, year integer NOT NULL,
  color text NOT NULL, plate_number text NOT NULL, photo_url text,
  is_active boolean NOT NULL DEFAULT true, created_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE public.rides (
  id uuid PRIMARY KEY,
  customer_id uuid NOT NULL REFERENCES public.users(id),
  driver_id uuid REFERENCES public.driver_profiles(id),
  service_type text NOT NULL,
  status public.ride_status NOT NULL DEFAULT 'searching',
  ride_mode text NOT NULL DEFAULT 'passenger',
  pickup_lat double precision, pickup_lng double precision, pickup_address text,
  dropoff_lat double precision, dropoff_lng double precision, dropoff_address text,
  estimated_duration_s integer, accepted_at timestamptz, pickup_at timestamptz,
  arrived_at_destination_at timestamptz, completed_at timestamptz, canceled_at timestamptz,
  share_token text, share_token_expires_at timestamptz);
CREATE TABLE public.ride_offers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  ride_id uuid NOT NULL REFERENCES public.rides(id) ON DELETE CASCADE,
  driver_profile_id uuid NOT NULL REFERENCES public.driver_profiles(id) ON DELETE CASCADE,
  status text NOT NULL DEFAULT 'pending', offered_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (ride_id, driver_profile_id));
CREATE TABLE public.delivery_details (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), ride_id uuid REFERENCES public.rides(id),
  recipient_name text, package_description text, package_category text,
  pickup_photo_url text, delivery_photo_url text);

GRANT SELECT ON public.vehicles, public.driver_profiles, public.rides TO authenticated;

-- is_admin() is plpgsql in prod (00592); a stub that says "not an admin" is enough here.
CREATE FUNCTION public.is_admin() RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT false $$;
GRANT EXECUTE ON FUNCTION public.is_admin() TO anon, authenticated;

-- v_select as it is in prod on 2026-11-26.
ALTER TABLE public.vehicles ENABLE ROW LEVEL SECURITY;
CREATE POLICY v_select ON public.vehicles FOR SELECT USING (
  (driver_id IN (SELECT driver_profiles.id FROM public.driver_profiles
                 WHERE driver_profiles.user_id = (SELECT auth.uid())))
  OR (driver_id IN (SELECT r.driver_id FROM public.rides r WHERE r.customer_id = (SELECT auth.uid())))
  OR public.is_admin());

-- 00634's client write guard: only its name and its place matter here.
CREATE FUNCTION public.tg_rides_client_write_guard() RETURNS trigger LANGUAGE plpgsql AS
$$ BEGIN RETURN NEW; END $$;
CREATE TRIGGER rides_client_write_guard BEFORE UPDATE ON public.rides
  FOR EACH ROW EXECUTE FUNCTION public.tg_rides_client_write_guard();

-- Live definitions from Task 1 Step 2, in this order, each followed by ";":
--   1. public._vehicle_types_for_service(text)
--   2. public.get_shared_ride_by_token(text)
--   3. public.get_public_delivery_by_token(text)
--   4. public.admin_list_deliveries(...)
--   5. public.admin_active_ride_context(uuid)

REVOKE ALL ON FUNCTION public._vehicle_types_for_service(text) FROM PUBLIC, anon, authenticated;

-- The pasted bodies must be the prod ones byte for byte: the migration refuses any other.
DO $md5$
DECLARE v_bad text;
BEGIN
  IF (SELECT count(*) FROM pg_proc WHERE pronamespace = 'public'::regnamespace
      AND proname IN ('_vehicle_types_for_service', 'get_shared_ride_by_token', 'get_public_delivery_by_token',
                      'admin_list_deliveries', 'admin_active_ride_context')) <> 5 THEN
    RAISE EXCEPTION 'scaffold: the five live functions are not all there';
  END IF;
  SELECT string_agg(p.oid::regprocedure::text || ' ' || md5(p.prosrc), ', ') INTO v_bad
  FROM pg_proc p
  WHERE p.pronamespace = 'public'::regnamespace
    AND (p.proname, md5(p.prosrc)) NOT IN (
      ('_vehicle_types_for_service', '5299ab645064c495257109e7e53c6e4e'),
      ('get_shared_ride_by_token', '1d7c2393b23815fdcc7f32060444cde9'),
      ('get_public_delivery_by_token', 'fcc1b33723bb0b9bbd2368db29021873'),
      ('admin_list_deliveries', 'c065b9a2ca22fbecf51eec77fb18aa37'),
      ('admin_active_ride_context', '200497cb339a889966af5794ddda2fad'))
    AND p.proname IN ('_vehicle_types_for_service', 'get_shared_ride_by_token',
      'get_public_delivery_by_token', 'admin_list_deliveries', 'admin_active_ride_context');
  IF v_bad IS NOT NULL THEN
    RAISE EXCEPTION 'scaffold: pasted bodies differ from prod: %', v_bad;
  END IF;
END
$md5$;

-- Test data. Driver b…01 has three active vehicles (no guard here stops it), inserted oldest
-- first: moto, auto, confort. Driver b…02 has one triciclo. Driver b…03 has two motos, only the
-- first one active: the tests swap them to replace a vehicle between an offer and its re-arm.
INSERT INTO public.users (id, full_name) VALUES
  ('a0000000-0000-4000-8000-000000000001', 'Pasajera Uno'),
  ('a0000000-0000-4000-8000-000000000002', 'Chofer Uno'),
  ('a0000000-0000-4000-8000-000000000003', 'Chofer Dos'),
  ('a0000000-0000-4000-8000-000000000004', 'Pasajero Dos'),
  ('a0000000-0000-4000-8000-000000000005', 'Chofer Tres');
INSERT INTO public.driver_profiles (id, user_id, rating_avg) VALUES
  ('b0000000-0000-4000-8000-000000000001', 'a0000000-0000-4000-8000-000000000002', 4.8),
  ('b0000000-0000-4000-8000-000000000002', 'a0000000-0000-4000-8000-000000000003', 4.5),
  ('b0000000-0000-4000-8000-000000000003', 'a0000000-0000-4000-8000-000000000005', 4.6);
INSERT INTO public.vehicles (id, driver_id, type, make, model, year, color, plate_number, is_active, created_at) VALUES
  ('c0000000-0000-4000-8000-000000000001', 'b0000000-0000-4000-8000-000000000001', 'moto', 'Honda', 'CG', 2018, 'Rojo', 'M111111', true, '2026-01-01'),
  ('c0000000-0000-4000-8000-000000000002', 'b0000000-0000-4000-8000-000000000001', 'auto', 'Lada', '2107', 1990, 'Blanco', 'A222222', true, '2026-02-01'),
  ('c0000000-0000-4000-8000-000000000003', 'b0000000-0000-4000-8000-000000000001', 'confort', 'Kia', 'Rio', 2015, 'Gris', 'C333333', true, '2026-03-01'),
  ('c0000000-0000-4000-8000-000000000004', 'b0000000-0000-4000-8000-000000000002', 'triciclo', 'Local', 'Electrico', 2022, 'Azul', 'T444444', true, '2026-01-15'),
  ('c0000000-0000-4000-8000-000000000005', 'b0000000-0000-4000-8000-000000000003', 'moto', 'Suzuki', 'GN', 2016, 'Negro', 'M555555', true, '2026-01-01'),
  ('c0000000-0000-4000-8000-000000000006', 'b0000000-0000-4000-8000-000000000003', 'moto', 'Yamaha', 'YBR', 2020, 'Azul', 'M666666', false, '2026-04-01');
-- d…01: a finished Confort ride of passenger a…01 with driver b…01 (backfill: the Confort).
-- d…02: an Auto ride of a…01 still searching.
-- d…03: a delivery (cargo) of passenger a…04 with driver b…01 on an Auto service (backfill: the Auto).
-- d…06, d…07, d…09: moto rides of a…01 still searching (re-arm and stale-offer tests, driver b…03).
-- d…08: a moto ride of a…01 still searching, with a pending offer to b…02 made before the
--       migration (its vehicle_id starts NULL).
-- d…10: a finished moto ride of passenger a…04 with driver b…01 (backfill: the moto). With d…03,
--       a…04 rode two vehicles of the same driver.
INSERT INTO public.rides (id, customer_id, driver_id, service_type, status, ride_mode, share_token) VALUES
  ('d0000000-0000-4000-8000-000000000001', 'a0000000-0000-4000-8000-000000000001', 'b0000000-0000-4000-8000-000000000001', 'auto_confort', 'completed', 'passenger', 'tok-old'),
  ('d0000000-0000-4000-8000-000000000002', 'a0000000-0000-4000-8000-000000000001', NULL, 'auto_standard', 'searching', 'passenger', NULL),
  ('d0000000-0000-4000-8000-000000000003', 'a0000000-0000-4000-8000-000000000004', 'b0000000-0000-4000-8000-000000000001', 'auto_standard', 'in_progress', 'cargo', 'tok-cargo'),
  ('d0000000-0000-4000-8000-000000000006', 'a0000000-0000-4000-8000-000000000001', NULL, 'moto_standard', 'searching', 'passenger', NULL),
  ('d0000000-0000-4000-8000-000000000007', 'a0000000-0000-4000-8000-000000000001', NULL, 'moto_standard', 'searching', 'passenger', NULL),
  ('d0000000-0000-4000-8000-000000000008', 'a0000000-0000-4000-8000-000000000001', NULL, 'moto_standard', 'searching', 'passenger', NULL),
  ('d0000000-0000-4000-8000-000000000009', 'a0000000-0000-4000-8000-000000000001', NULL, 'moto_standard', 'searching', 'passenger', NULL),
  ('d0000000-0000-4000-8000-000000000010', 'a0000000-0000-4000-8000-000000000004', 'b0000000-0000-4000-8000-000000000001', 'moto_standard', 'completed', 'passenger', NULL);
INSERT INTO public.ride_offers (ride_id, driver_profile_id, status) VALUES
  ('d0000000-0000-4000-8000-000000000008', 'b0000000-0000-4000-8000-000000000002', 'pending');
INSERT INTO public.delivery_details (ride_id, recipient_name) VALUES
  ('d0000000-0000-4000-8000-000000000003', 'Destinataria');

RESET ROLE;
```

- [ ] **Step 4: Write `supabase/tests/00713/tests.sql`**

```sql
-- Checks of the rehearsal of 00713. Each check that does not hold inserts a row into
-- rehearsal._t_fail. Without the migration T1, T2, T3, T5 and T6 fail.
CREATE FUNCTION rehearsal.has_cols() RETURNS boolean LANGUAGE sql AS $$
  SELECT count(*) = 2 FROM information_schema.columns
  WHERE table_schema = 'public' AND column_name = 'vehicle_id' AND table_name IN ('rides', 'ride_offers') $$;
CREATE FUNCTION rehearsal.fail(p_name text, p_detail text DEFAULT NULL) RETURNS void LANGUAGE sql AS $$
  INSERT INTO rehearsal._t_fail VALUES (p_name, p_detail) $$;
GRANT EXECUTE ON FUNCTION rehearsal.fail(text, text) TO PUBLIC;

-- T1 the columns, both ON DELETE SET NULL.
DO $t$
BEGIN
  IF NOT rehearsal.has_cols() THEN
    PERFORM rehearsal.fail('T1 rides.vehicle_id and ride_offers.vehicle_id exist');
  ELSIF (SELECT count(*) FROM pg_constraint
         WHERE contype = 'f' AND confrelid = 'public.vehicles'::regclass AND confdeltype = 'n'
           AND conrelid IN ('public.rides'::regclass, 'public.ride_offers'::regclass)) <> 2 THEN
    PERFORM rehearsal.fail('T1b both reference vehicles ON DELETE SET NULL');
  END IF;
END
$t$;

-- T2 the backfill gives each old ride its driver's vehicle for its service.
DO $t$
DECLARE v uuid;
BEGIN
  IF NOT rehearsal.has_cols() THEN PERFORM rehearsal.fail('T2 backfill (no column)'); RETURN; END IF;
  SELECT vehicle_id INTO v FROM public.rides WHERE id = 'd0000000-0000-4000-8000-000000000001';
  IF v IS DISTINCT FROM 'c0000000-0000-4000-8000-000000000003' THEN
    PERFORM rehearsal.fail('T2 the old Confort ride gets the Confort', v::text);
  END IF;
  SELECT vehicle_id INTO v FROM public.rides WHERE id = 'd0000000-0000-4000-8000-000000000003';
  IF v IS DISTINCT FROM 'c0000000-0000-4000-8000-000000000002' THEN
    PERFORM rehearsal.fail('T2b the Auto delivery gets the Auto, not the newer Confort', v::text);
  END IF;
  SELECT vehicle_id INTO v FROM public.rides WHERE id = 'd0000000-0000-4000-8000-000000000010';
  IF v IS DISTINCT FROM 'c0000000-0000-4000-8000-000000000001' THEN
    PERFORM rehearsal.fail('T2c the old moto ride gets the moto', v::text);
  END IF;
END
$t$;

-- T3 a passenger reads only the vehicles recorded on their own rides. a…04 rode the Auto (d…03)
-- and the moto (d…10) of driver b…01, never his Confort.
DO $t$
DECLARE v_all text; v_one text;
BEGIN
  PERFORM set_config('role', 'authenticated', true);
  PERFORM set_config('request.jwt.claim.sub', 'a0000000-0000-4000-8000-000000000004', true);
  SELECT string_agg(plate_number, ',' ORDER BY plate_number) INTO v_all FROM public.vehicles;
  IF v_all IS DISTINCT FROM 'A222222,M111111' THEN
    PERFORM rehearsal.fail('T3 a passenger reads only the vehicles of their rides', v_all);
  END IF;
  IF rehearsal.has_cols() THEN
    -- T3b what Task 4 reads: the vehicle by the ride's vehicle_id, right for each ride.
    SELECT v.plate_number INTO v_one FROM public.vehicles v
    WHERE v.id = (SELECT r.vehicle_id FROM public.rides r WHERE r.id = 'd0000000-0000-4000-8000-000000000003');
    IF v_one IS DISTINCT FROM 'A222222' THEN
      PERFORM rehearsal.fail('T3b reading by vehicle_id gives the delivery''s Auto', v_one);
    END IF;
    SELECT v.plate_number INTO v_one FROM public.vehicles v
    WHERE v.id = (SELECT r.vehicle_id FROM public.rides r WHERE r.id = 'd0000000-0000-4000-8000-000000000010');
    IF v_one IS DISTINCT FROM 'M111111' THEN
      PERFORM rehearsal.fail('T3b reading by vehicle_id gives the moto ride''s moto', v_one);
    END IF;
  END IF;
  -- T3c the installed apps' query (driver_id + is_active + limit 1) with two active vehicles of the
  -- same driver that the passenger rode: it returns one of them, maybe not the current ride's.
  -- That is the limit in "Before a driver can have two vehicles"; here it only must never return a
  -- vehicle the passenger did not ride.
  SELECT plate_number INTO v_one FROM public.vehicles
  WHERE driver_id = 'b0000000-0000-4000-8000-000000000001' AND is_active LIMIT 1;
  IF v_one IS NULL OR v_one NOT IN ('A222222', 'M111111') THEN
    PERFORM rehearsal.fail('T3c the installed apps'' query returns a vehicle of the passenger''s rides', v_one);
  END IF;
END
$t$;

-- T3d delivery 1 as it is in prod: one active vehicle per driver. With the moto of b…01 inactive
-- (a vehicle replaced after a past ride), the installed apps' query returns the current Auto.
UPDATE public.vehicles SET is_active = false WHERE id = 'c0000000-0000-4000-8000-000000000001';
DO $t$
DECLARE v_one text;
BEGIN
  PERFORM set_config('role', 'authenticated', true);
  PERFORM set_config('request.jwt.claim.sub', 'a0000000-0000-4000-8000-000000000004', true);
  SELECT plate_number INTO v_one FROM public.vehicles
  WHERE driver_id = 'b0000000-0000-4000-8000-000000000001' AND is_active LIMIT 1;
  IF v_one IS DISTINCT FROM 'A222222' THEN
    PERFORM rehearsal.fail('T3d with one active vehicle the installed apps'' query returns it', v_one);
  END IF;
END
$t$;
UPDATE public.vehicles SET is_active = true WHERE id = 'c0000000-0000-4000-8000-000000000001';

-- T4 a driver still reads all his own vehicles.
DO $t$
DECLARE v_all text;
BEGIN
  PERFORM set_config('role', 'authenticated', true);
  PERFORM set_config('request.jwt.claim.sub', 'a0000000-0000-4000-8000-000000000002', true);
  SELECT string_agg(plate_number, ',' ORDER BY plate_number) INTO v_all FROM public.vehicles;
  IF v_all IS DISTINCT FROM 'A222222,C333333,M111111' THEN
    PERFORM rehearsal.fail('T4 a driver reads his own vehicles', v_all);
  END IF;
END
$t$;

-- T5 / T6 the public links show the ride's vehicle.
DO $t$
DECLARE v text;
BEGIN
  SELECT vehicle_plate INTO v FROM public.get_shared_ride_by_token('tok-old');
  IF v IS DISTINCT FROM 'C333333' THEN
    PERFORM rehearsal.fail('T5 the shared tracking link shows the ride''s vehicle', v);
  END IF;
  SELECT vehicle_plate INTO v FROM public.get_public_delivery_by_token('tok-cargo');
  IF v IS DISTINCT FROM 'A222222' THEN
    PERFORM rehearsal.fail('T6 the delivery link shows the ride''s vehicle', v);
  END IF;
END
$t$;

-- T7 to T13 the triggers, on every path that sets a driver.
DO $t$
DECLARE v uuid;
BEGIN
  IF NOT rehearsal.has_cols() THEN PERFORM rehearsal.fail('T7 triggers (no column)'); RETURN; END IF;

  INSERT INTO public.ride_offers (ride_id, driver_profile_id)
  VALUES ('d0000000-0000-4000-8000-000000000002', 'b0000000-0000-4000-8000-000000000001');
  SELECT vehicle_id INTO v FROM public.ride_offers
  WHERE ride_id = 'd0000000-0000-4000-8000-000000000002' AND driver_profile_id = 'b0000000-0000-4000-8000-000000000001';
  IF v IS DISTINCT FROM 'c0000000-0000-4000-8000-000000000002' THEN
    PERFORM rehearsal.fail('T7 an Auto offer is for the Auto, not the newer Confort', v::text);
  END IF;

  -- The offer decides: point it at the Confort, then accept.
  UPDATE public.ride_offers SET vehicle_id = 'c0000000-0000-4000-8000-000000000003'
  WHERE ride_id = 'd0000000-0000-4000-8000-000000000002';
  UPDATE public.rides SET driver_id = 'b0000000-0000-4000-8000-000000000001', status = 'accepted'
  WHERE id = 'd0000000-0000-4000-8000-000000000002';
  SELECT vehicle_id INTO v FROM public.rides WHERE id = 'd0000000-0000-4000-8000-000000000002';
  IF v IS DISTINCT FROM 'c0000000-0000-4000-8000-000000000003' THEN
    PERFORM rehearsal.fail('T8 accepting takes the vehicle of the driver''s offer', v::text);
  END IF;

  UPDATE public.rides SET vehicle_id = 'c0000000-0000-4000-8000-000000000004'
  WHERE id = 'd0000000-0000-4000-8000-000000000002';
  SELECT vehicle_id INTO v FROM public.rides WHERE id = 'd0000000-0000-4000-8000-000000000002';
  IF v IS DISTINCT FROM 'c0000000-0000-4000-8000-000000000003' THEN
    PERFORM rehearsal.fail('T9 a vehicle of another driver is replaced', v::text);
  END IF;

  UPDATE public.rides SET driver_id = NULL, status = 'searching'
  WHERE id = 'd0000000-0000-4000-8000-000000000002';
  SELECT vehicle_id INTO v FROM public.rides WHERE id = 'd0000000-0000-4000-8000-000000000002';
  IF v IS NOT NULL THEN
    PERFORM rehearsal.fail('T10 a ride without a driver has no vehicle', v::text);
  END IF;

  -- Support assigns it, with no offer, to a driver whose only vehicle is a triciclo.
  UPDATE public.rides SET driver_id = 'b0000000-0000-4000-8000-000000000002', status = 'accepted'
  WHERE id = 'd0000000-0000-4000-8000-000000000002';
  SELECT vehicle_id INTO v FROM public.rides WHERE id = 'd0000000-0000-4000-8000-000000000002';
  IF v IS DISTINCT FROM 'c0000000-0000-4000-8000-000000000004' THEN
    PERFORM rehearsal.fail('T11 without an offer, the driver''s vehicle (any type when none matches)', v::text);
  END IF;

  INSERT INTO public.rides (id, customer_id, driver_id, service_type, status)
  VALUES ('d0000000-0000-4000-8000-000000000004', 'a0000000-0000-4000-8000-000000000001',
          'b0000000-0000-4000-8000-000000000001', 'auto_confort', 'accepted');
  SELECT vehicle_id INTO v FROM public.rides WHERE id = 'd0000000-0000-4000-8000-000000000004';
  IF v IS DISTINCT FROM 'c0000000-0000-4000-8000-000000000003' THEN
    PERFORM rehearsal.fail('T12 a ride created with a driver gets his vehicle for the service', v::text);
  END IF;

  INSERT INTO public.rides (id, customer_id, driver_id, service_type, status)
  VALUES ('d0000000-0000-4000-8000-000000000005', 'a0000000-0000-4000-8000-000000000001',
          'b0000000-0000-4000-8000-000000000001', 'moto_standard', 'accepted');
  SELECT vehicle_id INTO v FROM public.rides WHERE id = 'd0000000-0000-4000-8000-000000000005';
  IF v IS DISTINCT FROM 'c0000000-0000-4000-8000-000000000001' THEN
    PERFORM rehearsal.fail('T13 a moto ride gets the moto', v::text);
  END IF;
END
$t$;

-- T14 / T15 the admin readers.
DO $t$
DECLARE v_src text;
BEGIN
  SELECT prosrc INTO v_src FROM pg_proc WHERE oid = 'public.admin_active_ride_context(uuid)'::regprocedure;
  IF (length(v_src) - length(replace(v_src, 'v.id = v_ride.vehicle_id', ''))) / length('v.id = v_ride.vehicle_id') <> 2
     OR position('v.is_active ORDER BY v.created_at' IN v_src) > 0 THEN
    PERFORM rehearsal.fail('T14 admin_active_ride_context reads the ride''s vehicle');
  END IF;
  SELECT prosrc INTO v_src FROM pg_proc
  WHERE oid = 'public.admin_list_deliveries(text,text,text,timestamptz,timestamptz,integer,integer)'::regprocedure;
  IF position('ON v.id = r.vehicle_id' IN v_src) = 0 OR position('v.is_active = TRUE' IN v_src) > 0 THEN
    PERFORM rehearsal.fail('T15 admin_list_deliveries reads the ride''s vehicle');
  END IF;
END
$t$;

-- T16 the client write guard is still the first BEFORE UPDATE trigger of rides (00634).
DO $t$
DECLARE v_first text;
BEGIN
  SELECT tgname INTO v_first FROM pg_trigger
  WHERE tgrelid = 'public.rides'::regclass AND NOT tgisinternal AND (tgtype & 2) = 2 AND (tgtype & 16) = 16
  ORDER BY tgname LIMIT 1;
  IF v_first IS DISTINCT FROM 'rides_client_write_guard' THEN
    PERFORM rehearsal.fail('T16 rides_client_write_guard is the first BEFORE UPDATE trigger', v_first);
  END IF;
END
$t$;

-- T17 clients cannot call the helper or the trigger functions.
DO $t$
DECLARE v_fn text;
BEGIN
  FOREACH v_fn IN ARRAY ARRAY['public._driver_vehicle_for_service(uuid,text)',
                              'public.tg_rides_set_vehicle()', 'public.tg_ride_offers_set_vehicle()'] LOOP
    IF to_regprocedure(v_fn) IS NULL THEN
      PERFORM rehearsal.fail('T17 exists: ' || v_fn);
    ELSIF has_function_privilege('anon', v_fn, 'EXECUTE') OR has_function_privilege('authenticated', v_fn, 'EXECUTE') THEN
      PERFORM rehearsal.fail('T17 clients cannot execute ' || v_fn);
    END IF;
  END LOOP;
END
$t$;

-- T18 to T21 a vehicle replaced between an offer and its acceptance (plan review R1/B1). Driver
-- b…03 starts with moto c…05 active and moto c…06 inactive. "Swap" = the active one becomes
-- inactive and the other active, as when a re-registration replaces a vehicle (00650).
CREATE FUNCTION rehearsal.swap_b03() RETURNS void LANGUAGE sql AS $$
  UPDATE public.vehicles SET is_active = NOT is_active
  WHERE driver_id = 'b0000000-0000-4000-8000-000000000003' $$;

-- T18 dispatch re-arms an expired offer with ON CONFLICT DO UPDATE (00524): the offer and the ride
-- take the vehicle active now.
DO $t$
DECLARE v uuid;
BEGIN
  IF NOT rehearsal.has_cols() THEN PERFORM rehearsal.fail('T18 re-armed offers (no column)'); RETURN; END IF;
  INSERT INTO public.ride_offers (ride_id, driver_profile_id)
  VALUES ('d0000000-0000-4000-8000-000000000006', 'b0000000-0000-4000-8000-000000000003');
  SELECT vehicle_id INTO v FROM public.ride_offers WHERE ride_id = 'd0000000-0000-4000-8000-000000000006';
  IF v IS DISTINCT FROM 'c0000000-0000-4000-8000-000000000005' THEN
    PERFORM rehearsal.fail('T18 the first offer is for the active moto', v::text);
  END IF;
  UPDATE public.ride_offers SET status = 'expired' WHERE ride_id = 'd0000000-0000-4000-8000-000000000006';
  PERFORM rehearsal.swap_b03();
  INSERT INTO public.ride_offers (ride_id, driver_profile_id)
  VALUES ('d0000000-0000-4000-8000-000000000006', 'b0000000-0000-4000-8000-000000000003')
  ON CONFLICT (ride_id, driver_profile_id) DO UPDATE SET status = 'pending'
  WHERE ride_offers.status = 'expired';
  SELECT vehicle_id INTO v FROM public.ride_offers WHERE ride_id = 'd0000000-0000-4000-8000-000000000006';
  IF v IS DISTINCT FROM 'c0000000-0000-4000-8000-000000000006' THEN
    PERFORM rehearsal.fail('T18b a dispatch re-arm takes the vehicle active now', v::text);
  END IF;
  UPDATE public.rides SET driver_id = 'b0000000-0000-4000-8000-000000000003', status = 'accepted'
  WHERE id = 'd0000000-0000-4000-8000-000000000006';
  SELECT vehicle_id INTO v FROM public.rides WHERE id = 'd0000000-0000-4000-8000-000000000006';
  IF v IS DISTINCT FROM 'c0000000-0000-4000-8000-000000000006' THEN
    PERFORM rehearsal.fail('T18c accepting the re-armed offer records the vehicle active now', v::text);
  END IF;
END
$t$;

-- T19 support re-arms an offer in two UPDATEs, through 'expired' (00628). Now c…06 is active.
DO $t$
DECLARE v uuid;
BEGIN
  IF NOT rehearsal.has_cols() THEN PERFORM rehearsal.fail('T19 support re-arm (no column)'); RETURN; END IF;
  INSERT INTO public.ride_offers (ride_id, driver_profile_id)
  VALUES ('d0000000-0000-4000-8000-000000000007', 'b0000000-0000-4000-8000-000000000003');
  UPDATE public.ride_offers SET status = 'superseded' WHERE ride_id = 'd0000000-0000-4000-8000-000000000007';
  PERFORM rehearsal.swap_b03();
  UPDATE public.ride_offers SET status = 'expired' WHERE ride_id = 'd0000000-0000-4000-8000-000000000007';
  UPDATE public.ride_offers SET status = 'pending' WHERE ride_id = 'd0000000-0000-4000-8000-000000000007';
  SELECT vehicle_id INTO v FROM public.ride_offers WHERE ride_id = 'd0000000-0000-4000-8000-000000000007';
  IF v IS DISTINCT FROM 'c0000000-0000-4000-8000-000000000005' THEN
    PERFORM rehearsal.fail('T19 a support re-arm takes the vehicle active now', v::text);
  END IF;
  UPDATE public.rides SET driver_id = 'b0000000-0000-4000-8000-000000000003', status = 'accepted'
  WHERE id = 'd0000000-0000-4000-8000-000000000007';
  SELECT vehicle_id INTO v FROM public.rides WHERE id = 'd0000000-0000-4000-8000-000000000007';
  IF v IS DISTINCT FROM 'c0000000-0000-4000-8000-000000000005' THEN
    PERFORM rehearsal.fail('T19b accepting it records the vehicle active now', v::text);
  END IF;
END
$t$;

-- T20 an offer made before the migration has no vehicle; accepting it records the driver's.
DO $t$
DECLARE v uuid; v_n integer;
BEGIN
  IF NOT rehearsal.has_cols() THEN PERFORM rehearsal.fail('T20 old offer (no column)'); RETURN; END IF;
  SELECT count(*) INTO v_n FROM public.ride_offers
  WHERE ride_id = 'd0000000-0000-4000-8000-000000000008' AND vehicle_id IS NULL;
  IF v_n <> 1 THEN
    PERFORM rehearsal.fail('T20 the offer made before the migration has no vehicle', v_n::text);
  END IF;
  UPDATE public.rides SET driver_id = 'b0000000-0000-4000-8000-000000000002', status = 'accepted'
  WHERE id = 'd0000000-0000-4000-8000-000000000008';
  SELECT vehicle_id INTO v FROM public.rides WHERE id = 'd0000000-0000-4000-8000-000000000008';
  IF v IS DISTINCT FROM 'c0000000-0000-4000-8000-000000000004' THEN
    PERFORM rehearsal.fail('T20b accepting it records the driver''s vehicle', v::text);
  END IF;
END
$t$;

-- T21 a pending offer whose vehicle was replaced without a re-arm: accepting it does not put the
-- replaced vehicle on the ride. Now c…05 is active.
DO $t$
DECLARE v uuid;
BEGIN
  IF NOT rehearsal.has_cols() THEN PERFORM rehearsal.fail('T21 stale offer (no column)'); RETURN; END IF;
  INSERT INTO public.ride_offers (ride_id, driver_profile_id)
  VALUES ('d0000000-0000-4000-8000-000000000009', 'b0000000-0000-4000-8000-000000000003');
  PERFORM rehearsal.swap_b03();
  UPDATE public.rides SET driver_id = 'b0000000-0000-4000-8000-000000000003', status = 'accepted'
  WHERE id = 'd0000000-0000-4000-8000-000000000009';
  SELECT vehicle_id INTO v FROM public.rides WHERE id = 'd0000000-0000-4000-8000-000000000009';
  IF v IS DISTINCT FROM 'c0000000-0000-4000-8000-000000000006' THEN
    PERFORM rehearsal.fail('T21 a stale offer does not put the replaced vehicle on the ride', v::text);
  END IF;
END
$t$;

-- T22 a ride that keeps its driver keeps the vehicle it recorded, also once that vehicle is no
-- longer active (history): d…10 recorded the moto c…01 of b…01.
UPDATE public.vehicles SET is_active = false WHERE id = 'c0000000-0000-4000-8000-000000000001';
DO $t$
DECLARE v uuid;
BEGIN
  IF NOT rehearsal.has_cols() THEN PERFORM rehearsal.fail('T22 history (no column)'); RETURN; END IF;
  UPDATE public.rides SET driver_id = driver_id WHERE id = 'd0000000-0000-4000-8000-000000000010';
  SELECT vehicle_id INTO v FROM public.rides WHERE id = 'd0000000-0000-4000-8000-000000000010';
  IF v IS DISTINCT FROM 'c0000000-0000-4000-8000-000000000001' THEN
    PERFORM rehearsal.fail('T22 rewriting the same driver keeps the recorded vehicle', v::text);
  END IF;
  UPDATE public.rides SET vehicle_id = NULL WHERE id = 'd0000000-0000-4000-8000-000000000010';
  SELECT vehicle_id INTO v FROM public.rides WHERE id = 'd0000000-0000-4000-8000-000000000010';
  IF v IS DISTINCT FROM 'c0000000-0000-4000-8000-000000000001' THEN
    PERFORM rehearsal.fail('T22b clearing it keeps the recorded vehicle', v::text);
  END IF;
END
$t$;
UPDATE public.vehicles SET is_active = true WHERE id = 'c0000000-0000-4000-8000-000000000001';
```

- [ ] **Step 5: Run the rehearsal without the migration**

```bash
bash supabase/tests/00713/run.sh none
```
Expected: exit 1 with at least `FAIL T1 …`, `FAIL T2 backfill (no column)`, `FAIL T3 …`, `FAIL T5 …` or `FAIL T6 …`, `FAIL T7 triggers (no column)`, `FAIL T14 …`, `FAIL T15 …`, `FAIL T17 …` and `FAIL T18` to `FAIL T22 … (no column)`. T3c and T3d may fail or pass without the migration (the old policy shows every vehicle of the driver, in no order); with it they must pass. Exit 2 means the scaffold failed: fix it (most often a pasted body without its `;`, or an md5 mismatch).

- [ ] **Step 6: Commit**

```bash
git add supabase/tests/00713/
git commit -m "test(migrations): rehearsal for the ride recording its vehicle (00713)"
```

---

### Task 2: The migration

**Files:**
- Create: `supabase/migrations/00713_vehicle_on_ride.sql`

- [ ] **Step 1: Write the migration**

```sql
-- 00713: every ride offer and every ride record the vehicle that serves it, and the passenger
-- reads that vehicle.
--
-- Delivery 1 of docs/superpowers/specs/2026-11-26-multi-vehicle-drivers-design.md. Today neither
-- rides nor ride_offers say which vehicle a driver uses: the passenger app, get_shared_ride_by_token
-- and get_public_delivery_by_token show "an active vehicle of the driver" (no order), the admin
-- functions the newest one. Every approved driver had exactly one active vehicle on 2026-11-26, so
-- nothing visible changes. This has to land before a driver can have two.
--
-- 1. rides.vehicle_id and ride_offers.vehicle_id, REFERENCES vehicles ON DELETE SET NULL.
-- 2. _driver_vehicle_for_service(driver, service): the driver's active vehicle for a service, exact
--    type first (the order of _vehicle_types_for_service: an Auto ride prefers the Auto to the
--    Confort), then any other active vehicle, newest first.
-- 3. Triggers fill the columns. ride_offers: on INSERT and when an offer is re-armed (status back to
--    'pending': dispatch's ON CONFLICT DO UPDATE in 00524, support's re-offer in 00628), keeping
--    its vehicle only while it is still active. rides: on INSERT and whenever driver_id or
--    vehicle_id is written (accept_ride_v2, support assignment, the 00686 reclaim, the dead-driver
--    release, anonymize_old_rides, admin edits). A new driver gets the vehicle of his offer while
--    it is still active, else the helper: a stale offer never puts a replaced vehicle on the ride.
--    A ride that keeps its driver keeps the vehicle it recorded, active or not (history). A vehicle
--    that is not the driver's is never kept; a ride without a driver has no vehicle.
-- 4. Backfill of the rides with a driver (126 on 2026-11-26) with his current vehicle, which is what
--    the passenger sees today. The block aborts if anything else in rides changed.
-- 5. In-place patches, md5-guarded, of the four functions that read "an active vehicle of the
--    driver": get_shared_ride_by_token, get_public_delivery_by_token, admin_list_deliveries and
--    admin_active_ride_context read the ride's vehicle. A later CREATE OR REPLACE of any of them
--    has to keep reading rides.vehicle_id.
-- 6. v_select: a passenger reads only the vehicles recorded on their own rides (was: every vehicle
--    of every driver they rode with). The installed passenger apps read vehicles by driver_id +
--    is_active + limit 1; with this policy that is the ride's vehicle while the driver has one
--    active vehicle, which 00650 still guarantees. Before a driver can have two, those builds have
--    to be gone: RLS cannot tell which ride their query is for.
--
-- Rehearsal: supabase/tests/00713/run.sh and negative.sh.

SET lock_timeout = '5s';

-- 1. Columns. rides first, then ride_offers: the order accept_ride_v2 locks them in.
ALTER TABLE public.rides
  ADD COLUMN IF NOT EXISTS vehicle_id uuid REFERENCES public.vehicles(id) ON DELETE SET NULL;
ALTER TABLE public.ride_offers
  ADD COLUMN IF NOT EXISTS vehicle_id uuid REFERENCES public.vehicles(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS idx_rides_vehicle_id
  ON public.rides (vehicle_id) WHERE vehicle_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_ride_offers_vehicle_id
  ON public.ride_offers (vehicle_id) WHERE vehicle_id IS NOT NULL;
COMMENT ON COLUMN public.rides.vehicle_id IS
  '00713: the vehicle that serves the ride. Written by tg_rides_set_vehicle; clients cannot write it.';
COMMENT ON COLUMN public.ride_offers.vehicle_id IS
  '00713: the vehicle the offer is for. Written by tg_ride_offers_set_vehicle.';

-- 2. The helper.
CREATE OR REPLACE FUNCTION public._driver_vehicle_for_service(p_driver_id uuid, p_service_type text)
RETURNS uuid
LANGUAGE sql
STABLE
SET search_path = ''
AS $fn$
  -- 00713: the vehicle a driver uses for a service. Exact type first (the order of
  -- _vehicle_types_for_service), then any other active vehicle, newest first, so a ride always
  -- shows the vehicle the driver has. Delivery 2 of the multi-vehicle design replaces "active"
  -- with "in service".
  SELECT v.id
  FROM public.vehicles v
  WHERE v.driver_id = p_driver_id AND v.is_active
  ORDER BY coalesce(array_position(public._vehicle_types_for_service(p_service_type), v.type), 2147483647),
           v.created_at DESC, v.id
  LIMIT 1
$fn$;
REVOKE ALL ON FUNCTION public._driver_vehicle_for_service(uuid, text) FROM PUBLIC, anon, authenticated;

-- 3. The triggers.
CREATE OR REPLACE FUNCTION public.tg_ride_offers_set_vehicle()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $fn$
BEGIN
  -- 00713: an offer records the vehicle it is for, when it is made and again when it is re-armed
  -- (status back to 'pending': dispatch's ON CONFLICT DO UPDATE does not write vehicle_id, and
  -- support re-arms with plain UPDATEs). The vehicle picked first may have been replaced since,
  -- so it stays only while it is still an active vehicle of this driver.
  IF TG_OP = 'UPDATE' AND NOT (NEW.status = 'pending' AND OLD.status IS DISTINCT FROM 'pending') THEN
    RETURN NEW;
  END IF;
  IF NEW.vehicle_id IS NULL OR NOT EXISTS (
       SELECT 1 FROM public.vehicles v
       WHERE v.id = NEW.vehicle_id AND v.driver_id = NEW.driver_profile_id AND v.is_active) THEN
    NEW.vehicle_id := public._driver_vehicle_for_service(
      NEW.driver_profile_id,
      (SELECT r.service_type FROM public.rides r WHERE r.id = NEW.ride_id));
  END IF;
  RETURN NEW;
END
$fn$;
REVOKE ALL ON FUNCTION public.tg_ride_offers_set_vehicle() FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE TRIGGER ride_offers_set_vehicle
  BEFORE INSERT OR UPDATE OF status ON public.ride_offers
  FOR EACH ROW EXECUTE FUNCTION public.tg_ride_offers_set_vehicle();

CREATE OR REPLACE FUNCTION public.tg_rides_set_vehicle()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $fn$
DECLARE
  v_offer_vehicle uuid;
BEGIN
  -- 00713: a ride records the vehicle of its driver. Fires on INSERT and when driver_id or
  -- vehicle_id is written, so accept_ride_v2, support assignments, the 00686 reclaim and the
  -- releases are all covered. Named rides_set_vehicle so it sorts after rides_client_write_guard,
  -- which must stay the first BEFORE UPDATE trigger (00634) and does not let clients write
  -- vehicle_id.
  IF NEW.driver_id IS NULL THEN
    NEW.vehicle_id := NULL;
    RETURN NEW;
  END IF;
  IF TG_OP = 'UPDATE' AND NEW.driver_id IS NOT DISTINCT FROM OLD.driver_id THEN
    -- Same driver: what the ride recorded stays, also once that vehicle is no longer active
    -- (history). A vehicle of this driver written explicitly (the backfill, an admin) is kept.
    IF EXISTS (SELECT 1 FROM public.vehicles v WHERE v.id = NEW.vehicle_id AND v.driver_id = NEW.driver_id) THEN
      RETURN NEW;
    END IF;
    IF EXISTS (SELECT 1 FROM public.vehicles v WHERE v.id = OLD.vehicle_id AND v.driver_id = NEW.driver_id) THEN
      NEW.vehicle_id := OLD.vehicle_id;
      RETURN NEW;
    END IF;
  ELSIF EXISTS (SELECT 1 FROM public.vehicles v
                WHERE v.id = NEW.vehicle_id AND v.driver_id = NEW.driver_id AND v.is_active) THEN
    RETURN NEW;
  END IF;
  -- A new driver: the vehicle of his offer while it is still active, else the helper. A stale
  -- offer never puts a replaced vehicle on the ride.
  SELECT o.vehicle_id INTO v_offer_vehicle
  FROM public.ride_offers o
  JOIN public.vehicles v ON v.id = o.vehicle_id AND v.driver_id = NEW.driver_id AND v.is_active
  WHERE o.ride_id = NEW.id AND o.driver_profile_id = NEW.driver_id;
  NEW.vehicle_id := coalesce(v_offer_vehicle,
                             public._driver_vehicle_for_service(NEW.driver_id, NEW.service_type));
  RETURN NEW;
END
$fn$;
REVOKE ALL ON FUNCTION public.tg_rides_set_vehicle() FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE TRIGGER rides_set_vehicle
  BEFORE INSERT OR UPDATE OF driver_id, vehicle_id ON public.rides
  FOR EACH ROW EXECUTE FUNCTION public.tg_rides_set_vehicle();

-- 4. Backfill. It fires the UPDATE triggers of rides; the md5 comparison proves none of them
-- changed anything but vehicle_id.
DO $backfill$
DECLARE
  v_before text;
  v_after text;
BEGIN
  SELECT md5(coalesce(string_agg((to_jsonb(r) - 'vehicle_id' - 'updated_at')::text, '|' ORDER BY r.id), ''))
    INTO v_before FROM public.rides r;
  UPDATE public.rides r
     SET vehicle_id = public._driver_vehicle_for_service(r.driver_id, r.service_type)
   WHERE r.driver_id IS NOT NULL AND r.vehicle_id IS NULL;
  SELECT md5(coalesce(string_agg((to_jsonb(r) - 'vehicle_id' - 'updated_at')::text, '|' ORDER BY r.id), ''))
    INTO v_after FROM public.rides r;
  IF v_before IS DISTINCT FROM v_after THEN
    RAISE EXCEPTION '00713: the backfill changed more than rides.vehicle_id';
  END IF;
END
$backfill$;

-- 5. The readers, patched in place. Each must have the body measured on 2026-11-26; a body that
-- already reads the ride's vehicle is left alone (second run).
DO $patch$
DECLARE
  v_row record;
  v_src text;
BEGIN
  FOR v_row IN
    SELECT * FROM (VALUES
      ('public.get_shared_ride_by_token(text)'::regprocedure, '1d7c2393b23815fdcc7f32060444cde9',
       'ON v.driver_id = r.driver_id AND v.is_active = true', 'ON v.id = r.vehicle_id', 1),
      ('public.get_public_delivery_by_token(text)'::regprocedure, 'fcc1b33723bb0b9bbd2368db29021873',
       'ON v.driver_id = r.driver_id AND v.is_active = TRUE', 'ON v.id = r.vehicle_id', 1),
      ('public.admin_list_deliveries(text,text,text,timestamptz,timestamptz,integer,integer)'::regprocedure,
       'c065b9a2ca22fbecf51eec77fb18aa37',
       'ON v.driver_id = r.driver_id AND v.is_active = TRUE', 'ON v.id = r.vehicle_id', 1),
      ('public.admin_active_ride_context(uuid)'::regprocedure, '200497cb339a889966af5794ddda2fad',
       'v.driver_id = dp.id AND v.is_active ORDER BY v.created_at DESC LIMIT 1',
       'v.id = v_ride.vehicle_id', 2)
    ) AS t(fn, old_md5, old_txt, new_txt, n)
  LOOP
    SELECT p.prosrc INTO v_src FROM pg_proc p WHERE p.oid = v_row.fn;
    IF position(v_row.old_txt IN v_src) = 0 AND position(v_row.new_txt IN v_src) > 0 THEN
      CONTINUE;
    END IF;
    IF md5(v_src) <> v_row.old_md5 THEN
      RAISE EXCEPTION '00713: % has an unknown body (md5 %): not patched', v_row.fn, md5(v_src);
    END IF;
    IF (length(v_src) - length(replace(v_src, v_row.old_txt, ''))) / length(v_row.old_txt) <> v_row.n THEN
      RAISE EXCEPTION '00713: % does not contain "%" exactly % time(s)', v_row.fn, v_row.old_txt, v_row.n;
    END IF;
    EXECUTE replace(pg_get_functiondef(v_row.fn), v_row.old_txt, v_row.new_txt);
  END LOOP;
END
$patch$;

-- 6. A passenger reads only the vehicles of their own rides. ALTER, not a new policy: 00644's
-- check rejects any other SELECT policy on vehicles.
ALTER POLICY v_select ON public.vehicles USING (
  (driver_id IN (SELECT driver_profiles.id FROM public.driver_profiles
                 WHERE driver_profiles.user_id = (SELECT auth.uid())))
  OR (id IN (SELECT r.vehicle_id FROM public.rides r
             WHERE r.customer_id = (SELECT auth.uid()) AND r.vehicle_id IS NOT NULL))
  OR (SELECT public.is_admin()));

-- 7. Self-checks.
DO $check$
DECLARE
  v_first text;
  v_missing integer;
  v_qual text;
  v_fn text;
BEGIN
  IF (SELECT count(*) FROM pg_constraint
      WHERE contype = 'f' AND confrelid = 'public.vehicles'::regclass AND confdeltype = 'n'
        AND conrelid IN ('public.rides'::regclass, 'public.ride_offers'::regclass)) <> 2 THEN
    RAISE EXCEPTION '00713: rides.vehicle_id and ride_offers.vehicle_id must reference vehicles ON DELETE SET NULL';
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgrelid = 'public.rides'::regclass
                 AND tgname = 'rides_set_vehicle' AND tgenabled = 'O')
     OR NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgrelid = 'public.ride_offers'::regclass
                    AND tgname = 'ride_offers_set_vehicle' AND tgenabled = 'O'
                    AND position('BEFORE INSERT OR UPDATE OF status' IN pg_get_triggerdef(oid)) > 0) THEN
    RAISE EXCEPTION '00713: a vehicle trigger is missing, disabled, or does not cover re-armed offers';
  END IF;

  SELECT tgname INTO v_first FROM pg_trigger
  WHERE tgrelid = 'public.rides'::regclass AND NOT tgisinternal AND (tgtype & 2) = 2 AND (tgtype & 16) = 16
  ORDER BY tgname LIMIT 1;
  IF v_first IS DISTINCT FROM 'rides_client_write_guard' THEN
    RAISE EXCEPTION '00713: the client write guard (00634) is not the first BEFORE UPDATE trigger of rides: %', v_first;
  END IF;

  SELECT count(*) INTO v_missing FROM public.rides r
  WHERE r.driver_id IS NOT NULL AND r.vehicle_id IS NULL
    AND EXISTS (SELECT 1 FROM public.vehicles v WHERE v.driver_id = r.driver_id AND v.is_active);
  IF v_missing > 0 THEN
    RAISE EXCEPTION '00713: % ride(s) with a driver who has a vehicle have no vehicle_id', v_missing;
  END IF;

  IF EXISTS (SELECT 1 FROM pg_proc p
             WHERE p.oid IN ('public.get_shared_ride_by_token(text)'::regprocedure,
                             'public.get_public_delivery_by_token(text)'::regprocedure,
                             'public.admin_list_deliveries(text,text,text,timestamptz,timestamptz,integer,integer)'::regprocedure,
                             'public.admin_active_ride_context(uuid)'::regprocedure)
               AND (position('v.driver_id = r.driver_id AND v.is_active' IN p.prosrc) > 0
                    OR position('v.driver_id = dp.id AND v.is_active' IN p.prosrc) > 0)) THEN
    RAISE EXCEPTION '00713: a reader still reads "an active vehicle of the driver"';
  END IF;

  SELECT pg_get_expr(polqual, polrelid) INTO v_qual FROM pg_policy
  WHERE polrelid = 'public.vehicles'::regclass AND polname = 'v_select';
  IF v_qual IS NULL OR position('vehicle_id' IN v_qual) = 0 OR position('r.driver_id' IN v_qual) > 0 THEN
    RAISE EXCEPTION '00713: v_select does not limit passengers to the vehicles of their rides: %', v_qual;
  END IF;

  FOREACH v_fn IN ARRAY ARRAY['public._driver_vehicle_for_service(uuid,text)',
                              'public.tg_rides_set_vehicle()', 'public.tg_ride_offers_set_vehicle()'] LOOP
    IF has_function_privilege('anon', v_fn, 'EXECUTE') OR has_function_privilege('authenticated', v_fn, 'EXECUTE') THEN
      RAISE EXCEPTION '00713: clients can execute %', v_fn;
    END IF;
  END LOOP;
END
$check$;

NOTIFY pgrst, 'reload schema';
```

- [ ] **Step 2: Run the rehearsal with the migration**

```bash
bash supabase/tests/00713/run.sh supabase/migrations/00713_vehicle_on_ride.sql
```
Expected: `PASS` (the runner applies it twice, so this also proves it is idempotent).

- [ ] **Step 3: Run it from a CRLF copy**

```bash
sed 's/$/\r/' supabase/migrations/00713_vehicle_on_ride.sql > "$TMP/00713_crlf.sql"
bash supabase/tests/00713/run.sh "$TMP/00713_crlf.sql"
```
Expected: `PASS`.

- [ ] **Step 4: Print the new md5 of the four patched readers**

Add temporarily at the end of `tests.sql`, run the rehearsal with the migration, copy the four lines, then remove it:

```sql
DO $p$ DECLARE r record; BEGIN
  FOR r IN SELECT p.proname, md5(p.prosrc) m, length(p.prosrc) l FROM pg_proc p
           WHERE p.proname IN ('get_shared_ride_by_token', 'get_public_delivery_by_token',
                               'admin_list_deliveries', 'admin_active_ride_context') ORDER BY 1 LOOP
    PERFORM rehearsal.fail('MD5 ' || r.proname, r.m || '/' || r.l);
  END LOOP;
END $p$;
```
Expected: four `FAIL MD5 …` lines with `md5/length`. Keep them for Task 6 (prod must give the same values) and Task 7 (CLAUDE.md).

- [ ] **Step 5: Commit**

```bash
git add supabase/migrations/00713_vehicle_on_ride.sql
git commit -m "feat(rides): every offer and ride record the vehicle that serves it (00713)"
```

---

### Task 3: Negative tests of the self-checks

**Files:**
- Create: `supabase/tests/00713/negative.sh`

- [ ] **Step 1: Write the script**

```bash
#!/usr/bin/env bash
# Negative tests of 00713's self-checks: each case breaks one thing the migration must refuse, and
# the migration has to fail with the expected message.
#   supabase/tests/00713/negative.sh supabase/migrations/00713_vehicle_on_ride.sql
set -u
export PGCLIENTENCODING=UTF8 LC_MESSAGES=C
DIR="$(cd "$(dirname "$0")" && pwd)"
MIG="${1:?usage: negative.sh <migration file>}"
BIN="${PGBIN:-/usr/lib/postgresql/16/bin}"
CONN=(-h "${PGHOST:-127.0.0.1}" -p "${PGPORT:-5433}" -U "${PGUSER:-pgtest}")
DB="rehearsal_00713_neg"
db() { "$BIN/psql" "${CONN[@]}" -d "$DB" -qAt -v ON_ERROR_STOP=1 "$@"; }
fresh() {
  "$BIN/psql" "${CONN[@]}" -d postgres -qAt -v ON_ERROR_STOP=1 \
    -c "DROP DATABASE IF EXISTS \"$DB\" WITH (FORCE)" -c "CREATE DATABASE \"$DB\"" >/dev/null || { echo "could not create $DB"; exit 2; }
  db -f "$DIR/scaffold.sql" >/dev/null || { echo "scaffold failed"; exit 2; }
}
failed=0
expect_fail() {  # $1 name, $2 SQL that breaks the database, $3 text the error must contain
  fresh
  db -c "$2" >/dev/null || { echo "could not prepare $1"; exit 2; }
  if out=$(db -1 -c "SET SESSION AUTHORIZATION postgres" -f "$MIG" 2>&1); then
    echo "FAIL $1: the migration did not refuse"; failed=1; return
  fi
  case "$out" in
    *"$3"*) echo "ok $1" ;;
    *) echo "FAIL $1: refused with another error: ${out//$'\r'/}"; failed=1 ;;
  esac
}

expect_fail "N1 a reader with an unknown body is not patched" \
  "SET ROLE postgres; DO \$x\$ BEGIN EXECUTE replace(pg_get_functiondef('public.get_shared_ride_by_token(text)'::regprocedure), 'LIMIT 1;', 'LIMIT  1;'); END \$x\$;" \
  "has an unknown body"

expect_fail "N2 a trigger that sorts before the client write guard" \
  "SET ROLE postgres; CREATE TRIGGER a_first BEFORE UPDATE ON public.rides FOR EACH ROW EXECUTE FUNCTION public.tg_rides_client_write_guard();" \
  "is not the first BEFORE UPDATE trigger"

expect_fail "N3 a backfill that changes another column" \
  "SET ROLE postgres; CREATE FUNCTION public.tg_touch() RETURNS trigger LANGUAGE plpgsql AS \$x\$ BEGIN NEW.pickup_address := 'changed'; RETURN NEW; END \$x\$; CREATE TRIGGER rides_zz_touch BEFORE UPDATE ON public.rides FOR EACH ROW EXECUTE FUNCTION public.tg_touch();" \
  "the backfill changed more than rides.vehicle_id"

# The offer trigger is created by the migration itself, so this case edits a copy of it.
expect_fail_edited() {  # $1 name, $2 sed expression for the migration, $3 text the error must contain
  fresh
  local edited; edited="$(mktemp)"
  sed "$2" "$MIG" > "$edited"
  if cmp -s "$MIG" "$edited"; then echo "FAIL $1: the edit changed nothing"; failed=1; rm -f "$edited"; return; fi
  if out=$(db -1 -c "SET SESSION AUTHORIZATION postgres" -f "$edited" 2>&1); then
    echo "FAIL $1: the migration did not refuse"; failed=1
  else
    case "$out" in
      *"$3"*) echo "ok $1" ;;
      *) echo "FAIL $1: refused with another error: ${out//$'\r'/}"; failed=1 ;;
    esac
  fi
  rm -f "$edited"
}

expect_fail_edited "N4 an offer trigger that misses re-armed offers" \
  's/BEFORE INSERT OR UPDATE OF status ON public.ride_offers/BEFORE INSERT ON public.ride_offers/' \
  "does not cover re-armed offers"

"$BIN/psql" "${CONN[@]}" -d postgres -qAt -c "DROP DATABASE IF EXISTS \"$DB\" WITH (FORCE)" >/dev/null 2>&1
exit $failed
```

- [ ] **Step 2: Run it**

```bash
chmod +x supabase/tests/00713/negative.sh
bash supabase/tests/00713/negative.sh supabase/migrations/00713_vehicle_on_ride.sql
```
Expected: four `ok N…` lines, exit 0. The CI only runs `run.sh`: say in the PR that `negative.sh` was run and paste its output (or that it could not run on this PC).

- [ ] **Step 3: Commit**

```bash
git add supabase/tests/00713/negative.sh
git commit -m "test(migrations): negative tests of 00713's self-checks"
```

---

### Task 4: The passenger reads the ride's vehicle

**Files:**
- Modify: `packages/types/src/ride.ts` (`interface Ride`)
- Modify: `packages/api/src/services/ride.service.ts` (`getRideWithDriver`, "Fetch vehicle"; `getReceiptData`, passenger plate)
- Test: `packages/api/src/services/__tests__/ride.test.ts`
- Create: `supabase/functions/_shared/ride-vehicle.ts`, `supabase/functions/_shared/ride-vehicle.test.ts`
- Modify: `supabase/functions/broadcast-emergency/index.ts`

- [ ] **Step 1: Write the failing tests**

Append to `packages/api/src/services/__tests__/ride.test.ts`:

```ts
describe('rideService.getRideWithDriver — the vehicle of the ride (00713)', () => {
  const RIDE_ID = UUID.RIDE_1;
  const DRIVER_ID = UUID.DRIVER_1;
  const AUTO_ID = 'c0000000-0000-4000-8000-000000000002';
  const baseRide = {
    id: RIDE_ID,
    customer_id: UUID.USER_1,
    driver_id: DRIVER_ID,
    status: 'accepted',
    pickup_lat: 23.1352,
    pickup_lng: -82.3597,
    dropoff_lat: 23.143,
    dropoff_lng: -82.383,
  };
  const vehicleRow = {
    make: 'Lada', model: '2107', color: 'Blanco', plate_number: 'A222222', photo_url: null, year: 1990,
  };

  function wire(ride: Record<string, unknown>) {
    const rideChain = createMockQueryChain({ data: ride, error: null });
    const vehicleChain = createMockQueryChain({ data: vehicleRow, error: null });
    const emptyChain = createMockQueryChain({ data: null, error: null });
    mockFrom.mockImplementation(((table: string) =>
      table === 'rides' ? rideChain : table === 'vehicles' ? vehicleChain : emptyChain) as never);
    mockRpc.mockImplementation(((fn: string) =>
      createMockQueryChain(fn === 'get_assigned_driver_info'
        ? { data: [{ user_id: UUID.USER_2, rating_avg: 4.8, total_rides_completed: 10 }], error: null }
        : { data: null, error: null })) as never);
    return { vehicleChain };
  }

  afterEach(() => {
    mockRpc.mockReset();
    mockFrom.mockImplementation(() => createMockQueryChain());
  });

  it('reads the vehicle the ride records, not any active vehicle of the driver', async () => {
    const { vehicleChain } = wire({ ...baseRide, vehicle_id: AUTO_ID });
    const result = await rideService.getRideWithDriver(RIDE_ID);
    expect(vehicleChain.eq).toHaveBeenCalledWith('id', AUTO_ID);
    expect(vehicleChain.eq).not.toHaveBeenCalledWith('driver_id', DRIVER_ID);
    expect(result?.vehicle_plate).toBe('A222222');
  });

  it('shows no vehicle when the ride records none', async () => {
    const { vehicleChain } = wire({ ...baseRide, vehicle_id: null });
    const result = await rideService.getRideWithDriver(RIDE_ID);
    expect(vehicleChain.maybeSingle).not.toHaveBeenCalled();
    expect(result?.vehicle_plate).toBeNull();
  });

  it('falls back to the driver active vehicle before 00713 (no vehicle_id column)', async () => {
    const { vehicleChain } = wire({ ...baseRide });
    const result = await rideService.getRideWithDriver(RIDE_ID);
    expect(vehicleChain.eq).toHaveBeenCalledWith('driver_id', DRIVER_ID);
    expect(vehicleChain.eq).toHaveBeenCalledWith('is_active', true);
    expect(result?.vehicle_plate).toBe('A222222');
  });
});
```

- [ ] **Step 2: Run them and see the first two fail**

```bash
pnpm --filter @tricigo/api exec vitest run src/services/__tests__/ride.test.ts -t "the vehicle of the ride"
```
Expected: the first two tests FAIL (the service filters by `driver_id` and always fetches); the third passes.

- [ ] **Step 3: Add the field to `Ride`**

In `packages/types/src/ride.ts`, inside `export interface Ride`, right after `driver_id: string | null;`:

```ts
  /** 00713: the vehicle that serves the ride (null without a driver). Absent before 00713. */
  vehicle_id?: string | null;
```

- [ ] **Step 4: Read the ride's vehicle in `getRideWithDriver`**

In `packages/api/src/services/ride.service.ts`, replace the block that starts with `// Fetch vehicle` and ends with the `if (vehicle) { … }` that fills `result.vehicle_*` by:

```ts
        // Fetch vehicle: the one that serves this ride (00713). Before 00713
        // the row has no vehicle_id key, and the driver's active vehicle is
        // the only thing to show; with the column, a null means no vehicle.
        const hasVehicleColumn = Object.prototype.hasOwnProperty.call(ride, 'vehicle_id');
        const rideVehicleId = rideData.vehicle_id ?? null;
        if (!hasVehicleColumn || rideVehicleId) {
          const vehicleQuery = supabase
            .from('vehicles')
            .select('make, model, color, plate_number, photo_url, year');
          const { data: vehicle } = await (rideVehicleId
            ? vehicleQuery.eq('id', rideVehicleId)
            : vehicleQuery.eq('driver_id', rideData.driver_id).eq('is_active', true)
          )
            .limit(1)
            .maybeSingle();

          if (vehicle) {
            result.vehicle_make = vehicle.make;
            result.vehicle_model = vehicle.model;
            result.vehicle_color = vehicle.color;
            result.vehicle_plate = vehicle.plate_number;
            result.vehicle_photo_url = vehicle.photo_url ?? null;
            result.vehicle_year = vehicle.year ?? null;
          }
        }
```

- [ ] **Step 5: Run the tests**

```bash
pnpm --filter @tricigo/api exec vitest run src/services/__tests__/ride.test.ts
```
Expected: the whole file passes, the three new tests included.

- [ ] **Step 6: The passenger receipt shows the plate of the ride's vehicle**

`getReceiptData(rideId, 'passenger')` reads the plate with an embed, `driver_profiles.select('user_id, vehicles(plate_number)')`, and takes the first row: today any vehicle of the driver, after the new `v_select` any vehicle of any of the passenger's rides with that driver. Its ride select lists columns by name, so adding `vehicle_id` there would fail before 00713 (42703); the plate is read with a separate query that falls back to the embed on any error.

Append to `packages/api/src/services/__tests__/ride.test.ts`:

```ts
describe('rideService.getReceiptData — plate of the ride vehicle (00713)', () => {
  const AUTO_ID = 'c0000000-0000-4000-8000-000000000002';
  const ride = {
    id: UUID.RIDE_1, customer_id: UUID.USER_1, driver_id: UUID.DRIVER_1, service_type: 'auto_standard',
    payment_method: 'cash', pickup_address: 'A', dropoff_address: 'B', final_fare_cup: 1000,
    estimated_fare_cup: 1000, final_fare_trc: 1000, estimated_fare_trc: 1000, discount_amount_cup: 0,
    surge_multiplier: 1, tip_amount: 0, exchange_rate_usd_cup: null, actual_distance_m: 1000,
    estimated_distance_m: 1000, actual_duration_s: 300, estimated_duration_s: 300,
    completed_at: '2026-11-27T12:00:00Z', created_at: '2026-11-27T11:50:00Z',
  };

  function wire(rideVehicle: { data: unknown; error: unknown }) {
    const rideChain = createMockQueryChain({ data: ride, error: null });
    const rideVehicleChain = createMockQueryChain(rideVehicle);
    const vehicleChain = createMockQueryChain({ data: { plate_number: 'A222222' }, error: null });
    const profileChain = createMockQueryChain({
      data: { user_id: UUID.USER_2, vehicles: [{ plate_number: 'M111111' }] }, error: null,
    });
    const emptyChain = createMockQueryChain({ data: null, error: null });
    let rideCalls = 0;
    mockFrom.mockImplementation(((table: string) => {
      if (table === 'rides') return rideCalls++ === 0 ? rideChain : rideVehicleChain;
      if (table === 'vehicles') return vehicleChain;
      if (table === 'driver_profiles') return profileChain;
      return emptyChain;
    }) as never);
    return { vehicleChain };
  }

  afterEach(() => {
    mockFrom.mockImplementation(() => createMockQueryChain());
  });

  async function passengerPlate() {
    const data = await rideService.getReceiptData(UUID.RIDE_1, 'passenger');
    assert(data.variant === 'passenger');
    return data.vehiclePlate;
  }

  it('prints the plate of the vehicle the ride records', async () => {
    const { vehicleChain } = wire({ data: { vehicle_id: AUTO_ID }, error: null });
    expect(await passengerPlate()).toBe('A222222');
    expect(vehicleChain.eq).toHaveBeenCalledWith('id', AUTO_ID);
  });

  it('prints no plate when the ride records no vehicle', async () => {
    wire({ data: { vehicle_id: null }, error: null });
    expect(await passengerPlate()).toBeNull();
  });

  it('falls back to the driver vehicle before 00713 (the column does not exist)', async () => {
    wire({ data: null, error: { code: '42703', message: 'column rides.vehicle_id does not exist' } });
    expect(await passengerPlate()).toBe('M111111');
  });
});
```

Run `pnpm --filter @tricigo/api exec vitest run src/services/__tests__/ride.test.ts -t "plate of the ride vehicle"`: the first two fail (the plate comes from the embed). If the receipt reads another table this wiring does not answer and the test throws, add that table to `wire` rather than changing the service.

In `getReceiptData`, inside `if (variant === 'passenger')`, replace the two lines that compute `vehicleArr` and `vehiclePlate` by:

```ts
      // 00713: the plate of the vehicle that served this ride. Before 00713
      // rides has no vehicle_id (the select errors) and the driver's vehicle
      // from the embed is the only thing to show.
      const { data: rideVehicle, error: rideVehicleErr } = await supabase
        .from('rides')
        .select('vehicle_id')
        .eq('id', rideId)
        .maybeSingle();
      let vehiclePlate: string | null;
      if (!rideVehicleErr) {
        const vehicleId = (rideVehicle as { vehicle_id: string | null } | null)?.vehicle_id ?? null;
        const { data: vehicle } = vehicleId
          ? await supabase.from('vehicles').select('plate_number').eq('id', vehicleId).maybeSingle()
          : { data: null };
        vehiclePlate = (vehicle as { plate_number: string } | null)?.plate_number ?? null;
      } else {
        const vehicleArr = driverProfile?.vehicles as { plate_number: string }[] | { plate_number: string } | null | undefined;
        vehiclePlate = Array.isArray(vehicleArr) ? vehicleArr[0]?.plate_number ?? null : vehicleArr?.plate_number ?? null;
      }
```

Run the whole file again: it passes, the six new tests included.

- [ ] **Step 7: Commit**

```bash
git add packages/types/src/ride.ts packages/api/src/services/ride.service.ts packages/api/src/services/__tests__/ride.test.ts
git commit -m "feat(api): the passenger reads the vehicle the ride records (00713)"
```

- [ ] **Step 8: The SOS message names the ride's vehicle**

`broadcast-emergency` (`index.ts`, around line 151) reads the plate for the passenger's SOS with the service role, by `driver_id` + `is_active` + `limit 1`; `v_select` does not apply to it (plan review R2). The read goes to a shared helper that Edge Functions can reuse, with the same fallback as the receipt.

Create `supabase/functions/_shared/ride-vehicle.test.ts`:

```ts
import { describe, expect, it } from 'vitest';
import { rideVehiclePlate, type RideVehicleFrom } from './ride-vehicle';

type Answer = { data: unknown; error: { code?: string; message: string } | null };

// A fake client: rides answers the vehicle_id query; vehicles filters an in-memory table by the
// eq() calls it receives.
function client(rideAnswer: Answer, vehicles: { id: string; driver_id: string; is_active: boolean; plate_number: string }[]) {
  const calls: string[] = [];
  const admin: RideVehicleFrom = (table) => {
    const filters: [string, unknown][] = [];
    const builder = {
      select(columns: string) { calls.push(`${table}.select(${columns})`); return builder; },
      eq(column: string, value: unknown) { filters.push([column, value]); calls.push(`${table}.eq(${column})`); return builder; },
      limit() { return builder; },
      async maybeSingle() {
        if (table === 'rides') return rideAnswer;
        const row = vehicles.find((v) => filters.every(([c, x]) => (v as Record<string, unknown>)[c] === x));
        return { data: row ? { plate_number: row.plate_number } : null, error: null };
      },
    };
    return builder;
  };
  return { admin, calls };
}

const RIDE = 'd0000000-0000-4000-8000-000000000003';
const DRIVER = 'b0000000-0000-4000-8000-000000000001';
const TWO_ACTIVE = [
  { id: 'moto', driver_id: DRIVER, is_active: true, plate_number: 'M111111' },
  { id: 'auto', driver_id: DRIVER, is_active: true, plate_number: 'A222222' },
];

describe('rideVehiclePlate', () => {
  it('names the vehicle the ride records, with two active vehicles of the driver', async () => {
    const { admin, calls } = client({ data: { vehicle_id: 'auto' }, error: null }, TWO_ACTIVE);
    expect(await rideVehiclePlate(admin, RIDE, DRIVER)).toBe('A222222');
    expect(calls).toContain('vehicles.eq(id)');
    expect(calls).not.toContain('vehicles.eq(driver_id)');
  });

  it('names no vehicle when the ride records none', async () => {
    const { admin, calls } = client({ data: { vehicle_id: null }, error: null }, TWO_ACTIVE);
    expect(await rideVehiclePlate(admin, RIDE, DRIVER)).toBeNull();
    expect(calls.some((c) => c.startsWith('vehicles.'))).toBe(false);
  });

  it('falls back to the driver active vehicle before 00713 (the column does not exist)', async () => {
    const { admin, calls } = client(
      { data: null, error: { code: '42703', message: 'column rides.vehicle_id does not exist' } },
      [TWO_ACTIVE[0]],
    );
    expect(await rideVehiclePlate(admin, RIDE, DRIVER)).toBe('M111111');
    expect(calls).toContain('vehicles.eq(driver_id)');
  });
});
```

Run `pnpm --filter @tricigo/api exec vitest run ride-vehicle`: it fails (the module does not exist).

Create `supabase/functions/_shared/ride-vehicle.ts`:

```ts
// ============================================================
// The plate of the vehicle that serves a ride (shared, Deno)
// ============================================================
// Migration 00713 records it in rides.vehicle_id. Before 00713 the column does
// not exist (the select errors) and the driver's active vehicle is the only
// thing to show. A ride that records no vehicle names none. Callers use the
// service-role client, so RLS does not narrow anything here.
// ============================================================

interface QueryResult {
  data: unknown;
  error: { message: string } | null;
}

interface VehicleFilter {
  eq(column: string, value: unknown): VehicleFilter;
  limit(count: number): VehicleFilter;
  maybeSingle(): PromiseLike<QueryResult>;
}

/** The part of a supabase-js query builder this helper uses. */
export interface RideVehicleTable {
  select(columns: string): VehicleFilter;
}

/**
 * `(table) => admin.from(table)`. It returns unknown so the caller's client is
 * never compared with these types: the supabase-js generics make that check
 * too deep for TypeScript (TS2589).
 */
export type RideVehicleFrom = (table: 'rides' | 'vehicles') => unknown;

function plateOf(data: unknown): string | null {
  return (data as { plate_number?: string | null } | null)?.plate_number ?? null;
}

export async function rideVehiclePlate(
  from: RideVehicleFrom,
  rideId: string,
  driverId: string,
): Promise<string | null> {
  const table = (name: 'rides' | 'vehicles') => from(name) as RideVehicleTable;
  const { data: ride, error } = await table('rides').select('vehicle_id').eq('id', rideId).maybeSingle();
  if (!error) {
    const vehicleId = (ride as { vehicle_id?: string | null } | null)?.vehicle_id ?? null;
    if (!vehicleId) return null;
    const { data } = await table('vehicles').select('plate_number').eq('id', vehicleId).maybeSingle();
    return plateOf(data);
  }
  const { data } = await table('vehicles')
    .select('plate_number')
    .eq('driver_id', driverId)
    .eq('is_active', true)
    .limit(1)
    .maybeSingle();
  return plateOf(data);
}
```

Run the test again: three pass.

The helper takes `(table) => admin.from(table)` and not the client: passing the supabase-js client to a structural interface gives TS2345, and narrowing the interface gives TS2589 (the generics are too deep). A function that returns `unknown` is never compared.

In `supabase/functions/broadcast-emergency/index.ts`, add `import { rideVehiclePlate } from '../_shared/ride-vehicle.ts';` next to the other `_shared` imports, and replace the vehicles read inside the `Promise.all` and the line that cleans it:

```ts
          const [{ data: du }, plate] = await Promise.all([
            admin.from('users').select('full_name').eq('id', driverUserId).maybeSingle(),
            rideVehiclePlate((table) => admin.from(table), ride.id, ride.driver_id),
          ]);
          driverName = smsPersonName(du?.full_name);
          vehiclePlate = cleanSmsField(plate, 15);
```

Type-check the function without Deno (CLAUDE.md, "Un `index.ts` entero también se puede chequear sin Deno"): first on the file before the change, to have its baseline, then after; the change must not add a diagnostic. `pnpm check:ef-types` runs in CI.

- [ ] **Step 9: Commit**

```bash
git add supabase/functions/_shared/ride-vehicle.ts supabase/functions/_shared/ride-vehicle.test.ts supabase/functions/broadcast-emergency/index.ts
git commit -m "fix(sos): name the vehicle the ride records in the SOS message (00713)"
```

---

### Task 5: Whole-repo checks

**Files:** none.

- [ ] **Step 1: Types, tests, lint, migration guards**

```bash
pnpm check-types
pnpm --filter @tricigo/api test
pnpm lint
pnpm check:migration-grants
pnpm review:areas
```
Expected: the first four pass. `review:areas` lists the areas this branch touches (at least dispatch, access, schema and edge-functions): read `docs/review/general.md` and each listed area's file, and check each point against the rehearsal and the tests.

- [ ] **Step 2: Run the area reviewers**

Dispatch the read-only agents for the listed areas (`reviewer-dispatch`, `reviewer-access`, `reviewer-schema`, `reviewer-edge-functions`) on the branch. Fix what they find with a new commit each, and rerun Tasks 2 to 4 if the migration changes.

---

### Task 6: Rehearsal in prod, rolled back

**Files:** none (a scratch file in the session's scratchpad).

- [ ] **Step 1: Build the probe**

Write `<scratchpad>/00713-prod-probe.sql`: the whole migration file pasted between `$mig$` delimiters (the migration uses no `$mig$` tag, so it is safe), followed by checks with the QA accounts of CLAUDE.md (§ "Rondas de prueba en el emulador"), ending in an exception that rolls everything back:

```sql
DO $probe$
DECLARE
  v_res jsonb := '{}';
  v_ride uuid := gen_random_uuid();
  v_qa_rider constant uuid := 'ebdf285e-5016-4a86-9d52-013da2eadb25';   -- QA Pasajero
  v_qa_moto  constant uuid := '2cde9fb0-8d2c-4a4d-9d3f-5310a3771a3f';   -- QA Moto (driver_profiles.id)
  v_veh uuid;
  v_old uuid;
  v_new uuid;
  v_admin uuid;
  v_moto_user uuid;
  v_tok text;
  v_plate text;
  v_seen text;
  v_expected text;
BEGIN
  IF md5($mig$<paste supabase/migrations/00713_vehicle_on_ride.sql here, unchanged>$mig$) <> '<md5 of the file>' THEN
    RAISE EXCEPTION 'PROBE the pasted migration is not the file';
  END IF;
  EXECUTE $mig$<the same text>$mig$;

  v_res := v_res || jsonb_build_object(
    'rides_with_vehicle', (SELECT count(*) FROM public.rides WHERE vehicle_id IS NOT NULL),
    'missing', (SELECT count(*) FROM public.rides r WHERE r.driver_id IS NOT NULL AND r.vehicle_id IS NULL
                  AND EXISTS (SELECT 1 FROM public.vehicles v WHERE v.driver_id = r.driver_id AND v.is_active)),
    'md5', (SELECT jsonb_object_agg(p.proname, md5(p.prosrc) || '/' || length(p.prosrc)) FROM pg_proc p
            WHERE p.proname IN ('get_shared_ride_by_token', 'get_public_delivery_by_token',
                                'admin_list_deliveries', 'admin_active_ride_context')));

  -- A ride of QA Pasajero offered only to QA Moto (CLAUDE.md "Sembrar un viaje de prueba"):
  -- created scheduled so dispatch_ride does not run, then unscheduled.
  INSERT INTO public.rides (id, customer_id, service_type, status, payment_method,
    pickup_location, pickup_address, dropoff_location, dropoff_address,
    estimated_fare_cup, estimated_distance_m, estimated_duration_s, passenger_count, ride_mode, scheduled_at)
  VALUES (v_ride, v_qa_rider, 'moto_standard', 'searching', 'cash',
    ST_SetSRID(ST_MakePoint(-82.3597, 23.1352), 4326)::geography, 'Capitolio',
    ST_SetSRID(ST_MakePoint(-82.3830, 23.1430), 4326)::geography, 'Hotel Nacional',
    (SELECT min_fare_cup FROM public.service_type_configs WHERE slug = 'moto_standard') + 100,
    3000, 600, 1, 'passenger', now() + interval '1 hour');
  UPDATE public.rides SET scheduled_at = NULL, is_scheduled = false WHERE id = v_ride;
  INSERT INTO public.ride_offers (ride_id, driver_profile_id, composite_score, distance_m, expires_at)
  VALUES (v_ride, v_qa_moto, 0.7, 500, now() + interval '2 minutes');
  SELECT vehicle_id INTO v_veh FROM public.ride_offers WHERE ride_id = v_ride;
  v_old := (SELECT id FROM public.vehicles WHERE driver_id = v_qa_moto AND is_active);
  v_res := v_res || jsonb_build_object('offer_vehicle_is_qa_moto', v_veh = v_old);

  -- Plan review B1: the offer expires, QA Moto's moto is replaced, and the offer is re-armed the
  -- way dispatch_ride does it (ON CONFLICT DO UPDATE without vehicle_id). Rolled back with the rest.
  INSERT INTO public.vehicles (driver_id, type, make, model, year, color, plate_number)
  VALUES (v_qa_moto, 'moto', 'Prueba', 'Reemplazo', 2024, 'Verde', 'QA0141B') RETURNING id INTO v_new;
  UPDATE public.vehicles SET is_active = false WHERE id = v_old;
  UPDATE public.ride_offers SET status = 'expired' WHERE ride_id = v_ride;
  INSERT INTO public.ride_offers (ride_id, driver_profile_id, composite_score, distance_m, expires_at)
  VALUES (v_ride, v_qa_moto, 0.7, 500, now() + interval '2 minutes')
  ON CONFLICT (ride_id, driver_profile_id) DO UPDATE
    SET status = 'pending', expires_at = EXCLUDED.expires_at, responded_at = NULL
  WHERE ride_offers.status = 'expired';
  v_res := v_res || jsonb_build_object('rearmed_offer_takes_new_vehicle',
    (SELECT vehicle_id FROM public.ride_offers WHERE ride_id = v_ride) = v_new);

  UPDATE public.rides SET driver_id = v_qa_moto, status = 'accepted', accepted_at = now() WHERE id = v_ride;
  SELECT vehicle_id, share_token INTO v_veh, v_tok FROM public.rides WHERE id = v_ride;
  SELECT vehicle_plate INTO v_plate FROM public.get_shared_ride_by_token(v_tok);
  v_res := v_res || jsonb_build_object(
    'ride_vehicle_is_offer_vehicle', v_veh = (SELECT vehicle_id FROM public.ride_offers WHERE ride_id = v_ride),
    'shared_link_plate', v_plate);

  -- admin_active_ride_context (the support page) shows the ride's vehicle. It cannot run in the
  -- scaffold (PostGIS and support helpers): it runs here, as any active admin, while accepted.
  SELECT id INTO v_admin FROM public.users WHERE role IN ('admin', 'super_admin') AND is_active
  ORDER BY created_at LIMIT 1;
  PERFORM set_config('request.jwt.claim.sub', v_admin::text, true);
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_admin, 'role', 'authenticated')::text, true);
  v_res := v_res || jsonb_build_object('support_vehicle_label',
    public.admin_active_ride_context(v_ride) -> 'driver' ->> 'vehicle_label');

  -- The money path does not change (area review): walk the ride to in_progress as SQL, then QA
  -- Moto completes it with the real complete_ride_and_pay. Its vehicle must stay the same.
  PERFORM set_config('request.jwt.claim.sub', '', true);
  PERFORM set_config('request.jwt.claims', '', true);
  UPDATE public.rides SET status = 'driver_en_route' WHERE id = v_ride;
  UPDATE public.rides SET status = 'arrived_at_pickup', driver_arrived_at = now() WHERE id = v_ride;
  UPDATE public.rides SET status = 'in_progress', pickup_at = now() WHERE id = v_ride;
  SELECT user_id INTO v_moto_user FROM public.driver_profiles WHERE id = v_qa_moto;
  PERFORM set_config('request.jwt.claim.sub', v_moto_user::text, true);
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_moto_user, 'role', 'authenticated')::text, true);
  PERFORM public.complete_ride_and_pay(v_ride, v_qa_moto, 3000, 600);
  PERFORM set_config('request.jwt.claim.sub', '', true);
  PERFORM set_config('request.jwt.claims', '', true);
  v_res := v_res || (SELECT jsonb_build_object(
      'completed_status', r.status, 'completed_vehicle_kept', r.vehicle_id = v_new,
      'estimated_fare_cup', r.estimated_fare_cup, 'final_fare_cup', r.final_fare_cup,
      'discount_amount_cup', r.discount_amount_cup,
      'ride_ledger_rows', (SELECT count(*) FROM public.ledger_transactions t
                           WHERE t.reference_type = 'ride' AND t.reference_id::text = r.id::text))
    FROM public.rides r WHERE r.id = v_ride);

  -- QA Pasajero sees exactly the vehicles of their rides.
  SELECT string_agg(DISTINCT vehicle_id::text, ',' ORDER BY vehicle_id::text) INTO v_expected
  FROM public.rides WHERE customer_id = v_qa_rider AND vehicle_id IS NOT NULL;
  PERFORM set_config('role', 'authenticated', true);
  PERFORM set_config('request.jwt.claim.sub', v_qa_rider::text, true);
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_qa_rider, 'role', 'authenticated')::text, true);
  SELECT string_agg(id::text, ',' ORDER BY id::text) INTO v_seen FROM public.vehicles;
  v_res := v_res || jsonb_build_object('rider_sees_only_ride_vehicles', v_seen IS NOT DISTINCT FROM v_expected);

  RAISE EXCEPTION 'PROBE %', v_res;
END
$probe$;
```

The two `<…>` markers are filled when building the file: the migration text, and its md5 computed locally (`md5sum supabase/migrations/00713_vehicle_on_ride.sql`, on the LF file).

- [ ] **Step 2: Run it through the MCP and read the result**

`execute_sql` returns the error `PROBE {...}`. Expected:
- `missing` = 0, and `rides_with_vehicle` about 126 or more;
- `md5`: the four values equal to the ones from Task 2 Step 4;
- `offer_vehicle_is_qa_moto`, `rearmed_offer_takes_new_vehicle`, `ride_vehicle_is_offer_vehicle` and `rider_sees_only_ride_vehicles` true;
- `shared_link_plate` = `QA0141B`, the replacement moto, and `support_vehicle_label` ends in `QA0141B`;
- `completed_status` = `completed`, `completed_vehicle_kept` true, `final_fare_cup` = `estimated_fare_cup − discount_amount_cup` (strict parity, no wait), and `ride_ledger_rows` ≥ 1 (the commission).

Read-only preflight, run on 2026-11-27 (area review): of the 127 rides with a driver, 0 have insurance and 0 have lat/lng columns out of sync with their geography, so the backfill does not make `trg_rides_validate_insurance` or `rides_sync_coords_trg` rewrite a row (the md5 guard would abort the apply).

The `vehicles` writes run without a JWT, which `tg_vehicles_client_guard` lets through (`IF auth.uid() IS NULL OR public.is_admin() … RETURN NEW`, read from prod on 2026-11-27).

Then confirm by object that nothing stayed (`SELECT column_name FROM information_schema.columns WHERE table_name = 'rides' AND column_name = 'vehicle_id'` gives no row). The block sends nothing out: every push or SMS a trigger queues is rolled back with it (QA accounts have SMS off).

---

### Task 7: PR, merge, apply, document

**Files:**
- Modify: `CLAUDE.md`

- [ ] **Step 1: Push and open the PR** (with the owner's OK for the push)

```bash
git push -u origin feat/multi-vehicle-drivers
```
The PR description follows `.github/pull_request_template.md`: how it was validated with the output (`run.sh none` failing, `run.sh` passing, the CRLF run, `negative.sh`, vitest, `check-types`), the areas from `review:areas`, "Native: none (packages/api and packages/types only, JS; reaches installed apps by OTA)", "Edge Function `broadcast-emergency` to redeploy after the merge", and "Migration 00713: not applied; the code reads with or without it". The PR includes the spec and this plan. It needs the `Cross-review: <verdict> <id> <sha>` line (required for review areas since 2026-11-22), from `cross-review-tricigo` run on the commits before the push.

- [ ] **Step 2: Apply the migration** (with the owner's OK for this migration)

By MCP `apply_migration`, name `00713_vehicle_on_ride`. It has no `DROP`, `DELETE` or `TRUNCATE`, so it should not wait for an approval in the app. Then verify by object: the two columns and FKs, the two triggers enabled, the four readers with the md5 from Task 2 Step 4 and no `\r` in them, `v_select` with `vehicle_id`, the four new functions (`_driver_vehicle_for_service`, `_vehicle_serves_ride` and the two trigger functions) not executable by `anon`/`authenticated`.

- [ ] **Step 3: Document in CLAUDE.md, on the same branch**

`CLAUDE.md` is not in a review area, so this commit does not make the `Cross-review:` line stale (check with `pnpm review:areas` and `line --strict` of the cross-review skill before pushing). Add a section under "Operación: deploys, migraciones y merges", in the same style as the others:

```markdown
### Cada viaje guarda su vehículo (00713, 2026-11-26)

`rides.vehicle_id` y `ride_offers.vehicle_id` dicen con qué vehículo es cada viaje y cada oferta. Los llenan dos triggers (`rides_set_vehicle`, `ride_offers_set_vehicle`) con `_driver_vehicle_for_service(conductor, servicio)`: el vehículo activo del tipo exacto primero (un viaje Auto prefiere el Auto al Confort) y, si no hay, cualquier vehículo activo. Cubre todo camino que pone un conductor (aceptar, soporte, el reclamo de 00686, las liberaciones) sin tocar `accept_ride_v2` ni el despacho.

- **Una oferta se recalcula cuando se rearma** (vuelve a `pending`, por el `ON CONFLICT DO UPDATE` de `dispatch_ride` o por soporte) y conserva su vehículo solo si sigue sirviendo al viaje: activo y de un tipo del servicio actual (`_vehicle_serves_ride`; soporte puede cambiar el servicio antes de rearmar).
- **Un conductor nuevo en el viaje** recibe el vehículo de su oferta si sigue sirviendo y, si no, el del helper: una oferta vieja nunca pone en el viaje un vehículo reemplazado ni de otro tipo. **Un viaje que conserva su conductor conserva el vehículo que guardó**, aunque ya no esté activo (historial), y queda sin vehículo si ese vehículo se borra. `anonymize_old_rides` borra `driver_id` y con él `vehicle_id`.
- **Un viaje creado con el JWT de un usuario nace sin vehículo**, diga lo que diga el INSERT: `v_select` confía en esta columna. No depende del orden con `rides_normalize_scheduling`.
- **El pasajero lee solo los vehículos guardados en sus viajes** (`v_select`). Las apps instaladas sin la entrega 1 buscan el vehículo por `driver_id` + `is_active` + `limit 1`, o sea el vehículo elegido del conductor. Como el conductor tiene un solo vehículo elegido y no lo puede cambiar con un viaje en curso, durante el viaje esas apps aciertan; en un viaje viejo muestran el vehículo elegido hoy si el pasajero también viajó en él, o ninguno.
- **El SOS, el recibo y la pantalla del viaje leen el vehículo del viaje:** `broadcast-emergency` con `_shared/ride-vehicle.ts`, `getReceiptData` y `getRideWithDriver`. Usan el vehículo activo del conductor solo si la columna no existe (42703); con cualquier otro error no muestran chapa.
- **Cuatro funciones leen el vehículo del viaje:** `get_shared_ride_by_token`, `get_public_delivery_by_token`, `admin_list_deliveries` y `admin_active_ride_context` (md5 tras 00713: <the four values>). Una migración que las redefina parte de estos cuerpos y sigue leyendo `rides.vehicle_id`. `get_public_delivery_by_token` y `admin_list_deliveries` no tienen ningún `CREATE` en `supabase/migrations/` (se crearon a mano): su cuerpo de antes de 00713 está en `supabase/tests/00713/scaffold.sql`.
- **`rides_set_vehicle` va después de `rides_client_write_guard`**, que tiene que seguir siendo el primer trigger BEFORE UPDATE de `rides` (00634), y que no deja escribir `vehicle_id` a los clientes. El autochequeo de 00713 falla si esa guarda agrega `vehicle_id` a su lista o deja de comparar la fila entera.
- **La migración bloquea `vehicles` antes que `rides`:** una lectura de `vehicles` del pasajero bloquea `vehicles` y después `rides` (por `v_select`); en el orden inverso, la aplicación chocaba con esa lectura (bloqueo mutuo reproducido en la revisión).
- Ensayo: `supabase/tests/00713/run.sh` y `negative.sh`. Es la entrega 1 de `docs/superpowers/specs/2026-11-26-multi-vehicle-drivers-design.md`.
- **Estado: aplicada en prod el <fecha>** por MCP (`<version>`), verificada por objeto.
```

```bash
git add CLAUDE.md
git commit -m "docs: record that every ride records its vehicle (00713)"
git push
```

- [ ] **Step 4: Merge** (with the owner's OK for this PR)

```bash
gh pr merge <number> --squash --delete-branch
```

- [ ] **Step 5: Redeploy `broadcast-emergency`** (with the owner's OK for this deploy)

Before, compare what is deployed with master (`npx supabase@2.122.0 functions download --use-api broadcast-emergency`): a redeploy ships everything master changed in that function. Deploy from an LF export of master that includes `supabase/functions`, `supabase/config.toml` and `supabase/templates` (CLAUDE.md, § "CLI de Supabase"), with `verify_jwt = false` as in `config.toml`. Then download it again and compare with master file by file. The function works with or without 00713, so the order against the migration does not matter.

- [ ] **Step 6: OTA of the passenger app**

Task 4 is JS in `packages/api`: it reaches the installed passenger apps with an OTA on their runtime (owner's call, as every OTA). Until then, the installed apps read the vehicle through the `driver_id` query, which is right while every driver has one active vehicle.

## Plan review

`cross-plan-tricigo`, work id `multi-vehicle-1-plan`, Codex as reviewer (runner state in `.git/cross-review/multi-vehicle-1-plan/` of the main checkout).

**Round 1 (2026-11-27, plan at faf66d7f): BLOQUEADO.** Codex ran the API suite (1820 tests), the API type check, `check:migration-grants` and the reviewer commands of this plan, all passing; no Postgres was available to it either, so its SQL probes were structural or simulated in memory.

- **B1 (P1), re-armed offers kept the old vehicle.** The offer trigger ran only on INSERT, `dispatch_ride` re-arms with `ON CONFLICT DO UPDATE` without `vehicle_id` (00524) and support with plain UPDATEs (00628), and `tg_rides_set_vehicle` took the offer's vehicle without checking it was still active. A vehicle replaced between an expired offer and its re-arm (a re-registration under 00650 deactivates the older one) ended up on the ride. Fixed: the offer trigger also runs on `UPDATE OF status` when the offer goes back to `pending` and keeps its vehicle only while active; a new driver on a ride gets the offer's vehicle only while active, else the helper; a ride that keeps its driver keeps what it recorded (history). New rehearsal cases T18 (dispatch re-arm), T19 (support re-arm), T20 (offer older than the migration), T21 (stale pending offer), T22 (history), a self-check that the offer trigger covers `UPDATE OF status` with its negative test N4, and a re-arm in the prod probe.
- **R1 (P2), the promise about installed passenger apps was false.** With two active vehicles of the same driver that the passenger rode both, their `driver_id` + `is_active` + `limit 1` query can return the other one; RLS cannot know which ride it is for. Fixed in the text (Architecture, the migration comment, CLAUDE.md, the spec) and as a precondition: delivery 3 starts only when those builds are gone (`app_opens`) or behind a forced minimum version (§ "Before a driver can have two vehicles"). T3 now covers two rides of the same passenger and driver with different vehicles (T3, T3b, T3c) and a replaced, inactive vehicle (T3d).
- **R2 (P2), the SOS message read the plate by driver.** `broadcast-emergency` reads it with the service role, outside `v_select`. Fixed in this delivery: `_shared/ride-vehicle.ts` with tests (Task 4 Step 8) and the redeploy (Task 7 Step 5).

Found while preparing round 1, before Codex saw the plan: the passenger receipt (`getReceiptData`) also read the plate by driver; added as Task 4 Step 6.

**Round 2 (2026-11-27, plan at 00c6b2b3): FIX_CONFIRMADO.** Codex checked B1 only, as round 2 does: the re-arm on `UPDATE OF status`, the active-vehicle check on assignment, the kept history and the acceptance cases T18 to T22, plus an in-memory model of the predicates with extra cases (an expired offer with a NULL vehicle, an intermediate `expired` that keeps the vehicle, no active replacement). It ran `ride.test.ts` (151 passed) and `check:migration-grants` again. R1 and R2 were reservations and were not re-evaluated; their fixes are the ones listed above. No SQL of this plan has run on Postgres yet: that is Tasks 1, 2 and 6.

## Area reviews of the code (2026-11-27)

After Tasks 1 to 4, the five area reviewers (`reviewer-schema`, `reviewer-dispatch`, `reviewer-access`, `reviewer-edge-functions`, `reviewer-money`) read the branch at ee52eeee. None found a P0 or P1. What changed because of them (the repository is the source of truth from here: the code blocks of Tasks 1, 2 and 4 above are the reviewed plan, and the files grew past them):

- **Dispatch P2, a kept vehicle of the wrong type.** Support can change a ride's service and then re-arm its offers; the offer and the ride kept a vehicle that was active but no longer served the new service. New `_vehicle_serves_ride(vehicle, driver, service)` (active, the driver's, a type of `_vehicle_types_for_service`); both triggers use it. Test T25.
- **Access P2, the INSERT trusted `vehicle_id`.** `v_select` lets a passenger read the vehicles recorded on their rides, and on INSERT the trigger kept any active vehicle of the named driver. Only `rides_normalize_scheduling` clearing `driver_id` first (by trigger name order) stopped a passenger from reading any driver's plate. Now a ride created with a user's JWT starts without a vehicle, and an INSERT without a JWT ignores the given `vehicle_id`. The scaffold has the live 00634 guard (md5 checked) instead of a stub, and a self-check fails if that guard lets clients write `vehicle_id` (negative test N5). Tests T23 (client UPDATE refused) and T24 (client INSERT).
- **Schema and dispatch P3, deadlock at apply.** `LOCK TABLE public.vehicles IN ACCESS EXCLUSIVE MODE` first: a passenger read of `vehicles` locks `vehicles` and then `rides`, and the migration took them in the other order (reproduced by two reviewers).
- **Access, schema and dispatch P3, deleting a vehicle.** `ON DELETE SET NULL` fired the ride trigger with the same driver, which then picked another vehicle. Now a ride that recorded a vehicle keeps it or, if it is gone, keeps none. Test T27.
- **Access P3, the admin readers never ran.** `admin_list_deliveries` now runs in the rehearsal as an admin (T26: before 00713 it listed the delivery once per active vehicle of the driver). `admin_active_ride_context` needs PostGIS and the support helpers, so it runs in the prod probe (Task 6).
- **Edge Functions P3s.** The SOS helper uses the driver's active vehicle only while the column does not exist (42703); any other error gives no plate (the receipt too), with a log line. It checks the ride still has the same driver, and its call is wrapped in `.catch(() => null)`. New handler test `broadcast-emergency/index.test.ts` with the real supabase-js and a stubbed fetch: 4 of its 7 cases fail on master's `index.ts`. Not changed: the double period after a name with no plate ("Carlos H..") comes from `buildSosSmsBody` and predates this branch.
- **Money P3s.** No money function reads `vehicles` or `vehicle_id`, and the backfill reaches no money trigger (reviewer probe). The prod probe now completes the QA ride with the real `complete_ride_and_pay`, and the read-only preflight of the backfill gave 0 rows.
- **Schema P3, two readers without a CREATE in git.** Written down in the CLAUDE.md section; capturing their full bodies as migrations is left for a follow-up.

Mutations of the final migration, each removing one guard (the offer's vehicle check on accept, the re-arm check, the same-driver branch, the re-arm branch, the JWT check on INSERT, the type check, the deleted-vehicle branch): every one makes the rehearsal fail.

## Code review (cross-review-tricigo)

Work id `multi-vehicle-1`, Codex as reviewer, range from the merge base 23fdd067.

**Round 1 (2026-11-27, at bf3700be): BLOQUEADO.** B1 (P1): with the same driver and no recorded vehicle, `tg_rides_set_vehicle` picked one. A passenger's no-op UPDATE (`SET vehicle_id = NULL` when it was already NULL, or `SET driver_id = driver_id`), which the 00634 guard lets through because nothing changes, tied a ride whose vehicle had been deleted to the driver's replacement, and `v_select` then showed that plate. Codex reproduced it on the scaffold. Everything else it ran passed (lint, types, 1841 API tests, imports, grants, RED/GREEN, negative tests, CRLF); `check:ef-types` was inconclusive for lack of Deno.

**Fix (e76f9762):** the same-driver branch never picks a vehicle; only a new driver reaches the offer/helper lookup. Test T28 repeats the reproduction, and mutation M8 (the round 1 branch) fails it.

**Between the rounds:** the model changed (one chosen vehicle, up to 3; 9b08d1ae, ffe2824e) and the migration was renumbered from 00707 to 00713 (84d49c7a).

**Round 2 (2026-12-03, range bf3700be..84d49c7a): FIX_CONFIRMADO.** Codex ran the round 1 code against T28 (it fails) and the fix (it passes), with the backfill and new-driver assignments still passing. No new findings. Line for the PR:

```
Cross-review: FIX_CONFIRMED multi-vehicle-1 84d49c7a9063a56aa84661fd8a3c27287b814375
```
