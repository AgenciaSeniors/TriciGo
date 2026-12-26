# Publicar una versión de las apps

Los pasos en orden, para la app del pasajero y la del conductor. El detalle de cada uno, con las trampas que ya costaron tiempo, está en dos lugares:

- `CLAUDE.md`, § «Publicar una versión en las tiendas: qué funcionó y qué no». Es el camino a mano, el de las versiones publicadas hasta hoy.
- `docs/runbooks/store-release.md`. Es el workflow `store-release.yml`, que hace lo mismo desde GitHub Actions. Al 2026-12-23 no se corrió nunca.

Nada de esta lista se hace sin el OK de Eduardo: ni el merge, ni un build de tienda, ni el envío a revisión. Las claves de las tiendas, el `EXPO_TOKEN` y el código de las cuentas demo no se escriben en ningún archivo del repo.

Revisada el 2026-12-23 contra el código de `master`.

## 1. Antes de armar

- [ ] Rama `release/<versión>` desde `origin/master`. **No se mergea hasta que las dos tiendas publicaron.** Con `runtimeVersion: appVersion`, en cuanto `master` tiene la versión nueva los OTA van a ese runtime, y quien sigue con la anterior deja de recibir arreglos.
- [ ] `expo.version` subido en `apps/client/app.json` y `apps/driver/app.json`. El número de build lo sube EAS (`autoIncrement` en `eas.json`).
- [ ] Novedades en `apps/<app>/store-metadata/es/release-notes.txt`, de 500 caracteres como mucho. `pnpm check:release-notes` las mide.
- [ ] Ficha de cada tienda al día (`docs/STORE_RELEASE.md`). `pnpm --filter @tricigo/utils test` mide los textos contra el límite de cada campo.
- [ ] Migraciones de las que depende el código nuevo, aplicadas en producción. Se comprueba buscando cada función o columna nueva en la base, no por el número de la migración.
- [ ] Si la versión trae código nativo nuevo, el chequeo **Native change vs version** del PR lo avisa: ese código llega solo con un build de tienda, nunca con un OTA.

## 2. Armar y subir

Uno de los dos caminos.

**Con el workflow.** Actions, «Publish to the stores», desde la rama `release/<versión>`. Primero en modo `check`, que solo lee las tiendas. Después en `draft`, que deja todo cargado sin enviar. `review` lo manda a revisión. Eduardo aprueba el paso del environment `stores`. Antes de la primera corrida hace falta la configuración inicial del runbook.

**A mano,** desde una copia limpia en el commit de la versión:

- [ ] `pnpm install --frozen-lockfile`. Sin las dependencias instaladas falla hasta `eas build:view`.
- [ ] En `apps/client` y en `apps/driver`: `npx eas-cli build -p ios --profile production --non-interactive --no-wait`, y lo mismo con `-p android`.
- [ ] Los cuatro builds salen del mismo commit. Justo antes de enviar, se mira qué entró a `master` desde ese commit (`git log --oneline <commit>..origin/master -- apps/client apps/driver packages`). Si entró algo que importa, se arma de nuevo.
- [ ] iOS: `eas submit` sube el build, y la versión, las novedades y el envío a revisión van por la API de App Store Connect.
- [ ] Android: se bajan los `.aab`, se comprueba que estén enteros y Eduardo los sube en Play Console con las novedades.

## 3. Cuando las dos tiendas publicaron

- [ ] En el panel, **Ajustes**, **Configuración de plataforma**: subir **Última versión de la app de pasajeros** y **Última versión de la app de conductores**. Con eso sale el aviso para actualizar.
- [ ] Mergear el PR de `release/<versión>`, con el OK de Eduardo. Desde ahí los OTA de `eas-update.yml` van a la versión nueva.

## Si algo falla

| Qué se ve | Qué hacer |
|---|---|
| `expo config --json exited with non-zero code: 1` | Falta `pnpm install` en esa copia |
| La app se queda en la pantalla de inicio con el dev client | Falta `google-services.json` en la carpeta de la app |
| `The bearer token is revoked` en un workflow de EAS | Crear un `EXPO_TOKEN` nuevo en expo.dev y reemplazar el secret |
| `Auth token is required for this request` en el log de EAS | Falta `SENTRY_AUTH_TOKEN` en EAS (`docs/runbooks/store-release.md`, «Sentry token in EAS») |
| El workflow de las tiendas se detiene | Tabla «When it stops» del mismo runbook |
| Play dice «No se ha podido subir» | El `.aab` está cortado: bajarlo de nuevo y comparar el tamaño |
