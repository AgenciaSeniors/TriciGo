# CLAUDE.md — TriciGo

> **Si estás trabajando en la rama `lucia`:** leé también [`LUCIA_REDESIGN.md`](./LUCIA_REDESIGN.md) — detalla el rediseño del panel admin (identidad cubana, primitivos de datos, 22 páginas migradas) y qué queda pendiente. Si venís de `master`, el archivo te explica qué cambió y por qué antes de mergear.

## Proyecto

TriciGo es una plataforma de movilidad urbana para **Cuba**. Cobertura nacional en las 16 provincias y 168 municipios (desde Pinar del Río hasta Guantánamo, más Isla de la Juventud). Producto enfocado en viajes, conductores, pasajeros, billeteras y operación del servicio. Moneda: **CUP** (Peso cubano). Idioma principal: español neutro.

## Stack

- **Framework:** Next.js (App Router) en `apps/web` y `apps/admin`; Expo / React Native en `apps/client` y `apps/driver`
- **Lenguaje:** TypeScript (strict mode)
- **Base de datos:** Supabase (PostgreSQL + Auth + Storage + Realtime)
- **Estilos:** Tailwind CSS
- **UI:** React 18+ con Server Components donde sea posible
- **Deploy:** web y admin en el VPS (PM2, por el runner self-hosted, ver `docs/claude/deploy-ci-y-ramas.md`); apps por EAS (tiendas y OTA)
- **Monorepo:** Turborepo (si aplica)
- **CI:** GitHub Actions

## Uso obligatorio de skills y plugins

DEBES usar TODOS los skills y plugins instalados de forma proactiva. NUNCA esperes a que te lo pida con `/`. Si hay incluso un 1% de probabilidad de que un skill aplique, DEBES invocarlo.

### Cuándo usar cada skill

| Situación | Skill obligatorio |
|-----------|------------------|
| Feature nueva o cambio significativo | brainstorming → writing-plans → subagent-driven-development |
| Bug o error inesperado | systematic-debugging (causa raíz ANTES de proponer fix) |
| Escribir o modificar tests | test-driven-development (red-green-refactor estricto) |
| Tocar UI, componentes React, Tailwind | frontend-design (tipografía intencional, jerarquía visual, nada genérico) |
| Implementar un plan existente | executing-plans |
| Tareas independientes que pueden ir en paralelo | dispatching-parallel-agents |
| Terminar implementación | requesting-code-review |
| Recibir feedback de code review | receiving-code-review |
| Completar un branch | finishing-a-development-branch |
| Crear un worktree para feature aislada | using-git-worktrees |
| Afirmar que algo "funciona" o "está listo" | verification-before-completion (EVIDENCIA antes de afirmaciones) |

### Plugins externos

- **Context7** — Consulta docs actualizadas de Next.js, Supabase, React, Tailwind ANTES de generar código. No uses conocimiento desactualizado.
- **Supabase MCP** — Interactúa directamente con la DB para operaciones de datos, auth, storage. No generes SQL a ciegas.
- **TypeScript LSP** — Ejecuta verificación de tipos después de cambios significativos.
- **Playwright** — Valida funcionalidad frontend con screenshots cuando sea relevante.

Si un plugin no está instalado, ignora su sección y continúa con los que sí estén disponibles.

## Convenciones de código

### TypeScript
- Strict mode siempre activado
- Interfaces sobre types para objetos. Types para uniones y utilidades
- No usar `any`. Usar `unknown` si el tipo es realmente desconocido
- Nombrar interfaces con prefijo descriptivo: `RouteStop`, `TransportLine`, no `IRouteStop`

### Next.js
- App Router (`/app`) exclusivamente. No Pages Router
- Server Components por defecto. `'use client'` solo cuando sea necesario (interactividad, hooks)
- Route Handlers en `/app/api/`
- Metadata y SEO en cada página

### Supabase
- Row Level Security (RLS) en TODAS las tablas sin excepción
- GRANT explícito en toda tabla o vista nueva de `public`, en la misma migración y siempre con `service_role` incluido: desde el 30-oct-2026 Supabase ya no los da solo. Lo chequea CI (`pnpm check:migration-grants`). Detalle en § "Tablas nuevas en public: GRANT explícito"
- Usar el cliente tipado generado con `supabase gen types`
- Migraciones versionadas, nunca cambios manuales en producción
- Funciones Edge para lógica server-side compleja

### Tailwind
- Diseño mobile-first
- Usar variables CSS para colores del tema, no valores hardcodeados
- Componentes extraídos con `@apply` solo si se repiten 3+ veces
- Clases ordenadas: layout → spacing → sizing → typography → colors → effects

### Estructura de archivos
```
src/
├── app/              # Rutas y páginas (App Router)
├── components/       # Componentes React reutilizables
│   ├── ui/           # Componentes base (Button, Input, Card)
│   └── features/     # Componentes de dominio (RouteMap, StopCard)
├── lib/              # Utilidades, configuración, helpers
│   ├── supabase/     # Cliente y tipos de Supabase
│   └── utils/        # Funciones helper generales
├── hooks/            # Custom hooks
├── types/            # Tipos TypeScript compartidos
└── styles/           # Estilos globales
```

## Reglas de calidad

- Solo haz cambios que te pida. No refactorices ni agregues features extras
- Después de cada paso, reporta: ✅ [qué completaste] → [siguiente paso]
- Commits pequeños y frecuentes. Mensajes en inglés, descriptivos, formato convencional:
  - `feat: add route search autocomplete`
  - `fix: resolve localStorage validation on SSR`
  - `chore: update Supabase types`
- NUNCA digas "listo" sin haber verificado con evidencia (tests pasando, build exitoso, screenshot)

## Método de trabajo y revisión de PRs

Diseño completo y entregas pendientes: `docs/superpowers/specs/2026-11-20-pr-validators-and-promotion-design.md`.

