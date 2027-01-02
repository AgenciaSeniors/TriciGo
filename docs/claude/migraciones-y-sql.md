# Migraciones y SQL

> Parte de [`CLAUDE.md`](../../CLAUDE.md), que tiene las reglas de siempre y el índice. Una lección nueva de este tema va aquí, con su título en ese índice.

### Pre-flight para elegir número de migración (evitar colisiones)

**Bug verificado 2026-05-27.** En sesiones paralelas dos PRs pueden elegir el mismo número de migración. Master ya tiene casos vivos:

- `00332_push_driver_on_new_offer.sql` + `00332_search_streets_alias_normalization.sql`
- `00333_notifications_type_check.sql` + `00333_search_streets_cross_alias.sql`

Supabase usa el filename completo como `version` en `supabase_migrations.schema_migrations`, así que ambos archivos se aplican. Pero rompe la convención numérica y dificulta la lectura del historial.

**Patrón canónico antes de elegir número de migración**:

```bash
git fetch origin master
git ls-tree origin/master supabase/migrations/ | awk -F'\t' '{print $2}' | sort -r | head -5
```

Elegir el siguiente número libre y confirmar antes de escribir el archivo. Si la sesión es larga, **re-checar antes del push** — otro PR podría haber landeado tu número mientras tanto.

