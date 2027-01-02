# Deploy, CI, ramas y credenciales

> Parte de [`CLAUDE.md`](../../CLAUDE.md), que tiene las reglas de siempre y el índice. Una lección nueva de este tema va aquí, con su título en ese índice.

### Los controles de cada PR: Build, huella nativa, ensayo de migraciones, y secretos y dependencias

**Build** (`.github/workflows/build.yml`) compila la web y el panel como el deploy (`next build`, solo con los valores públicos, así que no sube nada a Sentry), levanta el servidor standalone y pide unas rutas (una que no existe tiene que dar 404) y un archivo JavaScript de `/_next/static/` que enlaza la primera página, y empaqueta las dos apps con el mismo `expo export` que corre antes de un OTA, sin los valores `EXPO_PUBLIC_*`: lo que se comprueba es que empaqueten. Un 200 de una página `'use client'` solo prueba que la ruta existe: un error que rompe la página en el navegador también da 200. Por eso, desde TG-46, `scripts/ci/smoke-web-browser.mjs` abre en Chromium, a 360 px de ancho, nueve páginas de la web (inicio, blog, el primer post, `/transporte`, una provincia, `/recargar`, `/book` sin sesión, que tiene que terminar en `/login`, `/support` sin sesión y un enlace de seguimiento inventado), y seis del panel sin sesión: `/login`, `/forgot-password`, una invitación inventada, `/sin-acceso`, y `/` y `/drivers`, que el middleware tiene que mandar a `/login` con la página en `redirect`. La CI no tiene una cuenta del panel, así que el inicio de cada rol no se abre. Falla si una muestra un error boundary, deja un error en la consola o una excepción sin atrapar (un pedido que responde 4xx/5xx también deja uno), se queda con un `div[hidden][id^="S:"]` de streaming sin revelar o tiene scroll horizontal. Esas comprobaciones del DOM corren después de la espera final (`settleMs`), así que también ve una página que se rompe un momento después de mostrar su contenido. La comprobación propia de cada página (el contenido que tiene que mostrar) corre dos veces: cuando la red queda quieta, esperando ese contenido, y otra vez después de la espera final, sin volver a esperar, así que un contenido que desaparece durante esa espera también la hace fallar ("after the final wait: …"). Toda espera de una comprobación pasa por `shown()` y `atPath()`, que solo esperan en la primera pasada: una comprobación nueva que espere por su cuenta volvería a esperar después de la espera final, y la prueba "every page's check reads the page without waiting" falla. Las imágenes y las fuentes de otros sitios (tricigo.com, Supabase Storage y Google Fonts, que el panel importa en su `globals.css`) se contestan en local con `context.route`: una caída de un momento de esos sitios hacía fallar el gate, y bloquear Google Fonts hacía fallar las seis páginas del panel. Una imagen de otro sitio que baja el optimizador (`/_next/image?url=https://…`, lo que pide `next/image`) sigue pasando por el optimizador, que un PR puede romper (`remotePatterns`, sharp): solo si la imagen misma no contesta desde el smoke se usa el reemplazo, con una nota en el log; si contesta, se le pide de nuevo al optimizador hasta tres veces y su última respuesta llega a la página. Un recurso local que falla (aunque sea un 503 de un momento), un error de JavaScript y las lecturas de Supabase siguen haciendo fallar la página. Cuando falla, guarda capturas y el texto de cada página en el artifact `web-browser-smoke`, en una carpeta por app. `@playwright/test` va fijo en el `package.json` de la raíz, y el paso instala solo el headless shell de Chromium (`pnpm exec playwright install --with-deps --only-shell chromium`). Para correrlo en local: `next build` de la app y después `node scripts/ci/smoke-web-browser.mjs web` (unos 30 s) o `node scripts/ci/smoke-web-browser.mjs admin` (unos 15 s) desde la raíz. `scripts/ci/smoke-web-browser.test.mjs` prueba los detectores con páginas fijas, sin build y con Google Fonts apuntado a un puerto cerrado (`node --test`, 8 s), y CI corre la copia del PR después del smoke. Los dos scripts del smoke salen de `master`, así que una comprobación de una página no puede depender de un texto que un PR cambia: los textos salen del locale `es` del checkout. El sitio tiene `scroll-behavior: smooth` en `html`: para medir el scroll horizontal hay que pasar `behavior: 'instant'`, porque un `scrollTo` suave todavía no movió nada cuando se lee `scrollX`. La web tiene `lint` desde esta entrega, así que `pnpm lint` también la revisa. Una worktree dentro de otro checkout que tiene su propio lockfile (las de `.claude/worktrees/`) deja el servidor standalone más adentro (`.next/standalone/.claude/worktrees/<nombre>/apps/<app>/server.js`), porque Next toma como raíz la carpeta del otro lockfile; el script lo encuentra igual.