1. **Rama y worktree propios** desde `origin/master`, nunca sobre el checkout principal.
2. **Plan antes de código** en `docs/superpowers/plans/` cuando la tarea no es trivial.
3. **Pruebas con cada cambio:** una prueba que falla sin el cambio y pasa con él. Una migración trae su ensayo en `supabase/tests/<número>/`. Sin pruebas solo con una línea `No tests because: <motivo>` en el PR, y el motivo lo juzgan los revisores.
4. **Zonas sensibles:** `pnpm review:areas` dice qué zonas toca la rama; leer `docs/review/general.md` y la lista de cada zona antes de abrir el PR, y comprobar cada punto con su prueba. Primero corren los agentes revisores de esas zonas (`.claude/agents/reviewer-<zona>.md`, solo leen) y después la **revisión cruzada**: el modelo contrario revisa los commits con la skill `cross-review-tricigo` (`.claude/skills/` y `.agents/skills/`), que imprime la línea `Cross-review:` para el PR. Un plan que toca dinero, despacho o acceso pasa antes por `cross-plan-tricigo`. Las dos usan el runner de la skill personal `cross-review`, que tiene que estar instalada, y guardan cada revisión en `.git/cross-review/<work-id>/` del checkout principal. Codex como autor no puede pedirle la revisión a Claude en Windows nativo con el sandbox por defecto: hay que usar WSL2 o un worktree descartable (detalle en la skill). **Después de la revisión no se hace rebase de la rama:** reescribe los commits, el revisado deja de estar en el PR y el gate rechaza la línea. Si la rama tiene que ponerse al día (un conflicto), se mergea `master` en ella: un archivo que solo cambió `master` no cuenta, pero uno de un área que cambiaron `master` y la rama sí cuenta, aunque el merge no tenga conflictos (el gate compara por archivo), y la línea queda vieja. `line --strict` lo dice antes que el gate. Plan: `docs/superpowers/plans/2026-11-21-pr-validators-3-cross-review.md`.
5. **PR con la plantilla completa** (`.github/pull_request_template.md`): cómo se validó con la salida, pruebas, zonas, impacto nativo/OTA y estado de las migraciones.
6. **Bot de Codex en GitHub:** revisa cada PR. Un hilo suyo **no se resuelve sin arreglo** o sin el OK explícito de Eduardo para ese hilo.
7. **Merge con OK por PR** (ver "Merges a `master` requieren autorización explícita por PR").
8. **Pocos PRs** (acuerdo de Eduardo y Luis, 2026-12): siempre que se pueda, el trabajo va en la menor cantidad de PRs posible. Un arreglo chico o un pendiente de la misma tarea se suma a la rama abierta en vez de abrir otro PR, mientras eso no rompa ninguna regla de esta lista: cada cambio sigue con su prueba, sus zonas, su revisión cruzada y su orden de despliegue. Va en otro PR lo que obligaría a saltarse una regla, lo que se aprueba, despliega o revierte por separado, y un cambio en un archivo de un área de revisión cuando la rama ya tiene su línea `Cross-review:`, porque la deja vieja.

**El PR gate** (`.github/workflows/pr-gate.yml`) revisa la descripción y el diff de cada PR, y vuelve a correr cuando se edita la descripción. Falla si una sección de la plantilla quedó vacía, si el PR toca código sin ninguna prueba y sin `No tests because: <motivo>`, si edita o borra una migración que ya está en `master` sin `Migration edit: <archivo> <motivo>`, o si una migración nueva usa un número de `master` o el de un PR abierto más viejo. También falla si el PR agrega, cambia, borra o renombra un archivo de `.github/workflows/` o `.github/actions/` sin una línea `Workflow edit: <archivo> <motivo>`: un PR corre su propia copia de cada workflow de `pull_request`, así que podría dejar en verde un chequeo requerido sin comprobar nada, y la línea pone ese cambio a la vista de quien revisa. La línea no tapa todo: los otros chequeos requeridos corren código del PR (sus scripts de `package.json`, sus hooks de instalación, sus `run.sh`) en un runner donde ese código puede hacer cualquier cosa, y toman sus scripts de `master` recién antes de usarlos. Eso ataja errores, no un PR que quiere hacer trampa; contra eso solo resisten este gate, que corre desde `master` sin ejecutar nada del PR, y la revisión. Si el PR toca un área de revisión, pide la línea `Cross-review: <veredicto> <id> <sha>`, y desde el 2026-11-22 es obligatoria (`crossReview.required: true` en `docs/review/areas.json`): sin la línea, o con una que quedó vieja porque un archivo del área cambió después de la revisión, el gate queda en rojo y el PR no se puede mergear. Si Codex no puede revisar (caído, sin sesión), no hay atajo: se arregla la causa, o Eduardo usa la vía de emergencia de la protección de `master`. Corre con `pull_request_target`: GitHub usa el workflow tal como está en `master`, y las reglas y el mapa también salen de `master`, así que un PR no puede aflojar el chequeo que lo juzga (con `pull_request`, un PR podía cambiar el workflow por `exit 0`). Por eso un PR que cambia el gate se juzga con el anterior. **En ese workflow nunca se instala, compila ni corre código del PR**: el PR se lee solo con git, y eso es lo que hace seguro a `pull_request_target`. Detalle: `docs/review/README.md` § "The PR gate".

**`apply_migration` usa como nombre el nombre del archivo sin `.sql`** (por ejemplo `00691_driver_approval_bonus`). Así el registro de producción coincide con los archivos y se puede saber qué falta aplicar. Al 2026-11-20, 11 archivos desde la `00600` no tienen entrada con su número en el registro (`00617`, `00618`, `00620`, `00623`, `00626`, `00637`, `00648`, `00653`, `00654`, `00664`, `00666`): se aplicaron por otra vía o no se aplicaron, y se concilian antes de la promoción manual.

## Contexto cubano

