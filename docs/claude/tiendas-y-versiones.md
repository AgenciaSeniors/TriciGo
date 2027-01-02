# Tiendas y versiones

> Parte de [`CLAUDE.md`](../../CLAUDE.md), que tiene las reglas de siempre y el índice. Una lección nueva de este tema va aquí, con su título en ese índice.

### Capturas de tienda (store screenshots) — workflow canónico (verificado 2026-06-04)

Para refrescar `apps/<app>/store-metadata/screenshots/` (Google Play / App Store):

**1. Barra de estado limpia — demo mode de Android SystemUI (por ADB).**
```
adb shell settings put global sysui_demo_allowed 1
adb shell am broadcast -a com.android.systemui.demo -e command enter
adb shell am broadcast -a com.android.systemui.demo -e command clock -e hhmm 1200
adb shell am broadcast -a com.android.systemui.demo -e command battery -e level 100 -e plugged false
adb shell am broadcast -a com.android.systemui.demo -e command network -e wifi show -e level 4
adb shell am broadcast -a com.android.systemui.demo -e command notifications -e visible false
```
Apagar: `... -e command exit` + `settings put global sysui_demo_allowed 0`. **Limitación verificada (Pixel 9):** controla reloj/batería/wifi/señal pero **NO oculta las notificaciones** (Gmail, ads del carrier). Para barra impecable: el usuario las borra (swipe) o el recorte del paso 3 saca la barra entera.

**2. Bajar por ADB + identificar.** El usuario captura en el celu (NO tomamos screenshots nosotros — rompe la sesión). Bajar con **PowerShell** (NO Git Bash: convierte mal `/sdcard/...`; si hay que usar bash, `MSYS_NO_PATHCONV=1` + dest en path Windows). Listar capturas: `adb shell content query --uri content://media/external/images/media --projection _display_name:relative_path --sort '_id DESC'`. **Identificar pantalla→archivo con un SUBAGENTE aislado** (leer 5-6 PNG en la sesión principal la crashea; el subagente lo absorbe).

**3. Recortar a la proporción de Google Play: MÁXIMO 2:1.** Las nativas del Pixel 9 son **1080×2424 (~2.24:1) → Play las RECHAZA**. Recortar a **1080×2160 (2:1)** con `System.Drawing` (PowerShell, sin deps): sacar la barra de estado (arriba) + barra de nav/tabs (abajo); en pantallas con contenido abajo (login) recortar más de arriba. **Verificar el recorte con un subagente** (que no cortó título/botones).

**4. Seed temporal si la captura se ve vacía ($0).** Sembrar datos reales en prod (`mcp__execute_sql`, autorizar vía AskUserQuestion): viajes completados HOY con `id` fijos (`ON CONFLICT DO NOTHING`, idempotente), `driver_id` = **`driver_profiles.id`** (NO el `users.id`). El display computa earnings = `SUM(final_fare_cup) × (1−comisión)`. **Limpiar después**: `DELETE` por los ids fijos + sus `ride_pricing_snapshots` (insertar el ride directo NO toca wallet/ledger → cleanup limpio).

**5. Colocar + commitear** por nombre estable (`01-login`…`05-*`). El usuario sube manual a la consola (el repo es backup/control de versión).

### Publicar una versión en las tiendas: qué funcionó y qué no (release 1.7.3, verificado 2026-09-25/27)

