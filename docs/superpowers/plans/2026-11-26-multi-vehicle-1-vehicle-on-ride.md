# Multi-vehicle drivers, delivery 1: the ride records its vehicle — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** every ride offer and every ride record the vehicle that serves it, and the passenger, the shared tracking link, the delivery link and the admin read that vehicle instead of "an active vehicle of the driver".

**Architecture:** two nullable columns (`rides.vehicle_id`, `ride_offers.vehicle_id`) filled by two SECURITY DEFINER triggers that use one helper (`_driver_vehicle_for_service`), so every path that sets a driver (accept, support assignment, reclaim, release) is covered without touching `accept_ride_v2`, `dispatch_ride` or `find_best_drivers`. Four reader functions are patched in place (md5-guarded) and the `v_select` policy is altered so a passenger can only read the vehicles of their own rides, which also fixes the installed passenger apps. Two TypeScript changes, in `rideService.getRideWithDriver` and in the passenger receipt (`getReceiptData`).

**Tech Stack:** Postgres 17 (Supabase), plpgsql, the migration rehearsal harness (`supabase/tests/`), TypeScript, vitest.

**Spec:** `docs/superpowers/specs/2026-11-26-multi-vehicle-drivers-design.md` (delivery 1). Deliveries 2 and 3 get their own plans once this one is applied, because they start from the bodies this one changes.