TriciGo opera en Cuba. Tener en cuenta:
- **Geografía:** 16 provincias y 168 municipios. Las provincias están definidas en `packages/utils/src/cuba-geo.ts` (`CUBA_PROVINCES`, `CUBA_MUNICIPALITIES`).
- **Idioma:** Español neutro. La UI también soporta inglés/francés/portugués/guaraní para turistas (archivos en `packages/i18n/src/locales/`), pero el tono principal es español cubano neutro — profesional, claro, sin modismos fuertes.
- **Moneda:** CUP (Peso cubano). Usar `formatCUP` de `@tricigo/utils`.
- **Zona horaria:** `America/Havana` (CUT, UTC−5 / UTC−4 en horario de verano). Persistir UTC internamente, formatear con `Intl.DateTimeFormat('es', { timeZone: 'America/Havana' })` al mostrar.
- **El reloj del teléfono puede estar una hora adelantado.** Android tiene la regla vieja de Cuba desde el 2026-11-01 y mucha gente adelantó la hora a mano: el reloj se ve bien, pero su UTC va una hora adelante. Lo que decide algo comparando con una hora del servidor lo decide el servidor cuando se puede (`getScheduledRides` filtra con `.gt('scheduled_at', 'now')`, que la base lee con su reloj), y si no usa `serverNowMs()` (`@tricigo/api`), nunca `Date.now()`: así se comparan las ofertas del conductor. **Las horas que ve el pasajero siguen el reloj del teléfono:** `formatArrivalTime`, `formatTimestamp(…, 'relative')`, `getRelativeTime`, `getRelativeDay` y los segundos de la ronda de ofertas leen `Date.now()`, en la app y en la web. Corregirlas con `serverNowMs()` se probó en #1319 y se dejó fuera el 2026-12-10: la cabecera `Date` tiene la edad de la respuesta, y después de una respuesta lenta, de dormir el teléfono o de cambiarle la hora quedaban mal hasta la próxima respuesta rápida (QA R9-04). Dos horas del propio teléfono (una caché, una cola) se comparan con `Date.now()`, y el vencimiento de la sesión también (`clockSafeAuth.ts`). **Salvo cuando el error manda un auto a otro lugar:** la hora puede cambiar entre las dos. La edad de la posición del pasajero se cuenta con `performance.now()` desde 5 s antes de que la app la pidiera (lo más vieja que puede llegar una respuesta), y la que el teléfono tenía guardada, que solo trae una fecha, no prueba dónde está (`latestPosition.ts`, TG-355). Un iPhone puede contestar con esa misma: ahí cuenta solo otra más nueva que la guardada, que se lee antes de cada pregunta; si no la dice, no cuenta ninguna y se abre el mapa. En Android ese reloj se detiene mientras el teléfono duerme: lo que se sabía antes de salir de la app se olvida. **Una hora que escribió otro teléfono no se compara con ninguno de los dos relojes: la edad la dice el servidor.** El `recorded_at` de un punto del viaje es del teléfono del conductor (21 de los 56 conductores con puntos en los 30 días hasta el 2026-12-10 mandaron alguno del futuro). `get_driver_position_v2` (00741) devuelve la posición con `age_s`, los segundos desde que el servidor supo del conductor, y la app solo le suma el tiempo desde que preguntó. Si `age_s` viene vacío se muestra "Posición desactualizada". Mientras la función no exista (`PGRST202`), la app compara fechas como antes. **`last_heartbeat_at` tampoco era siempre del servidor:** la app del conductor lo escribe directo cada 2 minutos, y de 170.139 latidos así en 30 días, 635 (76 conductores) quedaron guardados más de un minuto adelantados, casi todos una hora, y 10.109 (338 conductores) más de un minuto atrasados. Con la 00741, cuando una app cambia esa columna el servidor guarda `now()`. La 00741 está aplicada en prod desde el 2026-12-10 (`20261210191232`). Ensayo: `supabase/tests/00741/run.sh`.
- **Direcciones:** Formato cubano (calle entre cross-streets, número, municipio). Ver utilidades en `packages/utils/src/geo.ts`.

## Idioma de comunicación

- Comunícate conmigo en **español**
- Código, commits, comentarios en código y nombres de variables en **inglés**
- Documentación técnica en **inglés**

## Cómo está repartido este archivo

Este archivo se carga entero en cada sesión, así que aquí van solo las reglas de siempre y el índice. Los incidentes, los contratos y los números de cada tema están en `docs/claude/`.

- **Antes de tocar un área, busca su tema en el índice y lee las secciones que apliquen.** Para abrir una sección: `grep -n "<título>" CLAUDE.md` dice el archivo, y `grep -n "<título>" docs/claude/<archivo>` la línea. Los archivos son largos: lee la sección, no el archivo entero. Donde un documento o un comentario cite una sección de `CLAUDE.md` por su título, se busca así.
- **Una lección nueva va en el archivo de su tema,** y su título en el índice de abajo. `packages/utils/src/__tests__/claudeMd.test.ts` falla si falta uno de los dos o si este archivo pasa de 64 KB.
- **Actualiza la sección que ya habla de eso en vez de agregar otra,** y borra lo que dejó de ser cierto.

## Reglas que valen siempre

**Dinero y viajes**
- El dinero se mueve solo por funciones del servidor que escriben `ledger_entries`; nunca con un `UPDATE` de `wallet_accounts.balance`. Un pago, un webhook o un bono que llega dos veces cuenta una.
- Un viaje cambia de estado, tarifa y horas solo por sus RPC. El precio, las promociones y los descuentos los decide el servidor.
- Un pedido de una app puede llegar repetido: toda escritura nueva reconoce su repetición y contesta lo mismo.

**Base de datos**
- Producción es una sola y no hay otra base: nada de DDL ni de datos sin el OK de Eduardo para esa acción.
- El número de una migración se elige mirando `master`, los PR abiertos y producción, y se vuelve a mirar antes de aplicar. Una migración aplicada no se edita.
- `CREATE OR REPLACE FUNCTION` parte del cuerpo vivo (`pg_get_functiondef`), nunca del archivo de git, y conserva sus líneas `-- 00NNN`.
- Una tabla nueva lleva RLS y GRANT explícitos en la misma migración, con `service_role` incluido.
- Una función `SECURITY DEFINER` comprueba quién llama, fija su `search_path` y no la ejecuta `anon` salvo que haga falta. Una política que llama a una función la envuelve: `(SELECT is_admin())`.
- Todo `UPDATE` y `DELETE` lleva `WHERE`. Que `CREATE FUNCTION` pase no prueba que la función ande: ejecútala en un bloque que se deshaga.
- Un cron que llama a una Edge Function usa `public.cron_http_post`, y una función de cron no atrapa sus propios errores.

**Edge Functions y acceso**
- `verify_jwt` solo prueba que hay una sesión: la función decide quién puede llamarla. Se publica desde una exportación con saltos LF, después de comparar con lo que está desplegado.
- El texto que escribe una persona nunca va tal cual en un SMS, un correo o un HTML. A un correo se le escribe solo si su dueño lo probó.
- Ninguna clave en el código ni en un log. No se leen todas las filas de `platform_config`: solo las claves que hacen falta. Nunca se rotan ni revocan las claves de firma de los JWT.

**Pantallas**
- Los textos van en «tú», sin regionalismos, en `es`, `en` y `pt`. La moneda se llama «TriciCoin».
- Un error nunca se muestra con las palabras del servidor, y sin internet no es «Sesión expirada».
- El naranja `#FF4D00` lleva texto oscuro encima. El tamaño de un `Pressable` va en un estilo-objeto, no en una función. Lo que se mueve usa `Motion`.
- Las pestañas de las apps no se desmontan: un dato que cambia por fuera se relee con `useRefreshOnFocus`.
- Lo que se compara con una hora del servidor usa `serverNowMs()`; lo que se muestra va en hora de Cuba.
- Cada cambio de pantalla trae su prueba en `src/screens/__tests__/`.

## Índice

Cada línea es el título de una sección y el archivo donde está.

### Local, celular y emulador: [`docs/claude/local-y-emulador.md`](docs/claude/local-y-emulador.md)

