# Bienvenida al equipo de TriciGo

Guía corta para tus primeros días. No repite `CLAUDE.md`: te dice qué leer y dónde está cada cosa. Si las dos no coinciden, manda `CLAUDE.md`.

Revisada el 2026-12-23 contra el código de `master`.

## Qué es TriciGo

Una plataforma de movilidad urbana para Cuba: viajes en triciclo, moto y auto, y envíos de paquetes. Hoy funciona sobre todo en La Habana (`apps/web/src/lib/coverageClaim.ts`). La moneda es el CUP y el saldo dentro de la app se llama TriciCoin (1 TriciCoin = 1 CUP). El idioma principal es el español neutro, en tuteo. La app del pasajero, la del conductor y la web también están en inglés y portugués; el panel, solo en español.

Lo que hay que saber del contexto cubano (zona horaria, relojes de teléfono adelantados, direcciones "X e/ Y y Z") está en `CLAUDE.md`, § «Contexto cubano».

## El monorepo

Turborepo con pnpm (`packageManager: pnpm@9.15.4` en `package.json`).

| Carpeta | Qué es | Tecnología |
|---|---|---|
| `apps/client` | App del pasajero (TriciGo) | Expo / React Native, expo-router |
| `apps/driver` | App del conductor (TriciGo Conductor) | Expo / React Native, expo-router |
| `apps/web` | tricigo.com: sitio público y versión web del pasajero | Next.js (App Router) |
| `apps/admin` | Panel del equipo (admin.tricigo.com) | Next.js (App Router) |
| `packages/api` | Cliente de Supabase y servicios (`rideService`, `walletService`…) que usan todas las apps | TypeScript |
| `packages/utils` | Funciones compartidas: tarifas, direcciones, fechas, teléfonos, formato de moneda | TypeScript |
| `packages/ui` | Componentes compartidos de las dos apps móviles | React Native |
| `packages/i18n` | Textos en es, en y pt (`src/locales/`) | i18next |
| `packages/types` | Tipos compartidos | TypeScript |
| `packages/theme` | Colores, tipografía y espacios de la marca | TypeScript, Tailwind |
| `packages/config` | Configuración compartida de TypeScript y ESLint | |
| `packages/screen-test` | Pruebas de pantallas en jsdom | vitest |
| `supabase/migrations` | Migraciones de la base (numeradas `00NNN_nombre.sql`) | Postgres 17 + PostGIS |
| `supabase/tests` | Un ensayo por migración (`<número>/run.sh`) | bash + psql |
| `supabase/functions` | Edge Functions | Deno |
| `scripts/` | Chequeos de CI, publicación en tiendas, sincronización de lugares | Node, Python |
| `ops/` | Lo que corre en el VPS (runner de GitHub, vigilantes) | bash |

El backend es Supabase (Postgres, Auth, Storage, Realtime y Edge Functions). La web y el panel se despliegan en un VPS; las apps salen por EAS (tiendas y actualizaciones OTA).

## Levantar cada app en local

1. `pnpm install` en la raíz. Cada worktree necesita su propio `node_modules`.
2. Pide a quien coordina el equipo los archivos de desarrollo de la app que vas a usar. Guárdalos en este worktree, fuera de Git.
   - **Web** · `apps/web/.env.local`.
   - **Panel** · `apps/admin/.env.local`, con `NEXT_PUBLIC_SUPABASE_URL` y `NEXT_PUBLIC_SUPABASE_ANON_KEY` del entorno de desarrollo.
   - **Pasajero y conductor** · Cada carpeta (`apps/client` y `apps/driver`) necesita sus propios archivos `.env` y `google-services.json`. Consulta «Worktrees frescos: copiar `.env` antes de levantar Metro» en `CLAUDE.md`.
3. Ejecuta el comando `pnpm` de tu app desde la raíz.

| App | Comando | Dónde se abre |
|---|---|---|
| Web | `pnpm dev:web` | `http://localhost:3001` |
| Panel | `pnpm dev:admin` | `http://localhost:3000` |
| Pasajero | `pnpm dev:client` (o `npx expo start --dev-client` en `apps/client`) | dev client en el celular o emulador |
| Conductor | `pnpm dev:driver` | dev client en el celular o emulador |

Para comprobar el panel, abre `http://localhost:3000` sin sesión. Debes llegar a `/login` y ver «Entra al panel». Si recibes un error 500 al abrir la página, revisa las dos variables en `apps/admin/.env.local` y reinicia el servidor con `pnpm dev:admin`.

Para las apps móviles necesitas el dev client instalado. Expo Go no sirve: no soporta los módulos nativos. Cómo conectarlo por Wi-Fi o por ADB, qué hacer con una pantalla en blanco y cómo probar en el emulador: `CLAUDE.md`, § «Local dev & probar en el celular» y § «Rondas de prueba en el emulador».

