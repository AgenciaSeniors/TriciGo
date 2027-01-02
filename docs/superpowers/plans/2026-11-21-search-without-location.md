# Search Without Location (QA R5-07, R5-06) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A rider with no location, or with a location outside Cuba, gets a nationwide search that includes our own places (`cuba_pois`); Mapbox rows show Spanish addresses.

**Architecture:** One rule, applied at every layer: an origin that is missing, not a number, or outside Cuba's search bbox (lat 19.3..23.7, lng −85.2..−73.8) means "no origin". The server learns it in `search_pois_smart` (migration 00696, an in-place patch of the live body) and in the `search-places-google` Edge Function, so installed apps are fixed without an update. The client learns it in `@tricigo/utils` (`searchOriginInCuba`, used by every provider call and by the ranking) and in the rider's `AddressSearchInput`. Mapbox addresses go through a small pure function, `localizeMapboxAddress`.

**Tech Stack:** PostgreSQL 16/17 + PostGIS (plpgsql), Deno Edge Function (tested with vitest), TypeScript (`packages/utils`, vitest), React Native (`apps/client`).

---

## Background (measured, 2026-11-21)

- `search_pois_smart` in production is byte for byte the body of `00583_search_pois_smart_v2.sql` (`md5(prosrc)` = `4591699c68d717c5cccd9ad11cebb447`, length 11147). Its first lines are:
  `IF lat IS NULL OR lng IS NULL THEN RETURN; END IF;   -- live behaviour: no proximity → no rows`
  and every candidate is filtered with `ST_DWithin(p.location, v_origin, radius_m)` (the client sends `radius_m: 30000`).
- `search_pois_smart('capitolio', …)`: 0 rows from Paraguay (−25.4572, −54.5894), 0 rows with NULL, 10 from Havana (23.1352, −82.3597).
- 19,706 active, unmerged `cuba_pois` rows; **0** outside the bbox above; the farthest from the centre of Cuba is 590 km away.
- Candidate measured in production (a `pg_temp` copy inside a rolled-back `DO`, 24 queries): with an origin in Havana or Santiago the candidate returns **the same ids in the same order** as the live function (0 differences). Nationwide, 'capitolio' → El Capitolio first; slowest query 65 ms ('c'). The patched body has `md5(prosrc)` = `35df27580333180ed2b64ee34d5449b8`, length 11289.
- Rejected design: keeping `ST_DWithin` with the centre of Cuba and a 1,000 km radius. Same results, but 4.2 s for 'ca' and 7.0 s for 'c' (geography distance on every candidate). The chosen design skips `ST_DWithin` in national mode.
- Mapbox Search Box (`searchbox/v1/forward?country=cu&language=es&types=poi,…`): POIs come back in English (`'Havana, Havana Province, Cuba'`, `'Old Havana, Havana Province, Cuba'`, `'Las Tunas, Las Tunas Province, Cuba'`), places in Spanish (`'Provincia de Las Tunas, Cuba'`), and some rows are noise (`'Pinar del Río Province, Cuba, Cuba'`).
- `searchAddressMapbox` (geocode v6, used by the `searchAddress` fallback) **drops** `country=cu` when the proximity is outside Cuba: from abroad it searches the whole world.
- `search-places-google` with a proximity sends `locationBias` (25 km circle) around it. From Miami that biases Google to Miami, and the post-fetch Cuba bbox check then throws those rows away.

## Decisions

1. **Where the rule lives:** server and client. The server patch fixes every installed app the day it is applied (old builds send the GPS from abroad, or NULL). The client change also fixes Mapbox (called directly from the phone) and the client-side ranking.
2. **National mode in SQL:** no distance filter, no distance term in the score (`COALESCE(..., 0)`), `distance_m` NULL. Keyword queries ('farmacia', 'hotel') return rows from any province, ordered by the existing score (landmark, admin, picks, confidence, contact). Same behaviour as Google/Mapbox without proximity.
3. **One bbox:** 19.3..23.7 / −85.2..−73.8, the box already used by the Google post-fetch check, the dispatch geofence (00526) and CLAUDE.md's search stack. The old client `isInCubaBox` (19.5..23.5 / −85..−74) stops deciding search behaviour.
4. **Migration shape:** in-place patch of the live body (CLAUDE.md "Patch in-place"), md5-guarded: no-op on the patched body, refuses any other body. A full `CREATE OR REPLACE` copy of 11 KB would risk transcription loss.
5. **R5-06:** rewrite only Mapbox address segments on the client (`localizeMapboxAddress`), never names. Province suffix/prefix dropped ("Las Tunas Province", "Provincia de Las Tunas" → "Las Tunas"), English Havana names mapped, "Cuba"/"CU" segments dropped, duplicate segments removed.
6. **Out of scope (follow-ups):** a rider inside Cuba searching a place more than 30 km away still gets no `cuba_pois` row for it (the 30 km radius is unchanged); Mapbox reverse geocoding labels; R5-01..R5-05.

## Acceptance criteria