- Conceptos base — `localhost` vs IP LAN → `local-y-emulador.md`
- Levantar Metro de forma limpia (Windows / PowerShell) → `local-y-emulador.md`
- Después de renombrar o mover la carpeta del repo: reinstalar las dependencias (verificado 2026-12-12) → `local-y-emulador.md`
- Worktrees frescos: copiar `.env` antes de levantar Metro (verificado 2026-05-28) → `local-y-emulador.md`
- El watcher de Metro puede morir en silencio: `Bundled (1 module)` eterno (verificado 2026-08-21) → `local-y-emulador.md`
- Tres caminos para testear desde el celu → `local-y-emulador.md`
- Dev client del pasajero en el simulador de iOS, con Xcode 27 (verificado 2026-12-06, TG-66) → `local-y-emulador.md`
- Troubleshooting de conexión celu ↔ Metro → `local-y-emulador.md`
- ADB Wireless Debugging (camino canónico verificado) → `local-y-emulador.md`
- "Pantalla en blanco" — protocolo de diagnóstico → `local-y-emulador.md`
- Pull en otros worktrees después de mergear cambios mobile que dev client necesita → `local-y-emulador.md`
- `Remove-Item` de PowerShell falla silenciosamente con archivos tracked en git — usar `git rm` → `local-y-emulador.md`
- `pnpm check-types` requiere `node_modules` en el worktree → `local-y-emulador.md`
- Smoke test E2E paths cuando el rider OTP no funciona → `local-y-emulador.md`
- Rondas de prueba en el emulador: cuentas QA, Metro en modo producción y `adb_ui.py` (2026-11-17) → `local-y-emulador.md`
- Sembrar un viaje de prueba para UN conductor específico (patrón canónico, verificado 2026-07-16) → `local-y-emulador.md`

### Deploy, CI, ramas y credenciales: [`docs/claude/deploy-ci-y-ramas.md`](docs/claude/deploy-ci-y-ramas.md)