Chequeos que vas a usar seguido:

- `pnpm check-types`: TypeScript de todo el repo.
- `pnpm lint`.
- `pnpm --filter @tricigo/<app> test`: pruebas de una app (`client`, `driver`, `web`, `admin`, `api`, `utils`).
- `pnpm review:areas`: qué zonas sensibles toca tu rama.

## Cómo se trabaja

El detalle completo está en `CLAUDE.md`, § «Método de trabajo y revisión de PRs». En corto:

1. **Una tarea, una rama y un worktree propios**, creados desde `origin/master`. Nunca trabajes sobre el checkout principal ni sobre la rama de otra persona.
2. **Plan antes del código** si la tarea no es trivial, en `docs/superpowers/plans/`. Un plan que toca dinero, despacho o acceso pasa por la revisión del plan (`cross-plan-tricigo`).
3. **Pruebas con cada cambio**: una prueba que falla sin el cambio y pasa con él. Una pantalla cambiada lleva una prueba de pantalla (`CLAUDE.md`, § «Pruebas de pantallas»). Una migración lleva su ensayo en `supabase/tests/<número>/` (`supabase/tests/README.md`).
4. **Zonas sensibles**: si `pnpm review:areas` dice que tocas dinero, acceso, esquema, despacho, Edge Functions o código nativo, lee `docs/review/general.md` y la lista de esa zona, y pasa los revisores de `.claude/agents/`. Después va la **revisión cruzada** (`cross-review-tricigo`), que deja la línea `Cross-review:` para el PR. Después de esa revisión no hagas rebase: si hace falta ponerse al día, mergea `master` en tu rama.
5. **PR con la plantilla completa** (`.github/pull_request_template.md`). El **PR gate** la revisa, junto con las pruebas, las migraciones, los workflows y la línea `Cross-review:`. Los demás chequeos obligatorios están en `CLAUDE.md`, § «Merges a `master` requieren autorización explícita por PR».
6. **Merge solo con el OK explícito para ese PR.** Un OK general no cuenta. Los hilos del bot de Codex no se resuelven sin arreglo o sin el OK de Eduardo.
7. **Pocos PRs**: un arreglo chico de la misma tarea va en la rama abierta, salvo que rompa una regla de la lista.

Los commits van en inglés y con formato convencional (`fix: …`, `feat: …`, `docs: …`). El código, los comentarios y los nombres también van en inglés. Los textos que ve la gente van en español neutro, en tuteo y sin rayas como puntuación.

Una migración no se aplica en producción desde tu rama: se aplica con el OK de Eduardo, y el número se elige mirando `master` y los PRs abiertos (`CLAUDE.md`, § «Pre-flight para elegir número de migración»).

## Jira

Las tareas viven en Jira, en el proyecto **TG** (por ejemplo, TG-32). El número va en el nombre del plan, en los commits o el título del PR y en la descripción del PR. Pide el acceso a quien coordina el equipo.

## Dónde está cada cosa

| Busco | Dónde |
|---|---|
| Reglas, trampas conocidas y estado de cada sistema | `CLAUDE.md` (búscalo por sección; es largo) |
| Planes y diseños de cada tarea | `docs/superpowers/plans/` y `docs/superpowers/specs/` |
| Listas de revisión por zona | `docs/review/` |
| Cómo se ensaya una migración | `supabase/tests/README.md` |
| Publicar una versión en las tiendas | `docs/RELEASE_CHECKLIST.md` y `docs/runbooks/store-release.md` |
| Textos, capturas y notas para las tiendas | `apps/<app>/store-metadata/` y `docs/STORE_RELEASE.md` |
| Qué tiene la web y qué tiene la app del pasajero | `docs/WEB_CLIENT_PARITY.md` |
| Estado de los arreglos de seguridad | `docs/SECURITY_REMEDIATION.md` |
| Cómo se hace una ronda de prueba | `docs/qa/guia-rondas.md` |
| Bugs encontrados en las rondas | `docs/qa/bugs-rondas.md` |
| Guías de ayuda para pasajeros, conductores y el panel | `docs/help/README.md` (índice) y `docs/features/README.md` (cómo se escriben) |
| Workflows de CI y despliegue | `.github/workflows/` |

Muchos documentos de `docs/` son informes de un momento (auditorías con fecha en el nombre). Sirven de contexto, pero no describen el estado de hoy: antes de confiar en uno, compáralo con el código.

## Lo que nunca se hace

- Escribir en el repo una credencial, un token o el código de las cuentas demo. El repositorio es público y hay bots que lo leen: lo que entra en su historia hay que darlo por visto (`CLAUDE.md`, § «Credenciales en el repo»).
- Cambiar la base de producción a mano, fuera de una migración.
- Mergear a `master` o desplegar sin el OK de Eduardo para ese caso.
- Aprobar un despliegue del environment `stores` en nombre de Eduardo.
