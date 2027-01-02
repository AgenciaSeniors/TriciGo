# Local, celular y emulador

> Parte de [`CLAUDE.md`](../../CLAUDE.md), que tiene las reglas de siempre y el índice. Una lección nueva de este tema va aquí, con su título en ese índice.

### Conceptos base — `localhost` vs IP LAN

| URL | Funciona desde | Por qué |
|---|---|---|
| `http://localhost:8081` | Solo **esta misma PC** (browser, iOS Sim, Android Emulator con `adb reverse`) | Loopback interface (`127.0.0.1`), inaccesible desde otros dispositivos. |
| `http://192.168.x.x:8081` | Cualquier dispositivo en la **misma Wi-Fi** | IP LAN de la PC. |
| `exp://192.168.x.x:8081` | Dev client de TriciGo en el celu | Mismo que arriba pero con esquema `exp://` que abre el dev client. |

**Para conectarse desde el celu siempre se usa la IP LAN, nunca `localhost`.** PC y celu deben estar en la misma SSID (cuidado con redes "guest" o 5G/2.4G aisladas en algunos routers). Obtener IP en Windows: `Get-NetIPAddress -AddressFamily IPv4 -PrefixOrigin Dhcp` (PowerShell).

### Levantar Metro de forma limpia (Windows / PowerShell)

```powershell
# 1. Verificar si 8081 ya está tomado
netstat -ano | Select-String ":8081\s+.*LISTENING"

# 2. Identificar el proceso (si imprimió algo, copiá el PID)
(Get-CimInstance Win32_Process -Filter "ProcessId=<PID>").CommandLine

# 3. Matar (solo si confirmaste que es un Metro huérfano de otra sesión)
Stop-Process -Id <PID> -Force

# 4. Limpiar caches Metro/Expo (opcional pero ayuda en bundles raros)
Remove-Item -Recurse -Force "$env:LOCALAPPDATA\Temp\metro-*" -EA SilentlyContinue
Remove-Item -Recurse -Force "$env:LOCALAPPDATA\Temp\haste-map-*" -EA SilentlyContinue
Remove-Item -Recurse -Force C:\Users\Eduardo\TriciGo\apps\client\.expo -EA SilentlyContinue

# 5. Arrancar (usar --dev-client siempre que el celu tenga el dev client APK,
#    NO usarlo si el plan es Expo Go)
cd C:\Users\Eduardo\TriciGo\apps\client
npx expo start --dev-client --port 8081 --clear
```

### Después de renombrar o mover la carpeta del repo: reinstalar las dependencias (verificado 2026-12-12)

pnpm enlaza los paquetes del monorepo (`node_modules/@tricigo/*`) con junctions de Windows que guardan la ruta absoluta. Después de renombrar la carpeta (de `C:\SENORES` a `C:\SENiORS`), las pruebas fallaban con `Cannot find module '@tricigo/screen-test/native'`: el junction seguía apuntando a la ruta vieja (`(Get-Item <ruta>).Target` lo muestra). Si la worktree dice `fatal: not a git repository`, primero `git worktree repair <ruta nueva>` desde el checkout principal. Después, en cada checkout y worktree:

```bash
CI=true corepack pnpm@9.15.4 install --frozen-lockfile --prefer-offline --config.confirmModulesPurge=false
```

Sin `CI=true`, pnpm pregunta si borra los `node_modules`, no recibe respuesta y termina con código 0 sin rehacer nada. Tarda unos 2 min con la caché llena, y el lockfile no cambia.

### Worktrees frescos: copiar `.env` antes de levantar Metro (verificado 2026-05-28)

**Bug verificado.** Al levantar Metro desde un worktree recién creado (`.claude/worktrees/<nombre>`), las apps cargan pero **el mapa crashea** (`MapboxConfigurationException: requires a valid access token`) y **no conectan al backend** (login/datos fallan).

**Causa raíz:** los `.env` de `apps/client` y `apps/driver` están **gitignored**, así que un worktree fresco NO los tiene (los worktrees solo checkoutean archivos *tracked*). Toda la config de runtime vive ahí: `EXPO_PUBLIC_MAPBOX_TOKEN`, `EXPO_PUBLIC_SUPABASE_URL`, `EXPO_PUBLIC_SUPABASE_ANON_KEY`, `EXPO_PUBLIC_SENTRY_DSN`, `EXPO_PUBLIC_POSTHOG_API_KEY`, `EXPO_PUBLIC_DEMO_MODE/CITY`. Esos valores también están en `eas.json` (`build.base.env`) **pero solo se inyectan en `eas build`, NUNCA en `npx expo start`** — en local Expo los carga del `.env`. Sin `.env`, Metro inlinea cada `EXPO_PUBLIC_*` como **vacío** → token Mapbox vacío + Supabase URL vacía → apps rotas.

**Fix canónico (antes de levantar Metro en un worktree):**
```powershell
$main = "C:\Users\Eduardo\TriciGo"
$wt   = "C:\Users\Eduardo\TriciGo\.claude\worktrees\<nombre>"
Copy-Item "$main\apps\client\.env" "$wt\apps\client\.env" -Force
Copy-Item "$main\apps\driver\.env" "$wt\apps\driver\.env" -Force
# luego arrancar Metro normalmente
```
El `.env` copiado queda gitignored (no ensucia `git status`). **Verificación:** el output de Metro debe imprimir `env: load .env` seguido de `env: export EXPO_PUBLIC_MAPBOX_TOKEN ... EXPO_PUBLIC_SUPABASE_URL ...`. Si esa línea NO aparece, el `.env` falta y el mapa va a crashear.