- Los controles de cada PR: Build, huella nativa, ensayo de migraciones, y secretos y dependencias → `deploy-ci-y-ramas.md`
- Deploy web/admin: self-hosted runner en el VPS (GitHub→VPS SSH bloqueado por Hostinger) — verificado 2026-06-03 → `deploy-ci-y-ramas.md`
- Merges a `master` requieren autorización explícita por PR → `deploy-ci-y-ramas.md`
- Crear PRs con cuerpo largo en PowerShell → `deploy-ci-y-ramas.md`
- Eslint: warnings react-hooks/exhaustive-deps preexistentes → `deploy-ci-y-ramas.md`
- `deploy-web.yml` puede reportar success sin desplegar rutas nuevas → `deploy-ci-y-ramas.md`
- Sesiones paralelas pueden mergear PRs detrás tuyo → `deploy-ci-y-ramas.md`
- Credenciales en el repo: es PÚBLICO y lo barren bots (verificado 2026-09-27) → `deploy-ci-y-ramas.md`
- Patrón "zona de exclusión NETOPIA" para multi-session coordination (PR #192) → `deploy-ci-y-ramas.md`
- Worktrees compartidos: sesiones paralelas pueden cambiar tu rama (verificado 2026-06-04) → `deploy-ci-y-ramas.md`
- Dependencias con vulnerabilidades conocidas (revisado 2026-10-12 y 2026-12-06) → `deploy-ci-y-ramas.md`
- Cadena de suministro de CI: acciones, eas-cli y Python fijados (2026-10-12) → `deploy-ci-y-ramas.md`

### Pruebas: [`docs/claude/pruebas.md`](docs/claude/pruebas.md)

- Tuteo en el texto que sale de SQL: guard de CI y cómo escanear prod (verificado 2026-10-08) → `pruebas.md`
- Verificar la superficie correcta (2 incidentes el mismo día, 2026-07-19) → `pruebas.md`
- Pruebas de pantallas: `@tricigo/screen-test` (2026-11-28) → `pruebas.md`

### Migraciones y SQL: [`docs/claude/migraciones-y-sql.md`](docs/claude/migraciones-y-sql.md)

- Pre-flight para elegir número de migración (evitar colisiones) → `migraciones-y-sql.md`
- Cadenas de `CREATE OR REPLACE FUNCTION` — verificar que el último wins no perdió features → `migraciones-y-sql.md`
- Tablas nuevas en public: GRANT explícito (Data API, desde el 30-oct-2026) → `migraciones-y-sql.md`
- MCP migration guard → `migraciones-y-sql.md`
- Patrón canónico cuando una columna nueva se agrega al payment_intents (o similar tabla crítica) → `migraciones-y-sql.md`
- MCP migration apply: classifier deniega el primer intento, autorizar via AskUserQuestion explícita → `migraciones-y-sql.md`
- Sweep de contrato cliente↔prod — el cliente Supabase está SIN tipar (verificado 2026-06-13, PR #517) → `migraciones-y-sql.md`
- Pattern para CREATE OR REPLACE FUNCTION grandes (≥7k chars) → `migraciones-y-sql.md`
- Trampa plpgsql: `RAISE EXCEPTION 'texto' USING MESSAGE = …` aborta con 42601 (verificado 2026-07-27, mig 00519) → `migraciones-y-sql.md`
- Trampa plpgsql: `make_interval(mins => …)` solo acepta INT — NUMERIC revienta en runtime (00527→00528) → `migraciones-y-sql.md`
- Trampa plpgsql: una variable `RECORD` hace shadowing del alias SQL con el mismo nombre → `migraciones-y-sql.md`
- Trampa plpgsql: `COALESCE(<enum>, 'texto')` revienta en runtime (00555 → #945) → `migraciones-y-sql.md`
- Trampa plpgsql: `DELETE/UPDATE … RETURNING … INTO` aborta con 2+ filas aunque no digas `STRICT` (verificado 2026-09-25, mig 00594) → `migraciones-y-sql.md`
- Un `UPDATE` o `DELETE` sin `WHERE` dentro de una función falla por la API y anda en el SQL Editor (2026-12-24, TG-473) → `migraciones-y-sql.md`
- Una función de cron no atrapa sus propios errores (00640, 2026-10-08) → `migraciones-y-sql.md`
- Aplicar migraciones pesadas por MCP: pg-meta corta la conexión a ~4 min y un `ADD COLUMN` + backfill deja a las apps en cola (verificado 2026-09-07, 00579) → `migraciones-y-sql.md`
- Los REVOKE de una migración de lockdown se verifican en prod, no se asumen (00531 → 00591, 2026-09-15) → `migraciones-y-sql.md`
- TG-65 después de TG-6: la 00753 se editó para aceptar la 00745 (2026-12-18) → `migraciones-y-sql.md`

### La base, los crons y sus vigilantes: [`docs/claude/base-y-vigilantes.md`](docs/claude/base-y-vigilantes.md)

- `pg_cron` + `net.http_post` es CIEGO a los fallos de la Edge Function (verificado 2026-07-19) → `base-y-vigilantes.md`
- La base colapsó por dos tablas de historial sin retención (verificado 2026-08-31, migs 00576/00577) → `base-y-vigilantes.md`
- Tercera tabla de historial sin retención: `admin_actions` (verificado 2026-10-06, mig 00606) → `base-y-vigilantes.md`
- Cuarta tabla de historial sin retención: `rate_limits` (verificado 2026-10-07, mig 00636) → `base-y-vigilantes.md`
- Toda alarma del proyecto vivía dentro de pg_cron, así que ninguna puede avisar de una caída de disco (verificado 2026-09-21, `ops/supabase-watchdog/`) → `base-y-vigilantes.md`
- `spatial_ref_sys`: el advisor es ruido, los GRANT de `anon` no (verificado 2026-10-03) → `base-y-vigilantes.md`

### Dinero: billeteras, cobros y recargas: [`docs/claude/dinero.md`](docs/claude/dinero.md)

- NETOPIA webhook: el atomic claim debe permitir `failed → paid` (bug confirmado en prod 2026-05-23) → `dinero.md`
- NETOPIA: el país de la tarjeta lo dice quien paga (TG-491, 2026-12-25) → `dinero.md`
- NETOPIA: el `config.language` controla la UI hosted page, pero NO confirma controlar el email del cardholder → `dinero.md`
- Patrón "strict pricing parity via snapshot trigger" (PR #183 / 00299) → `dinero.md`
- Patrón "single-wallet consolidation con alias legacy" (PR #184 / 00300) → `dinero.md`
- Wallet model — 2 generaciones coexistiendo (verificado 2026-05-28) → `dinero.md`
- Feature "Regalo" (gift P2P closed-loop) — estado canónico (cerrado 2026-05-29) → `dinero.md`
- Feature "Compartir viaje" (shared ride) — estado canónico (cerrado 2026-05-29) → `dinero.md`
- Un viaje que no se cobró nunca aparece como cobrado: `rideCharge` (TG-123, 2026-12-10) → `dinero.md`
- De qué está hecho un precio: un solo desglose y las mismas palabras (TG-36, 2026-12-23) → `dinero.md`
- El dinero del viaje en las dos apps: cuánto cobrar y cuánto queda (TG-109, 2026-12-10) → `dinero.md`
- Ajustar saldo de wallet: usar `admin_adjust_wallet`, NUNCA `UPDATE wallet_accounts.balance` (verificado 2026-07-16) → `dinero.md`
- La vuelta de un pago con tarjeta dice el resultado real (00736, TG-133) → `dinero.md`
- Proxy de pagos NETOPIA: las "caídas frecuentes" eran NETOPIA-side + flapping de alertas (v2 por capas, 2026-07-21) → `dinero.md`
- Tarifa declarada por el cliente, promos, referidos y regalos (00631, 2026-10-07) → `dinero.md`
- Paradas: se cotizan como tarifa directa + el recargo del servidor (00633, 2026-10-07) → `dinero.md`
- El máximo de 50 km cuenta las paradas (TG-397, 2026-12-23) → `dinero.md`
- Un viaje con billetera que no alcanza se cobra en efectivo (00637, 2026-10-07) → `dinero.md`
- Recargas NETOPIA: solo el servidor escribe `payment_intents`, y una devolución sin saldo queda registrada (00639, 2026-10-08) → `dinero.md`
- La moneda se llama «TriciCoin» en todo lo que se ve (TG-81, 2026-12-08) → `dinero.md`

### Tarifas y clima: [`docs/claude/tarifas.md`](docs/claude/tarifas.md)

- Surge → weather only (00375/00376), pickup area since TG-33 (00870) → `tarifas.md`
- Tarifas: cómo se fijan y cómo cambiarlas (verificado 2026-09-24, mig 00593) → `tarifas.md`

### Promociones, referidos y marketing: [`docs/claude/promociones-y-marketing.md`](docs/claude/promociones-y-marketing.md)

- Feature "Tier / Niveles de lealtad" (sube con viajes completados) — estado canónico (cerrado 2026-06-03) → `promociones-y-marketing.md`
- Bonos de una vez por persona: van atados al teléfono confirmado (00658, 2026-10-12) → `promociones-y-marketing.md`
- Un código de origen puede traer una promoción (00665) → `promociones-y-marketing.md`
- Marketing maneja promociones y montos de referidos; un código de origen puede pagarle a un chofer nuevo (00666) → `promociones-y-marketing.md`
- Cupón de disculpa a quien no consiguió chofer (00674) → `promociones-y-marketing.md`
- Cada validación de un código de promoción queda registrada (00684) → `promociones-y-marketing.md`
- Disculpa automática cuando no hay chofer (00681) → `promociones-y-marketing.md`
- Bono de aprobación del conductor (00691) → `promociones-y-marketing.md`
- Rol `marketing` en el panel admin (00641/00642, PR #1115) → `promociones-y-marketing.md`
- Campañas: las manda el servidor, a la hora elegida (00649, PR #1129) → `promociones-y-marketing.md`
- Darse de baja de los correos de marketing (TG-3, 00823, 2026-12-24) → `promociones-y-marketing.md`
- Segmentos de campañas y página Segmentos (00707, 2026-11-27) → `promociones-y-marketing.md`
- Envíos masivos del panel: cuentan y piden confirmar (TG-140, 00735) → `promociones-y-marketing.md`
- Resumen diario del equipo (00656) → `promociones-y-marketing.md`

### Despacho, ofertas y tipos de viaje: [`docs/claude/despacho-y-ofertas.md`](docs/claude/despacho-y-ofertas.md)

- Moto Deportiva: cualquier chofer con moto deportiva (00856, 2026-12-25) → `despacho-y-ofertas.md`
- Feature "Moto Deportiva" (viaje en la moto del influencer) — estado canónico (rama `feat/moto-deportiva-influencer`, 2026-11-09) → `despacho-y-ofertas.md`
- Bicicletas y "Solo mensajería" (00779 a 00782, TG-4) → `despacho-y-ofertas.md`
- Ofertas al conductor y "Sube tu oferta" del pasajero (TG-34: #1302 y 00708, 2026-11-28) → `despacho-y-ofertas.md`
- El aviso de una oferta dice lo mismo que su tarjeta (TG-102, 00821) → `despacho-y-ofertas.md`
- «Rechazar» llega al servidor y lanza la ronda siguiente (TG-41, 00711) → `despacho-y-ofertas.md`
- Patrones reutilizables (de las features Regalo + Compartir viaje) → `despacho-y-ofertas.md`
- Pausa de ofertas a conductores que cancelan, y el motivo (00726, TG-64) → `despacho-y-ofertas.md`
- Cuentas de prueba aisladas del despacho (00685) → `despacho-y-ofertas.md`
- Red de búsqueda de conductores — estado canónico (mig 00524, 2026-07-30) → `despacho-y-ofertas.md`
- La búsqueda NO tiene deadline en el servidor — el cartel de "no hay conductor" era mentira (verificado 2026-09-10) → `despacho-y-ofertas.md`

### El viaje, de la reserva al cierre: [`docs/claude/viajes.md`](docs/claude/viajes.md)

- Feature "Castigo por cancelar" (reputación, no dinero) — estado canónico (cerrado 2026-06-03) → `viajes.md`
- Quien pidió el viaje es su pasajero, aunque su cuenta sea de conductor (00826, TG-474) → `viajes.md`
- Un viaje liberado por silencio vuelve a su conductor (00686, 2026-11-18) → `viajes.md`
- El rastro de un viaje es el de su chofer actual (00692, 2026-11-20) → `viajes.md`
- "Ya terminé el viaje": el chofer termina un viaje desde el rastro GPS (00697, 2026-11-21) → `viajes.md`
- La duración de un viaje la mide el servidor (00744, TG-82) → `viajes.md`
- El push de «Viaje completado» sale al confirmar (00699, 2026-11-23) → `viajes.md`
- El conductor ve el paquete en la oferta (00721, 2026-12-05) → `viajes.md`
- Un pedido puede llegar dos o tres veces: el repetido cuenta uno solo (TG-499, 00863) → `viajes.md`
- Alrededor de un viaje: tarifa declarada, paradas, reseñas, envíos y viajes programados (00655, 2026-10-11) → `viajes.md`
- Rastro GPS del viaje y cargo por espera (00659, 2026-10-12) → `viajes.md`
- Viaje que desaparece al reabrir la app del pasajero: un pedido de una sola vez al arrancar (2026-11-16) → `viajes.md`
- Un envío se crea con sus datos en una sola llamada (00733, TG-117) → `viajes.md`
- Envíos: la foto de recogida (00720, 2026-12-05) → `viajes.md`
- `rpc_attempt_log` — evidencia forense de qué pasó en un RPC (verificado 2026-07-16) → `viajes.md`
- `ride_already_closed` NO es un fallo — la intención ya está satisfecha (#814) → `viajes.md`
- El motivo de cancelación se muestra como frase, nunca como el código guardado (TG-98, 2026-12-08) → `viajes.md`
- El conductor de un viaje terminado, a cualquier edad (00734, TG-149, 2026-12-09) → `viajes.md`
- Un viaje cambia de estado, tarifa y horas solo por sus RPC (00634, 2026-10-07) → `viajes.md`
- Viajes programados: el servidor abre la búsqueda a su hora (00739, TG-90 y TG-86, 2026-12-10) → `viajes.md`
- Viajes en la web: cancelar, calificar y enlaces compartidos (TG-131, 2026-12-10) → `viajes.md`

### App del conductor: [`docs/claude/app-del-conductor.md`](docs/claude/app-del-conductor.md)

- El inicio del conductor fuera de línea, y una hoja que desaparece sola (TG-96, 2026-12-11) → `app-del-conductor.md`
- Auto-launch de oferta en el conductor: 2 canales (realtime frágil vs push fiable) — #807 + #817 → `app-del-conductor.md`
- Los sonidos de las apps en iPhone: el modo de audio (2026-12-25) → `app-del-conductor.md`
- Las ofertas de viaje van por su propio canal de Android (TG-40, 2026-12-04) → `app-del-conductor.md`
- Las tareas en segundo plano del conductor se definen en la entrada JS, no en `_layout` (verificado 2026-11-21) → `app-del-conductor.md`
- Cerrar la app del conductor desde recientes no termina el turno (verificado 2026-11-22) → `app-del-conductor.md`
- Pantalla del viaje del conductor: una distancia por tramo, y «Llegaste» solo después del servidor (TG-78, 2026-12-09) → `app-del-conductor.md`
- Un conductor que se conecta quieto manda su posición enseguida (TG-77, 2026-12-09) → `app-del-conductor.md`
- Los botones del viaje del conductor nunca adelantan al servidor, y una respuesta vieja nunca mueve la pantalla (TG-96, TG-76, 00731) → `app-del-conductor.md`
- Conductores que se caen solos de línea — diagnóstico canónico (2026-07-31) → `app-del-conductor.md`
- Un no-op se vuelve regresión cuando el fix lo hace real (verificado 2026-08-06, #926 → PR de revisión) → `app-del-conductor.md`
- Vehículo del conductor: el tipo y la placa se revisan (00650, 2026-10-10) → `app-del-conductor.md`
- Conductores con varios vehículos (00745, TG-6) → `app-del-conductor.md`

### Panel admin, equipo y soporte: [`docs/claude/panel.md`](docs/claude/panel.md)

- Patrón de Admin map: react-leaflet vs Mapbox-gl-js → `panel.md`
- Soporte asistido (00628): qué cambió en funciones vivas y cómo se diagnostica (aplicada 2026-10-07) → `panel.md`
- Soporte con viajes trabados que ya tienen conductor (00660, 2026-10-12) → `panel.md`
- Acciones de soporte: dicen lo que hacen y se pueden deshacer (TG-139, 00738, 2026-12-10) → `panel.md`
- Tickets de soporte: avisan al equipo y la respuesta le llega a la persona (00732, TG-94, 2026-12-08) → `panel.md`
- Login con Google del panel admin (admin.tricigo.com) — 3 capas + ruta de detalle de incidente (verificado 2026-06-06) → `panel.md`
- `admin.tricigo.com` debe estar en `ALLOWED_ORIGINS` de las Edge Functions (CORS) — verificado 2026-06-23 → `panel.md`
- Panel admin: middleware, dinero y notificaciones (auditoría 2026-10-07, 00627) → `panel.md`
- Inicio y campana del panel: cada número enlaza a su lista, con el mismo filtro (00737, TG-137) → `panel.md`
- Viajes y reportes por provincia (00880, TG-33) → `panel.md`
- Acciones del panel: aprobar a la vista, lo destructivo en «Más acciones» (TG-140, #1465) → `panel.md`
- Piezas comunes del panel: ventanas, tablas, avisos y letra grande (TG-15, 2026-12-23) → `panel.md`
- Velocidad del panel admin: idas y vueltas, no base de datos (medido 2026-10-12) → `panel.md`
- Nombres de las páginas del panel: una sola lista (TG-148, 2026-12-09) → `panel.md`
- Rol `operator` en el panel admin (00667/00668, 00671, 00672 y 00673: las cuatro entregas) → `panel.md`
- Equipo del panel: invitaciones (00661) → `panel.md`
- Equipo del panel: aceptar con un código por correo (00664) → `panel.md`

### Pantallas, textos y diseño: [`docs/claude/pantallas-y-diseno.md`](docs/claude/pantallas-y-diseno.md)

- Claves i18n: en las tres apps, toda clave está en es, en y pt (TG-92) → `pantallas-y-diseno.md`
- Un error en pantalla: nunca con las palabras del servidor, y nunca en lugar de la lista (TG-390, 2026-12-23) → `pantallas-y-diseno.md`
- Universal links + Expo Router: el `pathPrefix` del intent filter debe tener ruta interna que matchee → `pantallas-y-diseno.md`
- Eliminar feature UI sin tocar la DB (patrón canónico) → `pantallas-y-diseno.md`
- Fix RN 0.83.x bug: `ReactActivityDelegate.onUserLeaveHint` NPE crash → `pantallas-y-diseno.md`
- Una función-estilo de `Pressable` PUEDE descartar su bloque de layout — pero NO siempre. Verificar en celu, nunca reescribir en masa → `pantallas-y-diseno.md`
- Un `Card` no se tiñe por `className`: NativeWind no respeta el orden en que se escriben las clases (verificado 2026-09-27) → `pantallas-y-diseno.md`
- Animaciones de las apps: `Motion`, nunca `Animated` directo (TG-457, 2026-12-23) → `pantallas-y-diseno.md`
- Tema de la web: `data-theme` siempre está puesto (TG-125, 2026-12-10) → `pantallas-y-diseno.md`
- Placeholders de carga: 1,35:1 contra su fondo, y con la forma de la pantalla (TG-115, 2026-12-18) → `pantallas-y-diseno.md`
- Superficies oscuras del pasajero: azul marino, nunca un gris (TG-101, 2026-12-24) → `pantallas-y-diseno.md`
- `KeyboardAvoidingView` no sirve dentro de `Screen` (Android 2026-11-20, QA R2-07; iPhone 2026-12-10, TG-150) → `pantallas-y-diseno.md`
- Dónde termina una pantalla abajo (TG-99, 2026-12-10) → `pantallas-y-diseno.md`
- Un encabezado, el margen de 20 pt y la tipografía de la marca en las apps (TG-104, 2026-12-18) → `pantallas-y-diseno.md`
- En Android el lector de pantalla lee el texto del campo, no `accessibilityLabel` (TG-315, 2026-12-18) → `pantallas-y-diseno.md`
- `accessible` en un contenedor esconde sus botones en iPhone (TG-476, 2026-12-24) → `pantallas-y-diseno.md`
- `Alert.prompt` existe en Android y no hace nada (TG-150, 2026-12-10) → `pantallas-y-diseno.md`
- Un texto que se achica para entrar puede salir a 4 puntos en iPhone (TG-150, 2026-12-10) → `pantallas-y-diseno.md`
- Tres medidas que el navegador resuelve bien y el teléfono no (TG-38, 2026-12-26) → `pantallas-y-diseno.md`
- Un `useTranslation` que se renderiza antes de `initI18n` tira la app (1.8.0 del pasajero, verificado 2026-10-17) → `pantallas-y-diseno.md`
- Colores de la web: el naranja como texto (TG-57, 2026-12-05) → `pantallas-y-diseno.md`
- Grises y ámbar legibles en las apps (TG-100, 2026-12-18) → `pantallas-y-diseno.md`
- Checklist de paridad cross-app (auditoría 2026-06-10, PRs PARITY-1/2) → `pantallas-y-diseno.md`
- Auditoría de frescura de datos (clase "stale-on-mount") — dimensión PERMANENTE → `pantallas-y-diseno.md`
- Una sola cola sin conexión, y un fallo definitivo se avisa (TG-334, 2026-12-23) → `pantallas-y-diseno.md`

### Mapas: [`docs/claude/mapas.md`](docs/claude/mapas.md)

- El mapa del pasajero: el encuadre queda en las props de la cámara (TG-150, 2026-12-10) → `mapas.md`
- El logo y la atribución de Mapbox se ven en todos los mapas (TG-8, 2026-12-26) → `mapas.md`
- Mapa sin conexión: un paquete por zona y por tema (TG-8, 2026-12-23) → `mapas.md`
- Los vehículos del mapa: un dibujo por vehículo (TG-8, 2026-12-23) → `mapas.md`
- Un mapa sin posición muestra toda Cuba, y de lejos no se confirma un punto (TG-33, 2027-01-02) → `mapas.md`

### Direcciones y lugares: [`docs/claude/direcciones-y-lugares.md`](docs/claude/direcciones-y-lugares.md)

- Search de direcciones — estado canónico (Tier 1.5–1.7 · fuzzy 2026-06-01 · campaña de precisión 2026-08-04/05 · huella de landmarks 2026-08-21) → `direcciones-y-lugares.md`
- POIs — capa de curación (00579–00581, PR-1 de la campaña 2026-09-05) → `direcciones-y-lugares.md`

### Empresas, Negocios y flotas: [`docs/claude/empresas-y-flotas.md`](docs/claude/empresas-y-flotas.md)

- Flotas: una invitación revisada queda congelada para su dueño (00600, verificado 2026-09-25) → `empresas-y-flotas.md`
- Flotas: la solicitud y cada cambio del dueño se guardan enteros, una vez y en orden (00885, TG-18) → `empresas-y-flotas.md`
- Fleet membership 3-way gate (corporate) → `empresas-y-flotas.md`
- Empleados de una empresa: quitar, volver a agregar y proteger a quien la creó (00675, 2026-11-05) → `empresas-y-flotas.md`
- Personas de un negocio del piloto: entran con una invitación (00842, TG-444) → `empresas-y-flotas.md`
- Locales y permiso para pedir de un negocio del piloto (00843, TG-444) → `empresas-y-flotas.md`
- `/negocios`: pedir un envío de un negocio del piloto (TG-446, 2027-01-01) → `empresas-y-flotas.md`
- Envíos de un negocio: quién los ve, los sigue y los cancela (00872, TG-446) → `empresas-y-flotas.md`
- Un paquete de un negocio que se recogió y no se entregó (00873, TG-447) → `empresas-y-flotas.md`
- Corregir lo que se le cobró a un negocio, sus disputas y sus reclamos (00875, TG-447) → `empresas-y-flotas.md`
- Flotas: cómo queda vinculada una invitación (00598, verificado 2026-09-25) → `empresas-y-flotas.md`

### Push, SMS y correos: [`docs/claude/mensajes.md`](docs/claude/mensajes.md)

- Correo de "nuevo dispositivo" con cuerpo `security_new_device` — trigger huérfano + template key desincronizada (verificado 2026-06-01) → `mensajes.md`
- Correo de "regalo" con cuerpo `driver_payout` — FAMILIA de 6 triggers de email huérfanos (verificado 2026-06-03, PR #392 / mig 00375) → `mensajes.md`
- El logo de los correos va en blanco sobre la banda naranja (modo oscuro de Gmail, 2026-11-26) → `mensajes.md`
- Un envío habla del paquete también en los push (00702, 2026-11-23) → `mensajes.md`
- Correos del conductor: bienvenida al mandar la solicitud y aprobación al confirmar (00724, TG-3) → `mensajes.md`
- Contactos de confianza + viaje en vivo — estado canónico (auditado + E2E real 2026-07-02) → `mensajes.md`
- Envíos: el SMS habla del paquete y los contactos solo se enteran si el remitente va a bordo (00704, 2026-11-23) → `mensajes.md`
- Envíos: el teléfono del destinatario se guarda con +53 (00717, 2026-12-04) → `mensajes.md`
- El SMS al destinatario de un envío (00718, 2026-12-04) → `mensajes.md`
- Los textos de los SMS: tildes, partes y dónde se cambian (00819, TG-3, 2026-12-23) → `mensajes.md`
- El 74 % de la gente que usa TriciGo no puede recibir un push (medido 2026-09-08, mig 00585) → `mensajes.md`
- Avisos en el navegador: Web Push (TG-18, 00878, 2027-01-01) → `mensajes.md`
- Códigos de login: topes por día y por número (2026-10-09) → `mensajes.md`
- Freno de SMS de login: interruptor, espera de 60 s y código repetido (00705, 2026-11-26) → `mensajes.md`
- Vigilantes de SMS: saldo agotado, saldo que se acaba y nadie que entra (00710 y 00712, TG-29, 2026-11-28) → `mensajes.md`
- Un acuse de D7 se guarda una sola vez y en orden (00810, TG-152, 2026-12-23) → `mensajes.md`
- Un solo envío de SMS para todos: `_shared/sms.ts` y la tabla de rutas (TG-37, entrega 1, 2026-11-29) → `mensajes.md`
- Digits Cloud, el segundo proveedor de SMS (TG-37, entrega 2, 2026-12-05) → `mensajes.md`

### Acceso, sesiones y privacidad: [`docs/claude/acceso-y-privacidad.md`](docs/claude/acceso-y-privacidad.md)

- Patrones de remediación de seguridad (sesión 2026-05-23) → `acceso-y-privacidad.md`
- Storage y los JWT ES256: las subidas de cliente van por EF service-role (verificado 2026-06-05; Storage ya los valida desde octubre) → `acceso-y-privacidad.md`
- Chat, soporte, objetos perdidos e incidentes: qué escribe un cliente (00653, 2026-10-11) → `acceso-y-privacidad.md`
- Eliminar una cuenta: todo o nada, y no con algo abierto (00657, 2026-10-11) → `acceso-y-privacidad.md`
- Eliminar una cuenta: los archivos del conductor están bajo `driver_profiles.id` (2026-10-14) → `acceso-y-privacidad.md`
- Canales de Realtime: cuáles son privados y cómo agregar uno (00626, verificado 2026-10-07) → `acceso-y-privacidad.md`
- Contrato de aceptación de T&C del conductor — estado canónico (cerrado 2026-06-12) → `acceso-y-privacidad.md`
- Login en una app deslogueaba la otra — `verify-otp` rotaba el password cada login (verificado 2026-07-09, PR #782 / EF verify-otp v33) → `acceso-y-privacidad.md`
- Enlaces de login: nunca cambian la sesión de otra cuenta (verificado 2026-10-11) → `acceso-y-privacidad.md`
- Web: el destino después del login y los teléfonos de otros países (TG-130, 2026-12-09) → `acceso-y-privacidad.md`
- Una función SECURITY DEFINER se salta la RLS de la tabla que lee (verificado 2026-10-06, mig 00608) → `acceso-y-privacidad.md`
- Lo que una persona puede leer de otra (00645, 2026-10-08) → `acceso-y-privacidad.md`
- Patentes de los vehículos: solo las ve quien viajó con ese conductor (00644, 2026-10-08) → `acceso-y-privacidad.md`
- Texto ajeno dentro de HTML, `<script>` o una redirección (00646, 2026-10-08) → `acceso-y-privacidad.md`
- Edge Functions: quién puede llamarlas (revisión de las 48 desplegadas, 2026-10-06) → `acceso-y-privacidad.md`
- Escrituras directas de clientes que decidían dinero o una revisión (00612, 2026-10-06) → `acceso-y-privacidad.md`
- `users.phone` no prueba que el número sea del usuario (00599, 2026-09-26) → `acceso-y-privacidad.md`
- `INSERT` en `public.users`: solo el alta lo hace (00605, 2026-09-27) → `acceso-y-privacidad.md`
- `INSERT` en `ride_disputes`, `customer_profiles` y `rides.wallet_ratio` (00607, 2026-10-05) → `acceso-y-privacidad.md`
- Sesión fantasma: la app pide como `anon` y la RLS revienta con `permission denied for function current_user_role` (verificado 2026-09-22, mig 00592) → `acceso-y-privacidad.md`
- Token vencido que la app nunca renueva: un 401 de PostgREST pide sesión nueva (2026-11-27) → `acceso-y-privacidad.md`
- Sin internet no es «Sesión expirada» (TG-91, 2026-12-08) → `acceso-y-privacidad.md`

### Tiendas y versiones: [`docs/claude/tiendas-y-versiones.md`](docs/claude/tiendas-y-versiones.md)

- Capturas de tienda (store screenshots) — workflow canónico (verificado 2026-06-04) → `tiendas-y-versiones.md`
- Publicar una versión en las tiendas: qué funcionó y qué no (release 1.7.3, verificado 2026-09-25/27) → `tiendas-y-versiones.md`
- Source maps de las apps en Sentry: OTA y builds de tienda (TG-55) → `tiendas-y-versiones.md`
- Qué versión corre cada instalación: `app_opens` (00622, 2026-10-06) → `tiendas-y-versiones.md`

### Analítica de la web: [`docs/claude/web-analitica.md`](docs/claude/web-analitica.md)

- PostHog en la web: solo con consentimiento (TG-16, 2026-12-05) → `web-analitica.md`

### La Piquera, el asistente: [`docs/claude/asistente.md`](docs/claude/asistente.md)

- La Piquera: el asistente automático del conductor (TG-38 y TG-32; 00800 y 00801, 2026-12-23) → `asistente.md`

### Patrones generales: [`docs/claude/patrones.md`](docs/claude/patrones.md)

- Mirror EF helpers: las Edge Functions duplican datasets de `@tricigo/utils` → `patrones.md`
- Patrón "stale precomputed field" — leer el field mantenido, no el legacy → `patrones.md`
- Patrón "PR previo cambió X pero olvidó Y" — siempre grep el viejo nombre después de un swap → `patrones.md`
- Auditoría secuencial pattern — Explore → SQL → Plan → PRs en cadena → `patrones.md`