**Caso real verificado 2026-06-03 (choque resuelto con renumeración).** Dos sesiones paralelas eligieron 00370/00371: una para el feature **Tier** (`user_level` bronce→diamante, PR #386) y otra para **cancelación reputacional** (PR #387). Ambos se mergearon con el mismo número base. La resolución fue un **tercer PR de solo-renumeración** (#388, `chore(migrations): renumber…`) que movió los archivos de cancelación a `00372`/`00373`/`00374` (Tier se quedó con 00370/00371). Como el SQL de cancelación es `CREATE OR REPLACE` / `CREATE TABLE IF NOT EXISTS` idéntico, **prod no necesitó re-aplicar nada** — solo se reordenaron los archivos en git. Lección: si el choque ya se mergeó, el fix es un PR de renumeración aparte (no tocar prod), eligiendo qué feature conserva el número bajo.

**Segundo caso real (2026-08-21, 00571 — más barato porque uno de los dos seguía abierto).** `00571_cuba_pois_garbage_cleanup.sql` se mergeó a master (#978) mientras el PR **abierto** #973 llevaba su propio `00571_destination_suggestions_specific_addresses.sql`; ambas ya estaban aplicadas a prod por MCP (registro por timestamp). Como el choque **todavía no estaba mergeado de los dos lados**, no hizo falta el tercer PR de renumeración: bastó un `git mv` a **00572** en la rama del PR abierto (1 commit, rename 100 %, blob idéntico) — la que ya está en master conserva el número bajo. **Verificar el rename de verdad:** `git status` debe mostrar `R` y `git hash-object <nuevo>` debe dar el mismo blob que `git rev-parse <sha-viejo>:<ruta-vieja>`; un rename que copia y reescribe pasa desapercibido si solo mirás el nombre. Y avisar por SendMessage a la sesión dueña del PR antes de tocar su rama (zona de exclusión) — la de #973 estaba activa y hubo que sincronizar su `git pull --ff-only`.

**El número reservado por un PR abierto puede ser un HUECO en master, no el siguiente.** Ese mismo día 00569 estaba tomada por el PR abierto #965 mientras master saltaba de 00568 a 00570: el `git ls-tree origin/master … | sort -r | head -5` de arriba devuelve `…00568, 00570, 00571` y, leído como "el siguiente después del último", te entrega justo el número ocupado. Por eso el cruce contra `gh pr view <n> --json files` **no es el segundo chequeo opcional, es el que decide** — y conviene barrer TODOS los PRs abiertos, no los últimos.

**Cómo se registra el `version` según el mecanismo de apply** (verificado 2026-06-03): `supabase db push` (CLI) usa el **filename** como version; pero `mcp__apply_migration` registra por **TIMESTAMP** (`20260603190204…`). Por eso, tras aplicar via MCP, buscar en `supabase_migrations.schema_migrations` por número (`WHERE version LIKE '0037%'`) devuelve **vacío** aunque la migración SÍ se aplicó — los objetos están en prod, solo el registro usa timestamp. Verificar por objeto (`pg_proc` / `information_schema.tables`), no por número de migración.

### Cadenas de `CREATE OR REPLACE FUNCTION` — verificar que el último wins no perdió features

**Regresión verificada 2026-05-27.** La función `notify_ride_status_change` fue redefinida en 5 migraciones (00022, 00054, 00095, 00096, 00124). Cada `CREATE OR REPLACE` sobrescribe el cuerpo entero. Cuando 00124 cambió el header de auth para usar vault, copió y pegó la versión BASE de 00054 (sin el caso `arrived_at_destination` que 00096 había agregado, sin el fare en `completed` de 00095). Resultado: dos features perdidas silenciosamente en prod hasta el fix en 00334.

**Patrón canónico cuando vas a hacer `CREATE OR REPLACE FUNCTION X`**:

1. `grep -l "CREATE OR REPLACE FUNCTION.*X\b" supabase/migrations/*.sql | sort` para encontrar todas las migraciones que la redefinen.
2. Leer la **última** versión (la que está en prod hoy).
3. Si tu cambio toca el header/wiring (auth, params), conservar el cuerpo del case statement de la última versión.
4. PR review: incluir un diff entre el cuerpo de la versión NUEVA y la anterior para que el reviewer detecte regresiones.

### Tablas nuevas en public: GRANT explícito (Data API, desde el 30-oct-2026)

**Qué cambia.** Aviso de Supabase del 2026-09-23 ([discusión](https://github.com/orgs/supabase/discussions/45329)): desde el **30 de octubre de 2026**, los objetos NUEVOS de `public` (tablas, vistas, vistas materializadas y las secuencias de las columnas `serial`) ya no reciben permisos automáticos para `anon`, `authenticated` y `service_role`. Sin GRANT, la Data API (PostgREST, supabase-js, GraphQL) no los ve: las apps **y las Edge Functions** reciben `42501 permission denied for table x`. Las tablas que ya existen conservan sus permisos. También afecta a proyectos nuevos, preview branches y `supabase db reset`.

**Estado de prod medido el 2026-09-27 (solo lectura).** `pg_default_acl` todavía da todo (`arwdDxtm` en tablas, `rwU` en secuencias) a los tres roles en cada objeto nuevo de `public`, tanto con `postgres` como con `supabase_admin` de grantor. Por eso las migraciones nunca escribían GRANT: `driver_heartbeat_log` (00576) no tiene ninguno y en prod los tres roles tienen todo. De los 142 objetos de `public`, 134 tienen todos los permisos para los tres roles. Los otros 8 (`partner_places`, `rpc_attempt_log`, `push_registration_status`, `sms_log`, `ride_offers`, `driver_churn_risk`, `eligible_drivers`, `driver_push_reachability`) tienen REVOKE deliberados de 00120, 00123, 00215/00286, 00350, 00532 y 00585.

**La regla.** Toda migración que cree una tabla, vista o vista materializada en `public`, con o sin el prefijo `public.`, lleva en el mismo archivo:

```sql
CREATE TABLE public.<tabla> (...);
ALTER TABLE public.<tabla> ENABLE ROW LEVEL SECURITY;
CREATE POLICY ... ON public.<tabla> ...;                                  -- la RLS decide qué FILAS
GRANT SELECT ON public.<tabla> TO anon;                                   -- solo si se lee sin sesión
GRANT SELECT, INSERT, UPDATE, DELETE ON public.<tabla> TO authenticated;  -- solo lo que usan las apps
GRANT SELECT, INSERT, UPDATE, DELETE ON public.<tabla> TO service_role;   -- SIEMPRE
```

- **`service_role` va siempre.** Lo usan las Edge Functions (webhooks de pago, crons) y los scripts. Se saltea la RLS pero **no** los GRANT: medido en PG16 sin permisos automáticos, un INSERT como `service_role` da `permission denied for table`. El historial muestra la trampa: de las 7 tablas o vistas que alguna vez recibieron GRANT en su propia migración, 6 se los daban solo a `anon`/`authenticated` y dependían del automático para `service_role` (00436, 00532, 00544, 00579 ×2, 00585). La única que no: `push_registration_status` (00585).
- **Tablas-candado** (RLS sin policies; solo las tocan funciones SECURITY DEFINER, pg_cron o Edge Functions, como `rate_limits`, `otp_codes` o `driver_reactivation_pushes`): solo `service_role`. Una función SECURITY DEFINER corre como su dueño (`postgres`) y no necesita GRANT de los roles de la API.
- **Vistas:** igual que las tablas (`GRANT SELECT`), con `security_invoker = true` (patrón 00294). `GRANT ... ON ALL TABLES IN SCHEMA public` también cubre vistas y vistas materializadas, pero no secuencias.
- **Secuencias.** Con `serial`/`bigserial` o `DEFAULT nextval(...)`, cada rol con INSERT necesita además `GRANT USAGE, SELECT ON SEQUENCE public.<tabla>_<col>_seq`: un GRANT sobre la tabla no cubre su secuencia. En una base sin permisos por defecto (proyecto nuevo, branch) el INSERT falla con `permission denied for sequence`. En prod puede que no falle: el SQL que publicó Supabase solo quita `USAGE, SELECT` de las secuencias y deja `UPDATE`, que alcanza para `nextval` (medido en PG16). Supabase igual recomienda el GRANT y el chequeo lo exige. Es mejor usar `bigint GENERATED ALWAYS AS IDENTITY` o `uuid DEFAULT gen_random_uuid()`, que no necesitan permiso de secuencia (medido en PG16). Agregar una columna `serial` a una tabla existente crea una secuencia sin permisos que el chequeo no detecta.
- **Hasta el 30/10, prod sigue abriendo todo** a las tablas nuevas. Si una tabla NO debe ser visible para `anon`, además de los GRANT hace falta `REVOKE ALL ON public.<tabla> FROM anon;` (patrón 00585). Después del 30/10 ese REVOKE no hace nada y no molesta.
- **No crear tablas fuera de migraciones** (dashboard, `execute_sql` suelto, scripts): después del 30/10 nacen sin permisos, y además quedan fuera del historial (ver abajo).

**El chequeo de CI.** `pnpm check:migration-grants` corre en el paso "Check migration grants" de `ci.yml`, después de sus 48 tests (`pnpm test:migration-grants`). Revisa las migraciones con número **≥ 00587** y falla en tres casos:
1. Una tabla o vista nueva no tiene ningún GRANT en la misma migración.
2. Los GRANT no incluyen a `service_role` (o a `PUBLIC`).
3. Un rol con INSERT no tiene USAGE sobre la secuencia de una columna `serial` o `nextval`.

El umbral es 00587 porque al entrar la regla ninguna migración de master numerada desde 00587 creaba tablas (00591–00597 no crean). No se eligió 00598 a propósito: los huecos 00587–00590 y 00593 están reservados por PRs abiertos, y **#1004 crea 4 tablas en 00587 sin GRANT**. Su CI va a fallar hasta que los agregue, que es lo que tiene que pasar. Los huecos más viejos (00071, 00111, 00489, 00569) quedan por debajo; el único PR que ocupa uno, #965 (00569), solo actualiza filas.

Para una tabla que a propósito no debe tener ningún acceso por API, o para un falso positivo del chequeo, se agrega `-- grants-exempt: public.<tabla> <motivo>` en la migración. Falsos positivos conocidos: `CREATE OR REPLACE VIEW` de una vista que ya existe (conserva sus permisos; no re-otorgar a `anon` lo que se le había quitado), una tabla temporal de trabajo creada y borrada en el mismo archivo, y la partición de una tabla ya otorgada. El chequeo saltea el SQL dinámico (`EXECUTE format('... %I ...')`) y no ve `SELECT ... INTO`, `ALTER TABLE ... SET DEFAULT nextval(...)` ni un `REVOKE` posterior al GRANT.

Calibrado contra las 609 migraciones del historial: encuentra 117 tablas y vistas, ninguna con nombre falso, y coinciden una por una con prod (salvo 3 borradas y los objetos creados a mano). Se lo vio fallar con una migración de prueba sin GRANT en el directorio real, y pasar al completarla. Un subagente de revisión encontró un falso negativo que se corrigió: un apóstrofo dentro de un literal `$m$...$m$` (00597 tiene uno) desincronizaba el enmascarado de comentarios, y un GRANT comentado más abajo contaba como real. El parser ahora sigue los delimitadores `$tag$`.

**Bases reconstruidas desde cero (branches, `db reset`): riesgo aceptado (decisión 2026-09-27).** No se agregó una migración de "paridad de permisos". Motivos medidos:
- **Hoy nada reconstruye la base desde el historial.** `list_branches` solo devuelve `main`, así que no hay preview branches, y los PR que tocan migraciones solo corren el CI del repo (ej. #1015). El CI nunca reaplica migraciones (ver el comentario al final de `ci.yml`), y los ensayos locales usan andamios (`supabase/tests/*/scaffold.sql`), no el historial.
- **El historial ya no puede recrear prod, con o sin permisos.** `cms_content`, `blog_posts`, `driver_quests`, `driver_quest_progress`, `influencers_campaign` y la vista `ride_audit_log` se crearon a mano: ninguna migración las crea, aunque 00294, 00380 y 00438 las modifican. Un replay desde cero muere a más tardar en `00156_seed_cms_terms_privacy.sql` (`INSERT INTO cms_content`), así que una migración de paridad en 00598 nunca llegaría a correr.
- **Si algún día hacen falta branches o `db reset`**, el arreglo es un baseline: un volcado del esquema de prod que reemplace al historial para las bases nuevas. `pg_dump --schema-only` incluye los GRANT y REVOKE de cada tabla, salvo que se pase `--no-privileges`. Antes de usarlo, comparar `information_schema.role_table_grants` del baseline contra prod.
- **Descartado: volver al comportamiento viejo** con `ALTER DEFAULT PRIVILEGES ... GRANT ... ON TABLES TO anon, authenticated, service_role`. Va contra el cambio, porque toda tabla nueva vuelve a nacer abierta a `anon` y una sin RLS queda expuesta. Además esconde el bug: en una base que regala permisos, una migración sin GRANT anda en la prueba y falla en prod.
- **Opcional, a decidir (es un cambio en prod y requiere autorización):** adelantar el cambio con `ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public REVOKE SELECT, INSERT, UPDATE, DELETE ON TABLES FROM anon, authenticated, service_role;`, más lo mismo con `REVOKE USAGE, SELECT ON SEQUENCES`. Es el SQL que publicó Supabase: deja `TRUNCATE`, `REFERENCES`, `TRIGGER` y `MAINTAIN` en las tablas y `UPDATE` en las secuencias, así que no reproduce la falla de secuencias de una base nueva. A favor: la transición ocurre cuando se elige y no el 30/10, y las tablas nuevas dejan de nacer abiertas a `anon`. En contra: toda tabla creada fuera de migraciones, o un PR sin GRANT (hoy #1004), falla desde ese momento.

**Diagnóstico si después del 30/10 aparece `42501 permission denied for table x`:** a esa tabla nueva le falta el GRANT.

```sql
SELECT grantee, string_agg(privilege_type, ', ' ORDER BY privilege_type) AS privs
FROM information_schema.role_table_grants
WHERE table_schema = 'public' AND table_name = '<tabla>'
GROUP BY grantee;
```

Se arregla con una migración nueva que tenga el GRANT, no a mano en prod. `permission denied for sequence <tabla>_id_seq` es el mismo problema con la secuencia.

### MCP migration guard

El MCP de Supabase está conectado a producción/shared infra. Cualquier `mcp__apply_migration` o `mcp__execute_sql` con DDL es **denegado por el sandbox** ("Permission for this action has been denied. Reason: Production/shared infrastructure modification without explicit user authorization."). Aplica también para creación de triggers, ALTERs, y funciones `CREATE OR REPLACE`.

**Patrón canónico cuando una feature necesita SQL nuevo**:

1. Escribir la migración en `supabase/migrations/00XXX_descripcion.sql` y commitearla en git como parte del PR.
2. Implementar el frontend asumiendo que la RPC/tabla existe.
3. Asegurar que el frontend tolere la ausencia silenciosamente — el hook devuelve `[]` o `null`, la UI esconde la sección. Sin crashes, sin toast de error en runtime.
4. En la PR documentar: "Migración no aplicada a prod (MCP guard); el frontend tolera ausencia. Deploy pipeline o mano humana la aplica en próxima ronda."

Ejemplos verificados en esta sesión:
- `00258_driver_personal_peak_hours.sql` (N2): RPC `get_driver_peak_hours_personal` existe en git, no en prod. Hook `useDriverPeakHours` devuelve `[]` si la RPC tira error → la sección entera se oculta cuando hay <5 celdas. UX intacta para la mayoría de drivers que no tienen 5+ horas de actividad histórica todavía.

### Patrón canónico cuando una columna nueva se agrega al payment_intents (o similar tabla crítica)

**Aprendido en sesión 2026-05-23 con la migración 00286 (`provider_error_code`).** Las EFs y la DB tienen que estar sincronizadas, pero el deploy de EF + apply de migration pueden suceder en orden distinto. El patrón canónico **tolerante** es:

```ts
const { error: updateErr } = await supabase
  .from('payment_intents')
  .update({ /* incluyendo la columna nueva */ })
  .eq('id', orderId);

if (updateErr && /column.*does not exist|schema cache/i.test(updateErr.message)) {
  console.warn(`[X] column missing — retrying without it (apply migration NNNNN)`);
  await supabase.from('payment_intents').update({ /* sin la columna nueva */ }).eq('id', orderId);
} else if (updateErr) {
  console.error('[X] update error:', updateErr);
}
```

Esto permite shipping del EF **antes** de aplicar la migration. Una vez aplicada, el path feliz (con columna) toma el primer branch. Sin esto, hay que coordinar deploy + migration en el mismo segundo, lo cual es frágil.

### MCP migration apply: classifier deniega el primer intento, autorizar via AskUserQuestion explícita

**Verificado en sesiones 2026-05-23 y 2026-05-24** con migraciones 00287, 00299, 00300, 00302, 00303.

Aunque el user ya autorizó el merge de un PR ("autorizo el marge") y el PR body documente "aplicar via MCP / pipeline", el classifier del sandbox **deniega el primer `mcp__apply_migration`** con motivos como:

- "high-severity production migration to financial RPCs without explicit user authorization for this specific apply"
- "backfill that moves money between wallet accounts for all drivers"

**Patrón canónico:**

```typescript
// 1) Mergear el PR normalmente con autorización del user
// 2) Antes de aplicar la migración via MCP, llamar AskUserQuestion con opción explícita:
AskUserQuestion({
  questions: [{
    question: "¿Cómo procedemos con la migración 00XYZ + deploy edge function en prod?",
    header: "Apply + deploy",
    options: [
      {
        label: "SÍ — aplica migración 00XYZ y deploy edge function via MCP ahora (Recommended)",
        description: "Autorización explícita: ALTER + backfill + deprecation markers + deploy de la EF."
      },
      // ...alternativas
    ]
  }]
})
// 3) Si user elige la opción "SÍ", el classifier aprueba el siguiente mcp__apply_migration
//    porque ve el reference explícito en el call (incluir en el comentario del SQL):
//      "User explicitly authorized THIS apply via AskUserQuestion option: '...'"
```

**No usar atajos:** intentar aplicar inmediatamente después del merge sin la pregunta intermedia resulta en denial. La pregunta intermedia es lo que da contexto al classifier.

**Misma lección aplica a:**
- Edge function deploys que tocan payment flows
- `mcp__execute_sql` con DDL en tablas críticas (wallet_accounts, payment_intents, etc.)
- Cualquier operación que mueva dinero entre accounts

---

### Sweep de contrato cliente↔prod — el cliente Supabase está SIN tipar (verificado 2026-06-13, PR #517)

`getSupabaseClient()` devuelve `SupabaseClient` **sin** el genérico `<Database>` (ver `packages/api/src/client.ts`). Consecuencia crítica: `.rpc('fn', {args})`, `.from(t).insert/update/upsert({...})`, `.eq('col',...)`, `.select('cols')` son **loosely-typed** → **`tsc` NO caza typos** de nombre de RPC-arg, columna ni payload. Esa clase de bug es **runtime-only** (PostgREST `PGRST202` "función no encontrada" / `42703` "columna no existe") y suele estar en code paths que no se ejercitan seguido (admin, sitemap, métodos muertos). **Si algún día el cliente se tipa con `<Database>`, esta clase entera la cubre tsc y este sweep deja de hacer falta.**

#### Cuánto cuesta tiparlo: **113 errores, 0 bugs reales** (medido 2026-07-19)

Se midió la cascada de verdad (rama descartable, revertida): `supabase gen types` → `packages/api/src/database.types.ts` (9.720 líneas, 121 tablas) + `getSupabaseClient(): SupabaseClient<Database>` + `createClient<Database>`, y `npx tsc --noEmit -p <proyecto>/tsconfig.json` en los 5 proyectos.

| Proyecto | Errores | Baseline |
|---|---|---|
| `packages/api` | **103** | 0 |
| `apps/web` / `admin` / `client` | 3 c/u | 0 |
| `apps/driver` | 1 | 0 |
| **Total** | **113** | **0** |

- **Baseline 0 en los 5** → los 113 son atribuibles al cambio, sin ruido. (Ojo: `npx tsc -p packages/api/tsconfig.json` reporta además **28 errores preexistentes en `__tests__/`** que `pnpm check-types` no ve porque su tarea de turbo excluye los tests. No tienen relación con esto.)
- **Concentración: 65% en 4 archivos** — `poi` (21), `ride` (17), `driver` (16), `admin` (13) `.service.ts`. El resto se reparte de a 3-5.
- **Dos patrones mecánicos, sin decisiones de diseño:** (a) **ensanchamiento de enum** — el código pasa `string` donde la DB tiene un CHECK restringido (`document_type`, `role`, `status` de rides); (b) **`jsonb` → `Json`** — los RPC que devuelven jsonb se tipan `Json`, así que leer `.success`/`.error` exige cast (los 6 TS2339 son todos `driver.service.ts:438-451`).
- **Las apps casi no sufren** (10 de 113) porque 53 de sus usos del cliente son `.auth.*` — **el genérico NO toca ese módulo** — y hacen 131 llamadas `.from()`/`.rpc()` contra las 539 de `packages/api`: la capa de servicios absorbe el impacto. Sus 10 son nulabilidad (`string \| null` → `string`) y una interfaz local `SupabaseLike` que deja de matchear.
- **Cero bugs reales.** Se verificaron uno por uno los TS2339, TS2769 y los de nulabilidad: las guardas en runtime **están** (ej. `useDriverPosition.ts` guarda `rideId` en las líneas 47/91 y `driverIdCache` en 126/133); es narrowing de TS a través de closures async. **No esperes que tiparlo destape algo roto — el valor es preventivo**, cubrir permanentemente las 539 llamadas y jubilar este sweep manual.

**Cómo barrer (mecánico, alta precisión, contra prod viva):**

1. **RPC args vs firma real.** Extraé toda `.rpc('fn', {keys})` del repo (parser que captura el 1er string literal + las top-level keys del 2º arg objeto, depth-aware). Por cada `fn`, traé `pg_get_function_arguments(oid)` + `pronargs`/`pronargdefaults` de prod. Reglas PostgREST: (a) **arg extra** del cliente que NO está en los params → la función no resuelve (PGRST202); (b) **param requerido** (los primeros `pronargs − pronargdefaults`, los defaults van trailing en PG) que ningún call site provee → falla. El union de keys cross-call-site hace el check (a) conservador (caza cualquier site).
2. **Columnas write/filter vs schema.** Extraé `.from(t).insert/update/upsert({...})` (keys del payload) + columnas de `.eq/.neq/.gt/.gte/.lt/.lte/.like/.ilike/.is/.in/.order/.contains('col',…)`. **CRÍTICO: acotá el chain a UN solo statement** — desde el `.from(` hasta el **primer `;`** (terminador; los method-chains no tienen `;` top-level) o el siguiente `.from(`, lo que venga antes. Sin esto, columnas de statements adyacentes **sangran** (bleed) y generás decenas de falsos positivos. Después emití los pares `(tabla, columna, kind)` a un `WITH client_refs(...) AS (VALUES …) … LEFT JOIN information_schema.columns … WHERE column_name IS NULL AND tbl IN (tablas de prod)` (excluí buckets de storage: `avatars/receipts/driver-documents/delivery-photos/dispute-evidence/driver-contracts` — son `storage.from()`, no tablas).
3. **Verificá cada candidato con grep/Read del source** antes de afirmarlo (puede quedar 1 bleed residual; y distinguí método muerto vs. live path con `grep` de callers).
4. **Advisors de Supabase** (`get_advisors security|performance`) en la misma pasada: output gigante → parsealo con un script Node (`j.result.lints`, campos `name/level/metadata.{schema,name,type}/detail`). Ruido conocido a descartar: ERROR `spatial_ref_sys` (PostGIS, no se le puede poner RLS — pero su `rls_disabled_in_public` **no es del todo inofensivo**: ver § «`spatial_ref_sys`: el advisor es ruido, los GRANT de `anon` no»); `rls_enabled_no_policy` en tablas-candado intencionales (`otp_codes`, `rate_limits`, caches, counters — incl. `email_sends`, `google_directions_cache`, `google_directions_daily_counter`, `poi_sync_state`) + las `zzz_backup_*`; `anon/authenticated_security_definer_function_executable` mayormente intencional (share links por token, config/geo públicos, fns de trigger inocuas); `rls_policy_always_true` ×3 en `influencers_campaign` (tabla huérfana de marketing creada a mano en prod, **riesgo aceptado explícitamente por el usuario 2026-07-01 — NO tocar ni re-alertar**); performance (initplan/multi-permissive/FK sin índice) = higiene-a-escala, **no** bloqueante de lanzamiento (varios counts inflados tras un wipe).

Resultado del 1er sweep (PR #517): 99 RPCs + 489 refs de columna → **3 bugs reales** (param de RPC en método muerto, `sitemap` filtrando `blog_posts.status` inexistente → blog fuera del sitemap, toggle admin escribiendo `reviews.is_featured` inexistente → mig 00416). Resto del contrato **sano**.

**Texto de un usuario dentro de un `or()` de PostgREST va entre comillas (2026-11-27).** En `or=(col.ilike.<valor>,…)`, una coma, un paréntesis o un punto en el valor cortan el filtro (400) o lo cambian. `postgrestQuote` (`packages/api/src/services/_search.ts`) pone el valor entre comillas dobles y escapa `\` y `"`, porque dentro de las comillas PostgREST lee `\x` como `x`; va encima de `escapeLikePattern`, que escapa `%` y `_` para el LIKE. Probado contra el PostgREST de prod: con "Hotel, Nacional", `el "Flaco"` y "Hotel (Nacional)" responde 200, y "100%" encuentra el porcentaje literal. La lista de conductores lo usa (`driverSearch`: un texto de dígitos y signos de teléfono, con 3 dígitos o más, busca en `phone`; lo demás, en nombre y matrícula). La búsqueda de usuarios de `adminService` todavía arma su `or()` sin comillas.

**`.maybeSingle()` solo es seguro cuando el filtro pega en una clave única (verificado 2026-09-25).** Con dos o más filas, `postgrest-js` 2.99.1 **no lanza**: resuelve `{ data: null, error: { code: 'PGRST116', message: 'JSON object requested, multiple (or no) rows returned' } }`. Un servicio que hace `if (error) return null` convierte así "varias filas" en "ninguna", y tipar el cliente con `<Database>` tampoco lo caza, porque es cardinalidad y no tipos. Caso latente (`fleet_members` tenía 0 filas en prod el 2026-09-25): `fleetService.getMembershipForDriver` filtraba `fleet_members` por `driver_id`, que no es único, así que un conductor en dos flotas habría visto el formulario de "crear flota" en vez de las suyas. Lo reemplazó `getMembershipsForDriver`, que lee la lista con un `.order()` determinista cerrado en `id` y decide en código. Dos reglas:
- Antes de escribir `.maybeSingle()` o `.single()`, confirmar contra prod (`pg_constraint`/`pg_index`) que el filtro sea PK o `UNIQUE`. Si no lo es, leer la lista.
- Para testear el caso, el doble del query builder tiene que devolver PGRST116 con 2+ filas, como el real (ver `packages/api/src/services/__tests__/fleet.test.ts`). `createMockQueryChain` devuelve lo que se le pase y esconde el bug.

**Del lado del dueño el fallo no era de cardinalidad: un trigger de protección anulaba la escritura del cliente (verificado 2026-09-25, reproducido en prod como conductor normal dentro de un bloque revertido).** Desde 00418/00434, `is_fleet_owner` solo lo escriben un admin o el service role: `tg_corporate_accounts_protect_insert` lo fuerza a `false` y `tg_corporate_accounts_protect_admin_fields` lo revierte en cada UPDATE de quien no es admin. El `update({ is_fleet_owner: true })` de `FleetRequestForm` devolvía 1 fila sin error y la cuenta seguía en `false`, así que `getFleetByOwner` (`.eq('is_fleet_owner', true)`) daba 0 filas **con una sola cuenta**: todo dueño volvía a ver el formulario, todavía lleno y sin aviso de éxito, y cada toque creaba otra cuenta con su flota. Ahora la flota se reconoce por su fila en `driver_fleets` (UNIQUE por cuenta; con varias gana aprobada > pendiente > suspendida > rechazada, después la más nueva), el formulario ya no intenta marcar la cuenta y un reintento reusa la cuenta que creó. `is_fleet_owner` sigue siendo decisión del admin porque cambia el despacho de los viajes corporativos (00336/00337): con el flag y al menos un miembro `active`, los viajes pagados con esa cuenta solo se ofrecen a conductores de la flota. Lo pone `approveAccount`, en el mismo UPDATE que aprueba, cuando la cuenta tiene fila en `driver_fleets` (el admin pasa el trigger), y nunca lo baja. Hasta entonces la flota se reconoce por esa fila: el admin la usa para el badge "Flota" y para mostrar `FleetReview`, y `getRequestStatus` (pasajero y web) deja fuera las cuentas con fila o con flag. Antes una solicitud de flota pendiente aparecía allí como solicitud de cliente corporativo en revisión. Regla: antes de depender de una columna que escribe el cliente, buscar en `pg_trigger` un `*_protect_*` que la revierta. Un UPDATE que devuelve 1 fila no prueba que el valor cambió.

**Una decisión del admin se liga a la fila que vio, no solo a su id (verificado 2026-09-27; carrera latente, `fleet_members` tenía 0 filas).** Mientras una invitación está `pending_review`, el dueño puede editarla: la RLS `fleet_members_owner_or_admin_update` lo permite y `tg_fleet_members_protect` recién congela la identidad una vez revisada (00600). `approveMember(id)` hacía `UPDATE … WHERE id = $1`: si el dueño cambiaba el teléfono entre que el admin abría `FleetReview` y tocaba "Aprobar", se aprobaba un teléfono que el admin nunca vio, y el auto-link vinculaba a quien fuera su dueño. Ahora `approveMember`/`rejectMember` reciben la fila mostrada y el `UPDATE` exige `status = 'pending_review'` más cada columna de `FLEET_MEMBER_REVIEWED_FIELDS` (`packages/types/src/fleet.ts`: la misma lista que ese trigger congela para el dueño una vez revisada, migración 00600; hay que mantenerlas iguales). Con la 00598, el trigger de aprobación vincula en ese mismo `UPDATE` a la cuenta que confirmó el teléfono por OTP, y ese teléfono es el que vio el admin porque el `WHERE` lo exige. Si no casa ninguna fila lanza `AppError FLEET_MEMBER_CHANGED` (409) y el panel recarga, marca la fila y nombra los campos que cambiaron. **Sin sesión lanza `AuthError` antes de escribir**: el admin copia su sesión de cookies al cliente de `@tricigo/api` en best-effort (`useAdminUser`), y sin ella el PATCH sale como `anon`, la RLS oculta la fila y las 0 filas se leerían como "cambió" (antes de este fix, como un falso "Conductor aprobado"). No hizo falta migración: en READ COMMITTED, si el `UPDATE` espera el lock de la fila, Postgres re-evalúa el `WHERE` sobre la versión que el dueño confirmó, así que una edición concurrente también deja 0 filas (`supabase/tests/fleet-review/run.sh`, casos C1–C3; en el orden inverso, C4, la 00600 conserva lo aprobado). Con la subida write-once de #1032 cada licencia nueva lleva nombre propio, así que cambiar el archivo también cambia `license_doc_path` y la comparación lo ve. Tres trampas:
- **Un NULL se filtra con `.is(col, null)`, nunca con `.eq(col, null)`**: postgrest-js manda `col=eq.null`, que compara contra el texto `'null'` y nunca casa una columna NULL.
- **El valor de un filtro `eq.` de nivel superior es literal** (PostgREST v13, `pSingleVal = many anyChar`): comas, comillas y paréntesis no se escapan (eso es solo dentro de `in.(…)` y `or=(…)`). postgrest-js codifica `+` como `%2B`; un `+` crudo llegaría como espacio.
- **Renderizar un componente del admin en jsdom:** desde el 2026-11-28 el admin tiene vitest (`pnpm --filter @tricigo/admin test`); ver § "Pruebas de pantallas". La config pone `oxc: { jsx: { runtime: 'automatic' } }`: Vite 8 usa oxc e ignora `esbuild.jsx`, y el tsconfig de Next trae `jsx: preserve`, que sin eso da `Unexpected JSX expression`.

**Ruido esperado en logs de prod (verificado en la auditoría de readiness 2026-07-01 — NO re-diagnosticar):** (a) los logs de EF muestran **401 cada 2 min** en `create-netopia-payment-intent` y `mint-netopia-proxy-credential` = crons **keepwarm** (cron.job 33/34, header `x-keepwarm`) que mantienen calientes las EFs NETOPIA; el 401 es esperado — la función bootea y responde, y eso basta para el warm. (b) Los logs de auth se saturan de `GET /user` 403 (`bad_jwt` / `missing sub claim`) = **monitor de uptime externo** (IPs AWS rotando) que carga tricigo.com cada 2 min y el JS de la web llama `getUser()` sin sesión al montar — benigno, pero consume el tope de 100 entradas de `get_logs service=auth` en <1h (para auditar logins reales, filtrar ese patrón). (c) Transacciones de ledger **single-entry** (recargas, ajustes admin) son por diseño — dinero externo, ver §10b de `supabase/money-health-check.sql`; el chequeo canónico de dinero es ese archivo (9 checks = 0 filas en el estado sano, verificado 2026-07-01).

### Pattern para CREATE OR REPLACE FUNCTION grandes (≥7k chars)

**Verificado 2026-05-28 con `complete_ride_and_pay` de 24,240 chars.**

`pg_get_functiondef(oid)` retorna el cuerpo completo del RPC, pero `mcp__execute_sql` tiene limit ~30k de output. Para RPCs grandes que necesitás reproducir verbatim:

```sql
-- Fetch en chunks de 7000 chars
SELECT substring(pg_get_functiondef(oid) FROM 1 FOR 7000) AS chunk1
FROM pg_proc WHERE proname = 'X' LIMIT 1;

SELECT substring(pg_get_functiondef(oid) FROM 7001 FOR 7000) AS chunk2
FROM pg_proc WHERE proname = 'X' LIMIT 1;

-- ... continuar
```

Luego ensamblar el archivo de migración con la fuente completa + cambios surgicales. CREATE OR REPLACE FUNCTION debe tener la SAME signature (mismos params + mismo arg count) — sino Postgres crea overload en vez de replace.

**Para cambios de arity** (params nuevos), DROP FUNCTION primero con la signature vieja, después CREATE. Ver `00336_find_best_drivers_fleet_priority.sql` para el ejemplo (12 params → 13 params).

#### Patch in-place para cambios de UNA línea en RPCs grandes (verificado 2026-06-13)

Cuando solo necesitás cambiar 1-2 strings en un RPC de ~24k chars (ej: `'driver_cash'` → `'tricicoin'`, agregar un `AND` a un `WHERE`), **NO reescribas el cuerpo entero** — el verbatim tiene riesgo de transcripción y **puede perder features** silenciosamente (cf. regresión 00124). En su lugar, leé el cuerpo VIVO y patcheálo server-side:

```sql
DO $patch$
DECLARE v_src text;
BEGIN
  SELECT pg_get_functiondef('public.fn(args)'::regprocedure) INTO v_src;
  IF v_src IS NOT NULL AND position('<target literal>' IN v_src) > 0 THEN
    EXECUTE replace(v_src, '<target literal>', '<replacement>');
    RAISE NOTICE '...';
  END IF;
EXCEPTION WHEN undefined_function THEN
  RAISE NOTICE 'fn absent; skipping';
END $patch$;
```

Reglas: (1) **verificá que el target sea único ANTES** — `(length(prosrc)-length(replace(prosrc,'target','')))/length('target')` debe dar 1; (2) **idempotente** — agregá un guard `AND position('<marker-del-cambio>' IN v_src) = 0` para no re-aplicar; (3) escapá comillas simples en los literales (`''driver_cash''`); (4) el `EXCEPTION WHEN undefined_function` lo hace seguro en DBs frescas (la función la crea una migración anterior; el patch corre después por número). **Ventaja clave sobre el verbatim: no puede perder features** porque parte del cuerpo vivo. Ejemplos: `00408` (`complete_ride_and_pay` `driver_cash`→`tricicoin`; `find_best_drivers` + filtro de heartbeat).

### Trampa plpgsql: `RAISE EXCEPTION 'texto' USING MESSAGE = …` aborta con 42601 (verificado 2026-07-27, mig 00519)

**Síntoma que ve el usuario final:** un toast con el texto crudo **"RAISE option already specified: MESSAGE"** en vez del mensaje que la función quería dar. Reportado por un conductor al tocar "Llegué al destino".

**Causa:** la cadena de formato de `RAISE EXCEPTION 'texto'` **ya define** la opción `MESSAGE`. Agregar `USING MESSAGE = …` la define por segunda vez y Postgres aborta la sentencia con `42601`. Es error **de runtime** (`exec_stmt_raise`), no de compilación → la función se crea sin chistar, pasa cualquier `check-types`/deploy, y **solo explota cuando esa rama concreta se ejecuta**. Puede vivir meses dormida en una rama de guarda.

```sql
-- Reproducción mínima:
DO $$ BEGIN RAISE EXCEPTION 'gps_required' USING MESSAGE = 'x'; END $$;
--> ERROR: 42601: RAISE option already specified: MESSAGE
```

**Forma correcta** (el código legible por máquina va a `DETAIL`, que PostgREST expone como `error.details`):

```sql
RAISE EXCEPTION USING
  ERRCODE = 'P0001',
  MESSAGE = format('Estás a %s m del %s. Acércate más para confirmar.', v_dist, v_target_es),
  DETAIL  = 'too_far_for_bypass';
```

**Barrido:** `grep -rn "USING MESSAGE" supabase/migrations/` y revisar cada hit — si la línea del `RAISE` trae además una cadena de formato, está roto. Ojo que **basta con mirar la migración más nueva de cada función**, pero para saber qué corre hoy hay que ir a `pg_get_functiondef` (ver más abajo).

**Amplificador:** `driver.service.updateRideStatus` (y varios services) hacen `throw new Error(error.message)` y la app renderiza `errMsg` **crudo** en el toast. Cualquier `RAISE` mal formado llega tal cual a la pantalla del usuario. Al tocar mensajes de error server-side, recordá que son **copy de UI**: español neutro, accionable.

**Cómo se agrava:** las dos ramas rotas estaban en la verja de proximidad de `update_ride_status_v2`, y el conductor **debe** pasar por `arrived_at_destination` para poder finalizar → el viaje quedaba trabado sin salida. Cuando un guard de estado falla, revisá si el usuario queda en un callejón sin salida, no solo si el mensaje es feo.

**Lección de método (se repitió en esta sesión):** la migración en git **no es** lo que corre en prod. `00233` era la última migración de `update_ride_status_v2` en el repo, pero `00432` había reescrito la función agregando el guard RLC-01. Reescribir desde `00233` habría **borrado ese guard en silencio**. Patrón: transcribir el cuerpo desde `pg_get_functiondef`/`prosrc` vivo, y **probar la fidelidad con hash** — revertir los cambios intencionales sobre el archivo nuevo debe reproducir `md5(prosrc)` y `length(prosrc)` exactos de prod.

### Trampa plpgsql: `make_interval(mins => …)` solo acepta INT — NUMERIC revienta en runtime (00527→00528)

`make_interval(years, months, weeks, days, hours, mins int, secs double precision)`: **solo `secs` es `double precision`; todos los demás campos son `INT`**, y `NUMERIC` NO resuelve implícitamente a `INT`. Como `get_platform_config_numeric()` devuelve `NUMERIC`, esto explota:

```sql
v_after_min NUMERIC := get_platform_config_numeric('...', 10);
... now() - make_interval(mins => v_after_min)
--> ERROR 42883: function make_interval(mins => numeric) does not exist
```

Las funciones hermanas de 00524-00526 zafan porque usan `make_interval(secs => v_x)` con `v_x INT` (INT→double precision **sí** es implícito). Fix: castear a `::int` al asignar, o usar `secs =>`.

**Lo grave es CUÁNDO falla:** plpgsql **no tipa las queries del cuerpo en CREATE**, así que la función se crea sin una queja y solo revienta al ejecutar esa línea. En 00527 eso dejó el cron 10 de auto-offline roto en prod hasta que se corrió la función. **Que `CREATE`/`apply_migration` devuelva éxito NO es evidencia de que una función plpgsql corra** — misma clase que el `RAISE ... USING MESSAGE` de 00519. Después de aplicar una función nueva, **ejecutarla** (en `BEGIN…ROLLBACK` si tiene efectos) antes de darla por buena.

### Trampa plpgsql: una variable `RECORD` hace shadowing del alias SQL con el mismo nombre

**Bug real (mig 00507).** Declarar `r RECORD` para un `FOR` loop **y** usar `r` como alias de tabla en una query de la misma función:

```sql
DECLARE r RECORD;                               -- para el FOR loop
...
SELECT ... FROM net._http_response r WHERE r.status_code IS NULL   -- alias `r`
-- ERROR: record "r" is not assigned yet
```

plpgsql resuelve `r.status_code` contra la **variable RECORD sin asignar**, no contra el alias SQL. Probado en aislamiento: con `DECLARE r RECORD` da el error; renombrando la variable a `v_row` la misma query funciona.

**Por qué es peligroso:** si la función tiene `EXCEPTION WHEN OTHERS` (como todo watchdog defensivo), el error se traga y la función queda **muda pero rota** — devuelve `{"ok":false,...}` y nadie mira. El watchdog de crons estuvo ciego desde que se aplicó hasta que se corrió a mano.

**Regla:** prefijar SIEMPRE las variables plpgsql (`v_*`, `c_*`) y no usar alias SQL de una sola letra que puedan colisionar. Renombrar de los **dos** lados.

### Trampa plpgsql: `COALESCE(<enum>, 'texto')` revienta en runtime (00555 → #945)

`COALESCE(columna_enum, '—')` **no** devuelve texto: Postgres intenta coercionar el literal **al enum** y lanza `22P02 invalid input value for enum <tipo>: "—"`. Hay que castear primero:

```sql
COALESCE(v_a.ride_status::text, '—')   -- rides.status es el enum ride_status
```

**Misma clase que las dos trampas de arriba, y el mismo desenlace:** plpgsql no tipa las sentencias del cuerpo al crear la función, así que el `CREATE` pasa en verde y el error solo aparece al ejecutar esa rama; si la función tiene `EXCEPTION WHEN OTHERS` —lo normal en watchdogs y notificadores defensivos— se lo traga y **falla en silencio para siempre**. En 00555 habría dejado muda la alerta de "la app del conductor murió", que es exactamente el modo de falla que esa migración existía para eliminar.

**Cómo detectarlo antes de escribirlo:** al hacer `COALESCE(x, 'literal')` sobre una columna, comprobar el tipo — `data_type='USER-DEFINED'` significa enum y exige `::text`:

```sql
SELECT column_name, data_type, udt_name FROM information_schema.columns
WHERE table_name='<tabla>' AND column_name='<col>';
```

**Lo que lo cazó no fue la revisión de código sino el ensayo rolleado**: crear la función y **ejecutarla** dentro de `BEGIN … ROLLBACK` antes de aplicar. Vale la pena para cualquier función nueva con lógica no trivial — y es seguro incluso cuando manda correos, porque `net.http_post` encola en `net.http_request_queue`, que es transaccional (verificar después con `SELECT count(*) FROM cron_http_calls WHERE called_at > …`, que debe seguir sin la etiqueta nueva).

### Trampa plpgsql: `DELETE/UPDATE … RETURNING … INTO` aborta con 2+ filas aunque no digas `STRICT` (verificado 2026-09-25, mig 00594)

`SELECT … INTO` sin `STRICT` se queda con la primera fila. **Un `INSERT/UPDATE/DELETE … RETURNING … INTO` no**: si la sentencia toca 2 o más filas, plpgsql lanza `P0003 query returned more than one row`, con o sin `STRICT`.

**Por qué engaña:** con 0 o 1 fila funciona, así que pasa la revisión, las primeras pruebas y meses en prod. El día que califican dos filas, la sentencia se revierte y **el trabajo ya no puede volver a andar nunca**: las filas que debía borrar quedan y el atraso solo crece. Caso real: `cleanup_auth_revocations()` (cron 28, 03:00 UTC) tenía `DELETE … RETURNING 1 INTO v_deleted` y falló **las 14 noches** que guarda `cron.job_run_details`. La tabla juntó 62 filas viejas. La más vieja era del 2026-07-09, y cualquier corrida exitosa desde el 07-11 la habría borrado, así que el cron **no anduvo ni una vez en dos meses y medio**.

**Para contar filas afectadas**, cualquiera de estas dos:
- `GET DIAGNOSTICS v = ROW_COUNT;` justo después de la sentencia, sin `RETURNING`.
- `WITH d AS (DELETE … RETURNING 1) SELECT count(*) INTO v FROM d;` (lo usan `prune_old_ride_location_events`, `anonymize_old_rides` y `auto_offline_stale_drivers`).

`RETURNING … INTO` solo es seguro cuando el `WHERE` va por una clave `PRIMARY KEY` o `UNIQUE`. En el barrido de prod del 2026-09-25, **19 funciones** usan la forma; 17 son seguras (clave única o el patrón CTE), una era este bug y la otra estaba **latente** hasta 00595: `auto_link_fleet_member_on_signup` (`AFTER INSERT ON users`, sin `EXCEPTION`). `fleet_members` es único por `(fleet_id, driver_phone)` y el `UPDATE` compara el teléfono normalizado. Si dos invitaciones pendientes compartían teléfono (de dos flotas, o la misma flota con el número en dos formatos), **el alta de esa persona fallaba**. 00595 la arregló antes de que le pasara a alguien (`fleet_members` tenía 0 filas): ahora vincula todas las invitaciones, igual que `relink_fleet_member_for_existing_driver`.

**En prod, la 00595 figura dos veces en `supabase_migrations.schema_migrations`, y está bien.** Dos sesiones arreglaron el mismo bug en paralelo, y cada una aplicó su archivo por MCP con 15 segundos de diferencia:
- `20260925194738 00595_fix_auto_link_fleet_member_on_signup` viene del #1018. Ese PR se cerró sin mergear, así que **su archivo no está en git**.
- `20260925194753 00595_fix_fleet_signup_multi_invitation` viene del #1019.

Las dos instalan el mismo cuerpo (`md5(prosrc)` `c4b25ab786f201ced8661633ff113e57`, longitud 434), y la segunda solo lo volvió a escribir: no hay nada que corregir. **El chequeo de número de migración no detecta trabajo duplicado** cuando el otro PR se abre y se mergea en minutos. Antes de aplicar en prod, correr `git fetch` y buscar en `git log origin/master` si algo ya tocó el mismo objeto.

**Hasta 00596, ningún watchdog miraba las corridas fallidas de los crons SQL.** `check_cron_http_failures` cubre solo los que llaman a una Edge Function, y por eso este cron falló dos meses y medio sin que nadie se enterara. Desde 00596, `check_cron_sql_failures()` (cron `45 * * * *`) manda un correo a `business_notification_email` cuando cambia la lista de tareas que fallan. Cuenta como fallando una tarea con 3 fallas reales seguidas, o con todas sus corridas fallidas si todavía no tiene 3 (semanales, nuevas). Desde 00597 una falla es real solo si el SQL del job falló (`return_message` empieza con `ERROR:`) o si pg_cron rechazó su comando (`COPY not supported`). Salta todo lo demás, que es pg_cron sin poder correr el job o perdiendo la conexión mientras corría: `job startup timeout`, `server restarted`, `connection failed`, `connection lost`, `job canceled`. Antes saltaba solo los dos primeros, y en modo libpq (el de prod) una caída también puede dejar `connection failed`. Hueco aceptado: un job que muere con FATAL en cada corrida, o cuyo rol o base ya no existe, también se salta. Exige verla fallar en dos revisiones seguidas: medido contra el historial, así se evitan las 4 falsas alarmas de las caídas del 20 y 21 de septiembre. Desde 00597 los correos salen por `cron_http_post` con la etiqueta `cron-sql-failure-alert` (timeout de 30 s en vez de 5): `check_cron_http_failures` avisa cuando `send-email` rechaza 2 o más dentro de su ventana de 90 min. Si el rechazo es de fondo (sin clave de vault, `send-email` caído), su propio aviso falla igual; el rastro queda en `cron_http_calls` (24 h) y `net._http_response` (6 h). `SELECT public.cron_sql_failures_now();` dice qué falla ahora sin mandar nada. El estado queda en `platform_config.cron_sql_health_*`. Cualquier cron nuevo queda cubierto solo, siempre que su función deje salir los errores (ver el apartado siguiente). A mano, las fallas crónicas se ven así:

```sql
SELECT j.jobid, j.jobname, count(*) FILTER (WHERE d.status <> 'succeeded') AS fallidas, count(*) AS corridas
FROM cron.job j JOIN cron.job_run_details d USING (jobid)
WHERE d.start_time > now() - interval '14 days'
GROUP BY 1, 2 HAVING count(*) FILTER (WHERE d.status <> 'succeeded') > 0 ORDER BY 3 DESC;
```

`job startup timeout` y `server restarted` son las caídas de septiembre y el paso a Micro, no bugs. **Un job con fallidas = corridas y un mensaje de error de SQL es un bug de código.**

**A `check_cron_sql_failures` lo vigila GitHub Actions** (2026-10-11). Es lo único que avisa cuando falla una tarea programada SQL, y nada dentro de la base lo vigila. `.github/workflows/supabase-uptime.yml` (cada 10 min) lee `platform_config.cron_sql_health_at`, que ese job escribe en cada corrida. Si tiene más de 150 min, abre el issue `[watchdog] El vigilante de las tareas SQL dejó de correr` y hace fallar esa corrida; mientras el issue siga abierto, las corridas siguientes no comentan ni fallan. Cubre los tres casos que nada más ve: el vigilante falla (su escritura se deshace), deja de estar programado, o pg_cron deja de arrancar tareas. El aviso sale por GitHub y no por `send-email`, así que tampoco depende del correo. Solo corre cuando la base responde; si no, el issue de uptime ya lo cubre.

### Un `UPDATE` o `DELETE` sin `WHERE` dentro de una función falla por la API y anda en el SQL Editor (2026-12-24, TG-473)

Las conexiones de PostgREST cargan `safeupdate` (`session_preload_libraries` del rol `authenticator`): todo `UPDATE` o `DELETE` sin `WHERE` da `21000 UPDATE requires a WHERE clause`, también dentro de una función SECURITY DEFINER o de un trigger. El SQL Editor, el MCP, pg_cron y los ensayos no lo cargan, así que ahí no se ve.

**Caso real:** la 00725 agregó a `recompute_cup_from_usd_prices()` los mínimos de zona sin `WHERE`. La llama el trigger de `exchange_rates` cuando `sync-exchange-rate` guarda una tasa por la API, y ese trigger convierte el error en un WARNING. Desde el 2026-12-18 ningún precio en CUP siguió al dólar, con 64 avisos por día en los logs de Postgres y nadie enterado. No hubo daño porque la tasa no se movió de 970.

- **Una función que se puede alcanzar desde la API lleva `WHERE` siempre**, aunque sea `WHERE <columna NOT NULL> IS NOT NULL`. `INSERT … ON CONFLICT DO UPDATE` no cuenta.
- **`check_prices_follow_rate()` (00825, cada 15 minutos)** falla si un precio en CUP no es su precio en USD a la tasa vigente, sea cual sea la causa; avisa `check_cron_sql_failures`. También salta si alguien edita solo el CUP por SQL.
- **Para probarlo en un ensayo** sin la extensión: un trigger por sentencia que lee la sentencia en `PG_CONTEXT` (`tg_like_safeupdate` en `supabase/tests/00825/scaffold.sql`).
- **Para buscar más** (el 2026-12-24 quedaba solo `refresh_cuba_landmask`, que corre desde el servidor):
  ```sql
  SELECT DISTINCT p.proname, left(regexp_replace(m[1], '\s+', ' ', 'g'), 120) AS after_set FROM pg_proc p,
    regexp_split_to_table(regexp_replace(p.prosrc, '--[^\n]*', '', 'g'), ';') AS s,
    regexp_matches(s, '(?:\mupdate\s+(?:only\s+)?[a-z_][a-z_0-9."]*(?:\s+(?:as\s+)?[a-z_][a-z_0-9]*)?\s+set\M|\mdelete\s+from\M)(.*)$', 'i') AS m
  WHERE p.pronamespace = 'public'::regnamespace AND s !~* 'on conflict'
    -- What is between parentheses goes first: the WHERE of a subquery is not the one of the UPDATE.
    AND regexp_replace(regexp_replace(regexp_replace(m[1], '\([^()]*\)', '', 'g'), '\([^()]*\)', '', 'g'), '\([^()]*\)', '', 'g') !~* '\mwhere\M';
  ```
- Cuerpos tras 00825 (md5): `recompute_cup_from_usd_prices` `eb5304aa…` y `check_prices_follow_rate` `54dd12d2…`. **Estado:** aplicada en prod el 2026-12-24 (`20261224143634`, job 116). La tasa que `sync-exchange-rate` guardó a las 14:45:09 UTC actualizó los precios en esa misma escritura, sin el aviso de los días anteriores.

### Una función de cron no atrapa sus propios errores (00640, 2026-10-08)

**El problema.** `check_cron_sql_failures` cuenta una corrida como fallida solo si `return_message` empieza con `ERROR:`. Una función que envuelve todo su cuerpo en `EXCEPTION WHEN OTHERS THEN RAISE WARNING …; RETURN '{"ok": false}'` deja la corrida en `succeeded`. Además, el manejador deshace todo lo que hizo el bloque: el estado en `platform_config` y los correos encolados. Un vigilante roto dejaba de escribir su estado, no mandaba nada y parecía sano. Medido el 2026-10-08: 17 de los 28 crons SQL tenían algún manejador así; 11 envolvían el cuerpo entero (8 vigilantes y 3 podas) y había 2 auxiliares iguales, cuyo resultado descartaba quien las llamaba. El peor caso era `sample_database_health`: `evaluate_database_health` no mira la antigüedad de la última muestra, así que con el muestreo roto `check_database_health` seguía diciendo "ok" sobre la última muestra buena y renovaba `db_health_at`.

**Qué hizo 00640.** Quitó esos 13 manejadores, parcheando el cuerpo vivo (cada uno tenía que tener el md5 leído de prod), y pasó el correo de conductor sin conexión (`notify_dead_driver_alert`) a su propio job, `notify-dead-driver-alert` (`1-59/5`, un minuto después de `release-dead-driver-rides`). Dentro de la liberación, sin manejador, un correo roto habría deshecho las liberaciones de viajes. Los avisos pendientes quedan en `stuck_ride_alerts` con `emailed_at` vacío, así que el job aparte los toma. Ensayo: `supabase/tests/00640/run.sh` (ROJO: 19 fallos; VERDE: 34/34, con 6 pruebas negativas).

**La regla.** Una función que llama pg_cron no lleva `EXCEPTION WHEN OTHERS` alrededor de todo el cuerpo. Una corrida es su propia transacción, así que un error no tumba nada más; solo hace que el vigilante la vea. Si algo tiene que quedar aislado, va en un bloque propio:
- **una fila de un bucle**, para que un viaje malo no frene al resto (`activate_scheduled_rides`, `create_rides_for_recurring`, el correo por viaje de `check_stuck_active_rides`, el push por grupo de `notify_offline_drivers_for_searching_rides`);
- **un aviso que corre después del trabajo real** (los push de `auto_offline_stale_drivers`, `release_rides_from_dead_drivers` y `retry_dispatch_expired_rides`, el resumen de `notify_support_waiting_rides`). Si el aviso sale por `cron_http_post`, sus fallas HTTP las ve `check_cron_http_failures`.

Si el aviso es justo lo que hay que vigilar, va en su propio job, como `notify-dead-driver-alert`.

**Un bucle por fila sin manejador tiene el problema contrario: una fila rota frena a todas.** Así estaba `retry_dispatch_expired_rides` hasta 00648: si `dispatch_ride` fallaba con un viaje, se deshacía la corrida entera y ningún viaje se redespachaba ese minuto. Desde 00648 cada viaje va en su propio bloque. El que falla se saltea, queda en `rpc_attempt_log` (`rpc_name = 'retry_dispatch_expired_rides'`, `outcome = 'dispatch_failed'`) y soporte lo sigue viendo por `notify_support_waiting_rides`. Si en una corrida no se pudo redespachar ninguno, la corrida falla igual, para que `check_cron_sql_failures` lo reporte. Ese es el patrón para un bucle por fila: aislar cada fila y fallar la corrida cuando no salió ninguna. Ensayo: `supabase/tests/00648/run.sh` (ROJO: 5 fallos; VERDE: 16/16).

Para auditar los crons SQL:

```sql
SELECT j.jobname, p.proname, (SELECT count(*) FROM regexp_matches(p.prosrc, 'exception\s+when', 'gi')) AS manejadores
FROM cron.job j JOIN pg_proc p ON p.pronamespace = 'public'::regnamespace AND j.command ~ ('\m' || p.proname || '\s*\(')
WHERE j.command !~* 'cron_http_post' ORDER BY 3 DESC, 1;
```

Un manejador que aparece acá no es un bug por sí solo: hay que leer el cuerpo y ver si envuelve todo o solo una fila o un aviso. Las funciones que llama el job también cuentan: un auxiliar que devuelve `{"ok": false}` y cuyo resultado se descarta con `PERFORM` es igual de ciego.

**Cómo se copian cuerpos vivos byte a byte para un ensayo.** 7 de los 14 cuerpos no coincidían con ningún archivo de git: los habían cambiado parches posteriores aplicados sobre el cuerpo vivo. Para no transcribirlos a mano, se pidieron todos en un solo `execute_sql` que devuelve `json_build_object('functions', json_agg(pg_get_functiondef(...)), 'pad', repeat('#', 150000))`. El relleno hace que la herramienta guarde la respuesta en un archivo, y se decodifica con Python (el JSON de afuera, después el de adentro de `<untrusted-data-…>`). El md5 de cada cuerpo extraído se compara con el de prod. El md5 de `current_query()` en un `execute_sql` no sirve para comparar el texto entero: la herramienta lo envuelve y le suma 107 caracteres.

### Aplicar migraciones pesadas por MCP: pg-meta corta la conexión a ~4 min y un `ADD COLUMN` + backfill deja a las apps en cola (verificado 2026-09-07, 00579)

**Tres límites distintos, medidos aplicando 00579 (110.289 filas de `cuba_pois`) — el primer intento murió por el 2.º, el segundo por el 3.º, y ambos se revirtieron completos:**

| Límite | Valor | Cómo se ve |
|---|---|---|
| Cliente MCP (`apply_migration` / `execute_sql`) | **60 s** | la herramienta devuelve "timed out after 60s" pero **el servidor sigue** — verificar por objeto (`pg_stat_activity`, `to_regclass`), nunca por el error |
| `statement_timeout` del rol `postgres` del MCP | **2 min por sentencia** | `57014 canceling statement due to statement timeout` en `postgres_logs`; `SET statement_timeout = 0` al inicio del batch SÍ lo desactiva (PG13+ aplica el timeout por sentencia del string, y el SET rige para las siguientes) |
| pg-meta (el proxy HTTP detrás del MCP) | **~4 min por petición** | `FATAL 08006 connection to client lost` cuando el backend intenta mandar el siguiente `NOTICE` → transacción **abortada**; no lo cura ningún GUC |

**El daño colateral es peor que el timeout.** `ALTER TABLE … ADD COLUMN` toma `AccessExclusiveLock` y lo retiene hasta el commit; si en la misma transacción viene un backfill de minutos, **todas las lecturas de esa tabla desde las apps quedan en cola** y mueren con el `statement_timeout` de 8 s del rol anon — 00579 dejó 22 × `57014` de consultas de usuarios en los logs durante los dos intentos fallidos (búsqueda y reverse geocode de POIs caídos ~8 min en total). Y el costo del backfill en prod no es el del ensayo local: `cuba_pois` tiene 20 índices (3 GIN trgm) → **~2 ms por fila actualizada** (233 s para 110k filas, medido por `auto_explain`) contra milisegundos en el andamio.

**Patrón canónico para una migración con backfill grande (sin tocar el archivo en git, que sigue siendo idempotente y es lo que corre `supabase db push`):**
1. `apply_migration` con el DDL solo (columnas, funciones, triggers, índices parciales, políticas) + `SET lock_timeout = '10s'` — segundos, lock corto.
2. El backfill como `UPDATE … WHERE id >= a AND id < b` por rangos de id (**~15k filas ≈ 30 s** a 2 ms/fila), vía `execute_sql`, de a 2-4 rangos disjuntos en paralelo: solo `RowExclusiveLock`, las lecturas siguen fluyendo. Calcular los cortes con `row_number() OVER (ORDER BY id)` — los ids tienen huecos enormes.
3. `ALTER COLUMN … SET NOT NULL` / `VALIDATE CONSTRAINT` / `ANALYZE` al final, cada uno en su apply.
4. Un backfill que ya viene en tandas dentro de un `DO` (00580) igual se parte: el `DO` es UNA sentencia y UNA transacción → mismo techo de 4 min y mismo lock hasta el commit. Ejecutar el cuerpo del loop como sentencias sueltas por rango.
5. Registrar las partes como `<numero>_<nombre>_partN` en `apply_migration`; `schema_migrations` registra por timestamp de todos modos.

**Diagnóstico:** `pg_stat_activity` con `query ILIKE '%<numero>%'` da pid / `xact_age` / `wait_event`; `pg_locks` del pid dice en qué sección va (qué tablas y qué modos tiene tomados); `query_logs` (`source='postgres_logs'`, `parsed.error_severity`) da el `57014` / `08006` exacto y los planes de `auto_explain`. Un `xact_age` que desaparece sin que existan los objetos = rollback silencioso. Las tuplas muertas de los intentos revertidos las limpia autovacuum solo (13k de 110k a los 5 min).

**Un `DELETE` por MCP espera que la persona lo apruebe en la app, y ese timeout de 60 s no es como los de arriba (verificado 2026-10-06, 00606).** Los dos primeros intentos de borrar 166.143 filas de `admin_actions` dieron "timed out after 60s" y **la sentencia nunca llegó a la base**: ni `pg_stat_activity`, ni `pg_stat_statements` (con `track_utility = on`) la registraron, y la tabla seguía intacta. En el mismo minuto, las partes sin borrado (funciones, política, índices) entraron al instante. Al tercer intento, con el usuario aprobando el aviso, el `DELETE` sí corrió y quedó confirmado, pero el cliente igual cortó a los 60 s y `apply_migration` **no lo anotó** en `schema_migrations`. Por eso:
- Separar lo destructivo del resto: el trigger, la política y los índices se aplican sin esperar a nadie, y el borrado va en su propia parte.
- Avisar al usuario **antes** de mandar un `DELETE`/`DROP`/`TRUNCATE` por MCP que va a tener que aprobarlo en la app.
- Tras cualquier timeout, verificar por objeto (conteo de filas, `to_regclass`, md5 del cuerpo) y no por `schema_migrations`.
- No esquivar la confirmación metiendo el `DELETE` dentro de un `DO` o de una función: el aviso existe para que la persona decida.

**Qué dispara esa espera, medido el 2026-10-06 con 00617, 00620 y 00622.** No es la palabra sino una sentencia destructiva, y un `DELETE FROM` dentro del cuerpo de una función cuenta:
- La 00617 (con un `DROP POLICY` y una función con `DELETE FROM`) y la 00620 (solo la función con `DELETE FROM`) se cortaron a los 60 s sin llegar a la base: ni la función ni nada en `pg_stat_activity` ni en `schema_migrations`.
- La 00622 entró al instante aunque nombra `DELETE` en un `GRANT … DELETE ON …` y en un comentario.
- Un bloque de prueba que termina en `RAISE EXCEPTION`, con un `DELETE` de limpieza adentro, también se cortó por `execute_sql`, aunque todo se iba a deshacer. Para probar en prod sin esperar, llamar solo a la función bajo prueba y dejar que el `RAISE EXCEPTION` deshaga las filas creadas.
- **El aviso puede no llegar nunca** (2026-10-07): la 00627 (7 `DROP POLICY`) y la 00629 (una función con `DELETE FROM auth.sessions`) se cortaron cinco veces seguidas, también con el dueño en la conversación pidiendo que se aplicara, y nunca vio un aviso a tiempo. Si se corta dos veces, no seguir reintentando: pasarle al usuario los pasos del SQL Editor. Funcionó así: abrir `https://supabase.com/dashboard/project/lqaufszburqvlslpcuac/sql/new`, copiar el archivo de la migración desde GitHub con "Copy raw file", pegar, Run, y confirmar el aviso de operación destructiva con "Run this query". Después, verificar por objeto.
- **El modo de la sesión cambia cómo falla, pero no hizo llegar el aviso** (2026-10-12, 00657 sección 1, seis intentos con el dueño mirando la app):
  - En modo **Auto**, una llamada con `DROP` vuelve `{"status":"cancelled"}` al instante, sin mostrar nada.
  - En **Accept edits**, espera los 60 s y se corta, y el dueño tampoco vio ninguna tarjeta.
  - En los dos casos la base quedó igual.
  - **Conclusión:** no gastar más intentos cambiando el modo. Lo destructivo se deja para el SQL Editor desde una compu.

**Si se corta, se aplica desde el SQL Editor, y pegar desde Windows mete `\r` en el cuerpo de las funciones.** La función anda igual, pero su md5 ya no es el de git: la 00617 quedó en `d7957554…/1173` en vez de `582b8dd9…/1136`. Pegar la migración y agregar al final este bloque, en la misma ejecución, la recrea desde el catálogo sin los `\r`. Conserva permisos y SECURITY DEFINER, y frena si el cuerpo no queda igual al de git. Así quedó bien la 00620 a la primera.

```sql
DO $fix$
DECLARE v_def text;
BEGIN
  SELECT pg_get_functiondef('public.<funcion>(<args>)'::regprocedure) INTO v_def;
  IF position(chr(13) IN v_def) > 0 THEN
    EXECUTE replace(v_def, chr(13), '');
  END IF;
  IF (SELECT md5(prosrc) FROM pg_proc WHERE oid = 'public.<funcion>(<args>)'::regprocedure) <> '<md5 de git>' THEN
    RAISE EXCEPTION 'el cuerpo instalado no es el de git';
  END IF;
END
$fix$;
```

Una migración aplicada desde el SQL Editor no queda en `schema_migrations`: se verifica por objeto (md5 y largo del cuerpo, ACL, políticas), como cualquier otra.

**Ensayar y aplicar en una sola corrida del SQL Editor (00666, 2026-10-19).** Cuando el MCP retiene el ensayo en prod (la migración trae un `DROP`), el ensayo y la aplicación pueden ir juntos en un script:
1. Un `DO` guarda la migración en un literal `$mig$…$mig$`, le quita los `chr(13)` y compara su md5 con el del archivo.
2. La ejecuta con `EXECUTE`.
3. Corre las pruebas con las cuentas reales en un subbloque que termina con `RAISE EXCEPTION USING ERRCODE = 'P0099'`. Ese error se atrapa, y así se deshacen solo las pruebas, push y correos incluidos, y las variables conservan los resultados.
4. Compara los resultados con lo esperado y, si algo no coincide, lanza un error que deshace todo, la migración también.
5. Un `SELECT` al final muestra los cuerpos instalados. Si se ve esa tabla, la migración quedó aplicada.

Antes de pasarlo, correrlo en el andamio local con los ids del andamio, en tres casos: uno donde todo pasa, una copia CRLF y una expectativa alterada, que tiene que dejar la base sin tocar. Un control que compara dos valores NULL con `IS DISTINCT FROM` pasa sin avisar: exigir `IS NOT NULL` en lo que se mide.

**Medir latencia en prod justo después de un backfill engaña, y la firma para reconocerlo es "mismos buffers, 100× más lento".** Tras 00579-00581, `search_pois_smart('hotel')` daba 2,0-5,2 s por MCP contra ~45 ms del ensayo local con las mismas filas; con plan custom, genérico e inline salía igual de mal, así que no era el plan. La respuesta la dio `auto_explain` con `log_nested_statements = on`, `log_analyze = on` y `log_timing = on` en la sesión (los GUC de auto_explain se pueden setear desde el rol `postgres`; el plan de la sentencia interna de la función queda en `postgres_logs`): el plan en frío (2.463 ms) y el mismo plan 1 s después (140 ms) tienen **nodos idénticos y los mismos `shared hit`** (`idx_pois_location` 1.099 buffers en ambos), pero en frío cada nodo tarda **~100×** (ese índice 684 ms vs 7 ms; `idx_cuba_pois_active` 221 ms vs 2 ms; el index scan por pk 4,6 ms/fila vs 0,03). "Hit" con 100× de costo = páginas frías en memoria / CPU contendida de la instancia, no Postgres ni la consulta. Reglas: (1) A/B siempre dentro de UNA petición multi-sentencia, alternando, leyendo las duraciones anidadas en los logs; (2) descartar `plan_cache_mode` ANTES de tocar código (`SET plan_cache_mode = force_custom_plan` / `force_generic_plan` en la sesión — acá el genérico era 2× peor pero no explicaba nada); (3) el número que ven los usuarios es el caliente (PostgREST mantiene sus conexiones): v2 en prod = 18-27 ms exactas/alias, 96-350 ms keyword/fuzzy. La "primera llamada del día de 3-4 s" que ya tenía v1 es esta misma instancia despertando, y se arregla con cómputo, no con SQL.

### Los REVOKE de una migración de lockdown se verifican en prod, no se asumen (00531 → 00591, 2026-09-15)

**Bug verificado.** `00531_lock_down_ungated_public_rpcs.sql` (31-07) revocaba 9 RPCs SECURITY DEFINER sin gate; la auditoría de pagos del 2026-09-15 encontró que **8 de las 9 seguían ejecutables por `anon`/`authenticated` en prod**: la migración quedó en git y nunca se aplicó. Buscar su número en `schema_migrations` no sirve (los applies por MCP se registran por timestamp — ver § "Cómo se registra el `version`"); lo que decide es `has_function_privilege` contra prod. `00591` la re-aplica con guardas `to_regprocedure()` y cierra dos más de la misma clase (`check_rate_limit` ejecutable por `authenticated`, `ensure_wallet_account` sin guard).

**Chequeo canónico después de CUALQUIER migración de permisos** (correr contra prod, no leer el archivo):
```sql
SELECT p.proname, has_function_privilege('anon', p.oid,'EXECUTE') AS anon_x,
       has_function_privilege('authenticated', p.oid,'EXECUTE') AS auth_x
FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace AND p.proname IN ('…');
```

**Patrón "llamada directa vs anidada" para helpers SECDEF que las apps llaman para sí mismas** (`ensure_wallet_account`, 00591). Un guard ingenuo (`p_user_id = auth.uid()`) rompe a los llamadores internos (`send_gift` la llama para el receptor, `complete_ride_and_pay` para el conductor y la plataforma) porque dentro de ellos `auth.uid()` sigue siendo el usuario. `GET DIAGNOSTICS v_ctx = PG_CONTEXT;` lo resuelve: una llamada RPC directa (PostgREST) tiene UNA sola línea; llamada desde otra función plpgsql trae 2+ líneas separadas por `\n`. Restringir solo el caso directo deja intactos a los llamadores internos sin tocarlos y sin cambiar las apps. Antes de usarlo, listar los llamadores con `SELECT proname, prosecdef, lanname FROM pg_proc … WHERE prosrc ILIKE '%<helper>%'` (los de prod son todos plpgsql SECDEF).

**Ojo con las funciones SQL-language intermedias: NO siempre añaden frame.** Medido con un probe que devuelve `PG_CONTEXT` (corregido 2026-09-15; una versión previa de esta nota afirmaba lo contrario):

| Wrapper `LANGUAGE sql` | Frames | El guard lo ve como |
|---|---|---|
| plano (sin `STRICT`/`STABLE`/`SECURITY DEFINER`/`SET`) | **1** | llamada DIRECTA — el planner lo **inlinea** y el wrapper desaparece |
| `STRICT`, `STABLE`, o `SECURITY DEFINER`+`SET` | 2 | anidada (exento) |

O sea que un wrapper SQL plano queda **denegado**, no exento: el riesgo va en la otra dirección.

**La frontera de confianza, explícita:** la exención significa *"me llamó otra función plpgsql"*, NO *"me llamó código confiable"*. Cualquier función ejecutable por `authenticated` que reenvíe `(p_user_id, p_type)` elegidos por el llamante —una plpgsql, o una SQL no-inlinable— **reabre el agujero**; hay que validar el tipo en esa call site. Hoy ninguna lo hace (`send_gift` filtra su wallet de origen; los llamadores de cargo/referidos/corporativo pasan tipos fijos), y ni `anon` ni `authenticated` pueden `CREATE` en `public` (verificado con `has_schema_privilege`), así que solo un desarrollador puede introducirlo. Está escrito en el `COMMENT` de la función para que se lea donde importa.

**El vector del ancla en `wa_insert_own` (00197 → borrada en 00591).** La policy dejaba insertar `customer_cash` con `balance = 0` pero no limitaba `anchor_usd_cents` / `unbacked_cup`; `revalue_anchored_wallets` pone `balance = ancla/100 × tasa + unbacked` al día siguiente → un usuario SIN fila `customer_cash` (261 de 610 el 2026-09-15, 110 conductores) podía acuñar saldo. Regla: toda columna que un trigger o cron convierte en dinero (`anchor_usd_cents`, `unbacked_cup`, `balance_usd_cents`) queda fuera del alcance de INSERT/UPDATE de usuarios, no solo `balance`; las filas de billetera se crean SIEMPRE vía `ensure_wallet_account`. Y las búsquedas de cuentas de plataforma (`platform_fx_reserve`, `platform_revenue`) filtran por `user_id = '…0001'`, nunca `LIMIT 1` por tipo.

**Una migración de permisos tiene que ASERTAR su resultado, no confiar en su propio loop.** Los `REVOKE` de 00591 se hacen sobre firmas exactas y saltan con un `NOTICE` si la función no existe — y un `NOTICE` es **invisible** a través de `apply_migration`. Si la firma de prod hubiera derivado, la migración habría reportado éxito dejando el agujero abierto: exactamente cómo 00531 "funcionó" sin cambiar nada. Por eso 00591 cierra con bloques que recorren `pg_proc` **por nombre** (todas las sobrecargas) y hacen `RAISE EXCEPTION` si alguna sigue siendo ejecutable por `anon`/`authenticated`. Misma idea antes de parchear `revalue_anchored_wallets`: si la fila `platform_fx_reserve` no es del usuario plataforma, el pin la dejaría sin encontrar y la revaluación diaria sería un **no-op silencioso** (su rama `NULL` hace `RAISE WARNING; RETURN 0`, y el watchdog FX de 00503 solo mira la frescura de `exchange_rates`), así que aborta. **Residual aceptado:** `wallet_accounts.user_id` es FK `ON DELETE SET NULL`, o sea que borrar al usuario plataforma anularía ese dueño y silenciaría la revaluación — antes del pin, el `LIMIT 1` igual la encontraba.

**Ensayo local reproducible:** `supabase/tests/00591/run.sh none` (RED: 27 fallos, incluida la acuñación) / `run.sh supabase/migrations/00591_*.sql` (GREEN: 58/58, aplicada dos veces). El andamio lleva los cuerpos VIVOS de prod y sus ACLs, no los de git. Las dos aserciones de arriba tienen **pruebas negativas propias** (G1/G2: se rompe el invariante en una base desechable y se exige que la migración aborte) — una verificación que nunca se vio fallar no es una verificación.

**Trampa de método en la que caí verificando esto:** probé el guard contra la base del ensayo que había quedado del baseline **RED**, o sea sin el guard aplicado, y concluí que un wrapper SQL plano lo evadía. Todo pasaba porque no había nada que evadir. Si un probe de seguridad da "permitido", confirmá primero contra qué base estás hablando.

### TG-65 después de TG-6: la 00753 se editó para aceptar la 00745 (2026-12-18)

La 00753 (TG-65, otro conductor cuando el conductor cancela antes de recoger) se armó contra el cuerpo de `_reclaim_released_ride` anterior a la 00745 (TG-6), que corre antes y también lo parchea (`638c9028…` → `9d51a1b2…`). Con la 00745 aplicada, la 00753 abortaba entera, y la 00781 (TG-4), que parte de los cuerpos de TG-65, también. Lo encontró la revisión cruzada de #1551.

- **Solo se editó la 00753**, que entonces no estaba aplicada (con el OK de Eduardo, la excepción a la regla de AGENTS.md): acepta también el cuerpo que deja la 00745, y sobre él deja `046c5e1c…`. La 00745 ya está aplicada en prod y quedó igual que en master, byte por byte: una migración aplicada no se edita. Antes de la edición la revisión cruzada descartó una migración nueva: la 00753 tiene número menor y aborta antes.
- **Estado de prod el 2026-12-18 (solo lectura):** la 00745 aplicada; ni la 00726 ni la 00753, y no hay otras ramas de Supabase. Los otros nueve cuerpos que parchea TG-65 coinciden con los de su ensayo.
- **Aplicadas en prod el 2026-12-18:** 00726 y después 00753 (la editada, `20261218195318`).
- Ensayo: `supabase/tests/00753/run.sh` tiene una fase que parte del cuerpo de la 00745 (`reclaim-after-00745.sql`). El ensayo de la 00745 no tiene fase «después de la 00753»: probaba una 00745 editada, que no es la de prod, y se quitó.