**Review before code:** this plan touches dispatch (`ride_offers`) and access (`v_select`). CLAUDE.md asks for `cross-plan-tricigo` on it before implementing. The `cross-review` runner and Codex were installed on this PC (Luis Manuel's) on 2026-11-27; the review result goes in the "Plan review" section at the end.

**Measured in prod on 2026-11-26** (the numbers the migration and the tests rely on):
- 340 approved drivers, each with exactly one active vehicle; 126 rides with a driver out of 453.
- Live bodies (md5 of `prosrc` / length): `get_shared_ride_by_token(text)` `1d7c2393b23815fdcc7f32060444cde9`/1037, `get_public_delivery_by_token(text)` `fcc1b33723bb0b9bbd2368db29021873`/1042, `admin_list_deliveries(text,text,text,timestamptz,timestamptz,integer,integer)` `c065b9a2ca22fbecf51eec77fb18aa37`/2383, `admin_active_ride_context(uuid)` `200497cb339a889966af5794ddda2fad`/5609, `_vehicle_types_for_service(text)` `5299ab645064c495257109e7e53c6e4e`/554.
- The text to replace appears exactly once in the first three (`ON v.driver_id = r.driver_id AND v.is_active = true` in the first, `... = TRUE` in the other two) and exactly twice in `admin_active_ride_context` (`v.driver_id = dp.id AND v.is_active ORDER BY v.created_at DESC LIMIT 1`). `admin_active_ride_context` declares `v_ride public.rides%ROWTYPE` and fills it with `SELECT *`.
- BEFORE UPDATE triggers of `rides`, by name: `rides_client_write_guard` first (00634 requires it), `rides_enforce_active_city`, `rides_finish_state_reset`, `rides_sync_coords_trg`, `rides_validate_promo_discount`, `trg_*`. `enforce_ride_update_columns` is a deny list and does not mention `vehicle_id`. `rides_client_write_guard` is an allow list without `vehicle_id`, so a client cannot write it.

**Re-measured on 2026-11-27, before the plan review:** the five md5 values above are unchanged; 00707 is still free (master ends at 00704, open PRs hold 00705, 00706, 00662, 00569); 471 approved drivers, none with two or more active vehicles; 127 rides with a driver out of 458, none whose driver lacks an active vehicle. Functions whose body updates `rides` and assigns `driver_id` (regex over `prosrc`): `_reclaim_released_ride`, `accept_ride_v2`, `admin_assign_ride_to_driver`, `admin_release_active_ride`, `anonymize_old_rides`, `complete_ride_and_pay`, `release_rides_from_dead_drivers`, `update_ride_status_v2`, all SECURITY DEFINER. Functions that insert into `ride_offers`: `dispatch_ride`, `admin_offer_ride_to_driver`.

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
# The rehearsal template the plan copies, and the suites that pass today.
ls supabase/tests/_template/
pnpm --filter @tricigo/api exec vitest run src/services/__tests__/ride.test.ts   # 151 passed on 2026-11-27
pnpm -s check:migration-grants                                                   # passes on 2026-11-27
```

## Files

- Create: `supabase/migrations/00707_vehicle_on_ride.sql` — the migration.
- Create: `supabase/tests/00707/run.sh` — copy of `supabase/tests/_template/run.sh`.
- Create: `supabase/tests/00707/scaffold.sql` — the live objects the migration touches, with test data.
- Create: `supabase/tests/00707/tests.sql` — the checks.
- Create: `supabase/tests/00707/negative.sh` — negative tests of the migration's self-checks.
- Modify: `packages/types/src/ride.ts` (`interface Ride`, after `driver_id`).
- Modify: `packages/api/src/services/ride.service.ts` (`getRideWithDriver`, the "Fetch vehicle" block, around line 1145, and `getReceiptData`, the passenger plate, around line 2834).
- Modify: `packages/api/src/services/__tests__/ride.test.ts` (new `describe` at the end).
- Modify: `CLAUDE.md` (a short section after the migration is applied).

---

### Task 0: Preflight

**Files:** none.

- [ ] **Step 1: Work in the worktree of the branch**

```bash
cd "C:/SENORES/TriciGo-actual/.claude/worktrees/multi-vehicle-drivers"
git branch --show-current
```
Expected: `feat/multi-vehicle-drivers`.

- [ ] **Step 2: Confirm 00707 is still free**

```bash
git fetch origin master -q
git ls-tree origin/master supabase/migrations/ | awk -F'\t' '{print $2}' | sort -r | head -5
for pr in $(gh pr list --state open --json number --jq '.[].number'); do gh pr view $pr --json files --jq '.files[].path' | grep supabase/migrations && echo "  ^ #$pr"; done
```
Expected: master ends at `00704`, open PRs hold `00705`, `00706`, `00662`, `00569`. If anything holds `00707`, use the next free number everywhere in this plan (file names, the `00707:` prefixes in messages, `supabase/tests/<number>/`).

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
- Create: `supabase/tests/00707/run.sh`
- Create: `supabase/tests/00707/scaffold.sql`
- Create: `supabase/tests/00707/tests.sql`

- [ ] **Step 1: Copy the template runner**

```bash
mkdir -p supabase/tests/00707
cp supabase/tests/_template/run.sh supabase/tests/00707/run.sh
chmod +x supabase/tests/00707/run.sh
```

- [ ] **Step 2: Capture the five live function definitions**

Run through the Supabase MCP (`execute_sql`, read-only) the query in `scripts/sql/live-definitions.sql`, with its first CTE replaced by:

```sql
WITH names(name) AS (VALUES ('public._vehicle_types_for_service'), ('public.get_shared_ride_by_token'),
  ('public.get_public_delivery_by_token'), ('public.admin_list_deliveries'), ('public.admin_active_ride_context')),
```

Keep the `definition` column of the five `function` rows. Check that their `md5` column matches the md5/length list at the top of this plan; if one differs, prod changed since 2026-11-26: stop and update the migration's guard values (Task 2) after reading what changed.

- [ ] **Step 3: Write `supabase/tests/00707/scaffold.sql`**

The five definitions from Step 2 go where the file says, in the order shown. Each one ends in `$function$` with no semicolon: add `;` after each (CLAUDE.md, "el texto de `pg_get_functiondef` termina en `$function$` sin punto y coma"). Creating a plpgsql function compiles its declarations: if `admin_list_deliveries` or `admin_active_ride_context` fails because a `%TYPE` or `%ROWTYPE` names a table or column the scaffold lacks, add that column (or a minimal table) above, never edit the pasted body.

```sql
-- Scaffold of the rehearsal of migration 00707: the objects the migration touches, copied from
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
-- first: moto, auto, confort. Driver b…02 has one triciclo.
INSERT INTO public.users (id, full_name) VALUES
  ('a0000000-0000-4000-8000-000000000001', 'Pasajera Uno'),
  ('a0000000-0000-4000-8000-000000000002', 'Chofer Uno'),
  ('a0000000-0000-4000-8000-000000000003', 'Chofer Dos'),
  ('a0000000-0000-4000-8000-000000000004', 'Pasajero Dos');
INSERT INTO public.driver_profiles (id, user_id, rating_avg) VALUES
  ('b0000000-0000-4000-8000-000000000001', 'a0000000-0000-4000-8000-000000000002', 4.8),
  ('b0000000-0000-4000-8000-000000000002', 'a0000000-0000-4000-8000-000000000003', 4.5);
INSERT INTO public.vehicles (id, driver_id, type, make, model, year, color, plate_number, created_at) VALUES
  ('c0000000-0000-4000-8000-000000000001', 'b0000000-0000-4000-8000-000000000001', 'moto', 'Honda', 'CG', 2018, 'Rojo', 'M111111', '2026-01-01'),
  ('c0000000-0000-4000-8000-000000000002', 'b0000000-0000-4000-8000-000000000001', 'auto', 'Lada', '2107', 1990, 'Blanco', 'A222222', '2026-02-01'),
  ('c0000000-0000-4000-8000-000000000003', 'b0000000-0000-4000-8000-000000000001', 'confort', 'Kia', 'Rio', 2015, 'Gris', 'C333333', '2026-03-01'),
  ('c0000000-0000-4000-8000-000000000004', 'b0000000-0000-4000-8000-000000000002', 'triciclo', 'Local', 'Electrico', 2022, 'Azul', 'T444444', '2026-01-15');
-- d…01: a finished Confort ride of passenger a…01 with driver b…01 (backfill: the Confort).
-- d…02: an Auto ride of a…01 still searching.
-- d…03: a delivery (cargo) of passenger a…04 with driver b…01 on an Auto service (backfill: the Auto).
INSERT INTO public.rides (id, customer_id, driver_id, service_type, status, ride_mode, share_token) VALUES
  ('d0000000-0000-4000-8000-000000000001', 'a0000000-0000-4000-8000-000000000001', 'b0000000-0000-4000-8000-000000000001', 'auto_confort', 'completed', 'passenger', 'tok-old'),
  ('d0000000-0000-4000-8000-000000000002', 'a0000000-0000-4000-8000-000000000001', NULL, 'auto_standard', 'searching', 'passenger', NULL),
  ('d0000000-0000-4000-8000-000000000003', 'a0000000-0000-4000-8000-000000000004', 'b0000000-0000-4000-8000-000000000001', 'auto_standard', 'in_progress', 'cargo', 'tok-cargo');
INSERT INTO public.delivery_details (ride_id, recipient_name) VALUES
  ('d0000000-0000-4000-8000-000000000003', 'Destinataria');

RESET ROLE;
```

- [ ] **Step 4: Write `supabase/tests/00707/tests.sql`**

```sql
-- Checks of the rehearsal of 00707. Each check that does not hold inserts a row into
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
END
$t$;

-- T3 a passenger reads only the vehicles of their own rides, also with the query shape of the
-- installed passenger apps (driver_id + is_active + limit 1).
DO $t$
DECLARE v_all text; v_one text;
BEGIN
  PERFORM set_config('role', 'authenticated', true);
  PERFORM set_config('request.jwt.claim.sub', 'a0000000-0000-4000-8000-000000000004', true);
  SELECT string_agg(plate_number, ',' ORDER BY plate_number) INTO v_all FROM public.vehicles;
  IF v_all IS DISTINCT FROM 'A222222' THEN
    PERFORM rehearsal.fail('T3 a passenger reads only the vehicles of their rides', v_all);
  END IF;
  SELECT plate_number INTO v_one FROM public.vehicles
  WHERE driver_id = 'b0000000-0000-4000-8000-000000000001' AND is_active LIMIT 1;
  IF v_one IS DISTINCT FROM 'A222222' THEN
    PERFORM rehearsal.fail('T3b the installed apps'' query returns the ride''s vehicle', v_one);
  END IF;
END
$t$;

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
```

- [ ] **Step 5: Run the rehearsal without the migration**

```bash
bash supabase/tests/00707/run.sh none
```
Expected: exit 1 with at least `FAIL T1 …`, `FAIL T2 backfill (no column)`, `FAIL T3 …`, `FAIL T5 …` or `FAIL T6 …`, `FAIL T7 triggers (no column)`, `FAIL T14 …`, `FAIL T15 …`, `FAIL T17 …`. Exit 2 means the scaffold failed: fix it (most often a pasted body without its `;`, or an md5 mismatch).

- [ ] **Step 6: Commit**

```bash
git add supabase/tests/00707/
git commit -m "test(migrations): rehearsal for the ride recording its vehicle (00707)"
```

---

### Task 2: The migration

**Files:**
- Create: `supabase/migrations/00707_vehicle_on_ride.sql`

- [ ] **Step 1: Write the migration**

```sql
-- 00707: every ride offer and every ride record the vehicle that serves it, and the passenger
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
-- 3. Triggers fill the columns. ride_offers: on INSERT. rides: on INSERT and whenever driver_id or
--    vehicle_id is written (accept_ride_v2, support assignment, the 00686 reclaim, the dead-driver
--    release, admin edits), with the vehicle of that driver's offer first, then the helper. A
--    vehicle that is not the driver's is replaced; a ride without a driver has no vehicle.
-- 4. Backfill of the rides with a driver (126 on 2026-11-26) with his current vehicle, which is what
--    the passenger sees today. The block aborts if anything else in rides changed.
-- 5. In-place patches, md5-guarded, of the four functions that read "an active vehicle of the
--    driver": get_shared_ride_by_token, get_public_delivery_by_token, admin_list_deliveries and
--    admin_active_ride_context read the ride's vehicle. A later CREATE OR REPLACE of any of them
--    has to keep reading rides.vehicle_id.
-- 6. v_select: a passenger reads only the vehicles of their own rides (was: every vehicle of every
--    driver they rode with). The installed passenger apps read vehicles by driver_id + is_active +
--    limit 1; with this policy that query returns the ride's vehicle.
--
-- Rehearsal: supabase/tests/00707/run.sh and negative.sh.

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
  '00707: the vehicle that serves the ride. Written by tg_rides_set_vehicle; clients cannot write it.';
COMMENT ON COLUMN public.ride_offers.vehicle_id IS
  '00707: the vehicle the offer is for. Written by tg_ride_offers_set_vehicle.';

-- 2. The helper.
CREATE OR REPLACE FUNCTION public._driver_vehicle_for_service(p_driver_id uuid, p_service_type text)
RETURNS uuid
LANGUAGE sql
STABLE
SET search_path = ''
AS $fn$
  -- 00707: the vehicle a driver uses for a service. Exact type first (the order of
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
  -- 00707: an offer records the vehicle it is for.
  IF NEW.vehicle_id IS NULL OR NOT EXISTS (
       SELECT 1 FROM public.vehicles v
       WHERE v.id = NEW.vehicle_id AND v.driver_id = NEW.driver_profile_id) THEN
    NEW.vehicle_id := public._driver_vehicle_for_service(
      NEW.driver_profile_id,
      (SELECT r.service_type FROM public.rides r WHERE r.id = NEW.ride_id));
  END IF;
  RETURN NEW;
END
$fn$;
REVOKE ALL ON FUNCTION public.tg_ride_offers_set_vehicle() FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE TRIGGER ride_offers_set_vehicle
  BEFORE INSERT ON public.ride_offers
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
  -- 00707: a ride records the vehicle of its driver. Fires on INSERT and when driver_id or
  -- vehicle_id is written, so accept_ride_v2, support assignments, the 00686 reclaim and the
  -- releases are all covered. Named rides_set_vehicle so it sorts after rides_client_write_guard,
  -- which must stay the first BEFORE UPDATE trigger (00634) and does not let clients write
  -- vehicle_id.
  IF NEW.driver_id IS NULL THEN
    NEW.vehicle_id := NULL;
    RETURN NEW;
  END IF;
  IF NEW.vehicle_id IS NOT NULL AND EXISTS (
       SELECT 1 FROM public.vehicles v WHERE v.id = NEW.vehicle_id AND v.driver_id = NEW.driver_id) THEN
    RETURN NEW;
  END IF;
  SELECT o.vehicle_id INTO v_offer_vehicle
  FROM public.ride_offers o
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
    RAISE EXCEPTION '00707: the backfill changed more than rides.vehicle_id';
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
      RAISE EXCEPTION '00707: % has an unknown body (md5 %): not patched', v_row.fn, md5(v_src);
    END IF;
    IF (length(v_src) - length(replace(v_src, v_row.old_txt, ''))) / length(v_row.old_txt) <> v_row.n THEN
      RAISE EXCEPTION '00707: % does not contain "%" exactly % time(s)', v_row.fn, v_row.old_txt, v_row.n;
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
    RAISE EXCEPTION '00707: rides.vehicle_id and ride_offers.vehicle_id must reference vehicles ON DELETE SET NULL';
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgrelid = 'public.rides'::regclass
                 AND tgname = 'rides_set_vehicle' AND tgenabled = 'O')
     OR NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgrelid = 'public.ride_offers'::regclass
                    AND tgname = 'ride_offers_set_vehicle' AND tgenabled = 'O') THEN
    RAISE EXCEPTION '00707: a vehicle trigger is missing or disabled';
  END IF;

  SELECT tgname INTO v_first FROM pg_trigger
  WHERE tgrelid = 'public.rides'::regclass AND NOT tgisinternal AND (tgtype & 2) = 2 AND (tgtype & 16) = 16
  ORDER BY tgname LIMIT 1;
  IF v_first IS DISTINCT FROM 'rides_client_write_guard' THEN
    RAISE EXCEPTION '00707: the client write guard (00634) is not the first BEFORE UPDATE trigger of rides: %', v_first;
  END IF;

  SELECT count(*) INTO v_missing FROM public.rides r
  WHERE r.driver_id IS NOT NULL AND r.vehicle_id IS NULL
    AND EXISTS (SELECT 1 FROM public.vehicles v WHERE v.driver_id = r.driver_id AND v.is_active);
  IF v_missing > 0 THEN
    RAISE EXCEPTION '00707: % ride(s) with a driver who has a vehicle have no vehicle_id', v_missing;
  END IF;

  IF EXISTS (SELECT 1 FROM pg_proc p
             WHERE p.oid IN ('public.get_shared_ride_by_token(text)'::regprocedure,
                             'public.get_public_delivery_by_token(text)'::regprocedure,
                             'public.admin_list_deliveries(text,text,text,timestamptz,timestamptz,integer,integer)'::regprocedure,
                             'public.admin_active_ride_context(uuid)'::regprocedure)
               AND (position('v.driver_id = r.driver_id AND v.is_active' IN p.prosrc) > 0
                    OR position('v.driver_id = dp.id AND v.is_active' IN p.prosrc) > 0)) THEN
    RAISE EXCEPTION '00707: a reader still reads "an active vehicle of the driver"';
  END IF;

  SELECT pg_get_expr(polqual, polrelid) INTO v_qual FROM pg_policy
  WHERE polrelid = 'public.vehicles'::regclass AND polname = 'v_select';
  IF v_qual IS NULL OR position('vehicle_id' IN v_qual) = 0 OR position('r.driver_id' IN v_qual) > 0 THEN
    RAISE EXCEPTION '00707: v_select does not limit passengers to the vehicles of their rides: %', v_qual;
  END IF;

  FOREACH v_fn IN ARRAY ARRAY['public._driver_vehicle_for_service(uuid,text)',
                              'public.tg_rides_set_vehicle()', 'public.tg_ride_offers_set_vehicle()'] LOOP
    IF has_function_privilege('anon', v_fn, 'EXECUTE') OR has_function_privilege('authenticated', v_fn, 'EXECUTE') THEN
      RAISE EXCEPTION '00707: clients can execute %', v_fn;
    END IF;
  END LOOP;