**Native change vs version** (`.github/workflows/native-fingerprint.yml`) calcula la huella nativa de Expo (`@expo/fingerprint`) de las dos apps en el PR y en su base de `master`, cada una con sus propias dependencias. Si la huella cambió y `expo.version` no subió, falla: con `runtimeVersion: appVersion`, un OTA llegaría a binarios instalados sin ese código nativo. Si la versión subió, pasa con un aviso de que hace falta un build de tienda antes de cualquier OTA de esa versión. No cuentan como cambio nativo los campos de versión de la config, la sección `extra`, los `scripts` de `package.json` (salvo los que corre un build: `postinstall`, `eas-build-*` y parecidos) ni los `.gitignore`. De `eas.json` solo cuentan los perfiles de `build`, sin `resourceClass` ni los valores `EXPO_PUBLIC_*`. Sí cuentan los scripts de instalación de la raíz y los parches de `patches/`, que `@expo/fingerprint` no ve solo: un parche cuenta como nativo salvo que toque solo JS, TS o documentación (el código nativo de `react-native` está en `ReactAndroid/`, `React/` y `ReactCommon/`). Si cambió algo que no es nativo (una librería auxiliar de los config plugins que se movió, por ejemplo), una línea `Not native because: <motivo>` en la descripción del PR lo deja pasar con un aviso, y el motivo lo juzgan los revisores. La línea no cuenta dentro de un comentario `<!-- -->` ni de un bloque de código. Falla también si `@expo/fingerprint` no pudo leer la config o el autolinking, si una app tiene `fingerprint.config.js` o `.fingerprintignore`, o si un parche de pnpm toca `@expo/fingerprint` o `@expo/config`. Los scripts salen de `master`. Cada lado se mide con su propio `@expo/fingerprint`: la huella incluye los módulos que se cargan al leer la config, y medir el PR con las herramientas de `master` hacía que las dos apps salieran distintas sin ningún cambio.

**Migration rehearsal** (`.github/workflows/migration-rehearsal.yml`) corre el ensayo de cada migración nueva del PR en Postgres 17 con PostGIS, como prod: `supabase/tests/<número>/run.sh none` tiene que fallar (salir con 1 e imprimir una línea `FAIL`) y `run.sh <migración>` tiene que pasar. Una migración nueva sin ensayo falla, salvo que su primera línea sea `-- rehearsal-exempt: <motivo>`. Una migración modificada, o la carpeta del ensayo de una migración vieja, corre solo la parte verde; un renombre con el mismo contenido (renumerar un choque) no corre nada. Un archivo en `supabase/migrations/` que no se llame `<número>_<nombre>.sql` falla: ningún chequeo lo vería. El planificador y el script salen de `master`. La CI y prod ordenan el texto con `en_US.UTF-8`, y los clusters locales con `--no-locale` no: un chequeo que dependa del orden de un texto usa `COLLATE "C"`. Para empezar uno, copiar `supabase/tests/_template/`; `scripts/sql/live-definitions.sql` (por MCP, solo lectura) da las definiciones vivas para el scaffold. En cada PR la CI corre también la plantilla, roja y verde, como control del servidor y del cliente. Contrato completo: `supabase/tests/README.md`.

**Secrets and dependency audit** (`.github/workflows/security.yml`) corre gitleaks sobre los commits del PR, también los de merge, con el binario fijado por checksum y una autoprueba que planta un token y exige que lo encuentre. Además compara `pnpm audit --prod` del PR con el de `master` y falla solo si el PR trae un aviso alto o crítico nuevo: `master` tenía 78 el 2026-11-20, así que no se podía exigir cero. Los scripts, la config de gitleaks (`.gitleaks.toml`, con los valores públicos exactos que deja pasar: las tres claves de cliente, el md5 del cuerpo de una función que un ensayo de migración lista junto a un nombre con "token", que la regla `generic-api-key` tomaba por una clave, y dos tokens inventados de pruebas de pantalla; una prueba nueva evita el problema si arma el valor al correr, por ejemplo `'ab'.repeat(12)`, porque el chequeo lee cada commit y un commit posterior no lo saca) y la lista de avisos aceptados (`security/audit-accepted.json`, cada uno con paquete, motivo y vencimiento a un año como mucho) salen de `master`. Por eso, sumar un valor público o aceptar un aviso va en su propio PR, antes del PR que lo necesita. Las supresiones del propio PR no cuentan: el chequeo borra su `.gitleaksignore`, falla si agrega el comentario de permiso en línea de gitleaks y falla si cambia `auditConfig` (en `package.json` o `pnpm-workspace.yaml`). La auditoría lee el commit del PR en una worktree limpia, con `npm_config_ignore_pnpmfile=true`: medido con pnpm 9.15.4, `pnpm audit` ejecuta un `.pnpmfile.cjs` (o el que nombre `.npmrc`), que sería código del PR. Por eso los tests del propio PR corren al final, después de la auditoría.

### Deploy web/admin: self-hosted runner en el VPS (GitHub→VPS SSH bloqueado por Hostinger) — verificado 2026-06-03

**Síntoma:** `deploy-web.yml` / `deploy-admin.yml` empiezan a fallar **solos** (nadie tocó nada) con `dial tcp ***:22: i/o timeout` en el primer paso SSH (`appleboy/ssh-action` / `scp-action`). El deploy venía funcionando y de golpe deja de andar.

**Causa raíz (confirmada):** **Hostinger filtra los rangos de IP de los runners de GitHub (Azure) en su red, río arriba del VPS** — probablemente su mitigación anti-abuso/DDoS automática, gatillada por la ráfaga de conexiones SSH de los deploys desde IPs de datacenter. **El box está perfecto** (`ufw` permite 22 desde Anywhere; `iptables -L INPUT` limpio; sin CrowdSec/fail2ban/ipset). Diagnóstico decisivo: en `/var/log/auth.log` los intentos SSH de GitHub **dejan de aparecer** (los paquetes ni llegan a `sshd`), mientras una IP no-datacenter (ej. el sandbox) **sí** llega al `:22`. El secret `VPS_HOST` es correcto (`187.77.214.236`, VPS Hostinger `srv1411116`, `ssh root@`).

