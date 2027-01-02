# La base, los crons y sus vigilantes

> Parte de [`CLAUDE.md`](../../CLAUDE.md), que tiene las reglas de siempre y el índice. Una lección nueva de este tema va aquí, con su título en ese índice.

### `pg_cron` + `net.http_post` es CIEGO a los fallos de la Edge Function (verificado 2026-07-19)

**La trampa.** Un cron que hace `SELECT net.http_post(...)` solo **encola** la request y devuelve un `request_id`. `cron.job_run_details` registra el resultado del `SELECT` (siempre `succeeded`), **nunca el HTTP**. Prueba del incidente: el runid 608668 corrió 36 ms con `status='succeeded'` mientras `net._http_response` id 77583 guardaba `status_code=502` en ese mismo segundo. **91 corridas verdes consecutivas con la función fallando siempre.**

Aplicaba a **7 crons**: 22 (auto-admin), 23 (sync-exchange-rate), 24 (sync-weather), 25 (behavioral-emails), 33/34 (keepwarm, 401 por diseño), 35 (proxy-health). **Los 7 están instrumentados desde las migs 00506/00507** — ver abajo.

> **REGLA: todo cron nuevo que llame a una Edge Function DEBE usar `public.cron_http_post(...)`, nunca `net.http_post` directo.** Si usás el crudo, ese job vuelve a ser invisible y nadie se entera hasta que un usuario reporta el síntoma.
>
> ```sql
> SELECT cron.schedule('mi-job', '*/10 * * * *', $$
>   SELECT public.cron_http_post('mi-job',
>     url     := 'https://lqaufszburqvlslpcuac.supabase.co/functions/v1/mi-ef',
>     headers := jsonb_build_object('Content-Type','application/json',
>                  'Authorization','Bearer '||get_service_role_key(),
>                  'apikey', get_service_role_key()),
>     body    := '{}'::jsonb);
> $$);
> ```
> Si la EF devuelve algo que **no** es 2xx por diseño (como los keepwarm, que dan 401 a propósito), registrarlo o va a alertar para siempre:
> `INSERT INTO cron_http_expectations (jobname, ok_statuses, note) VALUES ('mi-job', ARRAY[200,401], 'por qué');`

**Cómo funciona.** `cron_http_post` envuelve `net.http_post` y loguea `request_id → jobname` en `cron_http_calls`; `check_cron_http_failures()` (cron `40 * * * *`) joinea contra `net._http_response` y alerta por email cuando **cambia el conjunto** de jobs fallando (un job que sigue caído no spamea; uno nuevo que se suma sí avisa). Estado en `platform_config.cron_http_health_{status,signature,detail,at}`.

Detalles que hacen falta si algún día se toca:
- **`net._http_response` NO tiene columna `url`**, y `net.http_request_queue` (que sí la tiene) se vacía al procesarse → después del hecho **no se puede** joinear una respuesta con su job. Por eso el mapeo se registra al llamar.
- El helper toma **los mismos argumentos nombrados** que `net.http_post`, así que instrumentar un cron existente es una **sustitución textual de prefijo** (headers/body quedan byte-idénticos, no se retipea auth).
- Dispara primero y loguea después, con el INSERT en su propio bloque de excepción → el peor caso es "sin trackear", nunca "sin enviar".
- Retención de `net._http_response` = **6 h** → la ventana del reconciliador es 90 min.

**Los correos de los vigilantes también van por `cron_http_post` (00597, 00647, 00651).** No alcanza con que el job llame a una función SQL: si esa función manda su aviso con `net.http_post` crudo, un rechazo de `send-email` (sin clave de Resend, función caída, cualquier 4xx/5xx) no deja rastro. Etiquetas: `cron-sql-failure-alert` (00597); `cron-http-failure-alert`, `fx-stale-alert`, `poi-sync-stale-alert` y `db-health-email` (00647; la última cubre los avisos de `check_database_health` y el resumen diario); `ops-workflow-alert` (00651: `notify_ops_workflow_failure`, el aviso de workflow de GitHub en rojo, que no es un cron pero tenía el mismo punto ciego). Los avisos de recuperación usan la misma etiqueta que los de falla.
- Si `send-email` está caído, el aviso de `check_cron_http_failures` también falla: lo que se gana es el rastro en `platform_config.cron_http_health_*`. Mientras dure, su propia etiqueta entra y sale de la lista de fallas a medida que sus llamadas salen de la ventana de 90 min, así que reintenta su correo unas 2 veces cada 3 h. No le llega a nadie.
- **`business_notification_email` es una lista separada por comas** (5 direcciones el 2026-12-04), y Resend recibe varios destinatarios solo como array. Una Edge Function que escribe a esa lista la lee con `recipientList` (`_shared/recipient-list.ts`) y manda un correo por dirección, como `notify-business-movement`. `check-sms-balance` también manda uno por dirección, pero parte la lista con su propio código. Desde SQL, cada aviso parte la lista y llama a `send-email` una vez por dirección.
- Siguen con `net.http_post` crudo a propósito los remitentes transaccionales (recibos, pagos, primer viaje, contactos de confianza, estado del conductor…) y el aviso de conductor en revisión: no son vigilantes. Ensayo de 00651: `supabase/tests/00651/run.sh` (RED: 4 fallos; GREEN: 22/22, con 9 pruebas negativas y una de CRLF). Aplicada en prod el 2026-10-11 por MCP (`20261011113326`): md5 `e0951f90…`, permisos sin cambios y sin restos de la prueba.
- El bloque de verificación de 00647 recorre `cron.job` y aborta si algún job llega a un `net.http_post` crudo, directo o a través de una función que llama. Para revisar a mano, copiar esa consulta de la migración: tiene que dar vacío. Ensayo: `supabase/tests/00647/run.sh` (RED: 9 fallos; GREEN: 26/26, con 9 pruebas negativas y una de CRLF). Aplicada en prod el 2026-10-08 por MCP (`20261008235602`) y verificada por objeto: los 4 md5 esperados, el barrido vacío y sin restos de la prueba.

**Diagnóstico canónico — NUNCA confiar en `cron.job_run_details` para saber si una EF anduvo:**
```sql
-- Ahora con atribución por job (lo que antes era imposible):
SELECT c.jobname, resp.status_code, count(*), max(c.called_at) AS last_seen,
       left(max(resp.content), 120) AS sample
FROM cron_http_calls c
JOIN net._http_response resp ON resp.id = c.request_id
WHERE c.called_at > now() - interval '6 hours'
GROUP BY 1,2 ORDER BY last_seen DESC;
```
Para lo que quedó fuera de la ventana de 6 h: `get_logs service=edge-function` y filtrar por slug.

**`net._http_response.created` NO es la duración de la llamada** (verificado 2026-07-30). Restarle `cron_http_calls.called_at` da números que parecen latencia y no lo son: es el tick del worker de pg_net. La prueba es que `probe-netopia-proxy-health` arrojó **−0.003 s**, físicamente imposible. Esa métrica falsa hizo creer por un rato que `sync-exchange-rate` respondía en 0.05 s — imposible con su espera obligatoria entre reintentos — y casi lleva a diagnosticar un deploy viejo. **Para duración real usar `execution_time_ms` de `get_logs service=edge-function`**: ahí las mismas corridas medían 5209 ms. Otra vez la lección de *verificar en la superficie correcta*.

**Un 502 de cron NO siempre es un incidente: que el status exprese el invariante, no la suerte de un request.** `sync-exchange-rate` devolvía 502 ante cualquier corrida sin éxito, pero elToque rate-limitea ~75% de los intentos y con ~1 éxito/hora la tasa se mantiene fresquísima contra un techo de 24 h. Resultado: `cron_http_health_status='failing'` permanente mientras `fx_health_status='ok'` — dos watchdogs contradiciéndose y una luz roja que nadie mira. Patrón canónico para cualquier cron de *refresco*: en el fallo, consultar **el estado que el cron mantiene** (¿qué edad tiene el dato?) y devolver **200 `refreshed:false`** mientras el invariante aguante, **502** recién cuando esté en riesgo. Los fallos de **configuración propia** (token ausente, config ilegible) van **siempre a 502**: no se curan solos. **NO usar `cron_http_expectations` para esto** — aceptar 502 como status válido silenciaría también la caída real; la distinción depende de estado, no de código HTTP. Techo duro a respetar: `cron_http_post` pasa `timeout_milliseconds := 30000`; pasarse hace que pg_net registre `status_code NULL` y **se pierda el cuerpo con el diagnóstico**.

