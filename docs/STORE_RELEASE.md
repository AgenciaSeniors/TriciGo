# Fichas de las tiendas: dónde está cada cosa

> Revisada el 2026-12-12 contra `origin/master`. Hasta esta revisión, este archivo tenía las fichas de la 1.0.0 escritas a mano, en voseo y con una cuenta de revisión por correo que ya no se usa. Los textos de verdad viven en `apps/<app>/store-metadata/`: este archivo solo dice dónde está cada cosa.

Para publicar una versión, mira `docs/RELEASE_CHECKLIST.md`.

## Las dos apps

| | Pasajero | Conductor |
|---|---|---|
| Nombre (`app.json`) | TriciGo | TriciGo Conductor |
| Bundle iOS y paquete Android | `app.tricigo.client` | `app.tricigo.driver` |
| Proyecto EAS | `bb3c1a52-284b-476e-8a7d-8ef5f04b465e` | `4f32a103-ff3b-4222-b5f6-22da581f5fc5` |
| Metadata | `apps/client/store-metadata/` | `apps/driver/store-metadata/` |

## Qué hay en cada carpeta `store-metadata/`

| Archivo | Para qué |
|---|---|
| `es/listing.md`, `en/listing.md` | Nombre, descripción corta y larga de la ficha |
| `es/release-notes.txt` | Novedades de la versión que se publica (500 caracteres como mucho, en tuteo). Las lee el workflow de tiendas |
| `app-store-review-notes.md` | Notas para el revisor de Apple, con la cuenta demo |
| `data-safety.md` | Respuestas del formulario de seguridad de datos de Google Play |
| `content-rating.md` | Respuestas de la clasificación de contenido |
| `aso-keywords-private.md` | Palabras clave para las búsquedas de la tienda |
| `screenshots/`, `SCREENSHOTS_GUIDE.md` | Capturas y cómo se sacan (proporción máxima 2:1 en Play) |
| `feature-graphic.png` | Imagen destacada de Play (1024×500) |
| `background-location-declaration-form.md` | Solo conductor: la declaración de ubicación en segundo plano para Play |

Cómo sacar capturas limpias con el emulador o un celular: `CLAUDE.md`, § «Capturas de tienda (store screenshots)».

Sin verificar en esta revisión: que los textos de `listing.md` digan lo mismo que la ficha publicada hoy en cada consola. La consola manda; si alguien cambia la ficha allá, hay que traer el cambio acá.

## Cuentas para la revisión

Apple y Google revisan con las **cuentas demo por teléfono**:

- Pasajero: `+5355550100`.
- Conductor: `+5355550101`.

El código de las dos vive **solo** en el secret `DEMO_OTP_CODE`. Se pega a mano en App Store Connect y en Play Console. Nunca se escribe en el repo, ni en este archivo, ni en un PR, ni en un chat. Más detalle en `CLAUDE.md`, § «Códigos de login: topes por día y por número».

- Son cuentas de prueba (`users.is_test`): sus viajes solo se ofrecen a conductores de prueba.
- No les cambies el vehículo, el estado ni nada que un revisor vaya a ver.
- La cuenta por correo `review@tricigo.com` que nombraba la versión anterior de este archivo no aparece en las notas de revisión actuales: no la uses.
- Las notas de revisión todavía nombran una alternativa por correo y contraseña (`reviewer-rider@tricigo.com` y `reviewer-driver@tricigo.com`, con la contraseña sin completar). Sin verificar si esas cuentas existen: antes de cargarlas en una consola, comprobarlo o borrar esa alternativa de las notas.

## Enlaces que piden las tiendas

- Política de privacidad: https://tricigo.com/privacy
- Términos: https://tricigo.com/terms
- Soporte: https://tricigo.com/support
- Sitio: https://tricigo.com

## Permisos sensibles

- **Conductor, ubicación en segundo plano.** `apps/driver/app.json` pide `ACCESS_BACKGROUND_LOCATION` en Android y `UIBackgroundModes` en iOS. Sirve para que el pasajero vea al conductor durante el viaje y para que el conductor siga en línea con la app minimizada. La justificación para Play está en `apps/driver/store-metadata/background-location-declaration-form.md`.
- **Pasajero, cámara y fotos.** La cámara, para la foto de perfil y para escanear el QR de un regalo. Las fotos, para la foto de perfil, un reclamo sobre un viaje y la licencia de los conductores de una flota. Los textos están en `apps/client/app.json`.