END
$check$;

NOTIFY pgrst, 'reload schema';
```

- [ ] **Step 2: Run the rehearsal with the migration**

```bash
bash supabase/tests/00707/run.sh supabase/migrations/00707_vehicle_on_ride.sql
```
Expected: `PASS` (the runner applies it twice, so this also proves it is idempotent).

- [ ] **Step 3: Run it from a CRLF copy**

```bash
sed 's/$/\r/' supabase/migrations/00707_vehicle_on_ride.sql > "$TMP/00707_crlf.sql"
bash supabase/tests/00707/run.sh "$TMP/00707_crlf.sql"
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
git add supabase/migrations/00707_vehicle_on_ride.sql
git commit -m "feat(rides): every offer and ride record the vehicle that serves it (00707)"
```

---

### Task 3: Negative tests of the self-checks

**Files:**
- Create: `supabase/tests/00707/negative.sh`

- [ ] **Step 1: Write the script**

```bash
#!/usr/bin/env bash
# Negative tests of 00707's self-checks: each case breaks one thing the migration must refuse, and
# the migration has to fail with the expected message.
#   supabase/tests/00707/negative.sh supabase/migrations/00707_vehicle_on_ride.sql
set -u
export PGCLIENTENCODING=UTF8 LC_MESSAGES=C
DIR="$(cd "$(dirname "$0")" && pwd)"
MIG="${1:?usage: negative.sh <migration file>}"
BIN="${PGBIN:-/usr/lib/postgresql/16/bin}"
CONN=(-h "${PGHOST:-127.0.0.1}" -p "${PGPORT:-5433}" -U "${PGUSER:-pgtest}")
DB="rehearsal_00707_neg"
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

