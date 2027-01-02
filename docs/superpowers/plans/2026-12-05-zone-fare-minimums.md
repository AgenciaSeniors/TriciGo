# Zone Fare Minimums (TG-36, part B) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** a passenger ride in Auto or Confort that enters or leaves José Martí airport costs at least 25 / 30 USD, computed by the apps and recognised by the server's ceiling, snapshot and support service change; Playas del Este exists, off and without minimums.

**Architecture:** migration 00725 adds `zone_fare_minimums` (one USD minimum per zone and service, CUP derived by the FX recompute), turns `zones.boundary` into a MultiPolygon, seeds the airport (three circles) and Playas del Este, and adds one helper (`_zone_fare_minimum`) used by a public RPC (`get_zone_fare_minimums`) and by md5-guarded rewrites of four live functions. `rideService.getLocalFareEstimate` asks the RPC once per route and uses the zone minimum like the band minimum. The server floor sits behind `zone_fare_floor_enforced` (off).

**Tech Stack:** Supabase Postgres 17 + PostGIS 3 (plpgsql, RLS), TypeScript strict, vitest, `@tricigo/screen-test`, Expo (rider app), Next.js App Router (web, panel), `@tricigo/i18n`.

**Design:** `docs/superpowers/plans/2026-12-05-zone-fare-minimums-design.md` (approved 2026-12-05). Jira: TG-36.

---

## Before you start

- Branch `feat/tg36-zone-fare-minimums` (from `docs/tg36-zone-fare-minimums`, itself from `origin/master`). `node_modules`: `pnpm install --frozen-lockfile`.
- Migration number: confirm `00725` is free on master, in every open PR and in the other worktrees (`00723` is TG-36 part A, `00724` is TG-3). Write the reservation in the shared notes file.
- Local Postgres for the rehearsal: Postgres.app 17 with PostGIS (`PGBIN=/Applications/Postgres.app/Contents/Versions/17/bin`), cluster in the scratchpad started with `-c unix_socket_directories=''`, user `pgtest`, a free port.
- Production: read-only. Push, PR, merge, apply, OTA and the switch each need Eduardo's OK.

## File map

| File | Responsibility |
|---|---|
| `supabase/migrations/00725_zone_fare_minimums.sql` (new) | Table, zones, helpers, RPC, the four rewritten functions, CHECK, assertions |
| `supabase/tests/00725/{run.sh,scaffold.sql,tests.sql}` (new) | Rehearsal on production's live objects (md5-checked) |
| `packages/types/src/pricing.ts` | `GeoJSONMultiPolygon`, `Zone.boundary`, `FareEstimate.zone_min_fare_cup` / `pricing_zone_name` |
| `packages/api/src/services/ride.service.ts` | Zone minimum in `getLocalFareEstimate`; `zone_fare_minimum` in `createRide` |
| `packages/api/src/services/__tests__/ride.test.ts` | Unit tests of the estimate with and without the RPC |
| `apps/client/app/(tabs)/index.tsx` | The note under the price names the zone |
| `apps/client/src/screens/__tests__/bookRide.screen.test.tsx` | Booking from the airport sends the minimum and shows the note |
| `apps/web/src/app/book/page.tsx` | The note under the price |
| `apps/admin/src/app/settings/pricing/page.tsx` | No zone selector for pricing rules |
| `apps/admin/src/app/settings/platform-config/page.tsx` | `zone_fare_floor_enforced` in `KNOWN_KEYS` |
| `packages/i18n/src/locales/{es,en,pt}/{rider,web,admin}.json` | The note and the switch's help text |
| `CLAUDE.md` | § "Tarifas": zone minimums |

---

### Task 1: Rehearsal scaffold from production

**Files:** Create `supabase/tests/00725/run.sh` (copy of `supabase/tests/_template/run.sh` plus the negative proofs of Task 6), `supabase/tests/00725/scaffold.sql`.