**Trampa jsonb: un flag de `platform_config` comparado contra string nunca matchea un boolean.** `platform_config.value` es **jsonb** y PostgREST lo devuelve como tipo JS nativo. `exchange_rate_auto_update` fue sembrado por 00017 como string `'"true"'` pero hoy es **boolean**, así que el `cfg[key] === 'false'` de `sync-exchange-rate` no podía matchear: **el kill switch de FX no apagaba nada**. `auto-admin:37`, `directions-google:107` y `create-stripe-payment-intent:140` ya protegen ambas formas (`=== 'true' || === true`) — esa es la convención. Usar `configFlag()` de `_shared/fx-sync-outcome.ts`. `sync-weather` ya cubre las tres formas (boolean, string y string entrecomillado) desde TG-168.

**El `Bearer` de un cron NO es decorativo: el gateway lo valida aunque la EF autorice por `apikey` (incidente 2026-08-17, mig 00567).** A las ~13:45 UTC, `auto-admin` / `sync-exchange-rate` / `sync-weather` pasaron de 200 a **401 `{"code":"UNAUTHORIZED_LEGACY_JWT"}`** en todas sus corridas, sin que nadie tocara nada. Los 4 crons de 00219 mandaban `Authorization: Bearer <legacy ANON JWT hardcodeado>` (el `apikey` sí salía del vault en formato nuevo `sb_secret_*`, y es el que la EF chequea de verdad); ese Bearer existía solo para satisfacer el `verify_jwt=true` del gateway. El legacy anon está `disabled` a nivel proyecto desde BUG-199, pero **el gateway venía grandfathereando los JWT legacy** — riesgo que el propio encabezado de 00219 dejó escrito hace meses — y ese día Supabase dejó de hacerlo. **Diagnóstico en 3 consultas:** (1) `cron_http_calls ⋈ net._http_response` da el minuto exacto del corte por job; (2) `SELECT jobname, command LIKE '%eyJ%' FROM cron.job` parte la lista en dos y **los que fallan son exactamente los que tienen el JWT hardcodeado** — los que usan `get_service_role_key()` (`probe-netopia-proxy-health`, `check-sms-balance`, ambos contra funciones `verify_jwt=true`) seguían en 200 a la misma hora, que es la prueba de que el formato nuevo sirve como Bearer; (3) `pg_proc.prosrc LIKE '%eyJ%'` acota el radio (dio 0 → solo crons). **Regla:** nunca hardcodear un JWT en un cron ni en una función — siempre `'Bearer ' || get_service_role_key()`. Un `apikey` correcto NO te salva del gateway. **Ojo con el orden de daño:** el reloj corre desde el último éxito, no desde el aviso — con FX el techo son 24 h antes de que las recargas devuelvan `503 fx_unavailable`, y el cron diario (`behavioral-emails-daily`) ni siquiera había fallado todavía cuando se detectó.

**Los tests de Edge Functions no los corría nadie** (hasta 2026-07-30). Los 3 proyectos vitest limitan su `include` a `src/**/*.test.ts` de su propio paquete, así que `_shared/demo-otp.test.ts` estuvo huérfano desde que se escribió. Ahora `packages/api/vitest.config.ts` incluye además `../../supabase/functions/_shared/**/*.test.ts`. Un `index.ts` de EF importa de `https://` y toca `Deno.*`, que vitest no resuelve por sí solo, pero **el handler entero se puede testear** (desde 2026-10-07: `send-email/index.test.ts`, `add-email-with-verification/index.test.ts`): `vi.mock` acepta la URL tal cual (`vi.mock('https://esm.sh/@supabase/supabase-js@2.108.2', …)` con un cliente falso que registra las consultas), `vi.mock('../_shared/rate-limiter.ts')` decide qué buckets están llenos, y `vi.stubGlobal('Deno', { env, serve })` captura el handler al importar `./index.ts`. Cada carpeta de EF testeada se agrega al `include` de `packages/api/vitest.config.ts`. Ojo también: **`pnpm check:ef-types` no corre desde el sandbox** (el proxy bloquea `esm.sh`, así que `deno check` no puede bajar los imports remotos); tipo-chequear esos módulos con `npx tsc --noEmit --strict`. **Un `index.ts` entero también se puede chequear sin Deno** (verificado 2026-09-27 con `storage-upload`): un `tsconfig` desechable con `"paths": { "https://esm.sh/@supabase/supabase-js@2.108.2": ["<repo>/node_modules/@supabase/supabase-js"] }`, `allowImportingTsExtensions`, `moduleResolution: bundler`, un `.d.ts` con `declare const Deno: { env: { get(n: string): string | undefined }; serve(h: (r: Request) => Response | Promise<Response>): void }` y el `index.ts` en `files`. Los tipos son de la 2.99.1 local, no de la 2.108.2 que corre, pero alcanza para lo que gatea `check:ef-types`: el control negativo (un typo de método, un identificador inexistente, un tipo mal asignado) dio TS2551, TS2304 y TS2322. Correrlo primero sobre la EF sin cambios, para tener línea base.

**Incidente que lo destapó (tipo de cambio congelado 4 días, recargas caídas).** Dos capas:
1. **Bug latente de 4 meses:** `fetchFromAPI` en `sync-exchange-rate` solo aceptaba la forma **anidada** (`d.tasas.USD.median`). La API de elTOQUE devuelve el USD como **número plano**: `{"tasas":{"USD":665.0},...}`. Devolvía `null` en cada corrida y caía al scraper. Prueba dura: `SELECT source, count(*) FROM exchange_rates GROUP BY source` → 2771 filas `eltoque_scraping`, **cero `eltoque_api`, jamás**.
2. **El gatillo:** el 2026-07-15 `eltoque.com` empezó a responder **403 con `Cf-Mitigated: challenge`** (Cloudflare bot management). Murió el scraper que tapaba el bug → las dos fuentes en `null` → `502 all_methods_failed` → tasa congelada → pasadas 24h, las 4 EFs de pago devuelven `503 fx_unavailable`.

**Lección general — un fallback que nunca se ejerció no es un fallback.** Si tenés 2 fuentes y una tapa a la otra, **verificá que AMBAS hayan escrito alguna vez** (agrupá por `source`/proveedor). Una fuente con 0 filas históricas está rota, no de respaldo. Vale para pagos, SMS, geocoding, push.

**Lo que NO hay que hacer** (verificado, son callejones sin salida):
- **NO subir `exchange_rate_max_age_hours` para "desbloquear recargas".** Las 4 EFs de pago **hardcodean 24h contra `created_at` y ni leen esa key**. Lo único que toca es `revalue_anchored_wallets`, y subirla **reactivaría la revaluación de dinero contra una tasa vieja** — justo lo que el fail-closed previene. Peor que no hacer nada.
- **NO cambiar a Stripe.** Mismo gate FX, y `stripe_enabled=false` por el KYC pendiente.
- **NO revivir el scraper spoofeando headers.** Es un managed challenge de Cloudflare; Supabase Edge sale por rangos de datacenter.
- **NO tocar `exchange_rates` con INSERT/UPDATE crudo.** Usar siempre `upsert_exchange_rate(...)` — aplica la banda `[100,5000]`, maneja `is_current` y dispara `recompute_cup_from_usd_prices`.

**Watchdog (mig 00503, aplicado).** `check_exchange_rate_freshness()` + cron 36 (`20 * * * *`) alerta por email en **transición** `ok↔stale` (patrón de `proxy-health/index.ts:158-181`, sin spam horario), a las **20 h** (config `fx_stale_alert_hours`) → ~4 h de margen antes de que las recargas se rompan a las 24 h. Estado en `platform_config.fx_health_{status,at,detail}`.