- `search_pois_smart('capitolio', NULL, NULL, 30000, 10)` and from Paraguay or Miami return El Capitolio; `distance_m` is NULL on every row.
- With an origin inside Cuba, `search_pois_smart` returns exactly what it returns today (rehearsal control against a copy of the 00583 body, plus the production A/B in Task 7).
- `search-places-google` treats a proximity outside Cuba as no proximity (`locationRestriction` to Cuba).
- In `@tricigo/utils`, every provider call made with an origin outside Cuba sends no origin: `search_pois_smart`, `search_streets`, `find_intersection_point`, `suggest_cross_streets`, Mapbox Search Box, Mapbox geocode v6 (which always sends `country=cu`), and the Google EF. `rankSearchResults` ranks an origin outside Cuba like no origin.
- `AddressSearchInput` (rider app) never keeps an origin outside Cuba.
- Mapbox rows read "Cine Capitolio · Las Tunas", not "… Las Tunas, Las Tunas Province, Cuba".
- `pnpm check-types`, the `@tricigo/utils` tests, the `search-places-google` tests, and the 00696 rehearsal (RED with `none`, GREEN with the migration) pass.

## Files

- Create: `supabase/migrations/00696_search_pois_smart_nationwide_without_origin.sql`
- Create: `supabase/tests/00696/run.sh`, `supabase/tests/00696/scaffold.sql`, `supabase/tests/00696/tests.sql`
- Modify: `supabase/functions/search-places-google/_shared/google.ts` (add `CUBA_SEARCH_BOUNDS`, `cubaProximity`; use the constant in the post-fetch check)
- Modify: `supabase/functions/search-places-google/index.ts:88` (normalize `body.proximity`)
- Modify: `supabase/functions/search-places-google/_shared/google.test.ts` (tests)
- Create: `packages/utils/src/mapboxAddress.ts`
- Modify: `packages/utils/src/geo.ts` (`CUBA_SEARCH_BBOX`, `searchOriginInCuba`; use it in `searchAddressMapbox`, `searchAddressSearchBox`, `searchAddressGoogle`, `searchPoisSupabase`, `searchStreetsSupabase`, `lookupIntersectionPoint`, `suggestCrossStreetsSupabase`; localize Mapbox addresses)
- Modify: `packages/utils/src/addressSearch.ts` (`scoreSearchResult`, `rankSearchResults`)
- Modify: `packages/utils/src/index.ts` (exports)
- Create: `packages/utils/src/__tests__/searchOutsideCuba.test.ts`
- Modify: `apps/client/src/components/AddressSearchInput.tsx` (the two `setUserLocation` calls)
- Modify: `CLAUDE.md` (§ "Search de direcciones": state table + debugging guide)
- Do **not** touch `apps/client/app/(tabs)/index.tsx` (a QA round is testing it) or `docs/qa/bugs-rondas.md`.

---

### Task 1: Migration 00696 and its rehearsal (RED first)

**Files:** Create `supabase/tests/00696/{run.sh,scaffold.sql,tests.sql}`, then `supabase/migrations/00696_search_pois_smart_nationwide_without_origin.sql`.