**Desde el 2026-11-22 hay un workflow para esto: `store-release.yml`** (Actions → "Publish to the stores"). Compila las apps en EAS, las sube a las dos tiendas con sus novedades y las deja en borrador o las manda a revisión. Las claves viven en el environment `stores`, que pide la aprobación de Eduardo antes de cada uso. Corre solo desde `master` o desde `release/<versión>`, y las novedades salen de `apps/<app>/store-metadata/es/release-notes.txt`. La configuración inicial, el uso y qué hacer cuando se detiene están en `docs/runbooks/store-release.md`. Lo que sigue en esta sección es el camino a mano, que sigue sirviendo si el workflow se para. Dos cosas que el workflow ya resuelve y conviene saber:
- `eas submit` (eas-cli 24.7.0) toma la clave de App Store solo de `eas.json` o de las credenciales guardadas en EAS, nunca de las variables `EXPO_ASC_*`. Por eso el workflow la escribe en la copia de `eas.json` del runner.
- El workflow solo manda a revisión una versión en `PREPARE_FOR_SUBMISSION`. Una versión rechazada o cancelada se reenvía desde App Store Connect, para no crear un envío que después no se puede borrar.
- **Ningún agente aprueba un deployment de `stores`**, aunque el token de Eduardo lo permita (`POST .../pending_deployments`): esa aprobación es la parada humana del flujo. Un agente lanza el workflow solo con el OK de Eduardo para esa corrida, igual que los OTA.
- El environment `stores` se crea con su aprobador y sus ramas **antes** de la primera corrida: GitHub crea uno sin protección la primera vez que un job lo nombra. El preflight se niega a seguir si falta, si no tiene aprobador o si acepta otras ramas.

**Reparto que resultó más rápido.** Claude hace lo de terminal: verificar los builds, armar iOS y subirlo a App Store Connect con `eas submit`. El usuario hace lo de las consolas web: en Play Console subir el `.aab`, cargar las novedades y enviar a revisión; en App Store Connect crear la versión, elegir el build, cargar las novedades y enviar a revisión. Manejar Play Console con la extensión de Chrome costó más de lo que ahorró (ver abajo). Para que todo salga en un comando falta la API de Play (último punto).

**0. La versión nueva sale de una rama `release/<versión>` y se mergea a master recién cuando las dos tiendas la publicaron.** Con `runtimeVersion: appVersion`, en cuanto master tiene la versión nueva cada OTA de `eas-update.yml` va a ese runtime, y la flota instalada (la versión anterior) deja de recibir arreglos hasta que actualiza. Mientras tanto la rama no rompe nada: master sigue en la versión anterior. Los builds de tienda se compilan desde la rama. Para la 1.8.1 la rama trajo además cambios nativos (idiomas de iOS, `expo-store-review`).
- **Una carpeta llamada `ios/` en cualquier parte del repo queda fuera de git** (`.gitignore`: `ios/`), y EAS solo sube lo que git no ignora. Los textos de permisos por idioma (`expo.locales`) viven en `apps/<app>/locales/infoplist/`: con la primera ruta, `locales/ios/`, nunca entraron en el commit. Un archivo de `locales` que falta no hace fallar el build: Expo deja un aviso y saca ese idioma. Comprobarlo con `git ls-tree -r HEAD --name-only | grep locales/infoplist`.

**1. Paridad antes de armar iOS.** Si Android ya está armado, iOS tiene que salir del mismo código de app:
```bash
cd apps/client && npx eas-cli@latest build:view <build-id-android> --json   # gitCommitHash, appVersion, appBuildVersion
git diff --stat <gitCommitHash> HEAD -- apps/client apps/driver packages pnpm-lock.yaml package.json patches
```
Si el diff sale vacío, iOS se puede armar desde `HEAD`. En el JSON de `build:view`, el canal está en `updateChannel.name` y el runtime en `runtime.version`: no hay `channel` ni `runtimeVersion` en la raíz (verificado con la 1.8.0).

**1b. Justo antes de enviar a revisión, volver a mirar master.** Los `.aab` de 1.7.3 se armaron el 23/09 desde `c08b68c3` y en los días siguientes entraron **14 merges que tocan las apps** (flotas, cuentas de empresa, colores de tarjetas). La primera tanda (Android vc37/vc47, iOS 41/45) se descartó y se rearmaron las cuatro desde `c48b7604`. Chequeo: `git log --oneline <gitCommitHash>..origin/master -- apps/client apps/driver packages`. Si hay merges que importan:
- **El número de versión se reusa** mientras nada de esa versión esté en revisión: en ASC no había versión 1.7.3 creada y en Play estaba solo el borrador, al que se le cambia el app bundle.
- **Confirmar en prod las migraciones de las que depende el código nuevo** antes de compilar: grep de `rpc('…')` y `from('…')` en el diff de `packages/api/src/services` y buscar cada objeto en `pg_proc` / `information_schema.columns`. En 1.7.3 eran 00598–00602, todas aplicadas. Compararlo contra un marcador del cuerpo de la migración, no contra un nombre adivinado (así salió un falso negativo con 00599).
- **Armar desde el commit exacto sin reinstalar:** si `git diff --quiet <viejo> origin/master -- pnpm-lock.yaml` da igual, `git checkout --detach origin/master`, lanzar los cuatro `eas build … --no-wait` uno tras otro y volver a la rama recién cuando terminó el último (cada uno sube el árbol de trabajo en ese momento). Tardaron unos 15 min en EAS.

