# Direcciones y lugares

> Parte de [`CLAUDE.md`](../../CLAUDE.md), que tiene las reglas de siempre y el índice. Una lección nueva de este tema va aquí, con su título en ese índice.

### Search de direcciones — estado canónico (Tier 1.5–1.7 · fuzzy 2026-06-01 · campaña de precisión 2026-08-04/05 · huella de landmarks 2026-08-21)

> Esta sección documenta el estado actual del search y los patrones aprendidos durante 5 sesiones de trabajo (26 PRs mergeados). Sirve para diagnosticar bugs futuros sin re-descubrir contexto.

**La lección transversal de toda la campaña de agosto: cada capa tenía un sesgo de normalización distinto (tildes crudas, alias no comparado, prefijo "Calle" inflando el rank, listas de categorías de la era OSM, nombres de 1 carácter tratados como substring), y en todas el mismo síntoma — la calidad del texto le ganaba a la cercanía por un tecnicismo.** Si aparece un bug nuevo de "me devuelve una calle lejana con nombre parecido", buscá el sesgo de normalización antes que el ranking.

#### Estado actual en prod

| Pieza | Versión | Notas |
|---|---|---|
| RPC `public.search_streets` | **v9 (00553)** | unaccent + velocidad (00544) → dedupe por alias (00552) → nombre pelado sin prefijo genérico + **consultas de 1 carácter** (00553). Buckets 25/100/300 km, difusos al fondo |
| Tabla `public.street_search_names` | 12.476 nombres, **00544** | Diccionario precalculado (`norm_raw`/`norm_disp`/`norm_official`/`norm_bare`/`norm_bare_official`), mantenido por trigger a nivel sentencia. Es lo que hace que el search sea ~200 ms y no 11 s |
| Tabla `public.street_intersections` | 381.951 rows | 16 provincias. `municipality`/`province` re-derivados de `cuba_admin_areas` en **00545** (antes el 63 % traía barrios de OSM mal asignados) |
| EF `search-places-google` | version 5 ACTIVE | locationBias 25km + locationRestriction Cuba bbox + bbox margin ±0.2° + cache 30d + daily cap 1000 + session tokens |
| Helpers SQL | `_street_display_name`, `_street_official_name` (00548), `_street_bare_name` (00553), `_street_full_display`, `_street_normalize_key` | Inmutables, reusables |
| Cliente — 4 componentes search | AbortController + cache + empty state + cleanup | rider mobile, rider web, web landing. **El driver ya no tiene búsqueda de direcciones** (removida en #905) |
| RPC `get_destination_suggestions` | 00359 (+ 00360 fix) | Predicciones de destino history-aware; servicio RPC-first con fallback cliente |
| RPCs de dirección cubana | **00554** | `find_intersection_point` v4 + `suggest_cross_streets` v2: nombres de 1-2 caracteres por palabra completa. Antes buscar la calle "L" matcheaba las 6.883 llamadas "Calle …" y devolvía Calle K |
| Reverse geocode | 00547 + 00550 + **00570** | `get_nearest_cross_streets` con umbral 8 m (era 20, perdía callejones); `lookup_nearest_poi_ranked` **v3**: filtra por `tricigo_category` (la lista OSM excluía el 84,6 %) + **distancia EFECTIVA a la huella del landmark** (`cuba_pois.footprint_radius_m`, 6 semillas curadas) — el pin sobre la Manzana de Gómez dice Kempinski, no "Rooftop Pool & Bar". **El punto que marca una persona va solo a nuestra base, a Mapbox y a Nominatim** (`addressServices.test.ts`): Overpass se quitó en diciembre de 2026, porque recibía la posición exacta y la política de privacidad no lo nombra |
| RPC `search_pois_smart` | 00362 trgm + 00550 + v2 (00583) + **00696** | Nombres tolerantes a typos; river/lake/fountain salen de la lista de exclusión. Desde 00696, sin origen, o con origen fuera de Cuba (bbox 19.3..23.7 / −85.2..−73.8), busca en todo el país: sin filtro ni término de distancia, `distance_m` NULL; con origen en Cuba, igual que antes |
| `cuba_search_keywords` | **00551** | SOLO categorías genéricas — 10 marcas borradas (Coppelia/CADECA/ETECSA/Viazul…) porque el anti-placeholder hundía al lugar exacto buscado |
| Resolver `searchResultEmoji` | `packages/utils/src/addressSearch.ts` | Emoji de categoría en TODO resultado: tricigo cat → calle 🛣️ / esquina 🔀 → categoría cruda → keyword del nombre → 📍 |
| Anti-pin-inventado | 00546 + `isPlaceholderAddress` | Las sugerencias de transversal llevan coordenada `NaN` + `needsResolution` a propósito: antes se rellenaban con el GPS del pasajero y una dirección a medio escribir llegaba a viajes reales |
| Higiene de datos `cuba_pois` | **00571** | El sync semanal ya NO resucita filas desactivadas (`is_active` queda bajo control de curación; los INSERT nuevos siguen naciendo activos). 757 filas fuera-de-Cuba desactivadas + dupes tele-transportados de hoteles famosos fuera |

**Verificación rápida de salud del search:**

```sql
-- 1. RPC existe con el shape correcto (debe devolver 7 columns incluyendo distance_m)
SELECT pg_get_function_result(p.oid) FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
WHERE n.nspname = 'public' AND p.proname = 'search_streets';

-- 2. Cobertura de datos por provincia
SELECT province, COUNT(*) AS rows, COUNT(DISTINCT main_street) AS calles
FROM street_intersections WHERE province IS NOT NULL
GROUP BY province ORDER BY rows DESC;

-- 3. Smoke contra prod: 4 queries cubanos típicos desde Capitolio
SELECT 'Belascoaín' AS q, name, address FROM search_streets('Belascoaín', 23.1357, -82.3666, 2)
UNION ALL SELECT 'Reina', name, address FROM search_streets('Reina', 23.1357, -82.3666, 2)
UNION ALL SELECT 'Galiano', name, address FROM search_streets('Galiano', 23.1357, -82.3666, 2)
UNION ALL SELECT 'Carlos III', name, address FROM search_streets('Carlos III', 23.1357, -82.3666, 2);
-- Esperado: nombres con alias popular + cross_street en form "alias (oficial)"

-- 4. EF Google está siendo invocado por users reales
SELECT day, call_count, cache_hits FROM google_places_daily_counter ORDER BY day DESC LIMIT 7;
```

#### Patrones canónicos aprendidos

**1. Detectar drift git/prod antes de crear migration `CREATE OR REPLACE FUNCTION`**

Antes de escribir una nueva migration que crea una RPC, verificar que NO exista ya en prod con un shape diferente. Postgres rechaza `CREATE OR REPLACE` con `42P13: cannot change return type of existing function` y la migration falla a mitad. El caso real: PR #249 intentó crear `search_streets` que ya existía en prod (creada manualmente sin migration en git).

```sql
-- Pre-flight obligatorio antes de cada CREATE OR REPLACE FUNCTION nueva:
SELECT pg_get_function_identity_arguments(p.oid) AS args,
       pg_get_function_result(p.oid) AS returns
FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
WHERE n.nspname = 'public' AND p.proname = '<funcion>';
```

Si devuelve filas → la función ya existe. **Opciones**:
- Mantener el shape exacto (mejor body, mismo return) → CREATE OR REPLACE funciona
- Cambiar el shape → necesita `DROP FUNCTION ... CASCADE` primero (riesgoso, puede romper dependencias)

**2. Cache shape mismatch — el cache guarda array directo, EF lo envuelve en `{data:[...]}`**

El EF `search-places-google` guarda en `google_places_cache.response_json` el **array crudo** de `SearchBoxResult[]`, NO un objeto `{data: [...]}`. Cuando hay cache hit, el EF lo envuelve antes de devolver al cliente: `return {data: cachedArr, source: 'cache'}`. Si interpretás un dump del cache pensando que el shape es `{data:[...]}`, te equivocás.

Ver `supabase/functions/search-places-google/index.ts:126-133` y `_shared/google.ts` línea de cache_put.

**3. Testing del EF con curl: necesita JWT real, no publishable key**

El EF tiene `verify_jwt: true`. El nuevo `sb_publishable_*` key NO es JWT — el EF lo rechaza con 401. Para smoke testing desde curl, usar el **legacy anon JWT** (aunque esté marcado `disabled: true`, sigue siendo válido para el EF):

```bash
# Obtener el legacy anon JWT via MCP:
# mcp__e4ba2dbd...get_publishable_keys → buscar el key con type='legacy' y format JWT
JWT="eyJhbGc...IS0iQ"   # 200+ chars, formato JWT clásico
URL="https://lqaufszburqvlslpcuac.supabase.co"

curl -sX POST "$URL/functions/v1/search-places-google" \
  -H "Authorization: Bearer $JWT" \
  -H "Content-Type: application/json" \
  -d '{"query":"<query>","proximity":{"latitude":23.1357,"longitude":-82.3666}}'
```

Si recibís `{"code":"UNAUTHORIZED_INVALID_JWT_FORMAT"}` → estás pasando el publishable key, no el JWT.

**4. locationBias vs locationRestriction (Google Places API)**

Google rechaza con `400 INVALID_ARGUMENT` si pasás AMBOS. Bug verificado 2026-05-25 (PR I): versión 3 del EF seteaba los dos cuando había proximity → todas las búsquedas con GPS fallaban silenciosamente.

**Resolución canónica (Tier 1.6 PR #261, version 5 ACTIVE):**
- Con `proximity` (GPS del user) → `locationBias` con radius **25km** (cubre Cuban metro areas; 5km es muy estrecho)
- Sin `proximity` → `locationRestriction` con Cuba bbox completo
- Post-fetch sanity check con bbox margin ±0.2° (`lat 19.3-23.7, lng -85.2 to -73.8`) para tolerar venues costeros que Google bend slightly fuera del bbox canónico

Ver `supabase/functions/search-places-google/_shared/google.ts:95-123` + `228`.

**5. Alias normalization regex pattern (OSM en Cuba)**

OSM guarda muchas calles cubanas como `"Nombre Oficial (Alias)"` (e.g. "Padre Varela (Belascoaín)", "Avenida Salvador Allende (Carlos III)"). Los cubanos buscan el **alias entre paréntesis**, no el oficial. El helper canónico:

```sql
CREATE FUNCTION _street_display_name(s TEXT) RETURNS TEXT LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE
    WHEN s IS NULL THEN NULL
    WHEN s ~ '^.+\s+\(([^)]+)\)\s*$' THEN
      trim(regexp_replace(s, '^.+\s+\(([^)]+)\)\s*$', '\1'))   -- extract alias
    ELSE s
  END;
$$;
```

Para dedup canónico (colapsar "Ampliacion" vs "Ampliación"): `LOWER(unaccent(_street_display_name(main_street)))`. Tanto `pg_trgm` como `unaccent` están instaladas en el cluster.

**6. Cliente robustness pattern (los 4 search components)**

Hoy todos los components search siguen el mismo pattern:

```ts
// Refs:
const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
const lastQueryRef = useRef<string>('');
const abortRef = useRef<AbortController | null>(null);
const queryCacheRef = useRef<Map<string, Outcome>>(new Map());  // LRU cap 50
const sessionTokenRef = useRef<string | null>(null);   // Google session token
const hasSearchedRef = useRef(false);                   // gate empty state

// handleChangeText:
// 1. abort previous in-flight: abortRef.current?.abort()
// 2. clear timeout: clearTimeout(debounceRef.current)
// 3. if empty: reset all refs + return
// 4. cache check: si hit, render instant y return
// 5. lazy-init session token si null
// 6. setTimeout (300-350ms) → AbortController nuevo + searchUnified(signal)
// 7. drop stale: if lastQueryRef.current !== text || controller.signal.aborted → return
// 8. set results + cache.set(query, outcome) + LRU evict si > 50

// useEffect cleanup on unmount: clearTimeout + abort
// useEffect on `near` change: queryCacheRef.current.clear()
```

Referencia canónica: `apps/client/src/components/AddressSearchInput.tsx`. Mismo pattern en los otros 3 (`WebAddressInput.tsx`, `apps/driver/src/components/AddressSearchBar.tsx`, `apps/web/src/components/AddressAutocomplete.tsx`).

**Sin este pattern**, el componente sufre: race conditions (response vieja sobrescribe nueva), calls duplicadas (re-typing gasta sesiones Google), leaks (pending fetches después de navigate).

#### Novedades 2026-06-01 (fuzzy + sugerencias + emoji)

**1. `searchResultEmoji(result)` — emoji de categoría en TODO resultado.** Vive en `packages/utils/src/addressSearch.ts` (módulo compartido, con tests TDD). Cadena de fallback, primer match gana: (1) `tricigoCategoryEmoji` si la tricigo-category es conocida; (2) `category==='street'` → 🛣️, dirección con " e/ " / " entre " → 🔀; (3) mapa de **categoría cruda** del provider (landmark→🏛️, public_transport→🚌, botanical_garden→🌳, retail→🛍️…); (4) **keyword español del nombre** (capitolio→🏛️, teatro→🎭, museo→🖼️…); (5) 📍 solo como último recurso. Lo usan los 4 componentes (rider/web/driver/guest) — reemplazó sus mapas locales divergentes (`getResultIcon`/`getIcon`). Garantiza el emoji en pantalla aunque la DB tenga la categoría en `other`.

**2. Re-categorización de `other` (00364) — complementa al resolver.** `other` era la 2ª categoría más grande de `cuba_pois`. La migración (DATA, idempotente, conservadora) reclasificó ~1241 filas de alta confianza por su categoría cruda: public_transport→transport (~923), dining→restaurant, church→religion, retail→shop, garden/plaza→park. Lo ambiguo queda `other` y lo cubre el resolver por keyword. Verificación: `SELECT count(*) FROM cuba_pois WHERE tricigo_category='other' AND category='public_transport'` debe dar **0**; `tricigo_category='transport'` quedó en ~10.3k.

**3. `get_destination_suggestions` (00359/00360) — predicciones history-aware.** Servicio en `packages/api` con patrón **RPC-first + fallback cliente** (tolera ausencia de la RPC sin romper UX). El hook `useDestinationPredictions` quedó unificado entre rider y driver.

**4. Fuzzy matching cubano (00361/00362/00363).** `find_intersection_point` y `suggest_cross_streets` (00361) + `search_pois_smart` (00362) usan `unaccent` + `pg_trgm` → toleran acentos faltantes y typos. 00363 hace que `find_intersection_point` devuelva la dirección en forma **canónica** "X e/ Y y Z".

#### Migraciones del search (orden cronológico)

| Migration | Foco | Notas |
|---|---|---|
| 00088 | `street_intersections` schema + GIST index | Schema OK desde hace meses |
| 00091 / 00264 | `find_intersection_point` RPC | Resuelve "X e/ Y y Z" → coords. NO TOCAR |
| 00093 / 00108 | `suggest_cross_streets` RPC + escape fix | Autocomplete cross-street typing |
| 00304 | `google_places_cache` + RPCs cache | Cache 30d + daily counter |
| 00329 | `search_streets` v2 — reconcile drift | pg_trgm + escape wildcards + plpgsql guardrails |
| 00330 | v3 — proximity-aware ranking | Distance buckets 25/100/300km dominan match_rank |
| 00331 | v4 — dedup main_street | DROP municipality del DISTINCT ON |
| 00332 | v5 — alias normalization (main) | Helpers `_street_display_name` + `_street_normalize_key` |
| 00333 | v6 — cross_street alias también | Helper `_street_full_display` aplicado a cross |
| 00359 / 00360 | `get_destination_suggestions` RPC (+ fix variable conflict) | Predicciones de destino history-aware (RPC-first, fallback cliente) |
| 00361 | RPCs de dirección cubana: unaccent + trgm | `find_intersection_point` / `suggest_cross_streets` tolerantes a acento + typo |
| 00362 | `search_pois_smart` trgm | Nombres de POI tolerantes a typos |
| 00363 | `find_intersection_point` — dirección canónica | Devuelve la forma canónica "X e/ Y y Z" |
| 00364 | Re-categorizar `other` cuba_pois (DATA) | ~1241 filas → transport/restaurant/religion/shop/park; conservador, idempotente |
| **Campaña de precisión 2026-08-04/05** (PRs #929–#937) — disparada por "Callejón de los Protestantes → N e/ 9 y 11 a 1,5 km" | | |
| 00544 | v7 — **unaccent + velocidad** | Diccionario `street_search_names` + índice cubriente. El search comparaba tildes literalmente y tardaba **11,4 s** |
| 00545 | Backfill `municipality`/`province` desde `cuba_admin_areas` | El 63 % traía nombres de barrio de OSM mal asignados. Correr en tandas: revienta el timeout |
| 00546 | Backstop anti-placeholder | `_ride_address_is_placeholder` — texto a medio escribir llegaba como dirección de viajes reales |
| 00547 | `get_nearest_cross_streets` umbral 20 m → **8 m** | Las cuadras cortas (callejones) se perdían y el punto quedaba etiquetado con la calle vecina. Es el síntoma del reporte original |
| 00548 | v8 — **nombre oficial** de las calles con alias | 10,5 % de las calles usa "Oficial (Alias)"; tecleando el oficial devolvía otra a 18 km |
| 00549 | `find_intersection_point` v3 — esquinas inexistentes | Rama `exact_corner` con `cross_street_2` + puerta de palabra completa |
| 00550 | Reverse geocode de lugares por `tricigo_category` | La lista blanca OSM excluía el **84,6 %** de `cuba_pois` — todas las playas. Parado en Playa Guardalavaca la dirección era "Holguín" |
| 00551 | Sacar 10 marcas de `cuba_search_keywords` | Registradas como categoría, el anti-placeholder hundía al lugar exacto buscado |
| 00552 | v8.1 — el dedupe por alias se comía el mejor match | Dos calles oficiales que comparten alias. **Lo encontró la verificación con semillas de OTRA provincia** |
| 00553 | v9 — **prefijo genérico + 1 carácter** | "Calle"/"Avenida" decidían el rank (`23` daba una a 7 km); las calles de 1 letra (11 % de las esquinas) no se podían buscar |
| 00554 | `find_intersection_point` v4 + `suggest_cross_streets` v2 | Nombres de 1-2 caracteres por palabra completa: `'%l%'` matchea "Calle …" porque *calle* tiene una `l` → buscar "L" devolvía **Calle K** |
| *(00555–00569: otras áreas, no search)* | | |
| **00570** | **Huella de landmarks** — `cuba_pois.footprint_radius_m` + `lookup_nearest_poi_ranked` v3 (PR #976, **aplicada 2026-08-21**) | El pin sobre un landmark-cuadra decía su sub-local: "Rooftop Pool & Bar" (11.6 m) le ganaba al Kempinski (23 m) porque las bandas de 10 m van contra el PUNTO que representa la cuadra. Distancia efectiva `GREATEST(0, cruda − huella)` en gather/bandas/orden/**`distance_m` devuelto**; desempates finales cruda + `p.id` |
| **00571** | **Limpieza curada de `cuba_pois`** + el sync deja de resucitar filas desactivadas (PR #978, **aplicada 2026-08-21**) | 757 filas activas FUERA de Cuba (Bahamas/Caimán/cruceros), dupes tele-transportados de hoteles famosos ("Kempinski" en Nuevo Vedado a d=0), y el punto del admin "Parque Central" movido al parque real. **Paso 0 obligatorio**: `bulk_upsert_pois`/`apply_osm_delta_batch` forzaban `is_active=TRUE` al re-encontrar la fila upstream — sin ese parche, TODA limpieza no-admin se revertía en el sync semanal |
| 00696 | `search_pois_smart`: búsqueda nacional sin origen o con origen fuera de Cuba | Bbox 19.3..23.7 / −85.2..−73.8: sin filtro ni término de distancia, `distance_m` NULL; con origen en Cuba, igual que antes |

**Numeración próxima libre — calculala, no la leas de acá.** El número escrito en este archivo vence en horas: el 2026-08-21 caducó **dos veces el mismo día** (00571 se la llevó un merge, 00573 un PR abierto minutos después de documentarla). Son dos consultas y **hacen falta las dos**:

```bash
git ls-tree origin/master supabase/migrations/ | awk -F'\t' '{print $2}' | sort -r | head -5
for pr in $(gh pr list --state open --json number --jq '.[].number'); do gh pr view $pr --json files --jq '.files[].path' | grep supabase/migrations; done
```

**El cruce contra PRs abiertos no es un segundo chequeo opcional, es el que decide**, porque un número reservado puede ser un HUECO en master (ver el detalle en § "Pre-flight para elegir número de migración"). Foto del 2026-08-22, asumila vencida: master en **00572**; reservadas **00569** (#965) y **00573** (#981); **00574** anunciada por otra sesión sin PR todavía; próxima libre **00575**.

#### Huella de landmarks — el pin sobre un landmark grande debe decir el landmark (00570, 2026-08-21)

**Mecánica.** `cuba_pois.footprint_radius_m` (smallint, `NULL` = comportamiento idéntico byte a byte; CHECK: solo `is_admin`, 1..60 — **el 60 está ACOPLADO al prefiltro constante `p_radius_m + 60`** que conserva el índice GIST; si se sube uno, subir el otro). `lookup_nearest_poi_ranked` v3 usa la distancia EFECTIVA en el gather, las bandas, el orden **y el `distance_m` devuelto** — devolverla efectiva es load-bearing: el cliente solo antepone el POI si `distance_m ≤ 20` (`POI_INCLUSION_THRESHOLD_M` en `packages/utils/src/geo.ts`); con la cruda el fix ganaría el ranking y perdería la pantalla. Dentro de la huella el landmark cae en banda 0 e `is_admin` gana el empate contra cualquier sub-local pegado al pin → robusto a imports futuros sin curar nada más. Semillas vivas: Kempinski 30, Hotel Nacional 40, Habana Libre 23, Iberostar Selection Parque Central 8, Inglaterra 10, Casagranda (Santiago) 5.

**Protocolo para sembrar una huella nueva** (todo contra la función viva ANTES de sembrar; los radios de 00570 se re-derivaron 3 veces porque cada borrador flipeaba un vecino real que la suite cazó):

1. **La zona de influencia real es `r + 10 m`** (el ancho de banda): el pin propio de un vecino flipea apenas `dist − r < 10`, y un pin a 5-7 m de su PUERTA flipea antes (medido: Pastelería Francesa a 6.3 m del pin perdía contra Inglaterra con r=12). Regla: `r ≤ dist(vecino genuino más cercano) − 15`, y `r + 10` debe caber en el cuerpo físico del landmark + su propia acera.
2. **Dump del vecindario a 45 m** y clasificar cada punto: amenity propio / basura mal geocodificada / vecino genuino. **Los landmarks famosos son imanes de basura geocodificada** ("Estadio Latinoamericano" a 9.8 m del Hotel Nacional, "Playa Boca Ciega" a 13.4 m del Iberostar PC): dentro del círculo físico del landmark, tragar lo ajeno MEJORA la etiqueta.
3. **Suite mínima**: pines del caso + **sobrevivientes** (el punto exacto del vecino genuino más cercano Y un pin a ~6 m de su puerta) + los 3 controles de 00550 + grilla 9×9 paso 15 m. En grillas multi-semilla la aserción es **cross-seed**: un pin del grid de X puede caer legítimamente en el halo de Y (pasó entre Iberostar PC y Kempinski, a 114 m entre sí).
4. **NO sembrados, con causa — no reintentar**: Ambos Mundos (no hay bug: su único sub-local a 6.8 m siempre comparte banda e `is_admin` ya gana hoy), Brisas Guardalavaca (hostales a 19-22 m del punto = patrón lección-721), "Parque Central" admin (su punto estaba a 7.5 m del hotel Iberostar — **00571 lo movió al centro real del parque**; sigue sin huella, re-evaluable con este protocolo si aparece el síntoma), Iberostar Grand Trinidad (caso de control + vecindario basural), Melia Cohiba (fila sucia, `tricigo_category='transport'`).

#### Novedades 2026-09-05 (PR #989 — mapa del cliente: búsqueda, pin, notas)

- **Esquinas en forma cubana "X y Y" / "X esq. Y".** El servidor las resolvía desde hace meses (`find_intersection_point(main, cross1, NULL)`), pero `parseCubanAddress` solo entendía "e/"/"entre", así que "23 y 12" iba a `search_streets` y volvía como dos calles sueltas. Ahora `parseCornerQuery` (`geo.ts`) las detecta y la búsqueda corre **en paralelo** (cuarto miembro del `Promise.all`) y solo **antepone** el resultado — nunca corto-circuito, para que un POI llamado "Pan y Canela" conserve su fila.
- **Zona amplia ⇒ confirmación de pin obligatoria.** Medido en prod: 13 % de los destinos eran una zona pelada ("Vedado, La Habana", "Cerro, La Habana"). Dos orígenes: (a) fila de Google/Mapbox de tipo `locality/sublocality/neighborhood/…` que pasaba por POI porque `displayName ≠ address` (ahora `isZoneLevelResult` → `zoneLike` → picker con caption "Es una zona amplia"); (b) pin del picker sin calle a <200 m (la capa `locality` del reverse geocode) — ahora el picker muestra confianza (`pinConfidence(source)`: exacta / sin calle cercana) y el botón dice "Confirmar de todos modos". La rama **pickup** de `onSelect` ignoraba `confirmPin`; ya no.
- **Marcadores arrastrables** en el mapa de selección: `PointAnnotation draggable` (long-press y mover; API verificada en `node_modules/@rnmapbox/maps/lib/typescript`). Tres trampas resueltas: el re-fit de bounds salta la cámara tras soltar (grabar `lastFitRideKey` ANTES de avisar al padre); el long-press sobre un marcador debe ser arrastre y no picker (`isNearScreenPoint` sobre `getPointInView`); el bounce del destino vive en un `MarkerView` que `PointAnnotation` no puede animar (ghost swap de 600 ms). Opt-in por props: revisión y viaje activo siguen con pines fijos.
- **Notas al conductor (00578)**: `rides.pickup_notes/dropoff_notes` (≤200). Regla dura: **no** van en el push de oferta (`notify_driver_new_offer`) ni en `SharedRideView`; el conductor las ve en el hero de `DriverTripView` y en `RouteInfoCard`, nunca en la tarjeta de oferta. El cliente tolera la migración sin aplicar: `createRide` reintenta el insert SIN las dos claves ante `PGRST204` que nombre esas columnas (otras columnas ausentes siguen fallando). Casa/Trabajo son slots fijos (`SavedLocation.kind`; `resolveFixedPlaces` cae a la etiqueta para filas legacy) con `details` que prellenan la nota.
- **Ensayo de la migración en Postgres local** (patrón de la sección de `audit_log`): el texto de `pg_get_functiondef` termina en `$function$` **sin punto y coma** — al pegarlo en un andamio hay que cerrarlo con `;` o el statement siguiente se lo traga (costó una vuelta). El md5 del cuerpo parcheado se calcula en Python con el mismo `replace` y se compara con `md5(prosrc)` local: igualdad = el `DO $patch$` hizo exactamente lo previsto.
- **`packages/api/src/__tests__/ride.integration.test.ts` mockea `@tricigo/utils` entero**: cualquier util nuevo que use `ride.service.ts` hay que agregarlo a ese `vi.mock` o la suite falla con "No 'X' export is defined on the mock".

#### Confirming an old pickup (TG-355, 2026-12-26)

A draft owns a unique `bookingId`; a point chosen or confirmed by the rider carries `chosenFor` for
that booking. Only matching ids exempt a pickup from the question. Otherwise "Solicitar" opens the
map on that exact point unless `latestPosition` proves the rider is within 150 m and its position
is at most two minutes old. Nothing moves the pickup by itself. The clock rules above still apply.

`onSend` renews the draft's id before writing the ride (or recovering the same confirmation), spending both endpoint choices together,
and records a chosen pickup in `chosenPickupRides.ts` with the ride id for "Cambiar a Moto".
Nothing restores it, not even a refusal: asking once more is safe, and a refusal can be about another copy or request.
The id travels with a paused draft, and `chosenFor` travels with a swapped point. Recovery, cancellation,
closure and rating do not change either endpoint's proof. There is no negative origin mark or list
of requests on the point. The picker remounts its MapView for every `map.load`, preserving the last
known center: Mapbox delivers late native style events to its current callback if the view is reused.
Regressions B1/B3: `oldPickup.screen.test.tsx`; B2: `confirmLocation.screen.test.tsx` (old stand-in
`finish`, both theme directions). Design: `docs/superpowers/plans/2026-12-23-tg355-confirm-old-pickup.md`.

#### Direcciones limpias: lo que trae Google y lo guardado (TG-105, 2026-12-10)

Google devolvía como dirección un código Plus ("4JG2+X45, La Habana, Cuba"), el número antes de la calle ("402 Cuba", que se lee como el país), códigos postales y el país al final, y eso llegaba a la búsqueda, a Recientes, a Mis viajes y a la tarjeta del conductor.

**El diseño (2026-12-10).** Seis rondas de revisión encontraron cada una un texto más que una regla reescribía mal. Las reglas adivinaban, por las palabras, si "N NOMBRE" es una casa ("402 Cuba") o un nombre ("212 Cafe"), y el texto no lo dice: en la caché real de Google, "161 Neptuno, La Habana" y "18 Plantas, Avenida XX Aniversario, Holguín" tienen el mismo tipo (`geocode`). Por eso ninguna regla de texto mueve ni cambia palabras:
- **El número de casa lo dice el geocodificador.** La Edge Function pide `addressComponents` (mismo nivel de precio que `location` y `formattedAddress`) y `cubanPlaceText` escribe "Calle Cuba #402" solo cuando el texto es exactamente un número y la calle que Google nombra (`route`). Mapbox hace lo mismo con `context.address.street_name` (`searchAddressSearchBox`). Las dos usan `houseBehindStreet`. Sin ese dato, el texto queda como vino.
- **Un nombre no se reescribe nunca.** `cleanPlaceName` solo saca un código Plus y lee "lll" como III ("Carlos lll"; "Kim Il Sung" no se toca). Devuelve "" si no queda nombre: una coordenada, un código Plus, o un número suelto cuando el proveedor dice que la fila es una dirección (`isAddressType`: la calle "230", la casa "402"; `geocode` solo no alcanza, porque Google se lo da también a los lugares, y la función nueva mira todos los tipos). El restaurante "1830" conserva su nombre, también en Malecón 1830. Una fila que Google no llama `establishment` ni `point_of_interest`, y cuyo nombre es su número y su calle, se nombra como su dirección.
- **Lo guardado solo se ordena.** `cleanAddress` (`packages/utils/src/addressPlaces.ts`) sirve para cualquier texto, también una etiqueta "nombre, dirección", porque solo quita: códigos Plus, coordenadas, el país al final y los cinco dígitos después de un lugar cubano ("La Habana 10100"; en otro lado pueden ser la casa, "Avenida 51 No. 12207"). Devuelve "" si no queda nada y quien llama muestra "Punto en el mapa" (`common:location.no_address`). **Costo:** un reciente o un viaje viejo con el orden de Google ("402 Cuba, La Habana") se sigue viendo así; los nuevos ya se guardan bien.
- **Lo que el pasajero eligió solo crece.** La línea de calle del punto llega después y `completeAddress` / `pickedLabel` (`packages/utils/src/pickedAddress.ts`) le agregan la esquina y, si falta, el municipio: "212 Cafe, Calle Obispo #55, La Habana" pasa a "212 Cafe, Calle Obispo #55, Obispo e/ Cuba y San Ignacio, La Habana Vieja, La Habana". La línea va como una parte más, sin decidir si es la misma calle; solo no se repite una parte que es, letra por letra, el comienzo de la línea ("Calle 23" y "Calle 23 e/ L y M"). Todas las palabras elegidas quedan, en su orden. Solo reemplaza lo que está en lugar de una dirección que falta ("Cerca de …", una coordenada). Lo usan la app (al elegir y en la lista), las dos cajas web y `/book`. **Una pantalla nueva que reciba la calle de un punto después de que alguien eligió un lugar usa `completeAddress`, nunca el texto de `reverseGeocode` en su lugar.**
- **Limpiar no cambia qué filas hay ni su orden.** Cada fila limpia lleva en `received` el texto que mandó el proveedor, y todo lo que junta, descarta o ordena filas lee ese texto (`asReceived` en `geo.ts`; en la app, también `searchRowSelection.ts`), así que la lista queda como antes de TG-105. Hace falta: "402 Santa Catalina" comparte 2 de 3 palabras con "Calle Santa Catalina" y se queda; escrita "Calle Santa Catalina #402" comparte 3 de 4 y se iba como repetida. `received` no se muestra ni se guarda. **Una lista nueva que compare filas pasa por `asReceived`.**
- **Antes de tocar estas funciones**, correrlas sobre los nombres y direcciones reales (`cuba_pois` y `google_places_cache`, solo lectura) y comprobar que ningún nombre cambia y que ningún número aparece ni desaparece. Así salieron "18 Plantas" y "Kim Il Sung".

Lo demás:
- **Copia en la Edge Function:** `supabase/functions/search-places-google/_shared/address-text.ts` es `packages/utils/src/addressText.ts` desde "One Open Location Code"; `google.test.ts` compara el código. Lo que necesita la lista de lugares (`addressPlaces.ts`) está solo en la app.
- **Con la función vieja la app y la web andan igual:** ellas mismas quitan los códigos Plus y arman la calle del punto; solo falta que "402 Cuba" pase a "Calle Cuba #402", que necesita el dato de Google y por eso la función nueva. Se puede desplegar antes o después. La clave de su caché pasó a `v3`.
- **Dónde se limpia:** en la función antes de guardar en caché, en `cleanProviderResult` (Google y Mapbox), en `searchAddress` (la última búsqueda de la app, cuando nadie más contesta), en `searchPoisSupabase` (algunos lugares nuestros traen un código Plus) y al mostrar lo guardado. Al mostrar no se cambia ningún dato.
- **Toda dirección que se lee en la app del pasajero o en la web pasa por `useShownAddress`** (`src/lib/useShownAddress.ts` de cada app, sobre `shownAddress` y `shownName` de `addressPlaces.ts`). Un lugar sin dirección se guarda y se manda como coordenada, porque el servidor la cambia por la esquina, y el pasajero lee "Punto en el mapa" o "Cerca de Baracoa", venga el texto de donde venga: el servidor, un reciente, un lugar guardado, el borrador, un viaje viejo, el recibo o el CSV. `/book` lo cumplía al elegir y volvía a mostrar "20.35000, -74.50000" cuando la búsqueda de la calle contestaba sin calle. Lo que devuelve es solo para leer: **nunca se manda ni se guarda**. `shownAddressGuard.test.ts` (en `packages/utils`) lee todas las pantallas y falla si una muestra una dirección sin pasar por ahí.
- **Una fila cuya dirección era un código Plus** lleva `addressNeedsStreet`, y la app y la web le arman la calle del punto con `enrichWithCrossStreets` (la web, aunque la fila no esté entre las 3 primeras; cualquier línea de calle, esquina incluida, y el lugar conserva su nombre). La función la reconoce porque Google no le da `route` y contesta "Cerca de <pueblo>", o la coordenada si no hay nada más. Mientras tanto su dirección es `pointAddressText`, nunca el pueblo solo. Un código Plus seguido de una calle no perdió la calle y no se marca: "4JG2+X45, San Rafael, La Habana" y "4JG2+X45, Vedado, Calle 100, La Habana" la conservan, y "4JG2+X45, Vedado, La Habana" o "Vedado, 4JG2+X45, La Habana" se marcan. El último nombre después del código es el pueblo aunque la lista de lugares no lo tenga ("4JG2+X45, El Jamal, Cuba": faltan los caseríos, que es donde se usan estos códigos), salvo que diga que es una calle.
- **Lo que queda al quitar un código Plus o una coordenada tiene que llegar a la esquina real (`pointAddressText`):** "Cerca de <preset>" a 5 km o menos si solo quedaron lugares conocidos, "Cerca de Baracoa" (lo que quedó del texto) si no, o la coordenada si no quedó nada. Son las tres formas que el respaldo del servidor (`_ride_address_is_placeholder`, 00546) cambia por la esquina o el lugar del punto. "Baracoa" solo no: para el respaldo es una dirección válida, y el chofer recibía un pueblo. Un test lee la regla de la migración y la compara con lo que la app manda.
- **Qué es un lugar y qué es una calle lo decide una lista, no el texto** (`isCubanPlaceName`). Un segmento que es una provincia, un municipio o un barrio (sin tildes ni mayúsculas), o que empieza con "Reparto", "Rpto.", "Barrio", "Municipio", "Provincia" o "Consejo popular", es un lugar; todo lo demás después del primer segmento es una calle. Las marcas de texto fallaban en los dos sentidos: "10 de Octubre" es un municipio con número y "San Rafael" es una calle sin marca. La lista es `CUBAN_PLACE_NAMES` (`packages/utils/src/cubanPlaceNames.ts`), GENERADA por `scripts/gen-cuban-place-names.mjs` desde prod con la clave publicable: provincias y municipios de `cuba_admin_areas` y `cuba-geo.ts`, los nodos `place` de OSM en `cuba_pois` (city, town, village, suburb, neighbourhood, quarter) menos los que también son una calle en `street_search_names` o empiezan con una palabra de calle ("San Rafael" y "Calzada Maceo" quedan como calles), los barrios de La Habana que los pasajeros nombran solos (`HAVANA_RIDER_NEIGHBOURHOODS`, que también usa `isZoneLevelResult`) y otras grafías de los nombres oficiales ("10 de Octubre", "Habana Vieja", "Havana"). Para cambiarla se cambia el script y se corre de nuevo; no se edita a mano. Quedan afuera los caseríos (hamlet) y las localidades sueltas de OSM, y un barrio que comparte nombre con una calle cuenta como calle salvo que esté entre los de los pasajeros.
- **Elegir un lugar guardado** compromete `usableStoredAddress`: el texto limpio o, si era un código Plus o una coordenada, `pointAddressText`.
- **La web no vuelve a buscar por texto lo que se eligió:** una fila que dice "X e/ Y y Z" pasaba otra vez por `lookupIntersectionPoint` al elegirla, y el punto quedaba en el medio de una cuadra encontrada por nombre a hasta 5 km. La fila conserva su punto y manda el texto que muestra.
- **Íconos:** decide el tipo de fila antes que la categoría (`searchResultEmoji`): esquina o cuadra 📍, calle 🛣️, zona 🏘️; un nombre con forma fuerte de esquina ("23 y 12", "23 y Malecon") es 📍 aunque el proveedor lo llame restaurante. Ya no hay 🔀 ni la palabra clave "malecon" → 🏖️.
- **Quedó afuera (rama `claude/tg105-same-street`, sin PR): cuándo dos calles son la misma.** Es lo que bloqueó la ronda 7: la regla ignoraba el tipo de calle y tomaba "Avenida 5" y "Calle 5" por la misma. Hasta que se haga siguen como antes la esquina repetida ("Línea e/ Avenida de los Presidentes (Calle G) y Avenida de los Presidentes"), "Dirección exacta" sobre esa línea, y las filas y los recientes que se juntan por estar cerca ("Calle 23 #100" y "#110"). Regla propuesta: dos calles son la misma solo si coincide el nombre completo o el alias de los datos de calles; ante la duda, quedan las dos.
- **Pendiente:** los textos viejos guardados en `rides.*_address` y en `customer_profiles.saved_locations` (hoy se limpian al mostrarlos; limpiarlos en la base es decisión de Eduardo). "Bancos" y el mismo lugar repetido se resolvieron en la app sin migración (sección siguiente).

#### Atajos de categoría y el mismo lugar dos veces (TG-105, #1467)

Los atajos de "Buscar cerca" de la app del pasajero (Bancos, Hospitales…) buscan una sola palabra, y todas las fuentes la contestan también por el nombre: Google y nuestros lugares traían bancos de sangre y la búsqueda de calles, la calle "Blanco".
- **La regla:** `categoryQueryCategories(texto)` devuelve las categorías que pide una búsqueda que es solo la palabra de una categoría, en singular o plural y sin tildes ("banco de sangre" no lo es: null). `filterCategoryQueryResults(filas, texto)` deja solo las filas cuya `tricigoCategory` es de esa categoría. Si no queda ninguna, la lista queda vacía: no se rellena con lugares de otra clase ni con el geocodificador de último recurso, que contesta por el nombre. Cualquier otra búsqueda queda como llegó. Las palabras están en un `Map`: en un objeto, "constructor" leía una función heredada y la búsqueda fallaba.
- **Se filtra cada fuente antes de quitar duplicados.** Google puede dar un banco con un tipo que no conocemos y nuestros lugares el mismo banco, a 11 m, como `bank`. Filtrando después, la copia de Google tapaba la nuestra y el filtro la borraba: el banco desaparecía.
- **El historial respeta la categoría.** Sugeridos, guardados y recientes no tienen categoría y solo coinciden por el nombre, así que en una búsqueda de categoría no se listan. Un banco del historial que la búsqueda encontró aparece como resultado. "banco de sangre" los sigue encontrando.
- **El mismo lugar:** `isSamePlace` exige el mismo texto limpio (`cleanAddress`, sin mayúsculas ni tildes) y 50 m o menos. Nunca solo la distancia (dos casas de una calle) ni solo el texto (la misma dirección en dos pueblos). `withoutPlacesShown` lo usa para no repetir en Sugeridos un lugar de Recientes, ni en Recientes el de "Tu último viaje".

#### Lugares guardados: editar uno viejo de Casa o Trabajo (TG-175, TG-176, 2026-12-18)

Un lugar guardado antes de que existiera `kind` ocupa el slot de Casa o Trabajo por su etiqueta (`resolveFixedPlaces`, el primero que coincide). El editor de la app convertía el `kind` ausente en `'other'` al guardar, así que editar solo los detalles vaciaba el atajo y mandaba el lugar a «Otros».
- **El `kind` que se guarda lo decide `kindAfterEdit(original, held, chosen, newLabel)`** (`packages/utils/src/savedPlaces.ts`), con el slot que la fila ocupa hoy (`heldFixedSlot`, la misma regla que `resolveFixedPlaces`) y la etiqueta nueva:
  - un chip que la persona tocó gana siempre («Otro» sobre un «Casa» viejo lo vuelve un «Otros» a propósito). **Solo un chip sube una fila a Casa o Trabajo;**
  - si no tocó ninguno, un `kind` explícito queda como estaba, `'other'` incluido;
  - una fila vieja que ocupa el slot lo recibe como `kind` explícito;
  - una fila vieja que no ocupa slot (un «Casa» repetido) queda sin `kind` si la etiqueta no cambió o pasa a una etiqueta común;
  - esa misma fila, renombrada a una etiqueta que se lee como Casa o Trabajo (por ejemplo «Oficina», con la regla de `kindOf`), se guarda como `'other'`. Sin `kind`, la etiqueta le daba el atajo de otra fila o uno vacío (revisión cruzada, TG175-01).
- **El editor abre con el chip del slot que la fila ocupa hoy**, también para una fila vieja.
- **La búsqueda dentro del editor no ofrece «Agregar Casa/Trabajo»** (`showFixedPlaces={false}`): abría otro editor desde este. La búsqueda del viaje los conserva.
- La web usa las mismas dos funciones (`apps/web/src/app/profile/saved-locations/page.tsx`).
- Pruebas: `packages/utils/src/__tests__/savedPlacesEdit.test.ts` y `apps/client/src/screens/__tests__/savedPlacesShortcuts.screen.test.tsx`.

#### Debugging guide cuando aparezca un bug nuevo de search

**Síntoma: "Sin ubicación (o desde el exterior) no aparece ningún lugar nuestro"**

`search_pois_smart` antes de 00696 devolvía 0 filas sin origen y filtraba todo con 30 km desde afuera. El cliente pasa todo origen por `searchOriginInCuba` (`@tricigo/utils`) y la Edge Function por `cubaProximity`. Mapbox devuelve direcciones en inglés para muchos POIs aunque se pida `language=es`: las reescribe `localizeMapboxAddress`.

**Síntoma: "No aparece lugar X en la búsqueda"**

1. **Confirmar que el EF lo devuelve**: smoke directo con curl + legacy JWT (ver punto 3 arriba). Si curl devuelve el lugar → bug client-side. Si no → bug EF/Google.

2. **Si EF no devuelve**: revisar logs EF
   ```sql
   -- vía mcp__e4ba2dbd...get_logs con service='edge-function'
   ```
   Buscar líneas `bbox_reject`, `place_details_fail`, `place_details_skip`, `live_call n=0`. Si aparecen → ahí está descartando.

3. **Si curl devuelve pero el cliente no muestra**: race condition o dedup agresivo. Verificar:
   - `lastQueryRef.current === text` cuando llega la response (sin esto se descarta)
   - `dedupeSearchResults(unified, poiResults)` no está colapsando el lugar con un cuba_pois genérico
   - `scoreResult` no lo ranquea fuera del top-N

4. **Si el lugar aparece pero con label confuso** (e.g. "Padre Varela (Belascoaín)"): verificar que la migration 00332/00333 esté aplicada en prod. Pre-flight SQL del punto "Verificación rápida de salud" arriba.

5. **Si el ranking pone Camagüey arriba de Habana**: verificar que 00330 esté aplicada (distance buckets). Smoke directo:
   ```sql
   SELECT name, (distance_m/1000)::numeric(10,1) AS dist_km
   FROM search_streets('<calle>', <user_lat>, <user_lng>, 5);
   -- El primer resultado debe estar en bucket 0 (<25km), no en bucket 3 (>300km)
   ```

**Síntoma: "«Hotel» o «restaurante» no trae lugares nuestros y buscar un nombre sí" (TG-475, 00827)**

`search_pois_smart` suma a los resultados por nombre todos los lugares de la categoría que pide la palabra. Hasta la 00827 ningún índice conocía esa categoría (`COALESCE(category_override, tricigo_category)`), así que leía los 20 mil lugares activos, repartidos entre 112 mil filas: «hotel» leía unos 80 MB y «coppelia» 5 MB. Con los datos fuera de memoria pasaba los 3 segundos del acceso público (57014): 8 de 188 búsquedas en 24 h. Una función nueva que filtre por la categoría de un lugar usa esa misma expresión con `is_active AND merged_into IS NULL`, o no usa el índice. **Para medir una función sin que la memoria engañe, contar bloques y no milisegundos** (`EXPLAIN (ANALYZE, BUFFERS)`), con `plan_cache_mode` en `force_custom_plan` y en `force_generic_plan`: plpgsql usa los dos. Medido en prod con el índice, «hotel» y «restaurante» leen la mitad (de 8.310 a 4.355 bloques), con los mismos lugares en el mismo orden; todavía son unas 1.600 páginas de la tabla (toda la categoría en Cuba) con el plan genérico: a las 24 h de aplicarla, volver a contar los 57014. **Escribir en `cuba_pois` puede frenar un pedido de viaje:** `tg_rides_learn_poi_picks` (00584) la actualiza al insertar en `rides`, así que un bloqueo largo ahí hace fallar el pedido. Ensayo: `supabase/tests/00827/run.sh`. **Estado:** aplicada en prod el 2026-12-24 (`20261224150430`); el índice se armó en 0,6 s.

**Síntoma: "Parado sobre un landmark grande, la dirección dice su bar/piscina/tienda interna"**

Clase cerrada por 00570 para los landmarks sembrados. Chequear si ese landmark tiene huella: `SELECT name, footprint_radius_m FROM cuba_pois WHERE is_admin AND footprint_radius_m IS NOT NULL`. Si NO está sembrado → sembrarle huella con el protocolo de arriba. **NO tocar el ranking global**: un bonus genérico de distancia para admins regresiona el control de Trinidad (la ventana que arregla la Manzana y no rompe Trinidad no existe), y la supresión por categoría fue medida con 721 víctimas legítimas (lección-721). Si el punto del landmark está mal ubicado, se cura el punto, no el radio (caso "Parque Central" a 7.5 m del hotel — curado en 00571).

**Síntoma: "Calle se duplica en el dropdown"**

Verificar que 00331 esté aplicada. La RPC debe hacer `DISTINCT ON (si.main_street)` (sin municipality). Si vez `DISTINCT ON (main_street, municipality)` → migration vieja.

**Síntoma: "Costos Google subieron"**

```sql
SELECT day, call_count, cache_hits,
       ROUND(100.0 * cache_hits / NULLIF(call_count + cache_hits, 0), 1) AS hit_rate_pct
FROM google_places_daily_counter
ORDER BY day DESC LIMIT 14;
```

Si `hit_rate_pct` está consistentemente <40% → el cache no está cumpliendo su función. Posibles causas:
- Cache key fragmentado (proximity con demasiada precisión — debe estar redondeado a 2 decimals)
- TTL hardcoded a 30 días pero queries son únicos
- Session tokens NO se están reusando del lado del cliente (verificar `sessionTokenRef`)

#### Método para tocar el ranking del search (aprendido a golpes en la campaña de agosto)

1. **Candidata con OTRO nombre en prod, nunca editar la viva.** `search_streets_v9c`, `find_intersection_point_v4c`… Se compara A/B contra la viva con la misma semilla, y la migración final las DROPPEA. Si la candidata necesita columnas nuevas, copiar el diccionario a una tabla desechable (`street_search_names_v9c`) en vez de alterar la real.
2. **Transcribir desde `pg_get_functiondef` VIVO, no desde la migración de git.** Lo que corre puede ser varias migraciones más nuevo que el último archivo que la menciona. Para cambios de una línea sobre funciones grandes, usar el patch in-place con `DO $patch$` (no puede perder features). Comprobar fidelidad con `md5(prosrc)` y `length(prosrc)`.
3. **Arreglar la escalera de `match_rank` NO alcanza: hay que tocar el `sim` en el mismo sitio.** Al empatar en rank 0, decide `sim DESC`, y `similarity('23','23')=1.000` vs `similarity('calle 23','23')=0.333` revierte el arreglo entero. Pasó en 00548 y volvió a pasar en 00553.
4. **Medir con suites de control, no solo con el caso que motivó el cambio.** El mínimo son cuatro: el caso arreglado, tildes, alias-por-oficial, y calles sin nada especial (esta última debe dar **0 filas cambiadas**, no solo "0 empeoran").
5. **Semillas de otra provincia que las del desarrollo.** El bug de 00552 (172 km de error) solo apareció al re-verificar con semillas frescas; el set original no contenía ningún alias compartido.
6. **Las muestras chicas mienten.** La métrica de 00547 pasó de "3/3 mejoras" (300 pts) a "3 arregla / 0 rompe / 36 ambas-válidas" (1.200 pts). Y una muestra elegida a mano hizo creer que `find_intersection_point` tenía el bug del prefijo — 117 casos medidos lo desmintieron.
7. **`EXPLAIN ANALYZE` en estas tablas es ruidoso** (la misma consulta dio 3.331 ms en frío y 385 ms en caliente). Comparar SIEMPRE en caliente, alternado, ≥3 corridas. Un filtro más estricto suele salir **más rápido**, no más lento: recorta el candidato.
8. **Despojar prefijos genéricos por fila cuesta 2,1 s.** Del lado de los nombres va precalculado en `street_search_names`; del lado de la consulta se hace una sola vez.
9. **El conector MCP se cae con estas mediciones.** Partirlas en tandas de ~80-100 casos y `SET statement_timeout='5min'`.
10. **Si el DDL está gateado (MCP guard), la candidata corre como SELECT inline** con las columnas nuevas simuladas por un CTE `VALUES` joineado por id — semánticamente idéntico al patrón candidata-con-otro-nombre y no requiere autorización. Así se midió 00570 entero (pines nombrados + grillas de 486 + barridos nacionales de 2.350 pines) antes del apply; post-apply se re-corre la suite vía la función real.
11. **Cerrar SIEMPRE el ORDER BY con `p.id`.** Los imports apilan POIs distintos en la MISMA coordenada con la misma confidence (3 pares a 0.00 m en el barrido nacional) → sin id, el ganador entre empatados depende del plan de ejecución, no de los datos. Corolario para el A/B: un "diff" puede ser **nondeterminismo preexistente**, no una regresión tuya — la viva devolvió miembros distintos del mismo cluster según el radio de búsqueda; antes de asumir regresión, verificar `ST_Distance(a,b)=0 AND conf_a=conf_b`.
12. **La suite de sobrevivientes va ANTES de fijar constantes, y "la puerta del vecino" es parte de la suite.** Proteger solo el punto exacto del vecino no alcanza: un pin a 5-7 m de su puerta todavía flipea (banda). Los radios de 00570 se re-derivaron 3 veces porque cada borrador rompía un vecino real (La Xana, Pastelería) que solo la suite detectó — el caso que motivó el cambio jamás lo habría mostrado.

#### Deuda explícitamente diferida (no urgente)

- **R2** retry Place Details con backoff 300ms — protege contra 429 transient
- **R3** tabla `google_places_diagnostics` para visibilidad de descartes
- **G2.1** Place Details lazy (solo on-select) — ahorra ~30% costo cuando crezca el tráfico
- **G2.2** reverse geocoding con Google — mejora calidad de "Use my location"
- **Rider cosmético** — isFinite check en recents + emoji categoría Google POIs + unify debounce 300ms
- **Lugares llamados literalmente "Parque" / "Enfermería"** se hunden por `is_generic * 5000` (anti-placeholder). Es por diseño, pero no aparecen ni en el top-5.
- **Zonas rurales sin malla de calles** devuelven nombre de zona en vez de esquinas. Es hueco de datos, no de código.

Abordar cuando aparezca un síntoma concreto que lo justifique, NO preventivamente.

---

### POIs — capa de curación (00579–00581, PR-1 de la campaña 2026-09-05)

Spec: `docs/superpowers/specs/2026-09-05-poi-quality-design.md`; plan PR-1: `docs/superpowers/plans/2026-09-05-poi-quality-pr1-data.md`. **Ensayo local obligatorio antes de tocar estas migraciones:** `supabase/tests/poi/run.sh` (Postgres 16 + PostGIS del sandbox, usuario `pgtest`, puerto 5433) reconstruye la base desde `scaffold.sql` (DDL real de `cuba_pois` + cuerpos VIVOS de los RPC admin), aplica cada `0058x` **dos veces** (idempotencia) y corre `tests.sql` (101 aserciones). Si prod redefine `admin_update_poi` / `admin_create_poi` / `approve_poi_submission` / `import_search_poi` / `map_category_to_tricigo`, re-capturar el cuerpo en el scaffold: los `DO $patch$` asertan que su literal aparece exactamente una vez.

| Pieza | Dónde | Regla |
|---|---|---|
| `display_name` | trigger `tg_cuba_pois_display_name` = `COALESCE(name_override, _poi_clean_name(name))` | El sync jamás la ensucia (recalcula al renombrar); el admin gana con `name_override`. Las apps muestran `display_name`, no `name` |
| `_poi_clean_name` | 00579 §B, 37 fixtures de nombres reales | Saca descriptores suecos de Wikidata, ", La Habana, Cuba", comillas, repara MAYÚSCULAS / minúsculas / "De La … Los". **Exige coma o ciudad antes de "Cuba"**: "Banco Central de Cuba" y "Universidad de La Habana" quedan intactos |
| `cuba_poi_aliases` | popular/official/brand/short/old; seeds OSM (`alt_name`, `brand`…) + 41 nombres populares habaneros ("La Benéfica" → Hospital Miguel Enríquez) | Nunca sobre una fila `transport` (las paradas llevan nombres de landmarks). Alias igual al nombre → se omite |
| `poi_search_names` | diccionario precalculado (display / bare / alias / brand), triggers a nivel sentencia con transition tables | Solo filas activas y no fusionadas. Índice `text_pattern_ops` (la collation es `en_US.UTF-8`: un btree plano NO sirve `LIKE 'x%'`). `search_pois_smart` v2 (PR-2) lee solo esto |
| municipio / provincia | 00580, `_poi_admin_area` por punto-en-polígono, trigger `UPDATE OF location` + backfill por tandas de 20k. Desde 00693 el trigger también recalcula cuando una escritura trae municipio o provincia con la misma ubicación (el sync semanal hacía eso, y en dos meses dejó 14.071 lugares con "Havana" y otros valores de la fuente) | `COALESCE`: fuera de todo polígono conserva lo que traía. Editar solo el municipio, sin `location`, no dispara el trigger |
| taxonomía | `poi_taxonomy()` = 24 valores (+ `landmark` 🏛️, `venue` 🎭, `stadium` 🏟️); CHECK en `tricigo_category` y `category_override` | **Siete superficies** (TS union, SQL, `categories.json`, importer Mapbox, emoji, grupos visuales, **y el mapper SQL**) — `pnpm check:poi-taxonomy` en CI falla si divergen |
| `map_category_to_tricigo` | **GENERADO** desde `categories.json` por `scripts/sync-pois/gen-sql-mapper.mjs` (mismo algoritmo que `merge_and_upsert.py`) | No se edita a mano: editar el JSON → regenerar → pegar en una migración NUEVA. CI compara byte a byte contra la migración más nueva que lo define |
| curación sync-proof | `name_override`, `category_override`, `is_landmark`, `pick_count`, `merged_into` | `bulk_upsert_pois` **sí** reescribe `tricigo_category` (por eso `categories.json` va en el mismo PR); nunca toca estas columnas |
| `search_pois_smart` **v2** | **00583** (PR-2). Candidatos desde `poi_search_names` (display/bare/alias/brand, índices trgm + prefijo); rank = tier de match → landmark −120 / admin −60 → parada-sombra +700 salvo intención de transporte → −15 por elección (tope 20) → +150 si `synced_at` > 90 d y no-admin → +250 si la categoría no es la del keyword → confianza → distancia → contacto; colapso a 300 m por nombre+categoría sobre el top-K; filas fusionadas fuera | `name` = `display_name` y `tricigo_category` = efectiva (override gana): las apps instaladas ven nombres limpios **sin rebuild**. Columnas nuevas `matched_alias`, `display_name`, `is_landmark` → **DROP + CREATE** (agregar columnas cambia el return type: 42P13 con CREATE OR REPLACE). `SET jit TO off` en la función. `lookup_nearest_poi_ranked` devuelve `display_name` (patch in-place de una línea; el ranking 00570 intacto) |
| aprendizaje de elecciones | **00584**. `record_poi_pick(id)` (authenticated, 60/h; lo llama PR-3), `bump_poi_pick(id)` (solo service role), trigger `trg_rides_learn_poi_picks` AFTER INSERT ON `rides` (defensivo): el texto antes de la primera coma acredita el POI (`find_nearby_poi_match` v2, 60 m, alias y display incluidos) o va a `poi_import_queue`; cron `drain-poi-import-queue` (`*/15`, `cron_http_post`, **solo si hay cola**) → EF `import-mapbox-poi` `{drain:20}` con el service role exacto como Bearer | La EF conserva el modo usuario; el `importPoiFromSearch` del cliente/web se eliminó (el servidor cubre app y web). Suite real: `psql -d poi_real -v fn=search_pois_smart -f supabase/tests/poi/search_suite.sql` (60 consultas + 20 controles v1/v2) |

**Estado en prod (aplicado 2026-09-07):** 00578–00584 aplicadas por MCP (00579 en 5 partes con el backfill de `display_name` en 8 rangos de id; 00580 en DDL + 11 rangos; 00581, 00583 y 00584 enteras — ver § "Aplicar migraciones pesadas por MCP") y EF `import-mapbox-poi` v9 desplegada con `verify_jwt=true`. Verificado contra prod: `poi_search_names` 25.963 entradas / 18.861 POIs activos (806 duplicados fusionados, 782 landmarks, 273 venues, 35 estadios, 0 descriptores suecos activos); municipios distintos 759 → 212 y provincias 200+ → 17; los 3 RPC admin ya no escriben `name_normalized`; `trg_rides_learn_poi_picks` probado con un viaje real dentro de una transacción revertida (Coppelia +1 pick, un paladar inexistente a `poi_import_queue`); cron `drain-poi-import-queue` activo e inerte con cola vacía. **El drenaje automático de la cola NO sirve, y el secret ausente es la MENOR de las razones (medido 2026-09-07).** `MAPBOX_ACCESS_TOKEN` no existe en las Edge Functions, así que el `drain` responde `200 mapbox_not_configured`. Pero setearlo no arregla nada: **Mapbox no tiene POIs de Cuba**. Con el token público del repo, la llamada exacta que hace el drain (`searchbox/v1/forward`, `country=cu`, `types=poi`) devolvió **0 resultados en 10 de 10 lugares emblemáticos** (Coppelia, Hotel Nacional, El Capitolio, La Bodeguita, FAC, Ameijeiras, Cementerio de Colón, aeropuerto José Martí, Karl Marx, Estadio Latinoamericano). Sacando `country=cu` aparecen homónimos de Estados Unidos, Portugal, Brasil, México y Rusia — o sea que el filtro de país es lo único que separa a la cola de importar un "Hotel Nacional" portugués (el geofence `out_of_cuba` de `import_search_poi` es la segunda red). Mapbox sí cubre Cuba a nivel de ciudad (`geocode/v6` devuelve La Habana, La Habana Vieja, La Habana del Este), pero no a nivel de lugar. **Confirmación independiente sin tocar Mapbox:** las 18.861 filas activas salen de `overture` (11.133), `merged` (4.619), `foursquare` (3.001) y `osm` (108) — **`source='mapbox'` es CERO**, pese a que el import cliente estuvo cableado meses. Es el patrón "un fallback que nunca se ejerció no es un fallback" otra vez: un proveedor con 0 filas históricas está roto, no de respaldo.

**Qué hacer con eso (decisión pendiente, no es un secret que falta):** la cola sigue teniendo valor por sí sola — es la lista de lugares que pasajeros reales pidieron y que NO existen en la base, o sea justo el insumo de curación del panel admin (PR-4 de la campaña). Las salidas son: (a) dejar el drenaje apagado y consumir `poi_import_queue` como worklist humana; (b) apuntar el worker a una fuente que sí cubra Cuba (Overture/OSM, que son las que ya llenan la base), lo que además vuelve discutible el motivo original de elegir Mapbox — su TOS permitía almacenar, pero no hay nada que almacenar. **No setear el secret esperando que la cola se drene sola: drenaría a `failed` sin importar una sola fila.** Latencia de `search_pois_smart` v2 en prod en caliente: **18-27 ms** exactas/alias, **96-350 ms** keyword/fuzzy ("hotel", "museo de bellas artes"); las llamadas de 2-5 s vistas justo después del apply son la instancia con memoria fría (mismo plan, mismos buffers, 100× por nodo — ver § "Aplicar migraciones pesadas por MCP"), no el plan.

**Lo que enseñó la búsqueda v2 (PR-2, 2026-09-06 — medido sobre las 19.939 filas activas reales):** (1) **el plan tardaba 45 ms y la función 245: era JIT** — un costo estimado inflado (un `NOT IN`/`NOT EXISTS` contra el CTE) cruzaba `jit_above_cost` y compilar 108 expresiones costaba 149 ms; `auto_explain` con `log_nested_statements` es la única forma de verlo dentro de una plpgsql, y `SET jit TO off` a nivel de función lo cierra sin depender de la config del servidor. (2) **pg_trgm no indexa agujas de <3 caracteres**: `ca` barría el diccionario entero (2,5 s) — bajo 3 chars solo prefijo (btree `text_pattern_ops`) y exacto. (3) **`unaccent()` por fila cuesta ~100 µs**: nunca en la proyección de miles de candidatos; normalizar solo la ventana top-K y sacar `is_generic` del diccionario. (4) **La regla de nombre pelado tiene dos direcciones**: consulta con prefijo y fila sin él ("hotel melia cohiba" → "Meliá Cohiba", rank 0.5) vs prefijos distintos ("restaurante la guarida" → "Paladar La Guarida", 1.5); igualar pelado-con-pelado a rank 0 hacía que "panadería prueba" devolviera "Café de Prueba". (5) **Tokens antes que trigram**: `similarity('museo nacional de bellas artes','museo de bellas artes') > 0.3` ganaba al tier de todos-los-tokens si el fuzzy se evaluaba primero. (6) **Un keyword de categoría necesita desempate por categoría** (+250 dentro del tier) o "Museo de la Farmacia Habanera" le gana a "Farmacia Taquechel" para *farmacia*. (7) Los controles "no cambia" **sí cambian con causa**: la fila admin "Hotel Melia Cohiba" (#71115) es una **parada de guagua** (`public_transport/platform`) con nombre de hotel → +700 y pierde contra el resort real; "cupet" pasa de una fila llamada "CUPET" al servicentro más cercano por la fila `brand`. Cada control movido va explicado en el PR, nunca silenciado. (8) Un `clock_timestamp()` en el mismo SELECT que la llamada medida da **0 ms** (initplan): medir con `\timing` de psql por sentencia.

**Bugs que destapó (y sus trampas):** (1) `admin_update_poi` / `admin_create_poi` / `approve_poi_submission` fallaban con **428C9** desde 00309 (asignaban la columna GENERATED `name_normalized`) — patch in-place. (2) Wikidata nunca cargó: `" ".join` en el `IN (...)` del SPARQL → HTTP 400 en cada corrida; `", ".join` lo arregla (95 features desde el sandbox). (3) Foursquare: el matcher de `label_keywords` itera en orden y `landmark` precedía a `beach`/`park` → 77 playas, 44 parques y 86 barrios etiquetados `museum`. **El orden del JSON es semántica.** (4) En regex de Postgres **`\b` es backspace**, el límite de palabra es `\y` — el borrador del plan lo tenía y habría convertido "Banco Central de Cuba" en "Banco Central de". (5) En un test plpgsql `PERFORM _t(nombre, f_volatil(...) AND EXISTS (SELECT …))` Postgres puede evaluar el `EXISTS` como initplan ANTES de la llamada → asignar primero a una variable y asertar después.

**Lo que enseñaron las pruebas reales (dry-runs sobre prod, 2026-09-05 — commit `220215e`):**
- **Dos copias a mano de un mismo mapeo SIEMPRE divergen.** El mapper SQL y `categories.json` (lo que escribe el sync semanal vía `bulk_upsert_pois`) diferían en 9 pares reales = 101 filas activas que el sync habría revertido en su primera corrida, y en 68 claves del propio JSON. La verificación que lo caza es mecánica y barata: sacar los pares `(source, category, subcategory, count)` distintos de las filas activas de prod, pasarlos por la función SQL (ensayo local) y por los mappers Python (extraídos con `ast` + `exec`, porque `merge_and_upsert.py` importa pyarrow/rtree), y exigir **0 flips**; sumarle un barrido sintético con todas las claves del JSON. La solución durable fue generar el SQL desde el JSON y ponerle CI, no alinear listas.
- **La base activa es un 18 % del total**: el filtro de confianza del 2026-05-25 dejó inactivas ~90k filas OSM (conf 0.5/0.55). Cualquier semilla/alias/curación que apunte a un landmark tiene que verificar `is_active` — 17 de 41 alias curados resolvían a nada por eso, y el arreglo fue reactivar 5 landmarks concretos por id + nombre normalizado, no aflojar el filtro.
- **Una regex con `~` (case-sensitive) devolviendo 0 filas no es "no hay casos"**: los descriptores suecos aparecían con `~*`. Antes de concluir "0", probar la variante insensible.
- **El limpiador se valida contra nombres reales, no contra fixtures inventadas**: una muestra de 183 nombres difíciles de prod (`ORDER BY random()` dentro de un CTE — `UNION … ORDER BY random()` directo falla) revisada a mano destapó 4 sobre-recortes y 2 fallos de capitalización que 37 fixtures no vieron.

**Pruebas de estrés con direcciones y lugares reales (2026-09-06) — el método que funcionó y lo que destapó:**
- **Exportar prod por PostgREST con la publishable key funciona para `cuba_pois`** (RLS abierta a lectura): páginas de 500 filas por keyset (`id=gt.<last>&order=id&limit=500`, ~2 s cada una); 1000 filas con `tags`/`source_ids` revientan el statement_timeout del rol anon (8 s). Con eso las migraciones se ensayan sobre las **19.939 filas activas reales**, no sobre fixtures — y ahí aparecieron los bugs que 40 fixtures jamás muestran (una semilla que nunca podía resolver porque su blanco es `transport`, "Melia Cayo Santa Maria Cuba" → "Melia"). Script: `scratchpad/run_real.sh` de la sesión; el patrón es cargar un CSV en una tabla stage y `INSERT … SELECT` con `ST_SetSRID(ST_MakePoint(lng,lat),4326)::geography`.
- **Un RPC `LANGUAGE sql` se prueba en prod SIN DDL**: su cuerpo entero corre como `SELECT` inline dentro de un `LATERAL` por caso (`WITH cases(...) AS (VALUES …) … CROSS JOIN LATERAL (WITH p AS (…) … ) v5`) al lado de la función viva → A/B con nombre por caso. Así se validó `find_intersection_point` v5 (00582) contra 34 esquinas con nombre y 40 reales al azar antes de escribir la migración. Ojo con `CROSS JOIN LATERAL`: si la candidata devuelve 0 filas el caso desaparece; usar `LEFT JOIN LATERAL … ON true` para ver los NULL.
- **Trampa de coma flotante en `similarity(...) > 0.3`**: `similarity('ciclon','colon')` es exactamente 3/10 y como `real` puede quedar por ENCIMA del literal `0.3` (double) → una candidata que compare contra otro texto (`norm_bare` en vez del nombre crudo) inventa esquinas que la viva rechazaba. Conservar el mismo operando que la función viva o subir el umbral.
- **El control de una función de búsqueda son filas reales consultadas por su propio nombre**: 40 intersecciones al azar (`TABLESAMPLE SYSTEM (0.05)`) con `_street_display_name(main)`/`(cross)` como consulta y "acierto = punto devuelto a ≤40 m del real". v4 dio 36/40 y los 4 fallos eran todos cuadrículas numéricas — el mismo bug de los casos con nombre, medido sin sesgo.
- **`cron`/`clock_timestamp()` para latencia en prod**: `SELECT k, t1−t0 FROM (SELECT 'x', clock_timestamp() t0, (SELECT count(*) FROM rpc(...)), clock_timestamp() t1) x` en un `UNION ALL` mide cada RPC en una sola llamada MCP. Medido: `search_streets` 43-86 ms caliente (480 frío); `search_pois_smart` ~100 ms caliente pero **3-4 s la primera llamada del día**; `find_intersection_point` v4 190-490 ms caliente, 1,2-2,5 s frío (33.618 intersecciones a 8 km del Vedado con `regexp_replace` por fila).
- **Huecos de DATOS, no de código (no perseguirlos en el ranking):** "Jesús del Monte" no existe en ninguna intersección (OSM solo tiene "Calzada del 10 de Octubre"); "23 y Malecón" en La Habana no tiene fila (sí en Caibarién). Van a una tabla de alias de calles, no a `search_streets`.
- **`search_pois_smart` vivo (pre PR-2):** la distancia le gana al nombre exacto ("Fábrica de Arte" → *Fábrica de Tabacos Partagás* primero), las paradas de guagua con nombre de landmark salen antes que el landmark (Ameijeiras, Cementerio de Colón, Hospital Naval), y faltan alias (FAC, La Benéfica, **Covadonga** → agregar como semilla). Reverse geocode sobre 150 POIs reales: etiqueta POI en 150/150, la propia en 130 (los 20 restantes son duplicados/vecinos pegados), calle en 111.
- **El parser de esquinas del cliente (PR #989) corrido sobre los 19.939 nombres reales**: 791 parseaban como esquina, ¾ eran "Hostal X y Y" / instituciones / ministerios → cada uno costaba una RPC por tecla. Prefijos de venue en la lista → 467, y los fuertes que quedan son esquinas de verdad usadas como nombre ("100 y Boyeros", "Línea y G").