The number 00696 was checked against `origin/master` (last: 00695) and every open PR (#1230 holds 00692, #1160 00662, #965 00569). Re-check right before the PR.

- [ ] **Step 1: `run.sh`.** Copy `supabase/tests/_template/run.sh`. After the main flow, and only when the argument is not `none` and the main run passed, add a **negative check of the drift guard**: create database `rehearsal_00696_neg`, run `scaffold.sql`, then (as `postgres`) replace the function with a drifted body:

  ```sql
  DO $drift$
  DECLARE v_def text := pg_get_functiondef('public.search_pois_smart(text,double precision,double precision,integer,integer)'::regprocedure);
  BEGIN
    EXECUTE replace(v_def, 'v_norm := regexp_replace', '-- drifted' || chr(10) || '  v_norm := regexp_replace');
  END $drift$;
  ```

  then apply the migration once with `-v ON_ERROR_STOP=1`. It **must fail** and its stderr must contain `body drifted`; otherwise print `FAIL drift guard did not stop a drifted body` and exit 1. Drop the database afterwards. Keep the template's exit codes (0 pass, 1 a check failed, 2 the rehearsal could not run) and its `PGBIN`/`PGPORT`/`PGHOST`/`PGUSER` handling. Make the file executable (`git update-index --chmod=+x` happens at commit time; just keep the shebang).

- [ ] **Step 2: `scaffold.sql`.** Start from `supabase/tests/_template/scaffold.sql` (roles, `GRANT … ON SCHEMA public`, no `auth` needed). Then, as the superuser **before** `SET ROLE postgres`:

  ```sql
  CREATE EXTENSION IF NOT EXISTS postgis;
  CREATE EXTENSION IF NOT EXISTS pg_trgm;
  CREATE EXTENSION IF NOT EXISTS unaccent;
  CREATE SCHEMA IF NOT EXISTS extensions;      -- the functions' search_path names it
  CREATE SCHEMA IF NOT EXISTS ref AUTHORIZATION postgres;
  ```

  Production has all three extensions in `public`. Then `SET ROLE postgres;` and create, with only the columns the function reads (types as in production):

  ```sql
  CREATE TABLE public.cuba_pois (
    id bigint PRIMARY KEY,
    name text NOT NULL,
    name_normalized text,
    category text,
    subcategory text,
    address text,
    address_normalized text,
    city text,
    municipality text,
    province text,
    location geography(Point,4326) NOT NULL,
    source text NOT NULL DEFAULT 'osm',
    tricigo_category text,
    category_override text,
    display_name text NOT NULL,
    phone text,
    website text,
    confidence real,
    is_admin boolean NOT NULL DEFAULT false,
    is_active boolean NOT NULL DEFAULT true,
    is_landmark boolean NOT NULL DEFAULT false,
    pick_count integer NOT NULL DEFAULT 0,
    synced_at timestamptz,
    merged_into bigint
  );
  CREATE INDEX ON public.cuba_pois USING gist (location);
  CREATE TABLE public.poi_search_names (poi_id bigint NOT NULL, norm text NOT NULL, kind text NOT NULL, weight real NOT NULL DEFAULT 1);
  CREATE TABLE public.cuba_poi_aliases (id bigint PRIMARY KEY, poi_id bigint NOT NULL, alias text NOT NULL, alias_norm text NOT NULL, kind text NOT NULL DEFAULT 'popular', source text NOT NULL DEFAULT 'curated');
  CREATE TABLE public.cuba_search_keywords (keyword text PRIMARY KEY, tricigo_category text NOT NULL, notes text);
  ```

  Copy **verbatim**:
  - `public._poi_bare_name(s text)` from `supabase/migrations/00579_poi_curation_foundation.sql` (the `CREATE OR REPLACE FUNCTION public._poi_bare_name(s text)` statement at line 203, through its closing `$function$;` or `$$;`).
  - `public.search_pois_smart(...)` from `supabase/migrations/00583_search_pois_smart_v2.sql` lines 55–293 (`CREATE FUNCTION public.search_pois_smart(` through the `GRANT EXECUTE … TO anon, authenticated, service_role;` line).
  - The same `search_pois_smart` statement a second time, renamed `ref.search_pois_smart_00583(` (it is the control copy of today's body; no GRANT needed).

  Close with a check that the copies are the live bodies:

  ```sql
  DO $live$
  BEGIN
    IF (SELECT md5(prosrc) FROM pg_proc WHERE oid = 'public.search_pois_smart(text,double precision,double precision,integer,integer)'::regprocedure)
       <> '4591699c68d717c5cccd9ad11cebb447' THEN RAISE EXCEPTION 'scaffold: search_pois_smart is not the live body'; END IF;
    IF (SELECT md5(prosrc) FROM pg_proc WHERE oid = 'ref.search_pois_smart_00583(text,double precision,double precision,integer,integer)'::regprocedure)
       <> '4591699c68d717c5cccd9ad11cebb447' THEN RAISE EXCEPTION 'scaffold: ref copy differs'; END IF;
    IF (SELECT md5(prosrc) FROM pg_proc WHERE oid = 'public._poi_bare_name(text)'::regprocedure)
       <> '052d0b284bb00260d724558112516c25' THEN RAISE EXCEPTION 'scaffold: _poi_bare_name is not the live body'; END IF;
  END $live$;
  ```

  Fixtures (still as `postgres`; `display_name` = name; `name_normalized` = `lower(unaccent(name))`):

  | id | name | location (lat, lng) | province | category / subcategory | tricigo_category | other |
  |---|---|---|---|---|---|---|
  | 1 | El Capitolio | 23.1351, −82.3596 | La Habana | tourism / attraction | landmark | is_landmark, is_admin |
  | 2 | Farmacia Taquechel | 23.1406, −82.3510 | La Habana | amenity / pharmacy | pharmacy | |
  | 3 | Farmacia Principal | 20.8872, −76.2631 | Holguín | amenity / pharmacy | pharmacy | |
  | 4 | Coppelia | 23.1393, −82.3829 | La Habana | amenity / ice_cream | restaurant | |
  | 5 | Coppelia | 22.4069, −79.9647 | Villa Clara | amenity / ice_cream | restaurant | |
  | 6 | Hotel Casa Granda | 20.0213, −75.8293 | Santiago de Cuba | tourism / hotel | hotel | |
  | 7 | Cine Capitolio | 20.9617, −76.9511 | Las Tunas | amenity / cinema | venue | |

  `poi_search_names`: for each row one `('display', lower(unaccent(name)))` and one `('bare', _poi_bare_name(name))` when it differs (e.g. 1 → `el capitolio` and `capitolio`; 6 → `hotel casa granda` and `casa granda`). `cuba_search_keywords`: `('farmacia','pharmacy')`, `('hotel','hotel')`. End with `RESET ROLE;`.

- [ ] **Step 3: `tests.sql`.** Each failed check inserts into `rehearsal._t_fail(name, detail)`. Wrap every check in its own `DO` block with `EXCEPTION WHEN OTHERS THEN INSERT INTO rehearsal._t_fail VALUES ('<name>', SQLERRM)`, so an error in RED (the NaN check may raise in the old body) is recorded as that check's failure and does not hide the others. Use helpers like the other rehearsals:

  ```sql
  CREATE FUNCTION pg_temp.ids(q text, la double precision, ln double precision) RETURNS text
  LANGUAGE sql AS $$ SELECT coalesce(string_agg(id::text, ',' ORDER BY o), '') FROM public.search_pois_smart(q, la, ln, 30000, 10) WITH ORDINALITY AS t(id,a,b,c,d,e,f,g,h,i,j,k,l,m,n,dist,p,q2,r,s,u,o) $$;
  CREATE FUNCTION pg_temp.ref_ids(q text, la double precision, ln double precision) RETURNS text
  LANGUAGE sql AS $$ SELECT coalesce(string_agg(id::text, ',' ORDER BY o), '') FROM ref.search_pois_smart_00583(q, la, ln, 30000, 10) WITH ORDINALITY AS t(id,a,b,c,d,e,f,g,h,i,j,k,l,m,n,dist,p,q2,r,s,u,o) $$;
  ```

  Checks (`havana` = 23.1352, −82.3597; `santiago` = 20.0247, −75.8219; `paraguay` = −25.4572, −54.5894; `miami` = 25.7617, −80.1918):
  - `N1` no origin finds El Capitolio: `',' || ids('capitolio', NULL, NULL) || ','` contains `',1,'`.
  - `N2` Paraguay = no origin: `ids('capitolio', paraguay) = ids('capitolio', NULL, NULL)`, and not empty.
  - `N3` Miami = no origin (same comparison).
  - `N4` NaN latitude does not raise and equals no origin: `ids('capitolio', 'NaN'::float8, -82.3597)`.
  - `N5` bbox edge: (23.71, −82.36) is national (contains 1); (23.69, −82.36) is local and El Capitolio is 62 km away, so it does **not** contain 1.
  - `N6` national `distance_m` is NULL on every row: `SELECT count(*) FROM search_pois_smart('capitolio', NULL, NULL, 30000, 10) WHERE distance_m IS NOT NULL` = 0, and the call returns ≥ 1 row.
  - `N7` national keyword query reaches every province: `ids('farmacia', NULL, NULL)` contains 2 and 3.
  - `L1` local mode keeps its radius: `ids('farmacia', havana)` contains 2, not 3; `ids('capitolio', santiago)` does not contain 1.
  - `L2` local `distance_m` is set: the Havana 'capitolio' row 1 has `distance_m < 1000`.
  - `C1` control, every query in `ARRAY['capitolio','el capitolio','farmacia','hotel','coppelia','casa granda','cine','c','ca','xyz']` from havana and from santiago: `ids(...) = ref_ids(...)`.
  - `B1` body: `md5(prosrc)` of `public.search_pois_smart` = `35df27580333180ed2b64ee34d5449b8`.
  - `G1` grant kept: `has_function_privilege('anon', 'public.search_pois_smart(text,double precision,double precision,integer,integer)', 'EXECUTE')`.

- [ ] **Step 4: run RED.** It must exit 1 with `FAIL` lines (N1–N7 and B1 fail; L1, L2, C1, G1 pass):

  ```bash
  PGBIN=/c/Users/Eduardo/tools/pgsql/bin PGPORT=5463 PGUSER=pgtest bash supabase/tests/00696/run.sh none; echo "exit=$?"
  ```

  A local Postgres 16 + PostGIS cluster is already running on port 5463 (superuser `pgtest`, trust auth, `--no-locale`). Do not start, stop or reconfigure it, and do not touch the cluster on port 5447.

- [ ] **Step 5: the migration**, exactly this text (the patched body's md5 depends on every byte of the `v_to` strings; keep the `E''` escapes, `→` is the `→` in the live line):

  ```sql
  -- 00696 — search_pois_smart: no origin, or an origin outside Cuba, searches the whole country
  --
  -- QA R5-07 (2026-11-21). search_pois_smart returned nothing without an origin
  -- (`IF lat IS NULL OR lng IS NULL THEN RETURN`), and an origin outside Cuba (a relative
  -- booking from abroad, a phone whose GPS is abroad) filtered every POI out with the 30 km
  -- radius the apps send. Measured in production: 'capitolio' gave 0 rows from Paraguay and
  -- with NULL, 10 from Havana. Riders who denied the location permission never saw a single
  -- cuba_pois row.
  --
  -- Now an origin that is NULL, not a number, or outside the search stack's Cuba bbox
  -- (lat 19.3..23.7, lng -85.2..-73.8: the box of search-places-google's post-fetch check and
  -- of the dispatch geofence, 00526) is a nationwide search: no distance filter, no distance
  -- term in the score, distance_m NULL. With an origin inside Cuba nothing changes (A/B in
  -- production on 24 queries from Havana and Santiago: same ids in the same order).
  --
  -- The national branch skips ST_DWithin instead of widening the radius: a 1,000 km radius
  -- from the centre of Cuba covers every active row, but cost 4-7 s for 'ca' and 'c' (a
  -- geography distance per candidate). Skipping it: 65 ms at most.
  --
  -- In-place patch of the live body (the body of 00583, unchanged since): refuses any other
  -- body, and is a no-op on the patched one.

  DO $patch$
  DECLARE
    c_fn       CONSTANT regprocedure := 'public.search_pois_smart(text,double precision,double precision,integer,integer)'::regprocedure;
    c_old_md5  CONSTANT text := '4591699c68d717c5cccd9ad11cebb447';
    c_new_md5  CONSTANT text := '35df27580333180ed2b64ee34d5449b8';
    v_from     text[] := ARRAY[
      E'  v_origin           geography;\n',
      E'  v_origin := ST_SetSRID(ST_MakePoint(lng, lat), 4326)::geography;\n',
      E'  IF lat IS NULL OR lng IS NULL THEN RETURN; END IF;   -- live behaviour: no proximity → no rows\n',
      'AND ST_DWithin(p.location, v_origin, radius_m)',
      E'        + LEAST(s.distance_m / 1000.0, 30)\n'];
    v_to       text[] := ARRAY[
      E'  v_origin           geography;\n  v_national         BOOLEAN;\n',
      E'  IF NOT v_national THEN\n    v_origin := ST_SetSRID(ST_MakePoint(lng, lat), 4326)::geography;\n  END IF;\n',
      E'  v_national := lat IS NULL OR lng IS NULL\n                OR NOT (lat BETWEEN 19.3 AND 23.7 AND lng BETWEEN -85.2 AND -73.8);\n',
      'AND (v_national OR ST_DWithin(p.location, v_origin, radius_m))',
      E'        + COALESCE(LEAST(s.distance_m / 1000.0, 30), 0)\n'];
    v_want     int[] := ARRAY[1, 1, 1, 2, 1];
    v_src      text;
    v_def      text;
    v_n        int;
  BEGIN
    SELECT prosrc INTO v_src FROM pg_proc WHERE oid = c_fn;
    IF md5(v_src) = c_new_md5 THEN
      RAISE NOTICE '00696: search_pois_smart is already patched';
      RETURN;
    END IF;
    IF md5(v_src) <> c_old_md5 THEN
      RAISE EXCEPTION '00696: search_pois_smart body drifted (md5 %), refusing to patch', md5(v_src);
    END IF;

    v_def := pg_get_functiondef(c_fn);
    FOR i IN 1 .. array_length(v_from, 1) LOOP
      v_n := (length(v_src) - length(replace(v_src, v_from[i], ''))) / length(v_from[i]);
      IF v_n <> v_want[i] THEN
        RAISE EXCEPTION '00696: patch target % found % times, expected %', i, v_n, v_want[i];
      END IF;
      v_def := replace(v_def, v_from[i], v_to[i]);
    END LOOP;
    EXECUTE v_def;

    SELECT prosrc INTO v_src FROM pg_proc WHERE oid = c_fn;
    IF md5(v_src) <> c_new_md5 THEN
      RAISE EXCEPTION '00696: patched body has md5 %, expected %', md5(v_src), c_new_md5;
    END IF;
  END
  $patch$;

  -- CREATE succeeding proves nothing for plpgsql: run both modes once.
  DO $check$
  BEGIN
    PERFORM count(*) FROM public.search_pois_smart('capitolio', NULL, NULL, 30000, 3);
    PERFORM count(*) FROM public.search_pois_smart('capitolio', -25.4572, -54.5894, 30000, 3);
    PERFORM count(*) FROM public.search_pois_smart('capitolio', 23.1352, -82.3597, 30000, 3);
    IF NOT has_function_privilege('anon', 'public.search_pois_smart(text,double precision,double precision,integer,integer)', 'EXECUTE') THEN
      RAISE EXCEPTION '00696: anon lost EXECUTE on search_pois_smart';
    END IF;
  END
  $check$;
  ```

  The order of the replacements matters (target 2's new text contains target 2's old text; it is replaced only once). Do not reorder.

- [ ] **Step 6: run GREEN.** Must print `PASS` and exit 0:

  ```bash
  PGBIN=/c/Users/Eduardo/tools/pgsql/bin PGPORT=5463 PGUSER=pgtest bash supabase/tests/00696/run.sh supabase/migrations/00696_search_pois_smart_nationwide_without_origin.sql; echo "exit=$?"
  ```

  Also prove CRLF does not matter: copy the migration to a temp file with `sed 's/$/\r/'` and run `run.sh <that copy>`; it must also pass.

### Task 2: `search-places-google` treats a proximity outside Cuba as none

**Files:** `supabase/functions/search-places-google/_shared/google.ts`, `supabase/functions/search-places-google/index.ts:88`, `supabase/functions/search-places-google/_shared/google.test.ts`.

- [ ] **Step 1: failing tests** in `google.test.ts`:

  ```ts
  import { computeCacheKey, cubaProximity, googlePlacesAutocomplete } from './google.ts';

  describe('cubaProximity (QA R5-07)', () => {
    it('keeps a point inside Cuba', () => {
      expect(cubaProximity({ latitude: 23.1352, longitude: -82.3597 })).toEqual({ latitude: 23.1352, longitude: -82.3597 });
      expect(cubaProximity({ latitude: 20.0247, longitude: -75.8219 })).toEqual({ latitude: 20.0247, longitude: -75.8219 });
    });
    it('drops a point outside Cuba', () => {
      expect(cubaProximity({ latitude: -25.4572, longitude: -54.5894 })).toBeNull(); // Paraguay
      expect(cubaProximity({ latitude: 25.7617, longitude: -80.1918 })).toBeNull();  // Miami
      expect(cubaProximity({ latitude: 23.71, longitude: -82.36 })).toBeNull();      // just north of the bbox
    });
    it('keeps the bbox edge', () => {
      expect(cubaProximity({ latitude: 23.7, longitude: -85.2 })).toEqual({ latitude: 23.7, longitude: -85.2 });
    });
    it('rejects what is not a finite point', () => {
      expect(cubaProximity(null)).toBeNull();
      expect(cubaProximity(undefined)).toBeNull();
      expect(cubaProximity('23,-82')).toBeNull();
      expect(cubaProximity({ latitude: '23.1', longitude: -82.3 })).toBeNull();
      expect(cubaProximity({ latitude: Number.NaN, longitude: -82.3 })).toBeNull();
    });
  });
  ```

  Plus one test that `googlePlacesAutocomplete(query, CONFIG, undefined)` sends `locationRestriction` (read the autocomplete request body from the `fetch` stub) — the path a proximity outside Cuba now takes.

- [ ] **Step 2: run, expect FAIL** (`cubaProximity` is not exported):

  ```bash
  (cd packages/api && npx vitest run search-places-google); echo "exit=$?"
  ```

- [ ] **Step 3: implement** in `_shared/google.ts`, next to `CUBA_BBOX`:

  ```ts
  /**
   * Cuba as search sees it: CUBA_BBOX plus the 0.2° margin of the post-fetch
   * check below. The same box as search_pois_smart (00696) and
   * searchOriginInCuba in @tricigo/utils.
   */
  export const CUBA_SEARCH_BOUNDS = { minLat: 19.3, maxLat: 23.7, minLng: -85.2, maxLng: -73.8 } as const;

  /**
   * The request's proximity when it is a finite point inside Cuba, otherwise
   * null. A proximity outside Cuba (a relative booking from abroad, a GPS
   * abroad) means no proximity: locationRestriction to Cuba, instead of a
   * 25 km bias around Miami whose results the bbox check then drops
   * (QA R5-07). The body is untrusted JSON, so the shape is checked here.
   */
  export function cubaProximity(p: unknown): { latitude: number; longitude: number } | null {
    if (!p || typeof p !== 'object') return null;
    const { latitude, longitude } = p as { latitude?: unknown; longitude?: unknown };
    if (typeof latitude !== 'number' || typeof longitude !== 'number') return null;
    if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) return null;
    const b = CUBA_SEARCH_BOUNDS;
    if (latitude < b.minLat || latitude > b.maxLat || longitude < b.minLng || longitude > b.maxLng) return null;
    return { latitude, longitude };
  }
  ```

  In the post-fetch check replace the literals `d.lat < 19.3 || d.lat > 23.7 || d.lng < -85.2 || d.lng > -73.8` with the same comparison against `CUBA_SEARCH_BOUNDS` (keep its comment and log line). In `index.ts`, import `cubaProximity` and change line 88 to `const proximity = cubaProximity(body.proximity);`. The cache key is computed from this normalized value, so every request from abroad shares the no-proximity cache entry.

- [ ] **Step 4: run, expect PASS** (same command).

### Task 3: `searchOriginInCuba` and the Mapbox address localizer in `@tricigo/utils`

**Files:** `packages/utils/src/geo.ts`, `packages/utils/src/mapboxAddress.ts`, `packages/utils/src/index.ts`, `packages/utils/src/__tests__/searchOutsideCuba.test.ts`.

- [ ] **Step 1: failing tests** in `searchOutsideCuba.test.ts`. Look at how `packages/utils/src/__tests__/geo.test.ts` sets the Supabase/Mapbox env vars and stubs `fetch` (`vi.stubGlobal('fetch', …)`) and reuse that; clear caches with `clearPoiCaches()` between tests. Cover:
  - `searchOriginInCuba`: Havana and Santiago kept (returned as `{ latitude, longitude }` only); Paraguay, Miami, Key West (24.5551, −81.7800), (23.71, −82.36) → `null`; (23.7, −85.2) kept; `NaN`, `Infinity`, `null`, `undefined` → `null`.
  - `localizeMapboxAddress`, with the strings Mapbox really returned:

    | input | output |
    |---|---|
    | `'Havana, Havana Province, Cuba'` | `'La Habana'` |
    | `'Old Havana, Havana Province, Cuba'` | `'La Habana Vieja, La Habana'` |
    | `'Las Tunas, Las Tunas Province, Cuba'` | `'Las Tunas'` |
    | `'Santiago de Cuba, Santiago de Cuba Province, Cuba'` | `'Santiago de Cuba'` |
    | `'Pinar del Río Province, Cuba, Cuba'` | `'Pinar del Río'` |
    | `'Jatibonico, Provincia de Sancti Spíritus, Cuba'` | `'Jatibonico, Sancti Spíritus'` |
    | `'Provincia de Las Tunas, Cuba'` | `'Las Tunas'` |
    | `'Cuba, Cuba'` | `''` |
    | `'Calle 23, Vedado, La Habana'` | `'Calle 23, Vedado, La Habana'` (unchanged) |
    | `''`, `null`, `undefined` | `''` |
  - `searchPoisSupabase('capitolio', paraguay)`: the request body has `lat: null, lng: null`; from Havana it has the coordinates.
  - `searchStreetsSupabase('reina', paraguay)`: `lat: null, lng: null`.
  - `searchAddressSearchBox('capitolio', paraguay)`: URL has `country=cu` and no `proximity`; a feature whose `full_address` is `'Las Tunas, Las Tunas Province, Cuba'` comes back with `address` and `full_address` = `'Las Tunas'`; its `place_name` stays `'Cine Capitolio'`. A feature whose address localizes to `''` falls back to its name for `address`.
  - `searchAddress('capitolio', 5, paraguay)` (Mapbox geocode v6 path): URL has `country=cu` and no `proximity`.
  - `searchAddressGoogle('capitolio', fakeSupabase, paraguay)`: the `invoke` body has `proximity: undefined`.
  - `lookupIntersectionPoint('23', 'L', undefined, paraguay)` and `suggestCrossStreetsSupabase('23', paraguay)`: the bodies send `p_lat: null, p_lng: null` (look at each function's current body keys and assert on those).

- [ ] **Step 2: run, expect FAIL:**

  ```bash
  pnpm --filter @tricigo/utils exec vitest run src/__tests__/searchOutsideCuba.test.ts; echo "exit=$?"
  ```

- [ ] **Step 3: implement.** In `geo.ts`, after `isInCubaBox`:

  ```ts
  /**
   * Cuba as the search stack sees it: the bbox of search-places-google's
   * post-fetch check, of search_pois_smart (00696) and of the dispatch
   * geofence (00526). 0.2° wider than CUBA_VIEWBOX so cayos and coastal
   * venues stay inside.
   */
  export const CUBA_SEARCH_BBOX = { minLat: 19.3, maxLat: 23.7, minLng: -85.2, maxLng: -73.8 } as const;

  /**
   * The origin a search should be biased to: the rider's position when it is
   * inside Cuba, otherwise null. A position outside Cuba (a relative booking
   * from Miami, a phone whose GPS is abroad) means the same as no position:
   * a nationwide search. Every provider call goes through this (QA R5-07).
   */
  export function searchOriginInCuba(
    p: { latitude: number; longitude: number } | null | undefined,
  ): { latitude: number; longitude: number } | null {
    if (!p) return null;
    const { latitude, longitude } = p;
    if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) return null;
    const b = CUBA_SEARCH_BBOX;
    if (latitude < b.minLat || latitude > b.maxLat || longitude < b.minLng || longitude > b.maxLng) return null;
    return { latitude, longitude };
  }
  ```

  Then, at the top of each function below, compute `const origin = searchOriginInCuba(proximity);` and use `origin` everywhere the function used `proximity` (cache keys included):
  - `searchAddressMapbox`: always set `country: 'cu'` (delete the `inCuba` branch); `proximity` param only when `origin`; `address` = `localizeMapboxAddress(...)` of the current value, falling back to `props.name` when that is empty. Remove `isInCubaBox` if nothing else uses it (keep `CUBA_VIEWBOX`, Nominatim uses it).
  - `searchAddressSearchBox`: `proximity` param only when `origin`; `const fullAddr = localizeMapboxAddress((props?.full_address as string) || (props?.place_formatted as string) || '');` (`address: fullAddr || name`, `full_address: fullAddr` stay as they are).
  - `searchAddressGoogle`: `proximity: origin ?? undefined`.
  - `searchPoisSupabase`, `searchStreetsSupabase`: `lat`/`lng` from `origin`.
  - `lookupIntersectionPoint`, `suggestCrossStreetsSupabase`: their `p_lat`/`p_lng` from `origin`.

  Create `packages/utils/src/mapboxAddress.ts`:

  ```ts
  /**
   * Mapbox Search Box answers many Cuban POIs in English even with
   * `language=es` ("Havana, Havana Province, Cuba", "Old Havana") and adds
   * noise segments ("Pinar del Río Province, Cuba, Cuba"). This rewrites the
   * ADDRESS of a Mapbox row into the Spanish the rest of the dropdown uses.
   * Only whole comma-separated segments change; names are never touched
   * (QA R5-06).
   */
  const SEGMENT_ES: Record<string, string> = {
    havana: 'La Habana',
    'old havana': 'La Habana Vieja',
    'central havana': 'Centro Habana',
    'east havana': 'Habana del Este',
    'isle of youth': 'Isla de la Juventud',
  };

  function foldKey(s: string): string {
    return s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
  }

  export function localizeMapboxAddress(address: string | null | undefined): string {
    if (!address) return '';
    const out: string[] = [];
    const seen = new Set<string>();
    for (const raw of address.split(',')) {
      let seg = raw.trim();
      if (!seg) continue;
      const province = seg.match(/^(.+?)\s+Province$/i) ?? seg.match(/^Provincia de\s+(.+)$/i);
      if (province?.[1]) seg = province[1].trim();
      const key = foldKey(seg);
      if (key === 'cuba' || key === 'cu') continue;
      seg = SEGMENT_ES[key] ?? seg;
      const finalKey = foldKey(seg);
      if (seen.has(finalKey)) continue;
      seen.add(finalKey);
      out.push(seg);
    }
    return out.join(', ');
  }
  ```

  Export `searchOriginInCuba`, `CUBA_SEARCH_BBOX` (they come through `export * from './geo'`; check) and `localizeMapboxAddress` (add `export { localizeMapboxAddress } from './mapboxAddress';` to `index.ts`).

- [ ] **Step 4: run, expect PASS**, then the whole utils suite:

  ```bash
  pnpm --filter @tricigo/utils test; echo "exit=$?"
  ```

### Task 4: the ranking ignores an origin outside Cuba

**Files:** `packages/utils/src/addressSearch.ts`, test in `searchOutsideCuba.test.ts`.

- [ ] **Step 1: failing test:** three results (one in Havana, one in Holguín, one in Santiago); `rankSearchResults(results, 'x', paraguay)` returns the same order as `rankSearchResults(results, 'x', null)`, and `scoreSearchResult(r, 'x', paraguay)` equals `scoreSearchResult(r, 'x', null)` for each.
- [ ] **Step 2: run, expect FAIL.**
- [ ] **Step 3: implement:** in `scoreSearchResult` and `rankSearchResults`, `const origin = searchOriginInCuba(proximity);` (import from `./geo`) and use `origin` instead of `proximity` (in `rankSearchResults`, pass `origin` down to `scoreSearchResult`).
- [ ] **Step 4: run, expect PASS** (whole utils suite).

### Task 5: the rider's search box never keeps an origin outside Cuba

**Files:** `apps/client/src/components/AddressSearchInput.tsx` (around lines 176–215). Do not touch `apps/client/app/(tabs)/index.tsx`.

- [ ] **Step 1:** add `searchOriginInCuba` to the `@tricigo/utils` import. Stage 1 (cache):

  ```ts
  const origin = searchOriginInCuba({ latitude, longitude });
  if (origin) setUserLocation((prev) => prev ?? origin);
  ```

  Stage 2 (fresh GPS): `setUserLocation(searchOriginInCuba({ latitude, longitude }));` (a fresh fix abroad clears a stale Cuban cache; keep persisting the raw fix to AsyncStorage as today).
- [ ] **Step 2:** if the component receives a rider-position prop that also feeds search or the per-row distance (see the doc comment near line 75), pass it through `searchOriginInCuba` the same way. The web search components (`apps/web/src/components/AddressAutocomplete.tsx`, `apps/client/src/components/WebAddressInput.tsx`, `apps/admin/src/components/AdminAddressSearch.tsx`) are covered by Tasks 3–4; change them only if they show a distance to the rider computed from a raw proximity.
- [ ] **Step 3:** `pnpm check-types; echo "exit=$?"` must exit 0.

### Task 6: CLAUDE.md

**Files:** `CLAUDE.md`, § "Search de direcciones — estado canónico".

- [ ] Add a row to "Estado actual en prod": `RPC search_pois_smart` | `v2 (00583) + 00696` | sin origen, o con origen fuera de Cuba (bbox 19.3..23.7 / −85.2..−73.8), busca en todo el país: sin filtro ni término de distancia, `distance_m` NULL; con origen en Cuba, igual que antes. Add to the migrations table a row for 00696 with the same one-line summary.
- [ ] Under "Debugging guide", add: **Síntoma: "sin ubicación (o desde el exterior) no aparece ningún lugar nuestro"** → `search_pois_smart` antes de 00696 devolvía 0 filas sin origen y filtraba todo con 30 km desde afuera. El cliente pasa todo origen por `searchOriginInCuba` (`@tricigo/utils`) y la Edge Function por `cubaProximity`. Mapbox devuelve direcciones en inglés para muchos POIs aunque se pida `language=es`: las reescribe `localizeMapboxAddress`.
- [ ] Spanish neutral, tuteo, no em dash in new text.

### Task 7: validation (run all, paste the output)

```bash
pnpm check-types; echo "exit=$?"
pnpm --filter @tricigo/utils test; echo "exit=$?"
(cd packages/api && npx vitest run search-places-google); echo "exit=$?"
PGBIN=/c/Users/Eduardo/tools/pgsql/bin PGPORT=5463 PGUSER=pgtest bash supabase/tests/00696/run.sh none; echo "exit=$?"            # expect 1 + FAIL lines
PGBIN=/c/Users/Eduardo/tools/pgsql/bin PGPORT=5463 PGUSER=pgtest bash supabase/tests/00696/run.sh supabase/migrations/00696_search_pois_smart_nationwide_without_origin.sql; echo "exit=$?"   # expect PASS, 0
pnpm review:areas
git status --short
```

Not for the implementer (needs production access, done by the reviewer):

- Production A/B with the **file**: a `DO` that `EXECUTE`s the migration text and re-runs the 24-query probe (Havana and Santiago identical to the live function, national ≤ 100 ms), then `RAISE EXCEPTION` so nothing stays.
- After the PR is approved, apply 00696 (read the file from the pushed commit with `net.http_get` and execute it only if its md5 matches, because of the backslashes in the `E''` strings), and deploy `search-places-google` (`npx supabase@2.122.0 functions deploy search-places-google --use-api`). Each with Eduardo's OK.

## Risks

- **Plan cache:** `v_national OR ST_DWithin(...)` folds to a constant in a custom plan. A generic plan keeps the `OR`; measured in one session that alternated both modes (where plpgsql's plan cache was in play), Havana stayed as fast as the live function.
- **Unordered national keyword results:** "farmacia" without origin lists pharmacies from any province. Acceptable and the same as Google/Mapbox without proximity; the rider's text narrows it.
- **Old builds:** the server patch and the EF fix them on deploy. Mapbox localization and the client-side normalization need the next OTA/build (the rider app) and the web deploy (merge).
- **Mapbox segment rewrite:** a street literally called "Havana" as a whole segment would read "La Habana". Accepted.