**Fix canónico (NO depende de Hostinger): self-hosted runner.** Un runner de GitHub Actions **dentro del VPS** que sale outbound hacia GitHub → inmune al filtro de entrada.
- Runner instalado como servicio systemd (`/root/actions-runner`, `RUNNER_ALLOW_RUNASROOT=1`, `./svc.sh install && ./svc.sh start`). Corre como root (necesario: el `pm2` y `/var/www/*` son de root). Labels: `self-hosted, Linux, X64`. Sobrevive reinicios.
- Ambos workflows = 2 jobs: **build** en `ubuntu-latest` (sube `.next/standalone` + `.next/static` + `public` como artifact) → **deploy** en `runs-on: self-hosted` (baja el artifact y hace `rsync` local + `pm2 restart`, **sin SSH/SCP**).
- Si el runner aparece offline: `cd /root/actions-runner && ./svc.sh status` / `start`. Verificar online: `gh api repos/AgenciaSeniors/TriciGo/actions/runners`.

**Para volver a SSH** (si Hostinger deja de filtrar): restaurar los pasos `appleboy/scp-action` + `ssh-action` y `runs-on: ubuntu-latest` en el job de deploy.

**El runner corre como root cualquier trabajo `self-hosted` (revisado 2026-10-11).** GitHub le da al runner todo trabajo con `runs-on: self-hosted`: un workflow empujado a cualquier rama, uno lanzado a mano desde cualquier rama (con el archivo de esa rama) o uno agregado por un PR desde un fork (el repo es público). `master` no tiene protección de rama y el repo no tiene más colaborador que la cuenta dueña (nunca hubo PRs de otros autores). El arreglo es `ops/actions-runner/job-gate.sh`, el *job-started hook* del runner (`ACTIONS_RUNNER_HOOK_JOB_STARTED` en `/root/actions-runner/.env`): solo deja pasar el trabajo `deploy` de `deploy-web.yml`/`deploy-admin.yml` leído de `master` (`GITHUB_WORKFLOW_REF`), por `push` o `workflow_dispatch`, y rechaza todo lo demás con un correo. Instalación, verificación y cómo desactivarlo: `ops/actions-runner/README.md`. **Un workflow nuevo que necesite el runner tiene que sumarse a `GATE_WORKFLOWS` del hook y reinstalarlo**, o va a fallar en el paso *Set up runner* (ahí corre el hook; su log dice `trabajo rechazado` y el motivo). **Si el repositorio cambia de nombre o de dueño, lo mismo con `GATE_REPO`:** en octubre de 2026 el repo pasó de `AgenciaSeniors/TriciGo` a `Edua050923/TriciGo` y un día después volvió, y en cada mudanza el primer deploy (el admin de #1175 y los de #1176, los dos el 2026-10-29) se rechazó con `repositorio distinto` hasta que se actualizó el hook. Para ver el nombre actual: `gh api repos/AgenciaSeniors/TriciGo --jq .full_name`. Estado: **instalado el 2026-10-12** y verificado ese día: un deploy de master lanzado a mano pasó (`trabajo permitido`) y un trabajo `deploy` por push desde una rama `claude/`, con `env:` imitando un deploy de master, se rechazó por la rama sin correr su paso, y llegó el correo (el `env:` del workflow no llega al hook). Desde PowerShell, los comandos del README con comillas dobles llegan rotos al VPS: usar las versiones sin comillas de su sección "Desde PowerShell". La integración de GitHub de las sesiones no puede lanzar ni re-correr workflows (403): un deploy manual lo lanza el dueño.
- **El runner mataba el server recién desplegado.** Al terminar un trabajo, el runner mata todo proceso que lleve su `RUNNER_TRACKING_ID`, y PM2 le pasa ese entorno a la app que arranca: cada deploy terminaba con `Terminate orphan process: ... next-server` y PM2 reiniciando el server un segundo después (el `↺ 1` de `pm2 list`). Los dos deploys hacen `export RUNNER_TRACKING_ID=""` antes de PM2. Si esa línea vuelve a aparecer al final de un deploy, alguien la sacó.
- Los dos deploys tienen `concurrency` (dos corridas a la vez se pisaban en el `pm2 delete`/`start`) y el trabajo `deploy` corre solo con `github.ref == 'refs/heads/master'`.
- El token de los workflows es de solo lectura por defecto en el repo (`Contents: read` en el log de "Set up job"). Texto libre de un `workflow_dispatch` (mensaje del OTA, bbox y versión de Foursquare de `sync-pois`) va por `env:` y nunca pegado con `${{ }}` dentro de `run:`.
- **turbo corre el `build` en modo estricto: una variable del job que no está en `turbo.json` no le llega a `next build`.** Los `NEXT_PUBLIC_*` llegan solos (turbo los infiere para las apps de Next) y entran en el hash. `SENTRY_AUTH_TOKEN` va en `passThroughEnv` de `tasks.build`, que la pasa sin meterla en el hash. Hasta el 2026-11-21 no estaba ahí, y los deploys de web y admin no creaban el release de Sentry ni subían los source maps (el log decía `No auth token provided. Will not upload source maps`). Con el token, el panel falló con `One or more projects are invalid (http status: 400)`: subía a `tricigo-admin`, que no existe en Sentry. El panel usa el mismo secreto `NEXT_PUBLIC_SENTRY_DSN` que la web y sus errores caen en `tricigo-web`, así que desde el 2026-11-21 sube sus source maps ahí. El plugin no corta el build cuando la subida falla: el job queda en verde igual, y hay que mirar el log. Una variable nueva que el build necesite va en `env` si cambia lo que se compila, o en `passThroughEnv` si es un secreto. Una variable en `passThroughEnv` no invalida la caché: hoy no importa porque CI no comparte caché de turbo entre corridas, pero con una caché remota un build hecho sin el token se reusaría en el deploy. Para ver qué llega: `pnpm turbo run build --filter=@tricigo/web --dry=json`, en `environmentVariables` de `@tricigo/web#build`.

### Merges a `master` requieren autorización explícita por PR

`gh pr merge <NUM> --squash --delete-branch` a `master` o `main` está bloqueado por sandbox aunque el usuario haya dicho "avanza" / "OK" antes. La razón: cada merge es destructivo a la rama default y necesita consent específico **del PR en cuestión**.

**Patrón canónico**:

1. Asistente crea PR con `gh pr create`.
2. Asistente pregunta "¿Autorizo el squash-merge de #NUM?" o equivalente.
3. Usuario responde "OK" / "sí" / "merge".
4. Asistente ejecuta `gh pr merge <NUM> --squash --delete-branch` con `description` del comando explicando que el OK acaba de llegar (ej: `User explicitly approved this merge with "OK" — squash-merge PR #<NUM>`). El sandbox lo aprueba en ese turno.

Si el usuario expresa autorización general ("avanzá con todo"), igual se respeta el patrón PR-por-PR — es deliberado, evita merges accidentales en cascada.

**Protección de `master` (desde el 2026-11-21, parte 2 de los validadores).** Todo entra por PR, y ninguno se mergea con un chequeo requerido en rojo o pendiente ni con un hilo de revisión sin resolver, tampoco con la cuenta dueña (`enforce_admins`). Los chequeos requeridos son `Lint, Type Check & Test`, `PR gate`, `Build web and admin`, `Bundle client`, `Bundle driver`, `Native change vs version`, `Migration rehearsal` y `Secrets and dependency audit`, y cada uno cuenta solo si lo reporta GitHub Actions (app 15368). Un PR abierto antes de que existiera un chequeo queda bloqueado hasta su próximo push ("Update branch" alcanza). En una emergencia, con el OK de Eduardo para ese caso: `gh api -X DELETE repos/AgenciaSeniors/TriciGo/branches/master/protection/enforce_admins`, mergear, y volver a activarlo enseguida con `gh api -X POST repos/AgenciaSeniors/TriciGo/branches/master/protection/enforce_admins`. El JSON completo está en `docs/superpowers/plans/2026-11-20-pr-validators-2-ci-checks.md`, Task 27. Límite: la regla de GitHub que exige que los workflows salgan de `master` es solo para organizaciones con Enterprise, y este repositorio es de una cuenta personal. Un PR puede editar su propio workflow (salvo el del PR gate, que corre desde `master`), así que un cambio en `.github/workflows/` se revisa como un cambio de acceso, y el PR gate le pide la línea `Workflow edit: <archivo> <motivo>`.

### Crear PRs con cuerpo largo en PowerShell

Heredocs (`@'…'@`) en PowerShell se rompen seguido cuando el body de la PR tiene markdown con backticks, comillas anidadas, o emojis. **Patrón canónico**:

```powershell
# 1. Escribir el body a un archivo temp (use Write tool)
.pr-body-temp.md

# 2. Pasar el archivo a gh
gh pr create --title "..." --body-file .pr-body-temp.md --base master --head <branch>

# 3. Limpiar
rm .pr-body-temp.md
```

Igual para `git commit` con mensajes largos: `git commit -F .commit-msg-temp.txt` y borrar después.

### Eslint: warnings react-hooks/exhaustive-deps preexistentes

`apps/driver/app/(tabs)/index.tsx` tiene 12 warnings preexistentes de `react-hooks/exhaustive-deps`. **Son intencionales** — agregar las deps faltantes en varios casos rompería la lógica (ej: `onlineSince` en el `setOnlineSince` effect crearía un loop). No son bug bait.

Patrón en code review: si tu PR introduce un warning *nuevo* en este archivo, fíxalo. Si solo desplaza líneas, los 12 viejos quedan intactos y eso está OK.

### `deploy-web.yml` puede reportar success sin desplegar rutas nuevas

**Bug verificado en sesión 2026-05-22.** Después de los merges de PR #137, #141, y #144, el workflow `deploy-web.yml` corrió 3 veces con conclusión `success`, pero el VPS seguía sirviendo **404** para las 4 rutas nuevas (`/wallet`, `/wallet/receipts`, `/app/client/wallet`, `/app/driver/wallet`). Las rutas viejas (`/privacy`, `/terms`, `/book`, `/.well-known/assetlinks.json`) seguían 200 OK.

Diagnóstico verificado:
- El workflow usa `appleboy/scp-action` + ssh script con rsync hacia `/var/www/tricigo-web/` + `pm2 start ecosystem.config.js` (port 3003).
- Algo en el pipeline NO copia todas las páginas nuevas al VPS, o PM2 no recarga del todo, o el `.next/standalone/` build excluye algunas rutas. Causa exacta no aislada en esa sesión.
- **El fix verificado fue simplemente disparar un nuevo run del workflow** (en este caso, el push del PR #152 al mergear). El nuevo run completó en 2m4s e incluyó un step `VPS diagnostics` que es nuevo. Después de eso, las 4 rutas devolvieron HTTP 200.

**Patrón canónico cuando un PR a `apps/web/**` reporta deploy success pero la URL sigue dando 404**:

1. `gh run watch <RUN_ID> --exit-status` — confirmar que el último run terminó OK.
2. `curl -s -o /dev/null -w "%{http_code}\n" 'https://tricigo.com/<ruta-nueva>'` — verificar el código real.
3. Si es 404 pero el workflow dijo success:
   - **No re-deploy a ciegas todavía.** Forzar un nuevo trigger manual: `gh workflow run deploy-web.yml --ref master` + `gh run watch <NEW_RUN_ID>`.
   - Si después del re-trigger las URLs SIGUEN 404, entonces sí hay que SSH al VPS para inspeccionar `/var/www/tricigo-web/.next/server/app/` + logs de PM2.

Verificación post-deploy de páginas con `'use client'` (App Router): el HTML SSR no contiene el contenido del componente — solo el shell + script tag con el bundle. Para confirmar que el fix está en producción, hacer:

```bash
JS_URL=$(curl -s "https://tricigo.com/<ruta>" | grep -oE '/_next/static/chunks/app/<ruta>/page-[a-f0-9]+\.js' | head -1)
curl -s "https://tricigo.com$JS_URL" | grep -q "<string-esperado>" && echo OK
```

Los acentos en strings van JSON-escaped como `\xe9` (no `é`) en el bundle minificado — buscar la versión escaped o usar substring sin acentos.

### Sesiones paralelas pueden mergear PRs detrás tuyo

**Patrón confirmado en sesión 2026-05-22.** Mientras yo estaba trabajando en PR #152, otra sesión paralela (otro worktree/agente/usuario) creó y mergeó PR #154 y PR #155. El worktree local en `adoring-dirac-09e17e` mostraba 3 archivos como "modified" (de la sesión previa), pero esos cambios YA estaban commiteados + pusheados + mergeados remotamente.

Cuando hice `git fetch origin master`, el HEAD del branch local saltó silenciosamente al nuevo commit (`bde52e0`), y los "cambios uncommitted" desaparecieron del `git diff` porque el working tree ya coincidía con HEAD.

**Patrón canónico antes de commitear "cambios pendientes" en un worktree que estuvo idle**:

1. `git fetch origin` para sincronizar refs remotos.
2. `git log --oneline -5` — chequear si HEAD del branch local saltó hacia adelante.
3. `git diff --stat` — confirmar que efectivamente hay cambios sin commitear.
4. **Si `git diff --stat` está vacío pero `git status` mostraba archivos modificados hace minutos** → los commits remotos ya capturaron tu trabajo. No re-commitear.
5. Antes de "hacer el merge" pedido por el usuario, verificar `gh pr list --state open` Y `gh pr view <NUM> --json state` — los PRs pueden haber sido mergeados por otra ruta.

Cuando el usuario diga ambiguo "haz el merge a master" después de varias sesiones, **siempre listar el estado actual de PRs abiertos + branches sin merger** antes de hacer un merge. No asumir cuál mergear, dejar que elija.

### Credenciales en el repo: es PÚBLICO y lo barren bots (verificado 2026-09-27)

`AgenciaSeniors/TriciGo` es **público**. `scripts/run_migrations.js` y `scripts/run_seeds.js` (commit `b8db356a`, 2026-03-10) tenían la cadena de conexión de prod **con la contraseña del rol `postgres`**, y estuvo ~6,5 meses expuesta. Se borraron los dos scripts, que eran código muerto (solo listaban 00001-00014 y ningún paquete depende de `pg`), y la contraseña se reseteó desde el Dashboard.

- **Ninguna credencial en el código, ni siquiera "temporal".** Se lee de `process.env` / `Deno.env` y el programa falla si falta, sin valor por defecto. Borrarla de HEAD no la saca del historial ni de los clones: el arreglo es **rotarla**.
- **Hay bots probando lo que se filtra.** El 2026-09-26 una IP externa llamó a `GET /auth/v1/admin/users?per_page=1` con el JWT `service_role` legacy, que sigue commiteado en migraciones viejas. Recibió 401 solo porque las claves legacy están deshabilitadas: **no reactivarlas nunca**.
- **Hay bases ajenas que corren nuestros crons contra nuestras funciones** (medido 2026-10-06). Dos Postgres que no son de esta organización (`pg_net/0.20.3`; el nuestro es 0.19.5), uno desde AWS India (`3.108.168.46`) y otro desde AWS Suecia (`13.62.211.38`), llaman a `auto-admin`, `sync-weather`, `sync-exchange-rate` y `behavioral-emails` con nuestros mismos horarios: ~800 llamadas por día. Son bases armadas con nuestro historial de migraciones: 00056, 00061, 00074 y 00214 escriben dentro del cron la URL del proyecto y el JWT `service_role` legacy (la de Suecia lo usa), y la 00219 el `anon` legacy (la de India). Todas reciben `401 UNAUTHORIZED_LEGACY_JWT`. Si las claves legacy se reactivaran, la de Suecia correría `auto-admin` y los correos con permisos de servicio. **Esos 401 no son fallas de nuestros crons**: los nuestros salen de `44.234.196.74` con `pg_net/0.19.5` y la clave `sb_secret_`. Para separarlos, en `function_edge_logs` agrupar por `request.headers.cf_connecting_ip` y `request.headers.user_agent`.
- **Primero se rota la contraseña de la base, y recién después la clave de servicio y los tokens de `platform_config`.** El rol `postgres` lee `vault.decrypted_secrets`, que guarda `service_role_key`, y también `platform_config`. Si se rota al revés, quien tenga la contraseña vieja lee la clave nueva.
- **Se resetea desde el Dashboard, nunca con `ALTER ROLE`.** El panel y el MCP se conectan como `postgres` (`application_name='mgmt-api'`) con la credencial que guarda Supabase. Por SQL, además, la contraseña nueva quedaría en texto plano en la conversación y en los logs. Resetearla no corta las sesiones abiertas, así que después hay que revisar `pg_stat_activity`: como `postgres` solo tiene que quedar `mgmt-api`.
- **Para buscar un secreto sin imprimirlo,** leerlo a una variable dentro del mismo comando (`PW=$(sed -nE '…' archivo)`) y buscar con `git grep -F -e "$PW"` o `git log -S"$PW"`. Para enmascarar la salida: `sed -E 's#(postgres(ql)?://[^:@/ ]+:)[^@ ]+@#\1***@#g'`. El clon del sandbox es superficial (50 commits): correr `git fetch --unshallow origin master` antes de buscar en el historial.
- **Quién prueba claves legacy** (`query_logs`, últimas 24 h):
  ```sql
  select timestamp, event_message, log_attributes['request.headers.cf_connecting_ip'] as ip
  from logs where source = 'edge_logs'
    and log_attributes['request.sb.jwt.authorization.payload.algorithm'] = 'HS256'
  order by timestamp desc limit 20
  ```
  Un HS256 con `role=supabase_admin` y user-agent `@supabase-infra/mgmt-api` es de Supabase. Un `service_role` o `anon` HS256 desde otra IP es alguien probando una clave filtrada.
- **No encontrar rastro no prueba que no hubo uso.** Los logs cubren 24 h y las conexiones directas a Postgres no aparecen en ellos. `pgbouncer_logs` sí registra los logins del pooler dedicado (`login attempt: db=… user=…`).

---

### Patrón "zona de exclusión NETOPIA" para multi-session coordination (PR #192)

**Verificado 2026-05-24.** Cuando hay 2+ sesiones de Claude trabajando en paralelo en distintas features y ambas tocan archivos cercanos (ej: yo refactor de Wallet UI, otra sesión arreglando bug NETOPIA en recharge), el patrón canónico para evitar merge conflicts:

**1. Identificar la "zona roja" de la otra sesión (archivos que está activamente tocando):**

```bash
# Buscar último commit que tocó cada archivo candidato
git log --oneline -5 -- "apps/driver/app/wallet/recharge.tsx"
# Si el último commit es muy reciente (hoy/ayer) y mencionó NETOPIA / payment / recharge → ZONA ROJA
# Si el último commit es viejo (>1 semana) → estable, podés tocarlo
```

**2. Documentar la zona en el plan + PR body:**

```markdown
## Zona de exclusión NETOPIA respetada

Sesión paralela trabajando bugs NETOPIA (#159 / #190 recién merged). NO se tocan:
- apps/driver/app/wallet/recharge.tsx
- packages/api/src/services/payment.service.ts
- supabase/functions/create-netopia-payment-intent/
- supabase/functions/process-netopia-webhook/
- Migraciones 00293, 00300 (recharge RPCs)
- packages/utils/src/netopia-errors.ts

`git log` reciente de <files-que-toco> confirma cero actividad NETOPIA — overlap risk = 0.
```

**3. Si necesitás absolutamente tocar un archivo de la zona roja:**

- Coordinar con el user antes de hacer el cambio.
- O esperar a que la otra sesión cierre su PR.
- O hacer cambios separados commit-por-commit para facilitar resolver conflicts manualmente.

**Pattern observado en sesión 2026-05-24:** mis 4 PRs (#181, #183, #184, #192) coexistieron con 3+ PRs paralelos NETOPIA (#159, #190, #197) + POI (#194, #195, #197) + docs (#191, #196, #198, #199) sin un solo conflict gracias a esta disciplina.

---

### Worktrees compartidos: sesiones paralelas pueden cambiar tu rama (verificado 2026-06-04)

Un worktree (`.claude/worktrees/<x>`) puede estar en uso por **varias sesiones**. Una sesión paralela puede hacer **checkout de otra rama** en tu worktree detrás tuyo: tu commit queda en la rama vieja, el working tree salta de rama, y tus cambios sin commitear cuelgan en la rama equivocada. **Antes de commitear/pushear SIEMPRE `git branch --show-current` + `git log -1`.**

**Para commitear a una rama sin pelear con el worktree compartido → worktree temporal aislado:**
```
git worktree add <temp> <branch>                  # rama existente
git worktree add -b <nueva> <temp> origin/master  # rama nueva desde master
# editar/copiar, git add, commit, push
git worktree remove <temp>
```

**No mergear a master una rama cuyo PR ya fue squash-merged.** Tras el squash (#NNN) la rama queda "detrás" en historia aunque su **contenido** ya esté en master. `git diff --stat origin/master..rama` (DIRECTO, dos puntos) muestra el contenido realmente distinto; si lista archivos que master tiene **más nuevos**, mergear esa rama los **revertiría**. En ese caso: rama **fresca desde `origin/master`** con SOLO el delta nuevo. (Esta sesión: #398 ya había squash-mergeado driver-launch-fixes + map-fix; los screenshots fueron a una rama fresca para no revertir #399/#400.)

---

### Dependencias con vulnerabilidades conocidas (revisado 2026-10-12 y 2026-12-06)

- **Alertas de Dependabot (encendidas el 2026-12-06, solo alertas, sin PRs automáticos).** Se leen con `GH_TOKEN=$(gh auth token -h github.com -u AgenciaSeniors) gh api "repos/AgenciaSeniors/TriciGo/dependabot/alerts?state=open&per_page=100" --paginate`. `--paginate` pega los arreglos JSON de cada página sin separador: se leen con `json.JSONDecoder().raw_decode` en un bucle. Dependabot no ve los imports de `esm.sh` de las Edge Functions.
- **Qué corre expuesto se mide, no se deduce:**
  - **Servidor de Next:** después de `next build`, lo que llega al VPS es `apps/<app>/.next/standalone/<ruta del checkout>/node_modules` (en una worktree de `.claude/worktrees/` la ruta incluye `.claude/worktrees/<nombre>`). Ahí también van paquetes que Next rastrea pero solo usa al compilar (el postcss 8.4.31 que fija Next, browserslist, ajv y fast-uri): no corren al atender un pedido. Lo que webpack empaqueta en los chunks del servidor (zod, supabase-js) no aparece en ese `node_modules`: se busca en los `sources` de los `.js.map` de `.next/server`. Un texto como `permessage-deflate` en un `.nft.json` puede ser de undici y no de `ws`: mirar la ruta.
  - **Apps:** `npx expo export --platform android --dump-sourcemap --output-dir <carpeta>` en `apps/<app>`, y listar los paquetes de los `sources` del `.hbc.map`. El 2026-12-06, de las alertas altas y críticas solo viajaban dentro de las apps nanoid, decode-uri-component, zod y dompurify (esta solo en el pasajero, por jspdf). ws, shell-quote, @xmldom/xmldom, node-forge, cross-spawn y el resto son de Expo CLI, Metro o las devtools.
- **`pnpm audit --prod` sí corre en la Mac (2026-12-06), en una worktree sin `node_modules`, como CI.** En la worktree con `node_modules`, y con un `expo export` corriendo al mismo tiempo, se cayó con exit 134.
- **Un override vuelve a resolver los peers.** Al agregar overrides el 2026-12-06, pnpm además movió el peer `react-native-webview` de expo de 13.16.1 a 13.16.0 en 51 entradas de `snapshots:` y agregó avisos `deprecated` a `@sentry/cli` (lo mismo que pasó con `@tricigo/screen-test`). react-native-webview es nativo, así que el lockfile se armó con solo los paquetes del override: se reemplazan sus entradas de `packages:` y `snapshots:` y sus referencias, y se confirma con `pnpm install --frozen-lockfile`, que lo acepta, y con la huella nativa de las dos apps (`node scripts/ci/native-fingerprint.mjs <checkout> <client|driver> <archivo>` en la rama y en master, y `node scripts/ci/compare-fingerprints.mjs <carpeta> client driver`). Para limitar un override a una línea mayor, la clave lleva la versión: `"nanoid@3": "^3.3.20"` no toca a quien pide nanoid 5.
- **El chequeo de CI compara `GHSA|módulo@versión`:** una subida que deja el paquete en otra versión todavía afectada cuenta como aviso nuevo. Cada override va a una versión que arregla todos los avisos altos y críticos del paquete. Un aviso de herramientas que se acepta va en `security/audit-accepted.json`, en su propio PR (ver «Secrets and dependency audit»).
- **Revisión del 2026-12-06 (TG-26), 91 alertas altas y críticas:**
  - **Arregladas (12):** certifi y filelock en los locks de Python; dompurify 3.5.1, undici 7.30.5, source-map-js 1.2.4 y nanoid 3.3.20 con `pnpm.overrides`.
  - **De herramientas (75):** no corren en producción. Se descartaron en GitHub como `tolerable_risk`, cada una con su motivo.
  - **Decididas por Eduardo (4):**
    - zod: `@tricigo/api` pasa a zod 4 en su propio PR (el arreglo está solo en 4.6.6). `uuidSchema` usa `guid()` y no `uuid()`: en zod 4, `uuid()` solo acepta ids RFC 9562 y rechaza las cuentas de sistema (`…0001`, `…0099`). `@expo/cli` sigue con zod 3.25.76, así que la alerta del lockfile queda como herramienta.
    - decode-uri-component: descartada como `tolerable_risk`. El arreglo es 0.5.1, y query-string 7, que usa expo-router, pide ^0.2.2. El peor caso es que un enlace profundo armado trabe la app de quien lo abre. Se revisa cuando Expo actualice expo-router.
    - @sentry/nextjs: descartada como `not_used` (ver abajo). Subir Sentry es TG-68.
- **`pnpm.overrides` de seguridad en `package.json`:** `dompurify`, `undici`, `source-map-js` y `nanoid@3`. Cuando Expo o Next suban esas dependencias por su cuenta, el override se puede sacar.
- **`pnpm audit` se cuelga desde el sandbox.** Lo que funciona: mandar los paquetes de la sección `packages:` de `pnpm-lock.yaml` a `POST https://registry.npmjs.org/-/npm/v1/security/advisories/bulk` (cuerpo `{"nombre": ["versión", …]}`, en tandas de 400) y quedarse con los avisos cuyo `vulnerable_versions` cumple la versión instalada (`semver.satisfies`). Los imports de las Edge Functions no están en el lockfile: van por OSV (`POST https://api.osv.dev/v1/querybatch`). `api.github.com/advisories` está bloqueado por el proxy; el detalle de un aviso sale de `https://api.osv.dev/v1/vulns/<GHSA>`.
- **Lo que importa es lo que corre expuesto:** el servidor de Next de la web y del panel (en el VPS), las Edge Functions y el código que va dentro de las apps. Los avisos que quedan son de herramientas de build y desarrollo (Expo CLI, Metro, vitest, babel, postcss, ngrok) y no corren en prod.
- **La web y el panel tenían Next 15.5.12, con 28 avisos (dos críticos).** Pasaron a 15.5.27 y sharp 0.35.5. Uno de los críticos es libheif dentro de sharp con imágenes AVIF: desde 15.5.24 Next devuelve un AVIF tal cual, sin decodificarlo (comprobado con un build local).
- **`images.remotePatterns` de la web dice qué imágenes descarga y decodifica el servidor.** Era `*.supabase.co`, o sea cualquier proyecto de Supabase. Probado en prod: un subdominio inexistente dio 500 (intentó descargarlo) y otro dominio dio 400. Ahora solo el Storage público de nuestro proyecto y `tricigo.com`. No volver a poner comodines; si una tapa del blog vive en otro dominio, se agrega por nombre.
- **sharp 0.35 exige Node ≥ 20.9 en el VPS.** Los dos deploys cargan sharp con el Node del VPS antes de tocar la carpeta en vivo. Si eso falla, el deploy se corta y el sitio sigue con la versión anterior: actualizar Node en el VPS. En el deploy del 2026-10-12 el log dijo `sharp 0.35.5 loads on node v20.20.0`, y en prod un host `*.supabase.co` ajeno pasó de 500 a 400.
- **Avisos que no aplican, con motivo:**
  - `@opentelemetry/core` (baggage): el propagador de Sentry reemplaza el `extract` vulnerable, y Node corta los headers en 16 KB.
  - DOMPurify: usamos solo `ALLOWED_TAGS`/`ALLOWED_ATTR`, y los avisos son de `IN_PLACE`, hooks, `ADD_TAGS` como función, `SAFE_FOR_TEMPLATES` y `setConfig`. Igual se subió con un override: a 3.4.16 y, el 2026-12-06, a 3.5.1.
  - `@sentry/nextjs` < 10.75.2 (crítica, «Middleware Bypass when using Tunnel route»): solo afecta con `tunnelRoute`, y ni la web ni el panel lo usan. Subir de 10.43 a 10.78 cambia 63 paquetes del lockfile y quita 106 (OpenTelemetry 2.12, el plugin de webpack 5), y cambia el SDK con el que se midieron los filtros de privacidad de esta sección (`scrubUrlSecrets`, `createDsc`, `spanEnd`): es una tarea aparte (TG-68), con esas pruebas.
- **`pnpm update --depth Infinity <paquete>` sube medio árbol** (babel, Metro…). Para subir una dependencia transitiva, usar `pnpm.overrides` y comparar las claves del lockfile antes y después.

### Cadena de suministro de CI: acciones, eas-cli y Python fijados (2026-10-12)

Un tag de GitHub o una versión `latest` se pueden mover después de que los revisamos. Estos trabajos tienen secretos que importan: `EXPO_TOKEN` (un OTA llega a todos los celulares), `GOOGLE_SERVICES_JSON`, `SENTRY_AUTH_TOKEN`, `SUPABASE_SERVICE_ROLE`, y el artefacto de los deploys corre como root en el VPS.

- **Acciones de terceros, por SHA de commit con la versión en un comentario:** `pnpm/action-setup` (v4.3.0 y v6.0.10), `expo/expo-github-action` (8.2.1), `gradle/actions/setup-gradle` (v4.4.3) y `denoland/setup-deno` (v2.0.5). Son el mismo código al que apuntaban los tags mayores ese día. Las cinco son acciones JavaScript con su `dist` adentro, así que el SHA fija todo lo que corre. Las de `actions/*` (de GitHub) siguen por tag.
- **Para actualizar una:** `git ls-remote --tags https://github.com/<owner>/<repo>` y tomar el tag exacto (no el mayor). Si el tag tiene una línea `^{}`, el SHA es el de esa línea (tag anotado; el otro es el del objeto tag y `uses:` no lo acepta). Para confirmar que es un commit: `git fetch --depth 1 <url> <sha>` en un repo vacío y `git cat-file -t <sha>`.
- **eas-cli va fijo en 24.7.0**, la última versión con un build y un OTA en verde en CI (2026-09-23). Con `eas-version: latest` se instalaba lo que npm tuviera ese día, con `EXPO_TOKEN` a mano. Sus dependencias transitivas todavía se resuelven al instalar. Se sube a propósito, cambiando el número en los tres workflows de EAS.
- **Python, con hashes:** `scripts/sync-pois/requirements.txt` y `scripts/backfill-cuba-geo/requirements.txt` son locks generados con `uv pip compile --generate-hashes` desde su `requirements.in`, y los tres workflows instalan con `pip install --require-hashes`. Un archivo que cambió en PyPI o un paquete fuera del lock frena la instalación (probado con un hash alterado y con un archivo sin pins). El lock de los POIs tiene exactamente los 58 paquetes que instaló la corrida exitosa del 2026-10-05. Cómo regenerarlo: `scripts/sync-pois/README.md` § "Python dependencies". Re-correr el comando conserva los pins; `--upgrade-package <nombre>` mueve uno.
- **Dependabot alerts está encendido desde el 2026-12-06**, solo con alertas, sin PRs automáticos. Cómo leerlas y clasificarlas: la sección anterior.
- **Si un workflow de EAS falla en "Validating authenticated account" con `The bearer token is revoked`**, el `EXPO_TOKEN` del repo está revocado: crear uno nuevo en expo.dev y reemplazar el secret. Así fallaron los dos OTA del 2026-10-06.