**2. `pnpm install --frozen-lockfile` antes de cualquier comando `eas`.** Sin `node_modules` en el worktree falla hasta `eas build:view`, con `expo config --json exited with non-zero code: 1`: Node busca hacia arriba y usa el `expo` del checkout principal. En esta PC tardó 10 min.

Para armar desde un commit exacto sin tocar otros checkouts, usar un worktree aparte: `git worktree add --detach C:/Users/Eduardo/TriciGo/.claude/worktrees/release-<versión> <commit>`. **La ruta tiene que ser absoluta:** `git worktree add` toma una ruta relativa desde el directorio actual, y si el comando corre desde el worktree de otra sesión, el de release queda anidado dentro de ese.

**3. Armar iOS en local:** `cd apps/<app> && npx eas-cli@latest build -p ios --profile production --non-interactive --no-wait`. Usa las credenciales guardadas en EAS (el certificado y los perfiles vencen el 24-jun-2027) y no hace falta GitHub Actions. El número de build lo sube EAS solo. La 1.7.3 final quedó: iOS **42** pasajero y **46** conductor; Android vc**38** y vc**48**. Los 41 y 45 de la primera tanda quedaron sin usar en ASC: al elegir el build, fijarse en el número.

**4. Subir iOS a App Store Connect.** Agregar en local, **sin commitear**, en `apps/<app>/eas.json` → `submit.production.ios`: `"ascApiKeyPath": "C:/Users/Eduardo/Downloads/AuthKey_4842VLU5R9.p8"`, `"ascApiKeyIssuerId": "<el Issuer ID de App Store Connect, en Users and Access → Integrations>"` y `"ascApiKeyId": "4842VLU5R9"`. Después correr `npx eas-cli@latest submit -p ios --profile production --id <buildId> --non-interactive` y deshacer el cambio con `git checkout -- apps/client/eas.json apps/driver/eas.json`.

**5. Bajar los `.aab` para que el usuario los suba.** Tamaño real con `curl -sIL <url> | grep -i content-length`; descarga con `curl -L --fail --retry 5 --retry-all-errors -o <archivo> <url>`; verificación con el tamaño exacto y `zipfile.ZipFile(p).testzip()` en Python. Un `.aab` truncado da en Play el error genérico "No se ha podido subir". Trampa de bash: en `mkdir X && cd X && (curl 1) & (curl 2) & wait`, el `&` corta la cadena y el segundo curl corre en la carpeta anterior.

**Lo que no funcionó (no repetir):**
- **`eas submit -p android`.** `eas.json` pide `./google-service-account.json`, que no existe en ningún checkout, y en expo.dev (Credentials → Android) solo está la clave FCM V1, no la de "Play Store Submissions".
- **Subir el `.aab` con la extensión de Chrome.** `file_upload` acepta como mucho 10 MB y cada `.aab` pesa unos 126 MB. Lo tiene que arrastrar el usuario.
- **Manejar Play Console con la extensión.** El grupo de pestañas de Claude vive en una ventana de Chrome aparte. Si esa ventana no se ve (minimizada, tapada, PC bloqueada), `document.visibilityState` es `hidden` y la SPA de Play Console deja de responder: los clics, reales o por JavaScript, no hacen nada, la lista de versiones no se dibuja y las capturas fallan con "Script injection timed out". Abrir una ventana nueva no lo arregla. Antes de empezar, mirar `document.visibilityState` con `javascript_tool`; si da `hidden`, pasarle esa parte al usuario en vez de insistir.
- **Cuenta.** Play Console de TriciGo está en `/console/u/1/`; en `u/0` aparece "Agencia Señores", de otra cuenta de Google. IDs: desarrollador `8713585500555905623`, pasajero `4974704460419492250`, conductor `4974821218433551452`.