"$BIN/psql" "${CONN[@]}" -d postgres -qAt -c "DROP DATABASE IF EXISTS \"$DB\" WITH (FORCE)" >/dev/null 2>&1
exit $failed
```

- [ ] **Step 2: Run it**

```bash
chmod +x supabase/tests/00707/negative.sh
bash supabase/tests/00707/negative.sh supabase/migrations/00707_vehicle_on_ride.sql
```
Expected: three `ok N…` lines, exit 0. The CI only runs `run.sh`: say in the PR that `negative.sh` was run and paste its output (or that it could not run on this PC).

- [ ] **Step 3: Commit**

```bash
git add supabase/tests/00707/negative.sh
git commit -m "test(migrations): negative tests of 00707's self-checks"
```

---

### Task 4: The passenger reads the ride's vehicle

**Files:**
- Modify: `packages/types/src/ride.ts` (`interface Ride`)
- Modify: `packages/api/src/services/ride.service.ts` (`getRideWithDriver`, "Fetch vehicle"; `getReceiptData`, passenger plate)
- Test: `packages/api/src/services/__tests__/ride.test.ts`

- [ ] **Step 1: Write the failing tests**

Append to `packages/api/src/services/__tests__/ride.test.ts`:

```ts
describe('rideService.getRideWithDriver — the vehicle of the ride (00707)', () => {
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

  it('falls back to the driver active vehicle before 00707 (no vehicle_id column)', async () => {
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
  /** 00707: the vehicle that serves the ride (null without a driver). Absent before 00707. */
  vehicle_id?: string | null;
```

- [ ] **Step 4: Read the ride's vehicle in `getRideWithDriver`**

In `packages/api/src/services/ride.service.ts`, replace the block that starts with `// Fetch vehicle` and ends with the `if (vehicle) { … }` that fills `result.vehicle_*` by:

```ts
        // Fetch vehicle: the one that serves this ride (00707). Before 00707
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

`getReceiptData(rideId, 'passenger')` reads the plate with an embed, `driver_profiles.select('user_id, vehicles(plate_number)')`, and takes the first row: today any vehicle of the driver, after the new `v_select` any vehicle of any of the passenger's rides with that driver. Its ride select lists columns by name, so adding `vehicle_id` there would fail before 00707 (42703); the plate is read with a separate query that falls back to the embed on any error.

Append to `packages/api/src/services/__tests__/ride.test.ts`:

```ts
describe('rideService.getReceiptData — plate of the ride vehicle (00707)', () => {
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

  it('prints the plate of the vehicle the ride records', async () => {
    const { vehicleChain } = wire({ data: { vehicle_id: AUTO_ID }, error: null });
    const data = await rideService.getReceiptData(UUID.RIDE_1, 'passenger');
    expect(vehicleChain.eq).toHaveBeenCalledWith('id', AUTO_ID);
    expect(data.vehiclePlate).toBe('A222222');
  });

  it('prints no plate when the ride records no vehicle', async () => {
    wire({ data: { vehicle_id: null }, error: null });
    const data = await rideService.getReceiptData(UUID.RIDE_1, 'passenger');
    expect(data.vehiclePlate).toBeNull();
  });

  it('falls back to the driver vehicle before 00707 (the column does not exist)', async () => {
    wire({ data: null, error: { code: '42703', message: 'column rides.vehicle_id does not exist' } });
    const data = await rideService.getReceiptData(UUID.RIDE_1, 'passenger');
    expect(data.vehiclePlate).toBe('M111111');
  });
});
```

Run `pnpm --filter @tricigo/api exec vitest run src/services/__tests__/ride.test.ts -t "plate of the ride vehicle"`: the first two fail (the plate comes from the embed). If the receipt reads another table this wiring does not answer and the test throws, add that table to `wire` rather than changing the service.

In `getReceiptData`, inside `if (variant === 'passenger')`, replace the two lines that compute `vehicleArr` and `vehiclePlate` by:

```ts
      // 00707: the plate of the vehicle that served this ride. Before 00707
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
git commit -m "feat(api): the passenger reads the vehicle the ride records (00707)"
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
Expected: the first four pass. `review:areas` lists the areas this branch touches (at least dispatch, access and schema): read `docs/review/general.md` and each listed area's file, and check each point against the rehearsal and the tests.

- [ ] **Step 2: Run the area reviewers**

Dispatch the read-only agents for the listed areas (`reviewer-dispatch`, `reviewer-access`, `reviewer-schema`) on the branch. Fix what they find with a new commit each, and rerun Tasks 2 to 4 if the migration changes.

---

### Task 6: Rehearsal in prod, rolled back

**Files:** none (a scratch file in the session's scratchpad).

- [ ] **Step 1: Build the probe**

Write `<scratchpad>/00707-prod-probe.sql`: the whole migration file pasted between `$mig$` delimiters (the migration uses no `$mig$` tag, so it is safe), followed by checks with the QA accounts of CLAUDE.md (§ "Rondas de prueba en el emulador"), ending in an exception that rolls everything back:

```sql
DO $probe$
DECLARE
  v_res jsonb := '{}';
  v_ride uuid := gen_random_uuid();
  v_qa_rider constant uuid := 'ebdf285e-5016-4a86-9d52-013da2eadb25';   -- QA Pasajero
  v_qa_moto  constant uuid := '2cde9fb0-8d2c-4a4d-9d3f-5310a3771a3f';   -- QA Moto (driver_profiles.id)
  v_veh uuid;
  v_tok text;
  v_plate text;
  v_seen text;
  v_expected text;
BEGIN
  IF md5($mig$<paste supabase/migrations/00707_vehicle_on_ride.sql here, unchanged>$mig$) <> '<md5 of the file>' THEN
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
  v_res := v_res || jsonb_build_object('offer_vehicle_is_qa_moto',
    v_veh = (SELECT id FROM public.vehicles WHERE driver_id = v_qa_moto AND is_active));

  UPDATE public.rides SET driver_id = v_qa_moto, status = 'accepted', accepted_at = now() WHERE id = v_ride;
  SELECT vehicle_id, share_token INTO v_veh, v_tok FROM public.rides WHERE id = v_ride;
  SELECT vehicle_plate INTO v_plate FROM public.get_shared_ride_by_token(v_tok);
  v_res := v_res || jsonb_build_object(
    'ride_vehicle_is_offer_vehicle', v_veh = (SELECT vehicle_id FROM public.ride_offers WHERE ride_id = v_ride),
    'shared_link_plate', v_plate);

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

The two `<…>` markers are filled when building the file: the migration text, and its md5 computed locally (`md5sum supabase/migrations/00707_vehicle_on_ride.sql`, on the LF file).

- [ ] **Step 2: Run it through the MCP and read the result**

`execute_sql` returns the error `PROBE {...}`. Expected:
- `missing` = 0, and `rides_with_vehicle` about 126 or more;
- `md5`: the four values equal to the ones from Task 2 Step 4;
- `offer_vehicle_is_qa_moto`, `ride_vehicle_is_offer_vehicle` and `rider_sees_only_ride_vehicles` true;
- `shared_link_plate` = QA Moto's plate.

Then confirm by object that nothing stayed (`SELECT column_name FROM information_schema.columns WHERE table_name = 'rides' AND column_name = 'vehicle_id'` gives no row). The block sends nothing out: every push or SMS a trigger queues is rolled back with it (QA accounts have SMS off).

---

### Task 7: PR, merge, apply, document

**Files:**
- Modify: `CLAUDE.md`

- [ ] **Step 1: Push and open the PR** (with the owner's OK for the push)

```bash
git push -u origin feat/multi-vehicle-drivers
```
The PR description follows `.github/pull_request_template.md`: how it was validated with the output (`run.sh none` failing, `run.sh` passing, the CRLF run, `negative.sh`, vitest, `check-types`), the areas from `review:areas`, "Native: none (packages/api and packages/types only, JS)", and "Migration 00707: not applied; the code reads with or without it". The PR includes the spec and this plan. It needs the `Cross-review: <verdict> <id> <sha>` line (required for review areas since 2026-11-22), from `cross-review-tricigo` run on the commits before the push.

- [ ] **Step 2: Apply the migration** (with the owner's OK for this migration)

By MCP `apply_migration`, name `00707_vehicle_on_ride`. It has no `DROP`, `DELETE` or `TRUNCATE`, so it should not wait for an approval in the app. Then verify by object: the two columns and FKs, the two triggers enabled, the four readers with the md5 from Task 2 Step 4 and no `\r` in them, `v_select` with `vehicle_id`, the three new functions not executable by `anon`/`authenticated`.

- [ ] **Step 3: Document in CLAUDE.md, on the same branch**

`CLAUDE.md` is not in a review area, so this commit does not make the `Cross-review:` line stale (check with `pnpm review:areas` and `line --strict` of the cross-review skill before pushing). Add a section under "Operación: deploys, migraciones y merges", in the same style as the others:

```markdown
### Cada viaje guarda su vehículo (00707, 2026-11-26)

`rides.vehicle_id` y `ride_offers.vehicle_id` dicen con qué vehículo es cada viaje y cada oferta. Los llenan dos triggers (`rides_set_vehicle`, `ride_offers_set_vehicle`) con `_driver_vehicle_for_service(conductor, servicio)`: el vehículo activo del tipo exacto primero (un viaje Auto prefiere el Auto al Confort) y, si no hay, cualquier vehículo activo. En `rides` gana el vehículo de la oferta de ese conductor. Cubre todo camino que pone un conductor (aceptar, soporte, el reclamo de 00686, las liberaciones) sin tocar `accept_ride_v2` ni el despacho.

- **El pasajero lee solo los vehículos de sus viajes** (`v_select`). Las apps instaladas buscan el vehículo por `driver_id` + `is_active` + `limit 1`, y con esta política esa consulta devuelve el del viaje.
- **Cuatro funciones leen el vehículo del viaje:** `get_shared_ride_by_token`, `get_public_delivery_by_token`, `admin_list_deliveries` y `admin_active_ride_context` (md5 tras 00707: <the four values>). Una migración que las redefina parte de estos cuerpos y sigue leyendo `rides.vehicle_id`.
- **`rides_set_vehicle` va después de `rides_client_write_guard`**, que tiene que seguir siendo el primer trigger BEFORE UPDATE de `rides` (00634), y que no deja escribir `vehicle_id` a los clientes.
- Ensayo: `supabase/tests/00707/run.sh` y `negative.sh`. Es la entrega 1 de `docs/superpowers/specs/2026-11-26-multi-vehicle-drivers-design.md`.
- **Estado: aplicada en prod el <fecha>** por MCP (`<version>`), verificada por objeto.
```

```bash
git add CLAUDE.md
git commit -m "docs: record that every ride records its vehicle (00707)"
git push
```

- [ ] **Step 4: Merge** (with the owner's OK for this PR)

```bash
gh pr merge <number> --squash --delete-branch
```
