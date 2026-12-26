# Fichas de las tiendas

Dónde está cada texto y cada imagen que se carga en Google Play y en App Store Connect. Los textos viven en `apps/<app>/store-metadata/`; aquí no se copian. Los pasos para publicar están en `docs/RELEASE_CHECKLIST.md`.

Revisado el 2026-12-23 contra el código de `master`.

## Las dos apps

| | Pasajero | Conductor |
|---|---|---|
| Nombre instalado (`app.json`) | TriciGo | TriciGo Conductor |
| Identificador en iOS y Android | `app.tricigo.client` | `app.tricigo.driver` |
| Proyecto de EAS | `bb3c1a52-284b-476e-8a7d-8ef5f04b465e` | `4f32a103-ff3b-4222-b5f6-22da581f5fc5` |
| Carpeta | `apps/client/store-metadata/` | `apps/driver/store-metadata/` |

## Qué hay en cada carpeta

| Archivo | Para qué |
|---|---|
| `es/listing.md`, `en/listing.md` | Nombre, descripción corta y descripción larga de la ficha |
| `es/release-notes.txt` | Novedades de la versión. Las lee el workflow de las tiendas |
| `aso-keywords-private.md` | Palabras clave, subtítulo y texto promocional del App Store |
| `app-store-review-notes.md` | Notas para quien revisa la app en Apple |
| `data-safety.md` | Respuestas del formulario de seguridad de los datos de Google Play |
| `content-rating.md` | Respuestas de la clasificación de contenido |
| `background-location-declaration-form.md` | Solo conductor. Declaración de ubicación en segundo plano para Google Play |
| `feature-graphic.png` | Imagen destacada de Google Play, 1024 × 500 |
| `screenshots/`, `SCREENSHOTS_GUIDE.md` | Capturas y cómo se sacan |

Cómo sacar capturas limpias en un celular o en el emulador: `CLAUDE.md`, § «Capturas de tienda (store screenshots)».

## Límites de cada campo

| Tienda | Campo | Límite |
|---|---|---|
| Google Play | Nombre de la app | 30 caracteres |
| Google Play | Descripción corta | 80 |
| Google Play | Descripción larga | 4000 |
| Google Play | Novedades | 500 |
| App Store | Subtítulo | 30 |
| App Store | Texto promocional | 170 |
| App Store | Palabras clave | 100 |

`pnpm --filter @tricigo/utils test` mide los textos de los archivos de arriba (`storeListings.test.ts`), y `pnpm check:release-notes`, las novedades. Las dos cosas corren en cada PR. Si alguien cambia la ficha directamente en la consola, hay que traer el cambio aquí.

## Cuentas para la revisión

Apple y Google entran con las cuentas demo por teléfono: pasajero `+5355550100` y conductor `+5355550101`.

- El código de las dos vive solo en el secret `DEMO_OTP_CODE`. Se pega a mano en cada consola. Nunca se escribe en el repo, en un PR ni en un chat.
- Son cuentas de prueba: el despacho automático ofrece sus viajes solo a conductores de prueba (`CLAUDE.md`, § «Cuentas de prueba aisladas del despacho»).
- No se usan en las rondas de prueba. No les cambies el vehículo, el estado ni nada que vea quien revisa.
- Las notas de revisión nombran además dos cuentas por correo, `reviewer-rider@tricigo.com` y `reviewer-driver@tricigo.com`. **No existen** (comprobado en la base el 2026-12-23): no las cargues en la consola.

## Enlaces que piden las tiendas

- Política de privacidad: https://tricigo.com/privacy
- Términos: https://tricigo.com/terms
- Soporte: https://tricigo.com/support
- Eliminar la cuenta: https://tricigo.com/account/delete
- Sitio: https://tricigo.com

## Permisos sensibles

El motivo de cada permiso, tal como lo lee la persona en iPhone, está en `apps/<app>/locales/infoplist/{es,en,pt}.json`.

- **Conductor:** ubicación en segundo plano. Android pide `ACCESS_BACKGROUND_LOCATION` y iOS declara `location` en `UIBackgroundModes` (`apps/driver/app.json`). Sirve para que lleguen viajes cercanos mientras está en línea y para que el pasajero vea el trayecto durante el viaje.
- **Pasajero:** la ubicación se pide solo con la app en uso. La cámara es para la foto de perfil y para leer el QR de un regalo. Las fotos son para el perfil, un reclamo sobre un viaje y la licencia de los conductores de una flota.