**Datos de las fichas:**
- Play: las novedades van solo en **es-419** (idioma predeterminado), hasta 500 caracteres. La 1.7.2 salió al 100 % en Producción, con la publicación gestionada **desactivada**: se publica sola cuando Google la aprueba.
- App Store Connect: las dos apps tienen una sola localización, **es-ES**, y `releaseType` = `AFTER_APPROVAL` (también se publican solas). Como `app.json` trae `ITSAppUsesNonExemptEncryption: false`, al elegir el build no pregunta por cifrado.
- Con las dos tiendas publicadas, subir `client_latest_version` y `driver_latest_version` en el admin (Settings → Platform Config) para que salga el aviso de actualización.

**Para que sea un comando la próxima vez:**
- **App Store Connect ya se puede, y así se envió la 1.7.3 (2026-09-28, unos 2 min por app).** La misma `.p8` firma la API. Pasos que funcionaron:
  1. `POST /v1/appStoreVersions` con `platform`, `versionString`, `releaseType: AFTER_APPROVAL` y el build en `relationships.build` (una sola llamada). La versión nueva hereda de la anterior la descripción, los datos de contacto y la cuenta demo del revisor.
  2. `PATCH` de `whatsNew` en su `appStoreVersionLocalizations` (única localización: es-ES), con el cuerpo leído de un archivo JSON UTF-8, y leerlo de vuelta para comparar.
  3. Antes de enviar: `GET /v1/reviewSubmissions?filter[app]=…&filter[state]=READY_FOR_REVIEW,WAITING_FOR_REVIEW,UNRESOLVED_ISSUES,…` vacío, y la `ageRatingDeclaration` del appInfo nuevo sin campos obligatorios en `null`. En las dos apps quedan siempre en `null` `kidsAgeBand`, `gracRatingClassificationNumber` y `developerAgeRatingInfoUrl`. Son opcionales: la 1.7.3 publicada los tiene igual y la 1.8.0 se envió así sin problemas (2026-10-15).
  4. `POST /v1/reviewSubmissions` → `POST /v1/reviewSubmissionItems` → `PATCH {submitted:true}`, de a una app y cortando al primer error. Queda `WAITING_FOR_REVIEW`.

  El JWT es ES256 con `node:crypto` (`dsaEncoding: 'ieee-p1363'`) y `iat` 60 s atrasado, o da 401. **Trampa de Git Bash:** un argumento que empieza con `/v1/…` sin `?` se convierte en ruta de Windows y el host queda `api.appstoreconnect.apple.comc` (`ENOTFOUND`). Exportar `MSYS_NO_PATHCONV=1` antes de llamar. Si un envío falla a medias, leer las trampas de la memoria `project_apple_ios_launch`: la lista de envíos miente, y un envío huérfano solo se borra desde la web.
- **Para Play falta una service account.** Crearla en Google Cloud, invitarla en Play Console (Usuarios y permisos) con permiso para gestionar versiones de las dos apps y guardar su JSON como `apps/<app>/google-service-account.json` (ya está en `.gitignore`). Con eso, `eas submit -p android --id <buildId>` sube el `.aab` sin descargarlo. Ojo: por defecto va al track `internal` con `releaseStatus: completed`; para producción sin enviar a revisión, poner `"track": "production", "releaseStatus": "draft"` en el perfil de submit. `eas submit` no carga notas de versión: eso se hace con la API de Play (`edits.tracks.update` con `releaseNotes`).

### Source maps de las apps en Sentry: OTA y builds de tienda (TG-55)