**Por qué el watchdog es SQL puro y NO una Edge Function:** una EF invocada por `net.http_post` **heredaría exactamente la misma ceguera**. La detección corre dentro de la base leyendo `exchange_rates` directo; el único HTTP es el email, que es la *acción*, no la *detección*.

**Cómo probar un alerta sin spamear** (`business_notification_email` son 3 destinatarios reales): correr todo dentro de `BEGIN; ... ROLLBACK;` — `net.http_post` inserta en `net.http_request_queue`, que **es transaccional**, así que el rollback cancela el envío. Verificado: `emails_sent=3` con **cero** requests en `net._http_response`. Confirmar el rollback releyendo las keys de config después.

### La base colapsó por dos tablas de historial sin retención (verificado 2026-08-31, migs 00576/00577)

**El dueño tuvo que reiniciar la base porque colapsó.** Los logs de Postgres retienen 24 h y el reinicio ya los había tapado, así que la causa exacta no se pudo confirmar — pero la medición dejó un candidato dominante y sin discusión.

| Señal | Valor medido |
|---|---|
| Base completa | 2141 MB |
| `audit_log` | **1178 MB (55 % de la base)** — 413.691 filas, **+4.870/día** |
| `cron.job_run_details` | **306 MB** — 951.450 filas, **+5.482/día** |
| Conexiones | **36 de 60** ocupadas en reposo (pools internos de Supabase) |

Esas dos tablas son el **69 % de la base** y crecían **~15,7 MB/día sin techo**. El proyecto tiene 8 crons de limpieza (`otp_codes`, `rpc_attempt_log`, `notifications`, `ride_location_events`…) y **ninguno tocaba estas dos** — eran las únicas sin retención.

**Por qué `audit_log` era tan grande.** De sus 413.691 filas, **408.842 (98,8 %) eran de `driver_profiles`**: los latidos de GPS. Cada latido es un UPDATE y `record_audit()` guardaba el perfil entero DOS veces (`old_values` + `new_values` jsonb) → ~2,8 KB por latido. Desglose por conjunto de columnas que cambian (7 días):

```
last_heartbeat_at                 53,3 %   telemetría
current_heading, current_location 41,1 %   telemetría
(ninguna: UPDATE que no cambió nada) 4,0 %  ruido puro
auto_offline_at, is_online         0,9 %   ← SEÑAL
is_online                          0,2 %   ← SEÑAL
resto (status, approved_at…)       0,2 %   ← SEÑAL
```

**Qué se conserva.** Las filas de `is_online`/`auto_offline_at` — o sea el diagnóstico de desconexión forzada (`changed_by IS NULL` = lo hizo el cron) que usa la sección de conductores que se caen solos — quedan **intactas y completas**. El historial de latidos se movió a `driver_heartbeat_log` (3 columnas, ~50 B/fila en vez de 2.800): misma capacidad forense al 2 % del costo.

**Patrones reutilizables:**

1. **Al auditar por trigger, el criterio NO es una lista de columnas a ignorar sino comparar la fila ENTERA menos la telemetría:** `(to_jsonb(OLD) - cols) IS NOT DISTINCT FROM (to_jsonb(NEW) - cols)`. Si lo que queda es idéntico, solo cambió telemetría. Cualquier cambio real hace que los restos difieran y la fila se audita completa — imposible perder una señal por olvidarse de listarla. Acotá el corto-circuito con `TG_TABLE_NAME` si la función es compartida (`record_audit()` la usan 5 tablas).
2. **Purgar SIEMPRE por tandas.** Un `DELETE` único de 400k filas sobre una tabla de 1,1 GB genera ~1,1 GB de WAL de un saque — la misma presión que ya tumbó la base. 20.000 filas por corrida horaria drenan el atraso en menos de un día sin un pico.
3. **La retención por antigüedad NO alcanza para un atraso reciente.** El bulto arrancaba hace 85 días, o sea que entraba cómodo dentro de 90 días de retención. Hacen falta dos reglas: retención general + retención corta específica para telemetría.
4. **`DELETE` no devuelve el espacio al disco.** Tras drenar, la tabla sigue ocupando lo mismo pero como espacio *reutilizable*: deja de crecer, que es lo que evita el colapso. Recuperar el GB exige `VACUUM (FULL, ANALYZE)` **a mano**: toma `ACCESS EXCLUSIVE LOCK` y, como 5 tablas escriben ahí por trigger, **frena la app** 1-2 minutos. No automatizarlo.
5. **`'texto' || NULL` es NULL: un correo HTML armado por concatenación se vuelve NULL entero si falta UN campo**, y se envía vacío sin que nadie se entere. Envolver toda interpolación en `COALESCE` y que el emisor se niegue a mandar cuerpo vacío. Lo cazó un test, no la revisión.
6. **Un helper de test que hace `IF NOT cond`** trata NULL como "no fallo" → imprime FAIL pero no lo contabiliza, y el resumen miente. Usar `IF cond IS NOT TRUE`.

**Cómo probar migraciones SQL de verdad sin tocar prod (verificado acá).** El sandbox trae `psql` **y** los binarios de Postgres 16 en `/usr/lib/postgresql/16/bin`. Postgres no corre como root, así que hay que crear un usuario (`useradd -m pgtest`) y poner el datadir en **su home** (`/tmp` da `Permission denied` con `su`). Si `pg_ctl start` falla con `could not create lock file "/var/run/postgresql/.s.PGSQL.5433.lock": Permission denied`, agregar `-c unix_socket_directories=/tmp` a las opciones (`-o`): los runners se conectan por TCP a `127.0.0.1`. Con un andamio de ~60 líneas (schemas `auth`/`cron`/`net`, `platform_config`, `get_platform_config_numeric`, `net.http_post` que INSERTA en una tabla en vez de mandar correos) se corre **la migración verbatim** y se le pasan tests de comportamiento. Así se encontró el bug del NULL. Ojo: no hay PostGIS ni pg_cron — simulá `cron.schedule`/`unschedule` y usá `text` donde prod tiene `geography` (válido cuando la columna se resta antes de comparar, o sea cuando su tipo no puede influir en el resultado).