**Diagnóstico si reaparece:** el driver crashea inmediato (su home es mapa); el cliente blanquea/crashea al abrir una pantalla con mapa. Confirmar en el crash buffer:
```powershell
$adb = "$env:LOCALAPPDATA\Android\Sdk\platform-tools\adb.exe"
& $adb logcat -d -b crash -t 80 -v time | Select-String "Mapbox|tricigo"
# → MapboxConfigurationException ... requires ... a valid access token
```

**Levantar los 2 Metros a la vez (cliente 8081 + driver 8082):** limpiar el cache **una sola vez** antes (`Remove-Item ... metro-* / haste-map-*`) y arrancar **sin `--clear`** en ambos — dos `--clear` simultáneos chocan por `metro-cache\<n>` y tiran `EPERM, Permission denied` (uno de los dos Metro muere al boot). Verificado 2026-05-28.

> Nota: `google-services.json` también es gitignored y falta en worktrees frescos. **CORRECCIÓN (verificado 2026-08-21): NO es benigno para el dev client.** Sin ese archivo, `expo-updates runtimeversion:resolve` falla al parsear el config y **Metro no puede servir el manifest**: el celu pide y Metro responde error (`Could not parse Expo config: android.googleServicesFile`), la app queda en el splash para siempre. Copiarlo junto con el `.env`:
> ```powershell
> Copy-Item "$mainpps\client\google-services.json" "$wtpps\client\google-services.json" -Force
> ```

### El watcher de Metro puede morir en silencio: `Bundled (1 module)` eterno (verificado 2026-08-21)

**Síntoma:** editás archivos, relanzás la app, y los cambios NO llegan — sin error alguno. **La firma inconfundible:** cada rebuild de Metro dice `Bundled ...ms (1 module)`. Un edit real recompila decenas de módulos; "1 module" repetido = el watcher dejó de ver el disco y Metro sirve su snapshot viejo para siempre. Costó ~4 rondas de "probá ahora" fantasma en un worktree bajo `.claude/worktrees/` (Windows, sin Watchman).

**Verificación decisiva (antes de pedirle al usuario que pruebe NADA):** comparar el disco contra lo que Metro SIRVE:
```bash
grep -c "<marker-del-cambio>" <archivo-editado>   # disco
curl -s "http://localhost:8081/node_modules/expo-router/entry.bundle?platform=android&dev=true&minify=false" | grep -c "<marker-del-cambio>"   # servido
```
Si disco>0 y servido=0 → watcher muerto. **Fix: matar Metro y relanzarlo** (el arranque re-crawlea el disco; el transform cache hace que el rebuild sea rápido). Regla operativa: tras CADA edit destinado al celu, verificar el bundle servido con el grep — nunca inferir entrega del "éxito" del edit.

**Trampa hermana (parches scripteados):** un script Python que hace `assert s.count(old)==1` pero olvida el `s.replace(...)` reescribe el archivo idéntico e imprime éxito. Blindaje: `s2=s.replace(old,new); assert s2!=s` + `grep` del marker nuevo en el archivo después de cada parche.

#### Lo mismo aplica a `apps/web`, pero el archivo se llama `.env.local` (verificado 2026-07-19)

**Ojo con el nombre:** cliente y driver usan `.env`; **web usa `.env.local`** (convención de Next.js, gitignored por `.gitignore:35`). Copiar el archivo equivocado no hace nada.

```powershell
Copy-Item "C:\Users\Eduardo\TriciGo\apps\web\.env.local" "<worktree>\apps\web\.env.local" -Force
```

Contiene `NEXT_PUBLIC_SUPABASE_URL` / `_ANON_KEY` (los que rompen todo), más `NEXT_PUBLIC_MAPBOX_TOKEN`, `NEXT_PUBLIC_POSTHOG_*`, `NEXT_PUBLIC_SENTRY_DSN` y `SENTRY_AUTH_TOKEN`/`ORG`/`PROJECT`.

**Verificación al bootear:** Next debe imprimir `- Environments: .env.local`. **Si esa línea NO aparece, el archivo falta** — es el equivalente al `env: load .env` de Metro.

**Síntoma sin el archivo (medido, no deducido):** `getEnvVar` en `packages/api/src/client.ts` **lanza** `Missing environment variable: SUPABASE_URL`, el error boundary lo atrapa y la página muestra **"Algo salió mal — Ha ocurrido un error inesperado"**.

> **La trampa:** el servidor igual responde **`GET /recargar 200`**. Un chequeo con `curl` dice que la página está sana; el fallo solo se ve **abriéndola**. No confundir esto con un bug de la feature ni con un feature flag apagado.

### Tres caminos para testear desde el celu

**A. Dev client APK ya instalado (lo más común)** — Buscar en el celu el icono "TriciGo" o "TriciGo (Dev)". Abrirlo, "Enter URL manually", `exp://192.168.x.x:8081`, reload. Funciona TODO (Mapbox, NETOPIA WebBrowser, Sentry, expo-dev-client). El proyecto importa varios módulos nativos así que esto es el camino canónico para QA real.