Los errores de las apps llegan a `agencia-senores` / `tricigo-mobile` y Sentry los traduce al código por el _debug ID_ que `getSentryExpoConfig` (`metro.config.js`) mete en cada bundle y en su mapa. Hay dos caminos para subir los mapas, y cada uno sube solo los suyos:

- **OTA:** `eas-update.yml` exporta con `--source-maps` y sube los mapas después de publicar (#1350).
- **Build de tienda:** el plugin `@sentry/react-native/expo` de cada `app.json` aplica `sentry.gradle` en Android y envuelve la fase "Bundle React Native code and images" de Xcode con `sentry-xcode.sh`; en iOS también sube los dSYM. Corre en los servidores de EAS, que no ven los secretos de GitHub: el token es la variable `SENTRY_AUTH_TOKEN` de EAS, entorno `production`, visibilidad Secret. Sin ella **el build falla** (`Auth token is required for this request`): está hecho así para que una versión con errores ilegibles no llegue a las tiendas. Pasos y salida de emergencia (`SENTRY_ALLOW_FAILURE=true`): `docs/runbooks/store-release.md` § "Sentry token in EAS".
- **Sin subida:** el perfil `preview` de `eas.json` y el APK de QA de `android-apk.yml` llevan `SENTRY_DISABLE_AUTO_UPLOAD=true`. Un build nuevo de release que corra fuera de EAS necesita lo mismo, o el token. Los builds Debug (dev clients) no suben nunca.
- **No cambia los OTA:** el export de las dos apps con el plugin es idéntico byte a byte al de sin plugin (medido el 2026-12-10). La huella nativa sí cambia, y el PR que agregó el plugin pasó la verja con `Not native because:`.
- Lo comprueba `tools/vitest/sentry-store-build.ts` (corre en el `test` de cada app): el plugin en la config resuelta, que sus anclas sigan existiendo en el template nativo del SDK de Expo instalado (lo que rompió a `with-user-leave-hint-safe` en el SDK 55), los perfiles de `eas.json` y que la org y el proyecto coincidan con `eas-update.yml`.

### Qué versión corre cada instalación: `app_opens` (00622, 2026-10-06)

`user_known_devices.app_version` **no** dice qué versión corre la gente: la escribe `register-login-device` solo al iniciar sesión, y casi nadie vuelve a entrar después de actualizar. El 2026-10-06, los 14 pasajeros activos del último mes figuraban con versiones de 1.0.5 a 1.7.3, cada uno con la de su último login.

Desde 00622, las dos apps llaman a `report_app_open` al arrancar con sesión, después de un login y al volver al frente si pasaron 6 horas desde el último aviso (`useReportAppOpen`, un archivo por app). Se guarda una fila por cuenta, app (`client` o `driver`) e instalación en `public.app_opens`, con la versión y la plataforma de la última apertura.

- **No se puede reusar `register-login-device` para esto.** Con un dispositivo que no conoce, lo registra y, si la cuenta ya tenía otro, manda el correo de "inicio de sesión nuevo". Llamarla al abrir mandaría ese correo sin ningún login, y una apertura registrada antes que el login se comería el aviso de un login real. `report_app_open` no manda correos ni toca `user_known_devices`.
- **Tabla-candado:** RLS sin políticas, `REVOKE ALL` a `anon` y `authenticated`, GRANT solo a `service_role`. Se lee con SQL o la clave de servicio.
- **Tope de 20 instalaciones por cuenta y app:** cada reinstalación es un id nuevo. Pasado el tope responde `capped` y no registra nada.
- **Los builds anteriores a este no avisan.** Una cuenta activa sin fila reciente en `app_opens` está en un build viejo o usa la web, que no avisa.

```sql
-- Qué versiones abrieron la app en las últimas dos semanas
SELECT app, app_version, count(*) FROM public.app_opens
WHERE last_opened_at > now() - interval '14 days' GROUP BY 1, 2 ORDER BY 1, 2;
```

La revisión semanal que decide cuándo borrar `split_delete` (00620) usa esta tabla. Ensayo: `supabase/tests/00622/run.sh` (RED: 11 fallos; GREEN 24/24, en los dos modos de permisos: el de prod hasta el 30/10 y el de después).
