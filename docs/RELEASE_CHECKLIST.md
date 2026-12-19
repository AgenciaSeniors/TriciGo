# Publicar una versión de las apps: lista de pasos

> Revisada el 2026-12-12 contra `origin/master`. Hoy `master` está en la **1.8.1** (`expo.version` de `apps/client/app.json` y `apps/driver/app.json`). La próxima es la **2.0.0**, prevista para fin de año.

Esta lista resume el camino de una versión de la app del pasajero y la del conductor, desde el código hasta las dos tiendas. El detalle, con las trampas que ya costaron tiempo, está en:

- `CLAUDE.md`, § «Publicar una versión en las tiendas: qué funcionó y qué no»: el camino a mano, que es el que se usó en las últimas versiones.
- `docs/runbooks/store-release.md`: el workflow `store-release.yml`, que hace lo mismo desde GitHub Actions.

Nada de esta lista se hace sin el OK de Eduardo: ni el merge, ni lanzar un build de tienda, ni mandar a revisión.

Las credenciales (claves de App Store Connect y de Google Play, `EXPO_TOKEN`, el código de las cuentas demo) no se escriben acá ni en ningún archivo del repo.

---

## 1. Antes de armar

- [ ] Rama `release/<versión>` creada desde `origin/master`. **No se mergea a `master` hasta que las dos tiendas publicaron**: con `runtimeVersion: appVersion`, en cuanto `master` tiene la versión nueva, cada OTA va a ese runtime y la gente que todavía tiene la versión anterior deja de recibir arreglos.
- [ ] `expo.version` subido en los dos `app.json`. El número de build (`buildNumber` / `versionCode`) lo sube EAS solo.
- [ ] Novedades escritas en `apps/client/store-metadata/es/release-notes.txt` y `apps/driver/store-metadata/es/release-notes.txt` (500 caracteres como mucho, en tuteo). `pnpm check:release-notes` las revisa.
- [ ] Si la versión trae código nativo nuevo, el chequeo **Native change vs version** del PR lo marca: hace falta build de tienda antes de cualquier OTA de esa versión.
- [ ] Las migraciones de las que depende el código nuevo están aplicadas en producción (buscar cada RPC o columna nueva en la base, no adivinar por el número).
- [ ] Un archivo que viva en una carpeta `ios/` no entra en git (`.gitignore`). Los textos de permisos por idioma viven en `apps/<app>/locales/infoplist/`; comprobarlo con `git ls-tree -r HEAD --name-only | grep locales/infoplist`.

## 2. Armar con EAS

Elige uno de los dos caminos.

**A. Workflow** (`docs/runbooks/store-release.md`): Actions → «Publish to the stores», rama `release/<versión>`, modo `check`, después `draft` y recién cuando hay confianza `review`. Compila en EAS, reusa un build terminado del mismo commit y espera la aprobación de Eduardo en el environment `stores`. Sin verificar desde el repo: si ya se usó para una versión real (el runbook todavía lista lo que deben confirmar las primeras corridas).

**B. A mano**, desde un worktree limpio en el commit de la versión:

- [ ] `pnpm install --frozen-lockfile` (sin `node_modules`, hasta `eas build:view` falla).
- [ ] En `apps/client` y `apps/driver`: `npx eas-cli build -p ios --profile production --non-interactive --no-wait` y lo mismo con `-p android`.
- [ ] Si Android ya estaba armado, comprobar que iOS sale del mismo código: `eas build:view <id> --json` da el `gitCommitHash`, y `git diff --stat <hash> HEAD -- apps/client apps/driver packages pnpm-lock.yaml package.json patches` tiene que salir vacío.
- [ ] Justo antes de mandar a revisión, mirar qué entró a `master` desde ese commit (`git log --oneline <hash>..origin/master -- apps/client apps/driver packages`). Si entró algo que importa, se rearma: mientras nada de esa versión esté en revisión, el número de versión se reusa.

## 3. App Store Connect (por API)

- [ ] Subir los dos builds de iOS con `eas submit -p ios --profile production --id <buildId>`. La clave de la API se agrega solo en la copia local de `eas.json`, sin commitear, y se deshace al terminar.
- [ ] Crear la versión con su build, cargar las novedades (localización es-ES) y mandarla a revisión por la API. Los pasos exactos, el orden de las llamadas y las trampas (Git Bash y las rutas `/v1/…`, envíos que no se pueden borrar) están en `CLAUDE.md`.
- [ ] `releaseType` = `AFTER_APPROVAL`: la versión se publica sola cuando Apple la aprueba.

## 4. Google Play Console (a mano)

Mientras no se use la cuenta de servicio de Play del workflow (sin verificar si ya está configurada), esta parte la hace Eduardo desde la consola:

- [ ] Bajar los `.aab` de EAS y comprobar el tamaño y que el zip esté entero (un `.aab` cortado da el error genérico «No se ha podido subir»).
- [ ] Subirlos en Producción, cargar las novedades (solo es-419) y mandar a revisión. La publicación gestionada está desactivada: se publica sola cuando Google la aprueba.

## 5. Cuando las dos tiendas publicaron

- [ ] Subir `client_latest_version` y `driver_latest_version` en el panel (Settings → Platform config), para que salga el aviso de actualización.
- [ ] Mergear el PR de `release/<versión>` (con el OK de Eduardo).
- [ ] Recién ahora los OTA de `eas-update.yml` apuntan a la versión nueva.

## Cuentas demo para la revisión

Las tiendas revisan con las cuentas demo por teléfono (pasajero y conductor), descritas en `apps/client/store-metadata/app-store-review-notes.md` y `apps/driver/store-metadata/app-store-review-notes.md`, y en `CLAUDE.md`, § «Códigos de login: topes por día y por número». El código de esas cuentas vive solo en el secret `DEMO_OTP_CODE` y se pega a mano en cada consola. **Nunca se escribe en el repo.** No les cambies el vehículo, el estado ni nada que vea un revisor.

## Si algo falla

| Síntoma | Qué mirar |
|---|---|
| `expo config --json exited with non-zero code: 1` | Falta `pnpm install` en ese worktree |
| La app queda en el splash con el dev client | Falta `google-services.json` en la carpeta de la app |
| Un workflow de EAS falla con `The bearer token is revoked` | El `EXPO_TOKEN` del repo está revocado: crear uno nuevo y reemplazar el secret |
| El workflow de tiendas se detiene | Tabla «When it stops» de `docs/runbooks/store-release.md` |
| Play rechaza el `.aab` sin motivo claro | El archivo está cortado: bajarlo de nuevo y comparar el tamaño |