**B. Necesita un APK nuevo (CI cloud)** — el repo tiene workflow `android-dev-client-client.yml` que compila el APK en GitHub Actions:
```powershell
gh workflow run android-dev-client-client.yml --ref master
gh run list --workflow=android-dev-client-client.yml --limit 1   # ver run id
gh run download <RUN_ID> --name client-dev-client-apk
```
~10-15 min, después se pasa el `.apk` al celu, instalar con "fuentes desconocidas" habilitado.

**C. Build local con EAS** — `npx eas-cli build --profile development --platform android`. Compila en la nube de Expo (10-20 min), devuelve URL de descarga. Requiere cuenta Expo (gratis).

**D. Expo Go (limitado, NO recomendado)** — Expo Go no soporta los módulos nativos del proyecto: `@rnmapbox/maps`, `@sentry/react-native`, `expo-dev-client`, `expo-task-manager` (FD1 background location). Si lo usás, se pueden probar Perfil, Configuración, búsqueda de direcciones, recorte de foto, idiomas; **falla** el mapa. NETOPIA payments técnicamente cargarían la hosted page en WebBrowser (no requiere SDK nativo desde PR #165 — Stripe SDK fue removido), pero el return URL universal-link post-pago no resuelve al `host.exp.exponent` de Expo Go → el flow no cierra limpio. Levantar con `npx expo start --port 8081` (sin `--dev-client`).

### Dev client del pasajero en el simulador de iOS, con Xcode 27 (verificado 2026-12-06, TG-66)

En el Mac se puede compilar el dev client y probarlo en el simulador sin EAS. `npx expo prebuild -p ios` en `apps/client` genera `ios/`, que está en `.gitignore`: todo lo de abajo son cambios locales que no se commitean.

- **CocoaPods** falla con un error de codificación si la terminal no está en UTF-8: `LANG=en_US.UTF-8 LC_ALL=en_US.UTF-8 pod install`.
- **Xcode 27 rechaza los pods con un deployment target menor que iOS 15**, y expo-router usa una API de iOS 16 (`subtitle`). En el `post_install` del `Podfile`, subir a `16.0` el `IPHONEOS_DEPLOYMENT_TARGET` de cada target de los pods que esté por debajo, y lo mismo en el target de la app (`TriciGo.xcodeproj`).
- **iOS 27 cierra al abrir una app compilada con su SDK que no usa escenas (UIScene).** Para el simulador alcanza con un `SceneDelegate` en `AppDelegate.swift` y `UIApplicationSceneManifest` en `Info.plist`. Visto solo en el simulador: cuando EAS pase a compilar con Xcode 27, un build de tienda sin escenas podría cerrarse igual en iOS 27.
- **Abrir una pantalla por deep link:** primero el dev client (`exp+tricigo-client://expo-development-client/?url=http%3A%2F%2F127.0.0.1%3A<puerto>`) y después la ruta. Un deep link que llega mientras la app arranca lo pisa la redirección al login: volver a abrirlo cuando aparece el login. Las rutas de `app/refer/` no piden sesión.

### Troubleshooting de conexión celu ↔ Metro

| Síntoma | Diagnóstico | Fix |
|---|---|---|
| "No se puede conectar al servidor de desarrollo" | Celu y PC en redes Wi-Fi distintas (5G "guest" vs 2.4G principal) | Asegurar misma SSID. Hacer ping a la IP de la PC desde el celu. |
| Metro inicia pero el dev client no conecta | Firewall de Windows bloquea 8081 | Permitir Node.js en el firewall, o `New-NetFirewallRule -DisplayName "Metro 8081" -Direction Inbound -Protocol TCP -LocalPort 8081 -Action Allow` (admin) |
| Metro dice `Waiting on http://127.0.0.1:8081` (loopback solo) | Modo host no detectado | Agregar `--host lan` al comando |
| Bundling se queda colgado a mitad de camino | Cache corrupto | Reiniciar con `--clear` y limpiar `$env:LOCALAPPDATA\Temp\metro-*` |
| Otra Metro huérfana ocupa el puerto | `netstat` muestra LISTENING + PID | `Stop-Process -Id <PID> -Force` (verificar primero que es un Metro de otro worktree) |
| El celu abre la URL pero muestra JSON o "Welcome to Expo" | Se está abriendo en el browser, no en el dev client | Usar el esquema `exp://`, no `http://`. O escanear el QR con la app TriciGo, no con la cámara genérica. |
| `taskkill /PID <X> /F` (CMD) si PowerShell falla por permisos | Comando alternativo para matar procesos | Funciona desde CMD normal sin admin |

### ADB Wireless Debugging (camino canónico verificado)

Cuando el usuario activa "Depuración inalámbrica" en el celu y ya pareó la PC al menos una vez (Android 11+), no hace falta cable ni firewall LAN. **Usar `adb reverse` para que el celu acceda a Metro vía `localhost:8081` por el túnel adb.** Esto evita problemas de Wi-Fi guest/aislada y NO requiere abrir puerto en firewall.

`adb` no suele estar en PATH en Windows; la ruta canónica es:
```
C:\Users\Eduardo\AppData\Local\Android\Sdk\platform-tools\adb.exe
```

Flujo (PowerShell):
```powershell
$adb = "$env:LOCALAPPDATA\Android\Sdk\platform-tools\adb.exe"

# 1. Listar dispositivos (debe aparecer "<IP>:<puerto> device")
& $adb devices

# 2. Si no aparece: el usuario abre Configuración > Opciones de desarrollador > Depuración inalámbrica.
#    Para vincular por primera vez: tap "Vincular dispositivo con código de vinculación".
#    El celu muestra <IP_PAIR>:<PUERTO_PAIR> + código de 6 dígitos.
& $adb pair <IP_PAIR>:<PUERTO_PAIR>   # te pide el código
# Después el menú principal de Wireless debugging muestra OTRA <IP>:<PUERTO> de conexión:
& $adb connect <IP>:<PUERTO>

# 3. Establecer reverse — el celu accede a localhost:8081 (puerto del Metro de la PC)
& $adb -s <IP>:<PUERTO> reverse tcp:8081 tcp:8081
& $adb -s <IP>:<PUERTO> reverse --list   # debe mostrar "host-XX tcp:8081 tcp:8081"

# 4. Verificar conectividad celu→Metro
& $adb -s <IP>:<PUERTO> shell 'curl -s http://localhost:8081/status'
# debe imprimir: packager-status:running

# 5. Forzar abrir el dev client en un proyecto específico (resetea URL cacheada)
& $adb -s <IP>:<PUERTO> shell "am force-stop app.tricigo.client"
& $adb -s <IP>:<PUERTO> shell 'am start -W -a android.intent.action.VIEW -d "exp+tricigo-client://expo-development-client/?url=http%3A%2F%2Flocalhost%3A8081" app.tricigo.client'
```

**Esquemas custom del dev client TriciGo Cliente** (sacados de `app.json` + `dumpsys package`):
- `exp+tricigo-client://expo-development-client/?url=...` — abrir un proyecto en el dev client (MainActivity)
- `tricigo://...` — deep links de la app real
- `expo-dev-launcher://` — abre la pantalla nativa para ingresar URL (AuthActivity)

El driver tendría su propio package (`app.tricigo.driver`) — verificar su scheme con `dumpsys package app.tricigo.driver | grep Scheme`.

### "Pantalla en blanco" — protocolo de diagnóstico

Si el celu carga el dev client y queda en blanco/splash sin renderizar la app, **NO asumir** problema de RN runtime. Primero ver si Metro recibió la request del bundle:

1. **Tail del log de Metro.** Si está estático en "Waiting on http://localhost:8081" sin requests entrantes → el celu no se conectó. Causas: URL cacheada inválida en dev launcher, `adb reverse` no aplicado, o el celu intenta una IP/host viejo. Fix: lanzar app con intent explícito (paso 5 arriba).

2. **Si Metro empezó a bundlear y muestra `Bundling failed`** + `Unable to resolve "@tricigo/X/Y"` → es un import roto. Causa típica: el archivo existe en `packages/X/src/Y.tsx` pero NO está en el `exports` map de `packages/X/package.json`. Los packages monorepo de TriciGo (`@tricigo/ui`, `@tricigo/api`, etc.) usan `exports` map estricto, lo que **bloquea** cualquier subpath no listado. Fix: agregar `"./Y": "./src/Y.tsx"` al `exports`, **reiniciar Metro con `--clear`** (no basta con reload — el resolver cachea exports).

3. **Si Metro bundleó OK** y Metro_log muestra `Bundled <ms>ms (<N> modules)` pero la pantalla sigue en blanco → ahora sí, error JS runtime. Capturar logcat filtrado:
   ```powershell
   $pid = (& $adb -s <IP>:<PUERTO> shell "pidof app.tricigo.client").Trim()
   & $adb -s <IP>:<PUERTO> logcat -d --pid=$pid -t 400 -v brief | Select-String "ReactNativeJS|FATAL|JSException"
   ```
   Buscar `FATAL`, `JavaScript Error`, `Exception` o stacks. Reportar al usuario con el error.

### Pull en otros worktrees después de mergear cambios mobile que dev client necesita

**Patrón observado 2026-05-24.** Cuando el dev client de Expo está corriendo Metro desde un worktree distinto al que tiene los archivos nuevos (caso típico cuando trabajamos en worktree `sleepy-blackwell-X` pero Metro está en `adoring-dirac-X`), hay dos opciones para que el dev client testee el fix sin esperar al merge:

**Opción A — Copiar archivos al worktree de Metro temporalmente:**
```bash
cp "$SRC/apps/driver/app/app/driver/wallet.tsx" "$DST/apps/driver/app/app/driver/wallet.tsx"
mkdir -p si hace falta
```
Metro detecta los archivos via fast-refresh. Para rutas NUEVAS (file additions), suele necesitar force-stop + relaunch del dev client:
```bash
adb shell am force-stop app.tricigo.driver
adb shell 'am start -W -a android.intent.action.VIEW -d "exp+tricigo-driver://expo-development-client/?url=http%3A%2F%2Flocalhost%3A8081" app.tricigo.driver'
```
Después del merge a master, **borrar las copias** (`rm -rf` los directorios temporales) — porque cuando el worktree de Metro haga `git pull` o `git switch`, los archivos van a venir cleanly desde master y las copias quedarían como "untracked" o conflicto.

**Opción B — Esperar al merge + git pull en worktree de Metro:**
Más limpio pero más lento. Si la branch del worktree de Metro está en otro feature, hay que decidir si mergear master primero o esperar.

Recomendación: **Opción A para testing rápido + cleanup post-merge**.

### `Remove-Item` de PowerShell falla silenciosamente con archivos tracked en git — usar `git rm`

**Verificado 2026-05-24.** `Remove-Item -Force <path>` en PowerShell sobre archivos tracked en git **devuelve éxito pero no borra el archivo** en ciertos contextos (locking de file watcher, permisos sutiles, antivirus de Windows, etc.). El comando imprime "Deleted" en stdout pero `Test-Path` después devuelve `True`.

**Síntoma:**
```powershell
PS> Remove-Item -Force "tracked-file.tsx"
PS> Test-Path "tracked-file.tsx"
True   # ← el archivo SIGUE existiendo
```

**Patrón canónico:** para archivos tracked, usar `git rm`:
```bash
git rm "apps/driver/app/profile/driver-preferences.tsx" \
       "apps/driver/app/profile/recurring-shifts.tsx" \
       "packages/api/src/services/driver-recurring-shift.service.ts"
```

`git rm` borra del disco Y stagea la eliminación en un solo paso. Si falla, lo dice explícitamente. Sin trampas silenciosas.

**Cuándo usar cuál:**
- Archivo **tracked** (en git): `git rm <path>` — siempre.
- Archivo **untracked** (temp, generado, .gitignore): `Remove-Item -Force <path>` está OK.
- Archivos **temp de la sesión** (`.commit-msg-temp.txt`, `.pr-body-temp.md`): `rm` de Git Bash o `Remove-Item` — cualquiera, no hay tracking.

### `pnpm check-types` requiere `node_modules` en el worktree

**Verificado 2026-05-24.** El comando `pnpm check-types` corre `turbo run check-types`, que falla con `'turbo' no se reconoce` si el worktree no tiene `node_modules`. Cada worktree es independiente — el `node_modules` del repo principal NO se hereda.

**Flujo canónico para worktree nuevo o fresco:**
```bash
pnpm install              # ~2-3 min con cache local (reused, 0 downloaded)
pnpm check-types          # ~50s para los 4 apps
```

Después de un `pnpm install`, el lockfile NO debería cambiar (idempotente). Si cambia: `git checkout HEAD -- pnpm-lock.yaml` antes de commitear.

**Aclaración:** el script en package.json se llama `check-types`, NO `typecheck` ni `tsc`. Conviene memorizar el nombre exacto.

---

### Smoke test E2E paths cuando el rider OTP no funciona

Verificado 2026-05-28 — cuando un test rider está en otro país (Lucía en Brasil) y no puede recibir OTP cubano, hay 3 alternativas:

| Opción | Descripción | Cuándo elegir |
|---|---|---|
| **A** | Eduardo (super_admin + driver + employee) rider Y driver en 2 devices | Más realista, no rompe nada. `accept_ride_v2` no tiene check `customer_id ≠ driver_id`. |
| **B** | Simular ride via SQL/RPC directo | Salta UI pero valida backend (triggers + ledger). Útil para validar `complete_ride_and_pay` branches. |
| **C** | Bypass OTP via admin SDK (createSession) | Genera token de sesión sin SMS. Requiere dev build, más setup. |

En la sesión 2026-05-28 elegimos esperar a Lucía (Opción "esperá") pero las 3 alternativas funcionan. Para futuras situaciones similares, escalar a Opción A primero.

### Rondas de prueba en el emulador: cuentas QA, Metro en modo producción y `adb_ui.py` (2026-11-17)

Para que un agente pruebe las dos apps sin teléfono, contra prod. Se apoya en 00685: las cuentas de prueba solo despachan entre ellas.

**Cuentas** (todas `is_test` y con `sms_notifications_enabled = false`):

| Cuenta | `users.id` / `driver_profiles.id` | Uso |
|---|---|---|
| María Pérez, +5355550100 | `f2b1564e-c0b3-44e5-86e7-7b2c5a0ff7ad` | Pasajera demo de las tiendas. Su sesión está guardada en el emulador. |
| Carlos Hernández, +5355550101 | `feccfe1f-…` / `70fda82e-3fe3-4129-99fe-c6f5042e4f70` | Conductor demo de las tiendas, triciclo. |
| QA Pasajero, +12025550140 | `ebdf285e-5016-4a86-9d52-013da2eadb25` | Ana Suárez desde el 26/12/2026. Pasajero que se maneja por SQL. |
| QA Moto («Jorge Valdés»), +12025550141 | `defc7431-e647-4f66-972d-468416624750` / `2cde9fb0-8d2c-4a4d-9d3f-5310a3771a3f` | Moto `QA-0141`. |
| QA Auto («Luis Herrera»), +12025550142 | `49d106b1-a128-4a3f-821d-7017a8d93e80` / `2d148ee0-9080-4df2-a45e-d8938ef070c8` | Auto `QA-0142`. |
| QA Confort («Miguel Torres»), +12025550143 | `c657f1d9-40a6-4560-8b70-2cce4c1b8bf6` / `ac85d5e2-a073-477e-99cb-ed6a167892c4` | Confort `QA-0143`. |

- **Los conductores QA tienen un nombre corriente desde el 24/12 (TG-75):** los revisores de las tiendas los ven en los viajes de la cuenta demo.
- **Las QA usan números de ficción de Estados Unidos** (el rango 555-01xx está reservado para ficción): nadie recibe su código, así que nadie puede entrar con ellas desde una app. Se manejan solo por SQL. Se crearon con la API admin de GoTrue: `net.http_post` a `/auth/v1/admin/users` con `phone_confirm`, y `get_service_role_key()` dentro de la consulta.
- **Los choferes QA quedaron aprobados y desconectados**, cada uno con 5000 en `tricicoin`. Se los cargó `admin_adjust_wallet`, actuando como la cuenta de plataforma, porque `accept_ride_v2` exige saldo para cubrir el 15 % de comisión.
- **María y Carlos son las cuentas que usan los revisores de las tiendas.** No cambiarles el vehículo, el estado ni nada que un revisor vea.
- **Solo Eduardo puede iniciar sesión con María o con Carlos**: el código demo es una credencial de prod. La app del conductor del emulador quedó en la pantalla de login.

**Actuar como una cuenta por SQL**, en una sola llamada de `execute_sql`:
```sql
SELECT set_config('role', 'authenticated', true),
       set_config('request.jwt.claim.sub', '<user_id>', true),
       set_config('request.jwt.claims', '{"sub":"<user_id>","role":"authenticated"}', true);
SELECT public.accept_ride_v2('<ride_id>', '<driver_profile_id>');
```
- **Para recibir ofertas, un chofer QA necesita** `is_online = true`, `current_location` cerca de la recogida y `last_heartbeat_at = now()`. Antes de aceptar hay que llamar a `driver_heartbeat`, o la respuesta es `driver_stale_heartbeat`.
- **La oferta dura 60 s** (`offer_ttl_seconds`). Si vence, el cron la vuelve a armar a los ~2 min. Para no perderla, conviene un `DO` que espere con `pg_sleep(2)` hasta que haya una oferta con `expires_at > clock_timestamp()` y acepte en el mismo bloque.
- **Una sola `update_driver_position` por llamada.** Dos en la misma sentencia tienen la misma hora y chocan con `idx_ride_location_dedup`.
- **Al terminar, desconectar al chofer** (`is_online = false`). Si no, a los 10 min lo saca el cron y le deja el aviso de desconexión.
- **Renovar `last_heartbeat_at` del chofer en cada paso de una prueba larga.** Con el emulador lento, la app puede pasar más de 12 min sin latido y `release_rides_from_dead_drivers` libera el viaje `accepted` a mitad de la prueba (pasó el 2026-11-21 con QA Confort).
- **Primer viaje de punta a punta (2026-11-17):** María lo pidió desde la app (El Capitolio → Hotel Nacional, moto, efectivo). La única oferta fue para QA Moto, que llegó, hizo el viaje y cobró 2.463 CUP con 369 de comisión, y la app mostró cada estado. No salió ningún SMS.

**Emulador** (`tricigo-test`, Android 14): GPU de la PC (`hw.gpu.mode = host`), 4 GB de RAM y 720×1600 a 320 dpi (360 dp de ancho, como un teléfono chico). Arranca en unos 50 s:
```bash
"$LOCALAPPDATA/Android/Sdk/emulator/emulator.exe" -avd tricigo-test -gpu host -no-snapshot -no-boot-anim -no-audio -feature -QuickbootFileBacked
```
- **Las dos opciones de disco son necesarias.** Esta PC tiene poco disco. Sin `-no-snapshot`, el emulador guarda un snapshot de arranque. Con `-no-snapshot` solo, igual escribe la memoria del emulador en `snapshots/default_boot/ram.img`, que pesa lo mismo que la RAM (4 GB), y queda ahí al apagarlo. `-feature -QuickbootFileBacked` evita ese archivo. Si aparece, se puede borrar con el emulador apagado. La config anterior quedó en `config.ini.bak-20261117`, en la carpeta del AVD.
- **Idioma y hora de Cuba:** `adb root`, `setprop persist.sys.locale es-US` + `setprop ctl.restart zygote`, y `service call alarm 3 s16 America/Santo_Domingo`. **No `America/Havana`:** Cuba mantiene el horario de verano (UTC−4) desde el 2026-11-01 hasta el 2027-11-07, y el tzdata del emulador aplica la regla vieja (UTC−5). Con `America/Havana` el emulador va una hora atrás de la app (que usa `cubaTimeZone`, `packages/utils/src/date.ts`) y la hora del chat parece un bug. Fuera de ese período, `America/Havana` vuelve a estar bien. El idioma queda guardado; la zona horaria vuelve a GMT en cada arranque, así que hay que repetir el `service call` (con `adb root` antes). El GPS se fija con `adb emu geo fix -82.3597 23.1352` (primero la longitud). El reinicio del zygote y cada arranque borran el GPS y los `adb reverse`, así que hay que volver a ponerlos.
- **Animaciones de Android en 0** (`settings put global window_animation_scale 0`, igual con `transition_animation_scale` y `animator_duration_scale`). Con animaciones, `uiautomator dump` falla en las pantallas que se mueven.
  - **Excepción: el inicio del conductor.** Con `animator_duration_scale` en 0 no se dibuja el panel de abajo (`HomeBottomSheet`), así que no aparecen ni el saludo ni "Conectarme". Para probar el conductor, las tres escalas van en 1 y hay que volver a abrir la app. La tarjeta de oferta tiene una barra animada que `uiautomator` no encuentra: hay que usar una captura (`adb exec-out screencap -p`) y los eventos de `validation_events`.
- **Pantallas que `dump` no puede leer:** las animaciones de React Native no las frena ese ajuste. En la búsqueda (el radar) y en el viaje con chofer (el mapa), `uiautomator` responde `could not get idle state`. Ahí se usa `adb_ui.py screenshot` y se achica la imagen a 360×800 antes de leerla (`PIL`, calidad 60). Los diálogos nativos (`Alert`) sí se leen con `dump` aunque la pantalla de atrás se mueva.
- **La laptop enchufada.** El 2026-11-17 se apagó dos veces por batería crítica con el emulador corriendo (Visor de eventos → Sistema, Kernel-Power 524 "Critical desencadenador de batería"). Antes de apagarse, con la CPU frenada, el Android del emulador se cayó solo (`DeadSystemException` en `adb_ui.py logs`) y `dump` dejó de responder sin mensaje. Si pasa eso, mirar la batería antes de buscar un bug.
- **Apagarlo:** si `adb emu kill` o `adb shell reboot -p` se cuelgan (pasó el 2026-11-17), cerrar los procesos `qemu-system-x86_64` y `emulator` (`Stop-Process`). No deja archivos: la carpeta `snapshots` no se crea con las opciones de arranque de arriba.
- **Cortar internet sin cortar Metro:** `adb root` y `iptables -I OUTPUT -p tcp --dport 443 -j REJECT` (lo mismo con `ip6tables`); para devolverlo, lo mismo con `-D`. La red Wi-Fi sigue arriba, que es justo el caso común en Cuba (red sin internet).
- **Apps instaladas:** los dev clients del 27/06 (`Downloads\tricigo-dev-apks`). Desde entonces el conductor solo sumó un módulo nativo, `expo-updates`, y el JS no lo importa.
- **Si el arranque se queda en la GPU** (pasó el 2026-11-21, después de que el disco lleno tiró el emulador con exit 139): borrar los `*.lock` de la carpeta del AVD y arrancar con `-gpu swiftshader_indirect -no-window`. Anda, pero más lento: la app tardó hasta 16 s en traer un viaje, muestra "TriciGo Conductor no responde" al abrir (tocar "Esperar") y a veces la hoja del viaje queda baja (arrastrarla hacia arriba desde su contenido) o no aparece (atrás y abrir la app desde el lanzador). Esperar antes de leer la pantalla: la primera lectura puede ser de antes de que llegue la respuesta.
- **Con poco disco, `-memory 2048`** (verificado 2026-11-20). Ahorra disco, pero después de un `adb reboot` el emulador quedó con casi 1 GB en swap y la app dio "TriciGo no responde". `adb shell am kill-all` lo destrabó.
- **Notificaciones:** el dev client del pasajero no tiene el permiso. Se da con `adb shell pm grant app.tricigo.client android.permission.POST_NOTIFICATIONS`. Con el permiso, la próxima vez que la app vuelve al frente registra un token de push para la cuenta abierta: una fila nueva en `user_devices` de prod. Para leer una notificación con `adb shell dumpsys notification --noredact`, mandar antes la app a segundo plano (`key HOME`): al frente, la app borra sus notificaciones (R3-06).

**Metro en modo producción** (configs `client-android` y `driver-android` en `.claude/launch.json`, que no está en git: `expo start --dev-client --no-dev --minify`, puertos 8081 y 8082):
- **Los `.env` de la worktree son copias para pruebas**, con tres diferencias:
  - no tienen `EXPO_PUBLIC_SENTRY_DSN` ni `EXPO_PUBLIC_POSTHOG_API_KEY`, así que las pruebas no llegan a Sentry ni a PostHog de prod;
  - tienen `EXPO_PUBLIC_DEMO_MODE=false`, como los builds de tienda (el `.env` del conductor del checkout principal tiene `true`);
  - tienen `EXPO_NO_METRO_LAZY=1`.
- **`EXPO_NO_METRO_LAZY=1` es obligatorio en modo producción.** Con paquetes lazy, cada `import()` dinámico pide un trozo aparte, y un paquete de producción servido por Metro no sabe de dónde bajarlo: `Unable to determine the production URL where additional JavaScript chunks are hosted`. El conductor hace `await import('expo-location')` al arrancar, y así fallaba su ubicación. Los builds de tienda empaquetan todo junto.
- **`preview_start` abre una pestaña en `localhost:<puerto>`, y esa pestaña pide el paquete web** (3 min de CPU la primera vez).
- **Antes de abrir una app, conviene armar su paquete con `curl`.** La URL sale del manifest (`launchAsset.url`, pidiéndolo con `expo-platform: android`). La primera vez tarda ~2 min y con caché ~30 s. Si la app pide el paquete mientras Metro todavía arranca, falla con `unexpected end of stream`.
- **Si Metro muere con `Failed to start watch mode`**, su watcher no terminó de recorrer `node_modules` en 4 minutos (en Windows, sin Watchman, recorre carpeta por carpeta). Pasó el 2026-11-20 con el emulador arrancando y otra sesión leyendo todo `node_modules` a la vez. Agregar `CI=1` al `.env` de la app lo apaga y Metro arranca en segundos; sin watcher no hay recargas, y para una ronda no hacen falta. Sacar la línea al terminar.
- **El emulador lo puede estar usando otra sesión.** El 2026-11-20, otra sesión abrió la app del conductor con su Metro (8082) y cambió el GPS a São Paulo en medio de una ronda del pasajero. Antes de creer un resultado raro, mirar `adb shell dumpsys activity activities | grep topResumedActivity`, `adb logcat -d | grep "START u0.*tricigo"` y `adb shell dumpsys location | grep "last location"`. Si hay otra, avisarle y repartirse el emulador.

**`scripts/qa/adb_ui.py`** lee la pantalla como texto (`uiautomator dump`) y toca por texto, descripción o id, sin capturas. Tiene `open client|driver`, `dump`, `find`, `tap`, `type` (solo ASCII: el buscador ignora las tildes), `wait`, `key`, `swipe`, `logs` y `screenshot`. Ejemplo: `python scripts/qa/adb_ui.py tap "¿A dónde vas?"`.
- **Con el teclado abierto, `tap` puede caer en el teclado:** `uiautomator` devuelve la posición del botón aunque el teclado lo tape (R2-07). Cerrar el teclado con `key BACK` antes de tocar un botón de abajo.
- **`type` sin un campo con foco dispara los atajos del dev client.** La "p" abre el monitor de rendimiento, que manda a Ajustes → "Mostrar sobre otras apps". Los buscadores no toman el foco solos (R3-03): tocar el campo antes de `type` y confirmar con `adb shell dumpsys input_method | grep mInputShown` (tiene que dar `true`).

**Los bugs que encuentran las rondas** se anotan en `docs/qa/bugs-rondas.md`, con estado y pasos para volver a probarlos. Cada ronda empieza volviendo a probar los que están en "arreglado".

### Sembrar un viaje de prueba para UN conductor específico (patrón canónico, verificado 2026-07-16)

Para QA manual ("lanzale un viaje al conductor X y que le suene el celu") **sin** que la oferta les llegue a otros conductores reales que estén online.

**El problema:** `INSERT INTO rides (status='searching')` dispara `trg_on_ride_insert_dispatch` → `dispatch_ride(id)` → `find_best_drivers(..., limit 10, radius 5000)` → inserta una fila en `ride_offers` **por cada** conductor elegible del radio. Y `trg_notify_driver_new_offer` (AFTER INSERT en `ride_offers`) manda el push. **Borrar después las ofertas ajenas NO sirve**: el `net.http_post` ya quedó encolado en la misma transacción y el push sale igual al commitear.

**La palanca:** `tg_rides_normalize_scheduling` (BEFORE INSERT) deriva `is_scheduled := (scheduled_at IS NOT NULL AND scheduled_at > now())`, y `on_ride_insert_dispatch` **NO despacha** los programados a futuro. Entonces: crear el ride programado → desprogramarlo → insertar la oferta a mano solo para el conductor objetivo. Todo en **una transacción atómica**: nadie más ve una oferta ni recibe push.

```sql
BEGIN;
INSERT INTO rides (
  id, customer_id, service_type, status, payment_method,
  pickup_location, pickup_address, dropoff_location, dropoff_address,
  estimated_fare_cup, estimated_distance_m, estimated_duration_s,
  passenger_count, ride_mode, scheduled_at
) VALUES (
  '<uuid-fijo>', '<customer_id>', 'triciclo_basico', 'searching', 'cash',
  ST_SetSRID(ST_MakePoint(<lng_pickup>, <lat_pickup>),4326)::geography, '<dirección pickup>',
  ST_SetSRID(ST_MakePoint(<lng_drop>, <lat_drop>),4326)::geography, '<dirección destino>',
  <fare>, <dist_m>, <dur_s>, 1, 'passenger',
  now() + interval '1 hour'          -- ← evita el auto-dispatch
);
UPDATE rides SET scheduled_at = NULL, is_scheduled = false WHERE id = '<uuid-fijo>';
INSERT INTO ride_offers (ride_id, driver_profile_id, composite_score, distance_m, expires_at)
VALUES ('<uuid-fijo>', '<driver_profile_id>', 0.76, <dist_driver_al_pickup>,
        now() + interval '2 minutes');   -- el default (offer_ttl_seconds) es 30s: poco para QA
COMMIT;
```

**Gotchas verificados:**
- **El gate de un-viaje-activo se bypassea.** `trg_enforce_one_active_ride_per_customer` es **BEFORE INSERT only** y exceptúa los programados → este patrón puede dejar al pasajero con 2 viajes activos (estado que la app real nunca produce). **Cerrar siempre el viaje anterior antes de lanzar otro** (`admin_cancel_ride`).
- **Una oferta vencida NO cancela el ride**: el `expires_at` pasa, la oferta desaparece de la pantalla del conductor, pero el ride sigue `searching` y el pasajero sigue ocupado. Cancelar explícito.
- **Fare floor**: `tg_rides_validate_estimated_fare` rechaza `estimated_fare_cup < min_fare_cup` del `service_type_configs` (triciclo_basico = 1505 al 2026-07-16). Calcular la tarifa con la config viva, no a ojo.
- **`auth.uid()` NULL (MCP/service-role) es lo que hace funcionar el patrón**: salta el rate-limit (`tg_rides_rate_limit`) y `normalize_scheduling` no resetea campos. Si impersonás a alguien en la misma transacción, cambia el comportamiento.
- **`ride_offers.driver_profile_id` es `driver_profiles.id`**, NO `users.id`.
- **No hay ningún gate geográfico**: prod aceptó sin chistar un ride con pickup/dropoff en Brasil (`city_id` NULL). Útil para QA desde el exterior; la tarifa igual sale en CUP (los precios son de la config cubana, no cambian por país).
- **Limpieza**: `admin_cancel_ride('<uuid>', '<motivo>')` impersonando admin (`set_config('request.jwt.claim.sub', '<admin_user_id>', true)`). Vía admin = **sin evento reputacional** para nadie (ver `cancellation_rating_events`); un `cancel_ride` normal fuera de la ventana de gracia (120s) sí deja marca.