**En Windows, sin sandbox (verificado 2026-09-25 con el ensayo de 00595 del #1018, que no entró a master).** La PC no trae `psql`, WSL ni Docker. Sirven los binarios portables de EnterpriseDB: `postgresql-16.14-1-windows-x64-binaries.zip`, 326 MB, de `get.enterprisedb.com`, sin firma Authenticode. Se descomprimen en el scratchpad sin pgAdmin, con `tar.exe -xf <zip> pgsql/bin pgsql/lib pgsql/share`.
- **Cluster:** `initdb -D <dir> -U pgtest -A trust -E UTF8 --no-locale` y `pg_ctl -D <dir> -o "-p 5433 -c listen_addresses=127.0.0.1" -l <log> -w start`. Esa llamada a `pg_ctl` **no vuelve**, porque postgres hereda el pipe de la herramienta, y la herramienta la pasa a segundo plano. El servidor queda arriba igual; comprobarlo con `pg_ctl status`.
- **El puerto puede ser del cluster de otra sesión** (verificado 2026-09-26). Varias sesiones levantan su Postgres en paralelo: el 5437 y el 5441 ya estaban tomados. `pg_ctl start` falló por el puerto, pero el `psql` siguiente respondió igual, porque le contestaba el cluster de otra sesión, y un `run.sh` ahí le habría borrado las bases. Antes de arrancar, elegir un puerto que no aparezca en `netstat -ano | grep LISTENING`; después, confirmar que el PID que escucha en ese puerto es el de la primera línea de `<datadir>/postmaster.pid`.
- **Mensajes:** `--no-locale` deja `lc_messages=C`, así que los errores del servidor salen en inglés y los `grep` de los `run.sh` funcionan. psql igual traduce sus etiquetas (`SUGERENCIA`, `CONTEXTO`).
- **Codificación (verificado 2026-10-06):** con la salida redirigida (`>/dev/null`, como en los `run.sh`), `psql.exe` lee los `.sql` en la página de códigos de la consola y no en UTF-8. Una `á` llega como dos caracteres y el cuerpo de la función queda un carácter más largo: el guard de 00612 dio md5 `7455d6de…/1967` en vez de `36862c0b…/1966`, 00613 se negó a reemplazarlo y los ensayos de 00613 y 00614 cortaron con "scaffold failed" o "migration failed". Sin la redirección da bien, así que parece aleatorio. Se arregla con `export PGCLIENTENCODING=UTF8` antes del ensayo (`supabase/tests/00614/run.sh` ya lo hace). El de 00613 necesita además `LC_MESSAGES=C`, porque H3 busca la etiqueta `DETAIL:` y psql la traduce a `DETALLE:`. Con las dos variables pasa 28/28.
- **Los `run.sh` de master no corren tal cual.** Fijan `BIN=/usr/lib/postgresql/16/bin`, llaman a `python3` (en Windows el ejecutable es `python`) y comparan la salida de psql, que en Windows termina cada línea en `\r\n`. El ensayo del #1018 corrió con esas tres cosas resueltas: `BIN` apuntando a `pgsql/bin`, `python`, y un `tr -d '\r'` sobre cada salida de psql. Para correr uno de master, usar una copia en el scratchpad con los mismos tres cambios. La excepción es `supabase/tests/00599/run.sh`, que toma `PGBIN`, `PGPORT` y `PYTHON` del entorno y quita el `\r` él mismo: `PGBIN=<scratchpad>/pgsql/bin PGPORT=<puerto> PYTHON=python bash supabase/tests/00599/run.sh ...`.
- **Trampa CRLF (copias sacadas antes de #1021):** con `core.autocrlf=true`, esas copias tienen los `.sh` y `.sql` de `supabase/` en CRLF. El bash de Git for Windows los corre igual y **las pruebas de comportamiento pasan**. Lo que falla es todo chequeo de md5, porque los `\r` que caen dentro del cuerpo de cada función se guardan con él, y el resultado **parece deriva contra prod cuando son solo finales de línea**. Pasa lo mismo si se aplica una migración a prod desde una copia así: la función anda, pero su md5 ya no es el del archivo en git. También falla en falso `pnpm check:poi-taxonomy`: dice que el mapper de 00581 difiere y pide una migración nueva que no hace falta.
  - **Desde #1021** (verificado 2026-09-25), `.gitattributes` fuerza LF en `supabase/tests/**/*.{sh,sql,psv}` y `supabase/migrations/*.sql`, así que un worktree nuevo ya sale bien.
  - **Una copia vieja no se corrige sola.** `git status` sigue limpio, y `git checkout --` o `git restore` no reescriben los archivos que no cambiaron. Si no hay cambios sin commitear en esas carpetas, borrar los archivos rastreados y volver a sacarlos: `git ls-files -z supabase/tests supabase/migrations | xargs -0 rm --` y después `git checkout -- supabase/tests supabase/migrations`.
  - Antes de correr un ensayo, comprobar que `git ls-files --eol supabase/tests/<n>/` diga `w/lf`. Para contar los `\r` a mano, usar `tr -cd '\r' < archivo | wc -c` o `grep -U`: el `grep` de Git Bash quita los `\r` de los archivos de texto y siempre da 0.
- **Al terminar:** `pg_ctl -D <dir> stop` y borrar la carpeta.

**Watchdog de salud (00577).** `check_database_health()` cada hora (muestra + alerta **solo en transición** ok↔warn↔critical, patrón 00503) y `send_db_health_digest()` diario a las 07:30 UTC al `business_notification_email`. Es SQL puro y no una Edge Function por la misma razón que 00503: si la base está por colapsar, la EF puede no conseguir conexión justo cuando hay que avisar. El aviso temprano real es la **proyección**: con 7 días de muestras calcula MB/día y pasa a `warn` cuando faltan ≤14 días para el umbral, *antes* de cruzarlo. `db_size_warn_mb`/`crit_mb` (6000/7500) son el **único número asumido y no medido** — Postgres no conoce el tamaño del disco que le dio Supabase; ajustar si el disco real es otro.

**Qué cuenta como conexión, y cuándo avisa (00690, 2026-11-18).** Hasta la 00690 el vigilante mandaba "Base de datos: atención" y una hora después "normalizada" (24 pares en 30 días), y la base estaba bien. Se disparaba solo la regla de conexiones, y medía mal por tres motivos:
- **Contaba procesos que no ocupan lugar.** Tomaba `count(*)` de `pg_stat_activity`, y ahí aparecen unos 9 procesos internos (checkpointer, walwriter, archiver, el lanzador de pg_cron, el worker de pg_net, el walsender...) que no usan `max_connections`.
- **Medía en el peor segundo.** El chequeo corre a los :55, un minuto `*/5` en el que arrancan 14 a 17 tareas de pg_cron. pg_cron corre en modo libpq (`cron.use_background_workers = off`), así que cada tarea es una conexión de cliente durante menos de un segundo. Medido a las 04:55:00 del 18/11: el total pasó de 22 a 34, y las 12 de más eran `client backend | postgres | pg_cron`.
- **Dividía por 60, pero un cliente tiene 57 lugares:** 3 quedan reservados para superusuarios.

Desde la 00690:
- **`sample_database_health` cuenta solo conexiones de clientes** (`_db_health_counts_connection`), sin las tareas de pg_cron que arrancaron en el último minuto, sobre `max_connections − superuser_reserved_connections − reserved_connections` (57). Una tarea de pg_cron viva hace más de un minuto está trabada y ocupa su lugar, así que cuenta. Una sesión cuyo tipo el dueño no puede ver también cuenta: sin `pg_read_all_stats`, `backend_type` sale NULL para las sesiones ajenas (medido en PG16), y así el vigilante cuenta de más en vez de quedar ciego. La migración aborta si `postgres` no ve el tipo de todas las sesiones.
- **`check_database_health` avisa un cambio solo cuando dos muestras seguidas coinciden.** Pasar a crítico se avisa enseguida. `db_health_status` es lo último que se le avisó al equipo, y cada muestra guarda su propio estado en `db_health_samples.status`. Dos corridas en la misma hora son una sola muestra. Mientras un cambio espera confirmación, `db_health_detail` termina en "· sin confirmar: …".
- Los umbrales no cambiaron: el 75 % de 57 son 43 conexiones reales. En el ensayo en prod dio 7/57 (antes contaba 15/60).

Ensayo: `supabase/tests/00690/run.sh`. Abre sesiones reales con `application_name` `pg_cron` y espera a que tengan 61 s, así que tarda algo más de un minuto. Si `pg_cron` vuelve a correr las tareas como background workers, revisar el filtro: dejarían de ser `client backend` y no ocuparían lugar.

### Tercera tabla de historial sin retención: `admin_actions` (verificado 2026-10-06, mig 00606)

**Síntoma:** el inicio del panel daba 500 de vez en cuando (`PostgREST; error=57014`, tiempo agotado) en `admin_actions?admin_id=eq.<plataforma>&order=created_at.desc&limit=6`. La página se traga el error y muestra la lista vacía, así que solo se ve en `edge_logs` (`response.headers.proxy_status`).

**Causa:** `tg_platform_config_audit` (00603) guarda una fila por cada UPDATE de `platform_config`, y los vigilantes guardan ahí su "última revisión" (`*_at`, `*_detail`) en cada corrida. Eran 168.881 filas, el 99 % latidos a nombre de la cuenta de plataforma (el respaldo cuando no hay JWT), unas 2.000 por día, sin más índice que la PK. Además `aa_select` evaluaba `is_admin()` (plpgsql desde 00592) una vez por fila: 3,3 s en caliente.

**Arreglo (00606):** el trigger no audita un UPDATE automático (sin JWT) sobre una clave de telemetría (`_platform_config_is_telemetry`: termina en `_at` o `_detail`, o es `weather_last_check`). Lo que escribe una persona y todo INSERT o DELETE se siguen auditando. Además se borraron los latidos guardados, hay índices `(admin_id, created_at DESC)` y `(created_at DESC)`, y `aa_select` usa `(SELECT is_admin())`. Ensayo: `supabase/tests/00606/run.sh`.

**Estado:** aplicada en prod el 2026-10-06, en partes: `_part1` (función, trigger y política), `_part3_indexes`, el `DELETE` de la sección C (corrió, pero sin registro en `schema_migrations`; ver § "Aplicar migraciones pesadas por MCP") y `_part4_assert` (las aserciones y la prueba del trigger, que pasaron). Medido después con el mismo admin: el widget del inicio tarda 2,0 ms (antes 3,3 s) y la página de auditoría 2,4 ms. Quedan 2.764 filas, con las 1.332 de personas intactas. El archivo sigue ocupando 83 MB porque el espacio queda para reusar, como estaba previsto.

**Reglas:**
- Un vigilante nuevo que guarde su estado en `platform_config` nombra sus claves de latido con `_at` o `_detail`, así no se auditan. Una configuración que se edita a mano no lleva esos sufijos.
- Toda política RLS que llame a una función va envuelta en `(SELECT …)`, para que se evalúe una vez por consulta y no una vez por fila. Con `is_admin()` en plpgsql la diferencia es grande.
- Para encontrar la próxima tabla de este tipo: `SELECT relname, n_live_tup, pg_size_pretty(pg_total_relation_size(relid)) FROM pg_stat_user_tables ORDER BY n_live_tup DESC LIMIT 10` y preguntar, por cada una, quién la poda.

### Cuarta tabla de historial sin retención: `rate_limits` (verificado 2026-10-07, mig 00636)

**Qué había:** 90.248 filas (19 MB) desde el 2026-06-07. 72.668 eran de una sola llamada del keepwarm de NETOPIA (`create-netopia-pi:44.234.196.74`, cada 2 min). `cleanup_rate_limits()` existía desde la 00105, pero ningún cron la llamaba.

**Tal como estaba, agendarla habría roto topes.** Borraba todo lo de más de 2 h, y `check_rate_limit` usa ventanas fijas de hasta 24 h: el tope diario de SMS al extranjero, el SOS por día, el aviso de dispositivo nuevo, y desde la 00635 los regalos y el correo a contactos de confianza. Borrar la fila de una ventana abierta reinicia su contador. En el ensayo (W2), un tope diario ya alcanzado pasaba de `allowed=false` a `allowed=true` después de una limpieza.

**Desde la 00636:**
- `cleanup_rate_limits(p_batch DEFAULT 20000)` conserva 30 días, borra lo más viejo primero, de a 20.000 por llamada, y devuelve cuántas filas borró.
- La decisión de 30 días es del dueño: las filas son evidencia forense (count − límite = llamadas rechazadas con 429, por función e IP).
- El cron `cleanup-rate-limits` corre a las :13 de cada hora. En régimen quedan ~45k filas (~1.490 por día × 30).
- La migración no borró nada: el atraso de 59k filas lo drena el cron en tres corridas.
- **Si se agrega un `check_rate_limit` con una ventana de más de un par de días**, revisar `c_keep` en la función: tiene que quedar muy por encima de la ventana más larga.

**Una función que corre por cron no se traga sus errores.** Si su bloque principal tiene `EXCEPTION WHEN OTHERS` y devuelve normal, pg_cron registra la corrida como `succeeded` y `check_cron_sql_failures` (00596) no la ve. Por eso `cleanup_rate_limits` no tiene handler (prueba E1 del ensayo). Medido el 2026-10-07: 17 de los 28 crons SQL llaman a funciones con algún `EXCEPTION WHEN OTHERS`, entre ellas los tres `prune_*` de la 00576 y casi todos los vigilantes. No todos lo tienen en el bloque principal (en un despacho por viaje, atrapar el error de una fila es correcto), así que hay que revisarlos uno por uno antes de concluir que el vigilante no los ve.

Ensayo: `supabase/tests/00636/run.sh` (RED: 14 fallos; GREEN 27/27, con 4 pruebas negativas de sus autochequeos).

**Estado: aplicada en prod el 2026-10-07** por MCP (`20261007243934`), sin espera de aprobación pese al `DELETE` en el cuerpo y al `DROP FUNCTION`. El cuerpo en prod es idéntico al del ensayo (md5 `507797d7…/622`). Las tres primeras corridas del job 70 (00:13, 01:13 y 02:13 UTC del 08/10) salieron `succeeded` en 304, 466 y 539 ms y dejaron la tabla en 31.098 filas, la más vieja del 2026-09-08.

### Toda alarma del proyecto vivía dentro de pg_cron, así que ninguna puede avisar de una caída de disco (verificado 2026-09-21, `ops/supabase-watchdog/`)

**El incidente.** El 2026-09-21, de 09:24 a 12:28 UTC (~3 h), la capa de almacenamiento se atascó. PostgREST devolvió 503 en `/rest/v1/rides` (215), `platform_config` (126), `driver_heartbeat` y `find_nearby_vehicles`; la latencia media por hora llegó a **51 s** y hubo respuestas de **125 s**. **No salió una sola alerta**: el dueño lo descubrió usando la app y reinició el proyecto a mano. Ya había pasado igual el **18** y el **20 de septiembre**.

**Por qué nadie avisó — y es estructural, no un olvido.** Las tres alarmas (`check_database_health` 00577, `check_exchange_rate_freshness` 00503, `check_cron_http_failures` 00507) las dispara **pg_cron**. Cuando el disco se atasca, pg_cron **no arranca sus workers** (98 × `cron job startup timeout` ese día) → ninguna corrió. `platform_config.db_health_status` quedó congelado en `'ok'` desde las 08:55 UTC. **Una alarma que vive dentro de lo que vigila no puede avisar que eso se cayó** — la misma clase que la ceguera de `cron.job_run_details`, un nivel más abajo: ahí el chequeo corría y miraba la señal equivocada; acá ni corre.

**Cómo encontrar caídas pasadas sin ninguna herramienta nueva** — cada hueco en un cron de 1 minuto es una ventana de caída, y `cron.job_run_details` guarda 14 días:

```sql
WITH r AS (SELECT start_time, lag(start_time) OVER (ORDER BY start_time) AS prev
           FROM cron.job_run_details WHERE jobid = 17)
SELECT prev AS caida_desde, start_time AS recupero,
       round(extract(epoch FROM start_time - prev)/60) AS minutos
FROM r WHERE start_time - prev > interval '4 minutes' ORDER BY prev DESC LIMIT 25;
```

**Es el disco, no la base — cómo distinguirlo (y no perder horas).** Todo lo interno estaba impecable durante la caída: 775 MB y bajando −198 MB/día, 13–26/60 conexiones, cache hit **99.76 %**, 0 transacciones largas, 0 `idle in transaction`, 0 deadlocks, ningún `too many clients` ni `out of memory`. Las dos pruebas que sí señalan al almacenamiento:
- **Checkpoints:** `wrote 118 buffers, total=11.9 s` (normal) contra **`wrote 9 buffers, total=265.4 s`**. Escribir 9 buffers en 4 minutos no es carga de base de datos.
- **La misma función, 300× más lenta:** `cleanup_orphan_searching_rides` mide **240 ms** en `pg_stat_statements` y tardó **76.036 ms** durante el incidente, sin cambiar consulta ni datos.

Corolario: **`auto_explain` registra `duration: … ms plan:` con el plan VACÍO** cuando el disco está así (8 consultas de 336–510 s ese día). Un plan truncado no es un misterio de la consulta: es la señal de que ni el logger podía escribir.

**El arreglo (PR de esta sesión).** Dos watchdogs **fuera** de Supabase, porque el arreglo no puede vivir donde vive el bug:
- **Principal:** `ops/supabase-watchdog/healthcheck.sh` + timer systemd de **2 min** en el VPS. Sondea `/rest/v1/platform_config` (el camino exacto de las apps, es el que decide) y `/functions/v1/health-check` (**sobrevive a una base muerta** — verificado: el runtime de EF siguió corriendo toda la caída — y dice qué capa rompió). Estado en archivo local, alertas **directo a Resend/D7**, nunca por las EF `send-email`/`send-sms` (escriben en `email_sends`/`sms_log` → necesitan la base caída). `--selftest` obligatorio antes de programarlo.
- **Respaldo:** `.github/workflows/supabase-uptime.yml` cada 10 min desde GitHub, porque **el VPS es punto único de fallo**. Abre/cierra un issue y falla la corrida.
- **`slow` cuenta como caída.** Con respuestas de 125 s, una sonda de arriba/abajo habría dicho "arriba".

**Tres trampas que cazó la suite (`ops/supabase-watchdog/tests/run.sh`, 21 aserciones) y no la revisión:**
1. **Nunca `source` un archivo de config de alertas.** `ALERT_EMAIL_TO=a@x.com, b@x.com` sin comillas es un **prefijo de comando** para bash: la variable **nunca queda seteada** y todo aviso por correo se salta en silencio — justo el fallo que el watchdog venía a eliminar. Parsear con whitelist, no sourcear (y de paso, un typo en la config no ejecuta nada como root).
2. **`--selftest` imprimía "listo" sin enviar nada**, porque llamaba a `send_email` antes de su definición (en bash el orden es de ejecución). Un autotest que no verifica el envío es el bug que viene a cazar: ahora exige que un canal haya aceptado de verdad y sale ≠0 si no.
3. **`tr -d '\000-\037'` borra los saltos de línea** en vez de escaparlos → el correo de alerta llega como un párrafo corrido de 19 líneas pegadas. Convertirlos a `\n` literal.

Y dos del propio banco de pruebas, que son la lección de "verificar la superficie correcta" otra vez: el mock devolvía **200 a cualquier POST**, así que el caso "canal roto" nunca estuvo roto; y un `python3 mock.py` viejo seguía **sosteniendo el puerto**, de modo que los reinicios morían al bindear y las pruebas corrían contra código anterior (`ss -lptn 'sport = :8799'` lo delata; y `pkill -f mock.py` **se mata a sí mismo** porque el patrón coincide con el propio comando — matar por PID). Si un chequeo de seguridad da "permitido", confirmá primero contra qué está hablando.

**Confirmación independiente que ya estaba en el repo (y un tercer caso del mismo bug).** Los workflows programados de master fallan **exactamente** en los días de caída y pasan en los limpios — 6 de 6:

| Día | `sync-osm-delta` | ¿Hubo caída? |
|---|---|---|
| 16, 17, 19 sept | success | no |
| **18, 20, 21 sept** | **failure** (10:27 / 10:30 / 11:49 UTC, dentro de la ventana) | **sí** |

Y la causa en el log es literal: `{"code":"PGRST002","message":"Could not query the database for the schema cache."}`. O sea que **GitHub Actions ya veía las caídas**; nadie leía esos fallos como tal. Es la prueba de que la sonda desde GitHub funciona, y sirve de evidencia cruzada para el ticket con Supabase.

El tercer caso del bug: `sync-osm-delta.yml` y `sync-pois.yml` avisan de su propio fallo llamando a **`notify_ops_workflow_failure` en la base**, y se tragan el error (`|| echo "::warning::…"`). Cuando el workflow falla *porque* la base está caída, el aviso falla también. Si la base anda pero `send-email` rechaza el correo, desde 00651 queda en `cron_http_calls` con la etiqueta `ops-workflow-alert` y lo reporta `check_cron_http_failures`. Queda cubierto de hecho por `supabase-uptime.yml` (la caída ahora se reporta por su cuenta), así que **no** se tocaron esos dos workflows: hacen syncs de datos de producción y el hueco efectivo ya está cerrado. Si algún día se quiere cerrar del todo, el patrón es el de `supabase-uptime.yml`: abrir un issue cuando la RPC no contesta, en vez de degradar a `::warning::`.

**Lo que NO hay que hacer:** subir `dispatch_*`/timeouts, tocar las migraciones de retención (00576/00577 funcionaron: la base bajó de 2.141 MB a 775 MB), ni buscar la consulta culpable. No hay una.

#### Causa confirmada por Supabase (ticket SU-480720, 2026-09-21): saldo de I/O de EBS agotado en un cómputo **Nano**

- **Soporte lo confirmó:** "your project went down due to EBS IO balance exhaustion". El proyecto seguía en **Nano**, herencia del plan Free (en Pro no se puede crear un Nano, pero no se auto-actualiza "por el downtime"). En Pro, Nano y Micro se facturan igual y el crédito de $10/mes cubre Micro entero: **subir a Micro es gratis**, con menos de 2 min de corte según la doc. La doc de Nano dice **"Max DB Size (Recommended) 500 MB" y la nuestra tiene 777 MB**; Micro es 2 núcleos ARM, 1 GB de RAM, hasta 10 GB.
- **Mecánica** (doc "High Disk I/O"): de Nano a Medium el disco tiene un saldo de ráfaga (*Disk IO Budget*); agotado, la instancia cae a su baseline y "may become unresponsive". El gráfico vive en Reports → Database (`Disk IO % consumed`): >1 % ya significa que ese día se superó el baseline; 100 % es lo que nos pasó. **El porcentaje del saldo no se ve desde SQL**: es una métrica de AWS que solo muestra el panel (no está entre las del endpoint de métricas). Los contadores de disco y memoria del servidor sí se ven (ver «Medir el disco y la memoria desde SQL», más abajo).
- **Lo que la base SÍ deja medir** (`pg_stat_io`, PG17, 9 h tras el reinicio): 161 MB leídos, 131 MB escritos por el checkpointer, 44 MB de WAL, ~15 IOPS de promedio. **El consumo de Postgres es minúsculo: lo que drena el saldo no son nuestras consultas.** Los tres inicios (18: 06:36, 20: 09:46, 21: 09:23 UTC = 02:36 / 05:46 / 05:23 en La Habana) son madrugada sin usuarios. El candidato que Postgres no ve es el **swap** — la doc lo lista primero: "Every Supabase project has 1GB of disk allocated for swapping" — en una caja de 0,5 GB con `shared_buffers` = 224 MB y ~30 conexiones de servicios internos. En Micro quedó medido el 2026-09-25 (ver más abajo): hay swap en uso y el disco del sistema lee 34 veces más que el de la base. Lo de Nano ya no se puede medir, porque los contadores se reinician con el servidor.
- **Descartados con timestamps:** el sync de OSM (GitHub retrasa el cron de 06:00 a ~10:00–11:50 y **arrancó después** del inicio de cada caída: falló porque la base ya estaba caída, no la provocó) y el backup físico diario (`checkpoint starting: immediate force wait` = `pg_backup_start`, **todos los días a las 12:03–12:08 UTC**, o sea al FINAL de las ventanas; el 21 corrió a las 12:32 y 12:37, un minuto después del reinicio, porque el de las 12:05 no pudo).
- **Cómo fechar el inicio real:** los huecos de `cron.job_run_details` lo subestiman (el 18 dieron 07:18 cuando las primeras líneas `duration:` de las consultas de monitoreo de Supabase —`pg_ls_archive_statusdir`, `pg_ls_waldir`, `pg_database_size`, la CTE sobre `pg_stat_statements`— ya pasaban de 10 s a las **06:36**). Corren cada minuto y son operaciones de filesystem: si tardan >10 s el disco está atascado, y marcan el minuto exacto.
- **Trampa al leer checkpoints:** `write=` crece con los buffers porque `checkpoint_completion_target` duerme ~100 ms por buffer (61 buffers → 5,7 s y 282 → 28,6 s son NORMALES). La anomalía es un `total` muy por encima de 0,1 s × buffers (16 buffers / 33 s; 9 buffers / 265 s) o un `total − write − sync` de decenas de segundos.
- **Decisión:** Micro ya (gratis) → mirar 3 días el gráfico de Disk IO Budget → si sigue bajando de ~50 %, Small (+$5/mes neto, 2 GB, otro 2× de baseline). Cada escalón Nano → Micro → Small → Medium duplica el baseline de disco (tabla t4g de AWS: 43 / 87 / 174 / 347 Mbps y 250 / 500 / 1.000 / 2.000 IOPS, ráfaga común de 2.085 Mbps; **no verificada desde el sandbox** porque supabase.com y docs.aws están bloqueados por el proxy: se ve en Settings → Compute and Disk).
- **Micro aplicado el 2026-09-22 y verificado.** El usuario lo subió desde Settings → Compute and Disk. Mientras dura el cambio, `get_project` devuelve `RESIZING` y la base contesta `57P03 the database system is shutting down`. El corte que vieron las apps fue de **2 min 14 s** (23:46:59 → 23:49:13 UTC): 119 respuestas 520/521/522/525 de Cloudflare en `/rest/v1`, y un hueco de 3 min en el cron `jobid 17`. **Ningún conductor quedó fuera de línea**: los dos que estaban conectados volvieron a latir 7-10 s después del arranque.
- **Cómo saber desde SQL en qué cómputo estás.** El sandbox no llega a `supabase.co` (el proxy responde 403), así que todo pasa por MCP. Supabase deriva la configuración de la RAM, y `effective_cache_size` = 0,75 × RAM es la huella más limpia. `pg_postmaster_start_time()` marca el reinicio. Si cambia el arranque y `effective_cache_size` no, fue un reinicio sin upgrade: tratarlo como posible caída.

  | Setting | Nano (0,5 GB) | Micro (1 GB) |
  |---|---|---|
  | `effective_cache_size` | 384 MB | **768 MB** |
  | `shared_buffers` | 224 MB | 256 MB |
  | `work_mem` | 2184 kB | 3500 kB |
  | `maintenance_work_mem` | 32 MB | 64 MB |
  | `max_connections` | 60 | 60 |

- **Revisado el 2026-09-25, al cierre del plazo: por disco no hace falta Small.** Desde el paso a Micro el disco se usó en promedio a ~6 % del baseline, y no hubo un solo atasco. Lo que queda por vigilar es la memoria. Los números y cómo sacarlos, abajo.
- **Respuesta de soporte del 2026-10-01 (Lindsay Moss): mecanismo confirmado, más tres datos que la base no puede dar.**
  - Confirmó con métricas de AWS que durante las tres caídas `nvme0n1` era el root y `nvme1n1` el data, y que **el root tuvo muchísimo más I/O que `/data`** ("compared to your data volume 🦗🦗"). O sea que lo que drenaba el saldo era el swap y el page cache, no Postgres: confirma lo que ya se había medido en Micro.
  - **El saldo se agota de forma cíclica y se recarga cada 24 h.** No existe una "hora de inicio" de la caída de cada día: el consumo estaba sostenidamente por encima del baseline y el saldo simplemente llegaba a 0. Por eso las tres caídas caen en la misma ventana de la mañana sin que haya nada agendado ahí — no hay que seguir buscando el disparador.
  - **Baselines exactos de Micro: 500 IOPS y 11 MB/s**, contra la suma de lectura + escritura de los DOS discos. Es el número que faltaba para que los contadores `node_disk_*` sean un chequeo y no una curiosidad. La tabla por tier está en una nota interna que mandaron (`app.notion.com/p/supabase/Understanding-IO-Utilization-3eb5004b775f80ae9a52ea7637e04a9c`).
  - **El saldo de EBS no está expuesto en ninguna API** — ni el endpoint de métricas ni la Management API; dijeron que lo están discutiendo internamente, y quedó pedido formalmente en el ticket el 2026-10-03. Mientras tanto el proxy es IOPS y MB/s contra el baseline. Para los gráficos que mandaron: la integración de Grafana (`grafana.com/integrations/supabase/monitor`) o los partners de la Metrics API.
  - **Qué vigilar en memoria según ellos: `node_memory_Committed_AS_bytes`.** Hay picos de memoria prometida (algún proceso potencialmente caro) sin nada preocupante, pero es el gráfico que delata un crecimiento con el tiempo. Medido el 2026-10-03: **1,54 GB = 162 % de la RAM**.
  - Errata del correo, para no confundirse al releerlo: dice "much better than they were on the Micro" donde quiere decir **Nano**.

#### Medir el disco y la memoria desde SQL (verificado 2026-09-25)

El sandbox no llega al panel, pero la base sí llega al endpoint de métricas del propio proyecto (`/customer/v1/privileged/metrics`, texto Prometheus con los contadores de node_exporter). Se pide con `pg_net` y la clave se arma dentro de la consulta, así que nunca queda escrita:

```sql
-- 1) Pedir las métricas. encode(..., 'base64') mete un salto de línea cada 76
--    caracteres y un header HTTP no puede llevarlos: el replace() los saca.
SELECT net.http_get(
  url := 'https://lqaufszburqvlslpcuac.supabase.co/customer/v1/privileged/metrics',
  headers := jsonb_build_object('Authorization', 'Basic ' || replace(
    encode(convert_to('service_role:' || public.get_service_role_key(), 'UTF8'), 'base64'), E'\n', '')),
  timeout_milliseconds := 20000) AS request_id;

-- 2) Unos segundos después: ~400 KB de texto en net._http_response (se guarda 6 h).
SELECT line FROM net._http_response r, regexp_split_to_table(r.content, E'\n') AS line
WHERE r.id = <request_id>
  AND line ~ '^node_(disk_(read|written)_bytes_total|disk_(reads|writes)_completed_total|memory_(MemAvailable|Swap(Total|Free))_bytes|vmstat_(pswpin|pswpout|pgmajfault))';
```

- **Qué hay:** `node_disk_*` por disco, `node_memory_*`, `node_vmstat_pswpin` / `pswpout` (páginas de swap) y `pgmajfault` (veces que hubo que ir al disco por una página que no estaba en memoria). **Qué no hay:** el saldo de I/O de EBS, que es de AWS y solo sale en el panel.
- **Promedio:** los contadores arrancan con el servidor, así que se divide por el tiempo desde `pg_postmaster_start_time()` (la máquina arranca un par de minutos antes: el error es despreciable). **Uso actual:** dos pedidos separados por un minuto, y se resta.

Línea base, medida 66,5 h después del reinicio de Micro:

| Disco | Qué tiene | Leído | Escrito | Operaciones |
|---|---|---|---|---|
| `nvme0n1` → `/` (10,4 GB) | sistema, programas, swap | **110 GB** | 12 GB | 4,8 M |
| `nvme1n1` → `/data` (8,4 GB) | Postgres | 3,2 GB | 38 GB | 0,6 M |

- **Total: 0,68 MB/s y 23 operaciones/s de promedio**, ~6 % y ~5 % del baseline de Micro según la tabla de AWS de arriba (87 Mbps / 500 IOPS). En un minuto tranquilo de la tarde: 0,35 MB/s y 12 operaciones/s.
- **El disco del sistema lee 34 veces más que el de Postgres, y todo apunta a falta de memoria.** El servidor tenía 948 MB en total y 455 MB disponibles, con 415 MB en swap, y había mandado 7,2 GB a swap desde el reinicio. De los 110 GB leídos, 6,8 GB son swap que vuelve. El resto, casi seguro, son archivos que el sistema saca de la memoria y vuelve a leer: hubo 1,21 M `pgmajfault`, cada uno una ida al disco por algo que no estaba en memoria. El swap vive en el disco del sistema: la doc de Supabase dice que es 1 GB de disco, y lo que volvió de swap ya es más que todo lo leído de `/data`. Es, con toda probabilidad, lo que en Nano, con la mitad de memoria, se comía el saldo.
- **Casi todo lo escrito en `/data` es relleno de WAL.** Con `archive_timeout = 120 s`, Postgres cierra un segmento de 16 MB cada 2 minutos aunque casi no haya tráfico: se archivaron **2.001 segmentos (~33 GB) para 169 MB de WAL real** (`pg_stat_archiver` contra `pg_stat_wal`). Lo fija Supabase para el backup continuo: no está en el repo y no hay que perseguirlo.
- **Sin atascos desde Micro:** el cron `jobid 17` corrió 3.986 veces con un hueco máximo de 61 s y cero `startup timeout`; el peor checkpoint de 24 h fue de 508 buffers en 50,8 s, o sea los 0,1 s por buffer normales; `cleanup_orphan_searching_rides` tarda como mucho 0,5 s (76 s durante la caída).
- **Qué vigilar:** la memoria, no el disco. Si `SwapFree` se acerca a 0 o las lecturas de `nvme0n1` crecen mucho respecto de esta base, se está repitiendo lo de Nano, y el arreglo es Small (2 GB, el doble de memoria).

**Re-medido a los 10 días (241,5 h de uptime, 2026-10-03): la tasa no se degrada y Micro sigue sobrado.**

| Disco | Leído | Escrito |
|---|---|---|
| `nvme0n1` → `/` (sistema + swap) | **407 GiB** | 50 GiB |
| `nvme1n1` → `/data` (Postgres) | 8,6 GiB | 129 GiB |

- **Combinado: 0,74 MB/s y 27 IOPS**, o sea **6,7 %** de los 11 MB/s y **5,5 %** de los 500 IOPS de Micro.
- **Lo que importa es la tendencia, no el total:** las lecturas del root promediaron 0,49 MB/s en las primeras 66 h y 0,51 MB/s desde entonces. La firma de falta de memoria sigue igual (el root lee **47×** lo que lee `/data`) pero **estable**: `pgmajfault` pasó de 1,21 M a 6,24 M creciendo lineal, no acelerando. Memoria: 427 MB disponibles de 948, y 472 MB de swap en uso de 1 GB (33 GiB mandados a swap, 34 GiB traídos). Por eso se descartó Small otra vez.
- **`pg_stat_checkpointer` es el chequeo más barato de "¿está atascado el disco?"** — un solo SELECT, sin depender del servicio de logs (que falla seguido). Desde el arranque: 2.892 checkpoints, 323.162 buffers, **95,6 ms de `write_time` por buffer** = exactamente la siesta de ~100 ms que hace Postgres por buffer, o sea sano. Durante la caída del 09-21 hubo checkpoints de **~27.000 ms por buffer**. `stats_reset` dice desde cuándo mide: se resetea con el servidor, así que el promedio cubre justo el período post-upgrade.

```sql
SELECT num_timed, buffers_written,
       round((write_time / NULLIF(buffers_written,0))::numeric, 1) AS ms_por_buffer,
       stats_reset
FROM pg_stat_checkpointer;
```

> Trampa: `round(double precision, integer)` no existe en Postgres — hay que castear a `::numeric` o da `42883`.

### `spatial_ref_sys`: el advisor es ruido, los GRANT de `anon` no (verificado 2026-10-03)

El correo semanal **"Action required: security vulnerabilities detected in your projects"** trae un **Critical `rls_disabled_in_public`** y no nombra la tabla. Medido: la **única** tabla de `public` sin RLS es `spatial_ref_sys` (PostGIS, 8.500 filas de definiciones EPSG, 7 MB). Esa parte es el falso positivo conocido — no se le puede habilitar RLS porque su dueño es `supabase_admin`.

**Lo que sí es real y no estaba medido:** `anon` y `authenticated` tienen `arwdDxtm` sobre ella (todo, escritura incluida), otorgado por `supabase_admin`:

```
{supabase_admin=arwdDxtm/supabase_admin, postgres=arwdDxtm/supabase_admin,
 anon=arwdDxtm/supabase_admin, authenticated=arwdDxtm/supabase_admin,
 service_role=arwdDxtm/supabase_admin, =r/supabase_admin}
```

Está en `public`, así que la Data API la expone: cualquiera con la clave publicable puede UPDATE o DELETE. No hay datos nuestros ahí, pero **borrar la fila del SRID 4326 rompe todo `::geography`** — el search de calles, el reverse geocode y el matching de conductores dependen de ella. Probabilidad baja, impacto total.

**No lo podemos revocar nosotros.** El grant lo dio `supabase_admin`: `postgres` no es miembro suyo (`pg_has_role(current_user,'supabase_admin','MEMBER')` = false) y tiene los privilegios **sin** GRANT OPTION (no hay `*` en el ACL), y solo el dueño o el otorgante pueden revocar. Pedido a soporte en el ticket SU-480720 el 2026-10-03: revocar INSERT/UPDATE/DELETE a `anon` y `authenticated` conservando SELECT, y dejar de reportar un Critical que el cliente no puede accionar.

**Mientras tanto, la vigila 00728 (TG-27).** `check_spatial_ref_sys()` corre cada 5 minutos (job `check-spatial-ref-sys`, minutos 3, 8, 13…) y manda un correo a `business_notification_email` (etiqueta `srid-health-alert`) solo cuando cambia algo:
- **Falla** si falta la fila 4326, si cambian su `auth_name`/`auth_srid` o el md5 de `srtext` o `proj4text` (los de prod del 2026-12-06), si la tabla baja de 8.000 filas (tenía 8.500), si `anon` o `authenticated` pierden el SELECT o si la copia de respaldo no coincide. Medido con PostGIS: sin la fila 4326, `ST_Distance` y `ST_DWithin` sobre `geography` fallan con `Cannot find SRID (4326) in spatial_ref_sys` (búsqueda cercana, dirección del pin, despacho); el cast a `geography` sigue andando. PostGIS lee la fila con el rol de quien llama, así que sin SELECT falla igual (`permission denied for table spatial_ref_sys`). TriciGo no usa otro SRID.
- **Cuándo avisa:** al pasar de bien a falla y de vuelta, cuando cambia lo que falla mientras sigue fallando (otro correo «sigue alterada») y cuando cambian los permisos. Como mucho un correo cada 15 minutos: un cambio dentro de esa ventana espera y sale después con el estado de ese momento, para que `anon` no pueda llenar el buzón dando vuelta la fila.
- **Permisos:** `anon=rawdD authenticated=rawdD` hoy (`a` y `w` cuentan también un permiso sobre una sola columna). El correo «Supabase quitó la escritura… TG-27 se puede cerrar» sale solo con la tabla sana y los permisos exactos `anon=r authenticated=r`; cualquier otro cambio es «Cambiaron los permisos».
- **Restaurar:** la migración guardó la fila 4326 en `public.spatial_ref_sys_baseline` (tabla-candado), y el correo de falla trae el `INSERT … ON CONFLICT (srid) DO UPDATE` que la vuelve a poner. `postgres` tiene INSERT y UPDATE sobre `spatial_ref_sys`, así que se corre en el SQL Editor. Si la que no coincide es la copia, el correo dice que no se restaure desde ella.
- **Estado:** `SELECT public.spatial_ref_sys_health_now();` (solo lectura). En `platform_config`, `srid_health_status`, `srid_problems_status` y `srid_grants_status` guardan lo último que se le avisó al equipo (se escriben solo cuando sale el correo, así un cambio sin destinatarios o dentro de la ventana se reintenta). `srid_health_detail`, `srid_health_at` y `srid_health_alerted_at` son telemetría.
- **Límite conocido**, el de los demás vigilantes salvo 00712: un correo que `send-email` rechaza no se reintenta. Lo reporta `check_cron_http_failures` (etiqueta `srid-health-alert`), que también manda por `send-email`.
- **Una defensa que no depende de Supabase (propuesta, sin aplicar):** `postgres` tiene el permiso `TRIGGER` sobre la tabla (la `t` de `arwdDxtm`), y crear un trigger solo pide ese permiso, no ser el dueño. Un trigger `BEFORE INSERT OR UPDATE OR DELETE` (más uno `BEFORE TRUNCATE`) que rechace a `current_user` `anon` o `authenticated` cierra la escritura desde la API. Probado en prod en un bloque revertido el 2026-12-06: `postgres` lo crea, bloquea el UPDATE y el INSERT de `anon` y `authenticated`, deja escribir a `postgres` y las distancias siguen andando. Borrarlo o desactivarlo pide ser el dueño, así que tampoco lo puede quitar un cliente.

Ensayo: `supabase/tests/00728/run.sh`.

**La regla operativa**, que convierte ese correo semanal en algo útil en vez de ruido:

```sql
SELECT c.relname, pg_get_userbyid(c.relowner) AS dueno, c.relacl::text
FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
WHERE n.nspname = 'public' AND c.relkind IN ('r','p') AND NOT c.relrowsecurity;
```

Si devuelve **solo** `spatial_ref_sys`, el Critical es el falso positivo de siempre y se archiva. Si devuelve **cualquier otra cosa**, el Critical es nuestro: a esa tabla le falta `ENABLE ROW LEVEL SECURITY` y hay que arreglarlo con una migración.