- [ ] **Step 1:** Read from production (MCP `execute_sql`, read-only) the definitions and md5 of `tg_rides_validate_estimated_fare` (`7640f61352e98a66fb890eb03f1f036c`/3283), `_write_ride_estimate_snapshot` (`34756a7ea1e38b482cd1c1e0aa9865a7`/4248), `_ride_service_change_error` (`f782b9188ac8807f9592be7e5508e09e`/3148), `recompute_cup_from_usd_prices` (`efe8f2d7403b9637be4caff2250b841e`/1300), `tg_rides_create_estimate_snapshot` and `cuba_tz`.
- [ ] **Step 2:** Write `scaffold.sql`: Supabase roles; `CREATE EXTENSION postgis`; `auth.uid()` from `request.jwt.claim.sub`; a stub `public.is_admin()` that reads `rehearsal.is_admin` (default false); the tables with the columns those functions read (`platform_config`, `exchange_rates` at 980, `service_type_configs` and `pricing_rules` for `auto_standard`, `auto_confort`, `moto_standard`, `triciclo_basico` with production's values, `zones` as `geography(Polygon,4326)` with the 4 production rows, `rides`, `ride_pricing_snapshots`, `corporate_accounts`, `ride_splits`, `ride_waypoints`, `wallet_accounts`); the six live functions verbatim, a DO block that aborts if any md5 differs from production; the two `rides` triggers as in production (`trg_rides_validate_estimated_fare` BEFORE INSERT, `rides_create_estimate_snapshot` AFTER INSERT); `GRANT INSERT, SELECT ON rides TO authenticated`.
- [ ] **Step 3:** `bash supabase/tests/00725/run.sh none` with an empty `tests.sql` prints `PASS` (the scaffold builds).

### Task 2: Failing checks (RED)

**Files:** Create `supabase/tests/00725/tests.sql`.

Points used (all in `tests.sql` as constants): T3 `(-82.4070, 22.9972)`, T1 `(-82.3928, 22.9962)`, 500 m north of T3 `(-82.4070, 23.0017)`, Vedado `(-82.3964, 23.1375)`, Capitolio `(-82.3599, 23.1352)`, Hospedaje MIGABY `(-82.39467, 23.00330)`, barbershop east of T1 `(-82.3903, 22.9961)`.

- [ ] **Step 1:** Write one `DO` block per check; each failing check inserts into `rehearsal._t_fail`:
  - Z1 `get_zone_fare_minimums(T3 → Vedado)` as `anon` returns `auto_confort 29400`, `auto_standard 24500` (and no other service).
  - Z2 T3 → T1 returns nothing (both ends inside); Z3 Capitolio → Vedado returns nothing.
  - Z4 `_zone_fare_minimum('auto_standard', 'cargo', T3, Vedado)` returns nothing.
  - Z5 Playas del Este exists, inactive, with 0 minimums.
  - Z6 a client inserts `auto_standard` T3 → 500 m north at 24500: accepted (today the ceiling rejects it: 19,980).
  - Z7 switch off: a client inserts `auto_standard` T3 → Vedado at 20000: accepted.
  - Z8 switch on: 24499 rejected with `DETAIL = 'zone_fare_minimum'`; 24500 accepted. An admin at 20000: accepted.
  - Z9 the snapshot of the T3 → Vedado Auto ride has `zone_min_fare = 24500` and `pricing_zone_id` = airport; a triciclo ride T3 → Vedado has NULLs.
  - Z10 `_ride_service_change_error(<moto ride T3 → Vedado at 4000>, 'auto_standard', 24500)` is NULL; with the switch on, 20000 gives `fare_below_minimum`.
  - Z11 exchange rate 1000 + `recompute_cup_from_usd_prices()`: `min_fare_cup` 25000 / 30000.
  - Z12 inserting a `pricing_rules` row with a `zone_id` fails (`check_violation`).
  - Z13 `anon`/`authenticated` cannot execute `_zone_fare_minimum` nor `_zone_fare_floor_enforced`; `anon` cannot read `zone_fare_minimums`; an authenticated non-super-admin cannot insert into it; `anon` can execute the RPC.
  - Z14 the airport zone covers T3, T1 and T2 `(-82.3962, 23.0019)` and not MIGABY nor the barbershop.
  - Z15 a client's triciclo ride Capitolio → Vedado at its normal fare is accepted and its snapshot has no zone.
- [ ] **Step 2:** `bash supabase/tests/00725/run.sh none` exits 1 with FAIL lines (Z1-Z14 fail; Z15 passes).

### Task 3: Migration, schema and data

**Files:** Create `supabase/migrations/00725_zone_fare_minimums.sql` (sections 1-4).

- [ ] **Step 1:** Section 1, `zones.boundary` to MultiPolygon (only when it is still Polygon):

```sql
DO $zones_type$
BEGIN
  IF (SELECT format_type(atttypid, atttypmod) FROM pg_attribute
      WHERE attrelid = 'public.zones'::regclass AND attname = 'boundary') = 'geography(Polygon,4326)' THEN
    ALTER TABLE public.zones ALTER COLUMN boundary TYPE geography(MultiPolygon, 4326)
      USING ST_Multi(boundary::geometry)::geography;
  END IF;
END
$zones_type$;
```

- [ ] **Step 2:** Section 2, the two zones with fixed ids (`ON CONFLICT (id) DO NOTHING`, so a re-run keeps an admin's toggle):

```sql
INSERT INTO public.zones (id, name, type, boundary, is_active) VALUES
  ('c3f0a1e2-7d4b-4e8a-9b61-0a1f2e3d0725', 'Aeropuerto José Martí', 'operational',
   ST_Multi(ST_Union(ARRAY[
     ST_Buffer(ST_SetSRID(ST_MakePoint(-82.4070, 22.9972), 4326)::geography, 400)::geometry,
     ST_Buffer(ST_SetSRID(ST_MakePoint(-82.3962, 23.0019), 4326)::geography, 150)::geometry,
     ST_Buffer(ST_SetSRID(ST_MakePoint(-82.3928, 22.9962), 4326)::geography, 200)::geometry
   ]))::geography, true),
  ('c3f0a1e2-7d4b-4e8a-9b61-0a1f2e3d0726', 'Playas del Este', 'operational',
   ST_Multi(ST_GeomFromText('POLYGON((-82.245 23.165, -82.245 23.192, -82.100 23.180, -82.100 23.158, -82.245 23.165))', 4326))::geography,
   false)
ON CONFLICT (id) DO NOTHING;
```

- [ ] **Step 3:** Section 3, the table, RLS, grants, seed and switch:

```sql
CREATE TABLE IF NOT EXISTS public.zone_fare_minimums (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  zone_id      uuid NOT NULL REFERENCES public.zones(id) ON DELETE CASCADE,
  service_type text NOT NULL REFERENCES public.service_type_configs(slug),
  min_fare_usd numeric NOT NULL CHECK (min_fare_usd > 0),
  min_fare_cup integer NOT NULL DEFAULT 0 CHECK (min_fare_cup >= 0),
  is_active    boolean NOT NULL DEFAULT true,
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT zone_fare_minimums_zone_service_key UNIQUE (zone_id, service_type)
);
ALTER TABLE public.zone_fare_minimums ENABLE ROW LEVEL SECURITY;
-- policies created only when missing (pg_policies check): select for admins,
-- insert / update / delete for super admins.
REVOKE ALL ON public.zone_fare_minimums FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.zone_fare_minimums TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.zone_fare_minimums TO service_role;
INSERT INTO public.zone_fare_minimums (zone_id, service_type, min_fare_usd) VALUES
  ('c3f0a1e2-7d4b-4e8a-9b61-0a1f2e3d0725', 'auto_standard', 25),
  ('c3f0a1e2-7d4b-4e8a-9b61-0a1f2e3d0725', 'auto_confort', 30)
ON CONFLICT (zone_id, service_type) DO NOTHING;
INSERT INTO public.platform_config (key, value) VALUES ('zone_fare_floor_enforced', 'false'::jsonb)
ON CONFLICT (key) DO NOTHING;
```

- [ ] **Step 4:** Section 4, the CHECK on `pricing_rules` (added only when missing): `CHECK (zone_id IS NULL)`, named `pricing_rules_zone_id_unused`.

### Task 4: Helpers and RPC

**Files:** Modify `supabase/migrations/00725_zone_fare_minimums.sql` (section 5).

- [ ] **Step 1:**

```sql
CREATE OR REPLACE FUNCTION public._zone_fare_minimum(
  p_service_type text, p_ride_mode text, p_pickup geography, p_dropoff geography)
RETURNS TABLE (min_fare_cup integer, zone_id uuid, zone_name text)
LANGUAGE sql STABLE
SET search_path = public, pg_catalog
AS $fn$
  SELECT m.min_fare_cup, z.id, z.name
  FROM public.zone_fare_minimums m
  JOIN public.zones z ON z.id = m.zone_id
  WHERE m.service_type = p_service_type
    AND m.is_active AND z.is_active
    AND COALESCE(p_ride_mode, 'passenger') = 'passenger'
    AND p_pickup IS NOT NULL AND p_dropoff IS NOT NULL
    AND ST_Covers(z.boundary, p_pickup) <> ST_Covers(z.boundary, p_dropoff)
  ORDER BY m.min_fare_cup DESC, z.id
  LIMIT 1
$fn$;

CREATE OR REPLACE FUNCTION public._zone_fare_floor_enforced()
RETURNS boolean
LANGUAGE sql STABLE
SET search_path = public, pg_catalog
AS $fn$
  SELECT COALESCE(lower((SELECT pc.value #>> '{}' FROM public.platform_config pc
                         WHERE pc.key = 'zone_fare_floor_enforced')) = 'true', false)
$fn$;

CREATE OR REPLACE FUNCTION public.get_zone_fare_minimums(
  p_pickup_lat double precision, p_pickup_lng double precision,
  p_dropoff_lat double precision, p_dropoff_lng double precision)
RETURNS TABLE (service_type text, min_fare_cup integer, zone_name text)
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = public, pg_catalog
AS $fn$
  SELECT s.service_type, zm.min_fare_cup, zm.zone_name
  FROM (SELECT DISTINCT m.service_type FROM public.zone_fare_minimums m WHERE m.is_active) s
  CROSS JOIN LATERAL public._zone_fare_minimum(
    s.service_type, 'passenger',
    ST_SetSRID(ST_MakePoint(p_pickup_lng, p_pickup_lat), 4326)::geography,
    ST_SetSRID(ST_MakePoint(p_dropoff_lng, p_dropoff_lat), 4326)::geography) zm
  ORDER BY s.service_type
$fn$;
```

Grants: the two helpers only for `postgres` and `service_role`; the RPC for `anon`, `authenticated`, `service_role`.

### Task 5: The four rewritten functions

**Files:** Modify the migration (section 6). Each rewrite is guarded: a `DO` block reads `md5(replace(prosrc, chr(13), ''))` and aborts unless it is production's md5 (Task 1) or the new one (re-run). The new bodies are the live ones with only these edits:

- [ ] **Step 1:** `tg_rides_validate_estimated_fare`: declare `v_zone_min integer;`. After the `fare_required` block, look the zone minimum up inside `BEGIN … EXCEPTION WHEN OTHERS THEN v_zone_min := NULL; RAISE WARNING …; END;` with `SELECT zm.min_fare_cup INTO v_zone_min FROM public._zone_fare_minimum(NEW.service_type, NEW.ride_mode, NEW.pickup_location, NEW.dropoff_location) zm;`. After the service floor:

```sql
  IF v_client AND v_zone_min IS NOT NULL AND NEW.estimated_fare_cup < v_zone_min
     AND public._zone_fare_floor_enforced() THEN
    RAISE EXCEPTION USING
      ERRCODE = 'P0001',
      MESSAGE = 'El precio de este viaje cambió. Vuelve a calcularlo; si sigue igual, actualiza la app.',
      DETAIL = 'zone_fare_minimum',
      HINT = format('estimated_fare_cup %s is below the zone minimum %s for %s',
                    NEW.estimated_fare_cup, v_zone_min, NEW.service_type);
  END IF;
```

  In the ceiling, `GREATEST(COALESCE(v_min_fare, 0), COALESCE(v_zone_min, 0), <route formula>)`.
- [ ] **Step 2:** `_write_ride_estimate_snapshot`: declare `v_zone_min integer; v_zone_id uuid;`, look both up (same `BEGIN … EXCEPTION` shape) after the rule lookup, and add `zone_min_fare, pricing_zone_id` / `v_zone_min, v_zone_id` to the UPDATE and the INSERT column lists. Section 3 adds the two nullable columns (`zone_min_fare integer`, `pricing_zone_id uuid REFERENCES zones(id) ON DELETE SET NULL`) with `ADD COLUMN IF NOT EXISTS`.
- [ ] **Step 3:** `_ride_service_change_error`: declare `v_zone_min integer;`; after `too_many_passengers`, `SELECT zm.min_fare_cup INTO v_zone_min FROM public._zone_fare_minimum(p_service_type, p_ride.ride_mode, p_ride.pickup_location, p_ride.dropoff_location) zm;`; after `fare_below_minimum`, `IF v_zone_min IS NOT NULL AND p_fare_cup < v_zone_min AND public._zone_fare_floor_enforced() THEN RETURN 'fare_below_minimum'; END IF;`; the range becomes `5 * GREATEST(COALESCE(p_ride.estimated_fare_cup, 0), v_svc.min_fare_cup, COALESCE(v_zone_min, 0))`.
- [ ] **Step 4:** `recompute_cup_from_usd_prices`: after the `pricing_rules` UPDATE, `UPDATE public.zone_fare_minimums SET min_fare_cup = ROUND(min_fare_usd * v_rate), updated_at = now();`.
- [ ] **Step 5:** Section 7: `SELECT public.recompute_cup_from_usd_prices();`, then a CRLF fix block (for each created or rewritten function, `EXECUTE replace(pg_get_functiondef(oid), chr(13), '')` when the body has a `\r`), then the assertions: every md5, the grants of Task 4, the column type, the airport rows at `round(usd × rate)`, Playas del Este off and empty, the CHECK, and the helper's answer for T3 → Vedado, T3 → T1 and a delivery.
- [ ] **Step 6:** Run `run.sh supabase/migrations/00725_zone_fare_minimums.sql` until it prints `PASS`; put the new md5s in the guards and assertions.

### Task 6: Negative proofs and commit

- [ ] **Step 1:** In `run.sh`, GREEN mode only: N1-N4 replace each live function with a different body before applying → the migration aborts with its guard message; N5 a scaffold whose `zones.boundary` already holds a MultiPolygon → applies; N6 a CRLF copy → applies and leaves the same md5s.
- [ ] **Step 2:** `run.sh none` exits 1; `run.sh <migration>` exits 0; `node scripts/ci/rehearse-changed-migrations.mjs --base origin/master --head HEAD` reports 0 problems.
- [ ] **Step 3:** Commit `feat(pricing): zone fare minimums, airport first (TG-36)` (migration + rehearsal).

### Task 7: Types

**Files:** `packages/types/src/pricing.ts`.

- [ ] **Step 1:** Add `GeoJSONMultiPolygon { type: 'MultiPolygon'; coordinates: number[][][][] }`; `Zone.boundary: GeoJSONPolygon | GeoJSONMultiPolygon`; in `FareEstimate`:

```ts
  /** Zone minimum that applied to this route (00725: the airport), CUP. Absent when none. */
  zone_min_fare_cup?: number;
  /** Name of that zone, for the note under the price. */
  pricing_zone_name?: string;
```

### Task 8: The estimate asks for the zone minimum

**Files:** `packages/api/src/services/ride.service.ts`, `packages/api/src/services/__tests__/ride.test.ts`.

- [ ] **Step 1 (test first):** in `describe('rideService.getLocalFareEstimate')` add:

```ts
  it('applies the zone minimum from get_zone_fare_minimums (00725)', async () => {
    const chain = createMockQueryChain();
    chain.single.mockResolvedValue({ data: { ...TRICICLO_CONFIG, slug: 'auto_standard' }, error: null });
    chain.maybeSingle.mockResolvedValue({ data: null, error: null });
    mockFrom.mockImplementation(() => chain);
    mockRpc.mockImplementation((fn: string) =>
      fn === 'get_zone_fare_minimums'
        ? Promise.resolve({ data: [{ service_type: 'auto_standard', min_fare_cup: 24500, zone_name: 'Aeropuerto José Martí' }], error: null })
        : Promise.resolve({ data: 1, error: null }));
    const estimate = await rideService.getLocalFareEstimate({
      service_type: 'auto_standard', pickup_lat: 22.9972, pickup_lng: -82.4070, dropoff_lat: 22.9990, dropoff_lng: -82.4070,
    });
    expect(estimate.estimated_fare_cup).toBe(24500);
    expect(estimate.min_fare_applied).toBe(true);
    expect(estimate.zone_min_fare_cup).toBe(24500);
    expect(estimate.pricing_zone_name).toBe('Aeropuerto José Martí');
  });

  it('quotes as before when get_zone_fare_minimums fails', async () => {
    // same set-up, the RPC answers { data: null, error: { code: 'PGRST202' } }:
    // estimated_fare_cup is the band fare and zone_min_fare_cup is undefined.
  });
```

  (Write the second test in full with the set-up above.) Run `pnpm --filter @tricigo/api exec vitest run src/services/__tests__/ride.test.ts -t "zone"` → FAIL.
- [ ] **Step 2:** In the `Promise.all` of `getLocalFareEstimate`, add a deduped call keyed by the pickup and dropoff:

```ts
        dedupe(`zonemin:${params.pickup_lat.toFixed(5)},${params.pickup_lng.toFixed(5)}->${params.dropoff_lat.toFixed(5)},${params.dropoff_lng.toFixed(5)}`, () =>
          Promise.resolve(supabase.rpc('get_zone_fare_minimums', {
            p_pickup_lat: params.pickup_lat, p_pickup_lng: params.pickup_lng,
            p_dropoff_lat: params.dropoff_lat, p_dropoff_lng: params.dropoff_lng,
          })).then((r) => (r.error ? [] : (r.data as ZoneFareMinimumRow[] | null) ?? []), () => []),
        ),
```

  Then, before `calculateBaseFare`: `const zoneMin = zoneRows.find((z) => z.service_type === params.service_type); if (zoneMin && zoneMin.min_fare_cup > minFare) minFare = zoneMin.min_fare_cup;`, and return `zone_min_fare_cup: zoneMin?.min_fare_cup` and `pricing_zone_name: zoneMin?.zone_name`. The pricing-rule query also gets `.is('zone_id', null)`.
- [ ] **Step 3:** The two tests pass, and the whole file passes.

### Task 9: createRide maps `zone_fare_minimum`

- [ ] **Step 1:** Add `|| error.details === 'zone_fare_minimum'` to the list in `createRide` that turns the server's sentence into an `AppError`, with a unit test in `ride.test.ts` that an insert error with that DETAIL throws `AppError` code `ZONE_FARE_MINIMUM` and the server's message.

### Task 10: The note under the price (rider app and web)

- [ ] **Step 1 (test first):** in `apps/client/src/screens/__tests__/bookRide.screen.test.tsx`, a case that answers `/rest/v1/rpc/get_zone_fare_minimums` with the airport row for `auto_standard`, books Auto from the airport and checks the INSERT carries `estimated_fare_cup: 24500` and the screen shows `tr('ride.zone_min_fare_note', { zone: 'Aeropuerto José Martí' })`. Run it → FAIL.
- [ ] **Step 2:** `apps/client/app/(tabs)/index.tsx`: `minFareNote` becomes `fareEstimate.pricing_zone_name ? t('ride.zone_min_fare_note', { zone: fareEstimate.pricing_zone_name }) : fareEstimate.min_fare_applied ? t('ride.min_fare_note', …) : undefined`. `rider.json`: es `"Incluye la tarifa mínima de {{zone}}"`, en `"Includes the {{zone}} minimum fare"`, pt `"Inclui a tarifa mínima de {{zone}}"`.
- [ ] **Step 3:** `apps/web/src/app/book/page.tsx`: under the headline price, when `selectedEstimate?.pricing_zone_name`, a small line with `t('book.zone_min_fare_note', { zone })`; `web.json` es/en/pt with the same texts.
- [ ] **Step 4:** The screen test passes; `pnpm check:i18n` passes; the tuteo guard passes.

### Task 11: Panel

- [ ] **Step 1:** `apps/admin/src/app/settings/pricing/page.tsx`: drop the zone `<select>` from the create form and send `zone_id: null` (a rule with a zone is rejected by the CHECK and would be citywide in the apps).
- [ ] **Step 2:** `apps/admin/src/app/settings/platform-config/page.tsx` `KNOWN_KEYS`: `zone_fare_floor_enforced: { type: 'select', helpKey: 'platform_config.zone_fare_floor_enforced_help', options: true/false }`; `admin.json` es/en/pt help: es "Rechaza un viaje de zona (aeropuerto) cotizado por debajo del mínimo. Enciéndelo cuando casi nadie use una versión anterior a la que cotiza el mínimo (2.0.0)."

### Task 12: Docs, checks, commit

- [ ] **Step 1:** `CLAUDE.md` § "Tarifas": a paragraph on zone minimums (table, helper, RPC, the switch, the MultiPolygon, the rule "one end inside", where to edit a boundary) and a row for 00725.
- [ ] **Step 2:** `pnpm check-types`, `pnpm --filter @tricigo/api test`, `pnpm --filter @tricigo/client test`, `pnpm --filter @tricigo/web test`, `pnpm --filter @tricigo/admin test`, `pnpm lint`, `pnpm check:i18n`, `pnpm check:migration-grants`.
- [ ] **Step 3:** Commit `feat(pricing): quote the zone minimum in the apps (TG-36)`; `node scripts/review-areas.mjs --base origin/master`; PR body in `$(git rev-parse --git-dir)/tg36-zone-pr-body.md`; `node scripts/check-pr.mjs …` (only Cross-review pending). Push and PR wait for Eduardo's OK.
