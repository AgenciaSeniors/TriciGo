# Pantallas, textos y diseño

> Parte de [`CLAUDE.md`](../../CLAUDE.md), que tiene las reglas de siempre y el índice. Una lección nueva de este tema va aquí, con su título en ese índice.

### Claves i18n: en las tres apps, toda clave está en es, en y pt (TG-92)

**En la app del pasajero, la del conductor y la web (`apps/client`, `apps/driver`, `apps/web`), toda clave que se usa está en `es`, `en` y `pt`**, también las etiquetas de accesibilidad. Con `fallbackLng: 'es'`, una clave que no está en ningún JSON muestra el español del `defaultValue` en inglés y en portugués, y nada falla. El 2026-12-06 pasaba con 236 claves del pasajero (cuenta corporativa, errores al pedir un viaje, conductor sin GPS, SOS, chat, recibo, Soporte), y el 2026-12-09, con 311 del conductor y 455 de la web.

Lo exige el test de cada app (`apps/<app>/src/__tests__/i18nKeys.test.ts`), con el escáner de `@tricigo/screen-test/i18n-keys` (`packages/screen-test/src/i18nKeys.ts`, que tiene sus propias pruebas). Lee las carpetas de la app con el compilador de TypeScript (el pasajero y el conductor leen también `packages/ui/src`: sus encabezados y pantallas de flota se ven en las dos) y resuelve el namespace de cada `t()` como i18next:
- el `useTranslation('ns')` del componente, alias incluidos (`{ t: tc }`); un mismo archivo puede tener componentes con namespaces distintos (`rides.tsx`);
- el prefijo `ns:` en la clave o la opción `{ ns }` ganan;
- `i18next.t` e `i18n.t` usan `common`;
- un `t` recibido como parámetro se llama `t`, o tiene un nombre parecido y el tipo de una función de traducción (`tc: Translate`);
- la clave puede ser un literal o un `?:`, `??` o `||` de literales, y revisa cada uno;
- con `count`, hace falta una forma por cada categoría plural del idioma, o la clave sin sufijo. En español y portugués son `_one`, `_many` y `_other`: i18next elige `_many` para un millón y no cae a `_other`, así que una clave con solo `_one` y `_other` mostraba su nombre (lo encontró la revisión cruzada de TG-92). En los JSON, `_many` es una copia de `_other`, también en inglés, que no la usa pero la pide `pnpm check:i18n`.

Falla si falta una clave en un idioma, si los idiomas no tienen los mismos `{{valores}}`, si una forma plural no muestra un valor que muestran las otras (salvo `count`), si la llamada no pasa un valor que el texto usa o pasa uno que el texto nunca muestra, o si un `defaultValue` es una plantilla `${}`, que no se puede traducir: el texto va al JSON con `{{valor}}`. La pantalla de Soporte del pasajero tiene además una prueba que la renderiza en inglés y en portugués (`apps/client/src/screens/__tests__/support.screen.test.tsx`).

- **El `defaultValue` puede quedarse** (la mayoría de las llamadas lo tienen), pero no reemplaza la entrada en los JSON. Si una clave se usa en dos lugares, el texto es uno solo: dos textos distintos son dos claves.
- **Con la clave en el JSON, el `defaultValue` no se muestra nunca.** En la revisión del viaje, `ride.discount_applied`, `corporate.budget_remaining` y `corporate.per_ride_cap` recibían el monto con un `defaultValue` que lo mostraba, pero el JSON tenía la etiqueta sola (la usan el recibo y Cuenta corporativa), así que el monto no aparecía en ningún idioma. Por eso la prueba falla con un valor que el texto no muestra, y esas llamadas pasaron a claves propias (`ride.promo_discount_applied`, `corporate.budget_remaining_amount`, `corporate.per_ride_cap_amount`).
- **Un texto se cambia en los tres JSON, no solo en el `defaultValue`**, por lo mismo. Al mergear `master` en la rama de TG-92, #1410 había cambiado 11 textos a «TriciCoin» solo en el `defaultValue`, porque esas claves todavía no estaban en ningún JSON; la rama las agregaba con el texto anterior, y el merge los habría deshecho sin ningún conflicto.
- **El `defaultValue` es el español de su clave** (`checkDefaults`, en la prueba de claves de cada app, 2026-12-11). Cuando entró la prueba, 199 llamadas tenían otro: el código decía una cosa y la pantalla mostraba otra, a veces un texto que no encajaba ahí (`common:errors.generic` como título mostraba «Algo salió mal. Inténtalo de nuevo.»). Un default con plural se compara con la forma `_other`. Si una llamada necesita otro texto, es otra clave.
- **Antes de agregar una clave a `common.json` o `rider.json`, buscarla en las otras apps y en el panel** (`grep -rn "'<clave>'" apps packages`): una llamada que la usa con otro `defaultValue` deja de mostrar su texto en los tres idiomas. Con TG-92 pasó con `profile.notif_permission_msg`: el conductor la usa con su propio texto (sin las notificaciones no recibe ofertas), así que el pasajero tiene `profile.notif_permission_msg_rider`.
- **Un helper que recibe el `t` de quien llama nombra el namespace en cada clave** (`t('common:wallet.txn_recharge')`). Las pantallas de flota traducen con `driver` y les pasan su `t` a `ensurePickerPermission`, cuyas claves están en `common`: el aviso de permiso de la foto de la licencia salía en español. Sin el prefijo, la prueba pide el namespace.
- **No se traduce a través de un helper.** Una función que le pasa su parámetro a `t` como clave (`const tr = (key) => i18n.t(key, …)`) esconde las claves: la prueba falla en cada llamada con un literal (`tr('auth.title')`) y pide llamar a `t` con la clave entera. Así estaban los enlaces de login de las dos apps (`authLink.ts`) y el aviso de permisos del conductor (`overlayPrompt.ts`) hasta la segunda revisión cruzada de TG-92.
- **Una clave que llega a `t` desde una constante** va en una propiedad `*Key` (`labelKey`, `qKey`) o en un `key:` con puntos, y la prueba la revisa con el namespace del archivo. Si el archivo no tiene `useTranslation`, se agrega a `KEY_MODULES` de la prueba de esa app. En un archivo con dos hooks, la constante lleva el prefijo (`labelKey: 'driver:profile.plate_photo'`).
- **El resto de los textos con puntos de un archivo** (un mapa como `DOC_LABELS`, una función que devuelve una clave) los revisa `checkStrings` en los namespaces del archivo y de la app: si es una clave, tiene que estar en los tres idiomas; si empieza con una sección de esos namespaces y no está en ningún JSON, falla como clave que falta. Un texto así que no es una clave va en `NOT_KEYS` de la prueba de esa app, con su motivo (hoy, solo `ride.complete` en el conductor: el nombre de una operación de la cola sin conexión).
- **`common.json` no tiene sección `common`:** `t('common.cancel')` con el `t` de `common` no existe. Se usan las claves de arriba de todo (`cancel`, `retry`, `back`, `loading`, `save`, `load_error`) o `errors.generic_title` («Error»). `driver.json` sí tiene una sección `common`, así que en el conductor `t('common.error')` con el `t` de `driver` es válido.
- **Una palabra para cada cosa** (`packages/utils/src/__tests__/localeVocabulary.test.ts`, 2026-12-10): en español, «billetera», «saldo», «quitar» y «recogida», no «wallet», «balance», «remover» ni «pickup»; en inglés, «top up», no «recharge»; en portugués, «e-mail». Salió de leer los 957 textos que agregó TG-92. Esa lectura encontró además un valor en español dentro de un texto traducido (`formatTimeAgo` en «Visto hace {{time}}» daba «Seen ahora ago»): un `{{valor}}` que es un texto también se traduce. La prueba de texto sin traducir (abajo) lo ve cuando el texto está escrito en la llamada, no cuando lo devuelve una función.
- **El español escrito fuera de `t()` también falla** (`apps/<app>/src/__tests__/untranslatedText.test.ts`, con el escáner `@tricigo/screen-test/untranslated-text`, 2026-12-11). Con la app en inglés o en portugués ese texto salía en español: el pago con tarjeta, la búsqueda de conductor del pasajero, el detalle del viaje en la web. La prueba encuentra el texto JSX (también el que va entre llaves, como `{x ? 'Completado' : 'Cancelado'}`, salvo el CSS de un `<style>`), el texto de una prop que se lee (`placeholder`, `title`, `accessibilityLabel`, `aria-label`…) o de una propiedad que una pantalla o el sistema muestran tal cual (el título de una pantalla, el `dialogTitle` de la hoja de compartir, el `body` de una notificación), los textos de `Alert.alert` y `Toast.show`, y cualquier otro texto con letras del español (`¿ ¡ ñ` o una vocal con tilde) o con dos palabras o más entre las que hay una palabra común del español. También encuentra un valor en español que se le pasa a `t()`, porque sale igual en todos los idiomas («Visto hace ahora»). Deja afuera la clave de `t()`, los `defaultValue` (y los `default*` que van junto a una clave, como `defaultQ`), los logs, los errores que se lanzan, las comparaciones y los metadatos de las páginas de Next, que el servidor muestra en español a los buscadores.
  - **El español que tiene que quedar va en `ALLOWED`** de la prueba de esa app, con su motivo: lo que lee el servidor («Cerca de …», 00546), lo que lee otra persona en español (las palabras de la nota para el conductor, las descripciones del SOS para el equipo), las palabras de búsqueda, los nombres (idiomas en su propio idioma, lugares, marcas) y las unidades. Un archivo que no se revisa va en `IGNORED_FILES`. Una entrada que ya no encuentra nada falla, para que la lista no se llene de entradas viejas.
  - **La web deja afuera sus páginas de marketing, SEO y legales** (ciudades, provincias, aeropuerto, servicios, inicio, blog, cookies, reembolsos, AML, envíos) y las vistas previas de los enlaces compartidos. Traducirlas es una decisión de producto y legal, pendiente de Eduardo.
- **No revisa las claves armadas en tiempo de ejecución** (`` t(`service_type.${slug}`) ``) ni una clave sin punto guardada en una constante.
- **El panel admin queda afuera:** es solo en español.

### Un error en pantalla: nunca con las palabras del servidor, y nunca en lugar de la lista (TG-390, 2026-12-23)

PostgREST y Postgres contestan en inglés técnico («Could not query the database for the schema cache»), y ese texto llegaba a la persona.

- **Una lectura que falla** guarda la clave de `readErrorKey(err, 'app/qué-se-leía')` y la pantalla muestra `t(clave)`, así cambia con el idioma.
- **Una acción que falla** muestra `getErrorMessage(err, t)`. El motivo que escribe nuestro servidor (un `RAISE` en español) pasa tal cual; lo de PostgREST y Postgres sale como «Error del servidor». Sin `t`, el texto es siempre español: unos 35 lugares de las apps todavía lo llaman así.
- **Lo que contesta el gateway y no PostgREST** (un 502 a 504, un 520 a 527, o un 5xx sin `code`) llegaba en inglés: supabase-js entrega su texto sin el número. `makeTimeoutFetch` le pone `server_unavailable` delante en todo `/rest/v1/`, y `getErrorMessage` lo reconoce, también cuando un servicio relanza solo el texto. El número, el `code` y las palabras del gateway siguen ahí: de eso dependen `isServerUnavailable`, la cola sin conexión y los pasos del viaje. No agregar frases en inglés a una lista.
- **Un log no usa `getErrorMessage`,** que ya no trae la causa técnica: en el conductor, `describeError(err)`.
- **Si falla la página siguiente de una lista, la lista queda.** El motivo y «Reintentar» van debajo, y el botón pide esa misma página. Con `onEndReached`, el desplazamiento no la pide solo después de un fallo (`apps/driver/app/profile/reviews.tsx`).

### Universal links + Expo Router: el `pathPrefix` del intent filter debe tener ruta interna que matchee

**Bug crítico verificado 2026-05-24 (PR #190).** Después de un pago NETOPIA exitoso desde el dev client del driver, el WebBrowser interno mostraba **"404 / Página no encontrada / Volver al inicio"** en dark theme dentro de la app driver (NO en CustomTabs). El pago se completó OK server-side (wallet acreditada), pero la pantalla de retorno se rompía.

**Causa raíz:** `apps/driver/app.json` declara:
```json
"intentFilters": [
  { "scheme": "https", "host": "tricigo.com", "pathPrefix": "/app/driver", "autoVerify": true }
]
```

Cuando NETOPIA redirige el WebBrowser a `https://tricigo.com/app/driver/wallet?intent=<id>`, Android detecta el universal link y delega al driver app (anulando el WebBrowser dismiss matching, sobre todo en dev client builds). Expo Router intenta resolver `/app/driver/wallet` contra el filesystem `apps/driver/app/`. **No existe** esa ruta (las rutas reales son `(tabs)/wallet`, `wallet/recharge`, etc.) → renderiza `+not-found.tsx` = pantalla 404.

**Fix canónico:** crear una ruta interna que matchee el `pathPrefix` del intent filter. Para driver con `pathPrefix=/app/driver`:

```
apps/driver/app/app/driver/wallet.tsx   ← nuevo archivo
```

Contenido mínimo:
```tsx
import { useEffect } from 'react';
import { router, useLocalSearchParams } from 'expo-router';
import { View, ActivityIndicator } from 'react-native';

export default function UniversalLinkRedirect() {
  const { intent } = useLocalSearchParams<{ intent?: string }>();
  useEffect(() => {
    const t = setTimeout(() => {
      router.replace(intent ? `/(tabs)/wallet?intent=${encodeURIComponent(intent)}` : '/(tabs)/wallet');
    }, 100);
    return () => clearTimeout(t);
  }, [intent]);
  return (
    <View style={{ flex: 1, justifyContent: 'center', alignItems: 'center', backgroundColor: '#0a0a0a' }}>
      <ActivityIndicator size="large" color="#ff6a00" />
    </View>
  );
}
```

**Patrón general:** para cualquier `pathPrefix` del intent filter, crear la jerarquía de directorios + archivo `.tsx` que matchee literalmente. Por ej:
- `pathPrefix=/app/client/wallet` → `apps/client/app/app/client/wallet.tsx`
- `pathPrefix=/ride/share` → `apps/<role>/app/ride/share.tsx`

**Por qué el cliente NO había reportado el mismo bug:** el user manualmente desactivó "Open supported links" en Android settings para `tricigo.com` (visible en `pm get-app-links` como `Disabled: tricigo.com`). Cuando está disabled, Android NO delega → CustomTabs carga la URL → ve el bridge web (que renderiza el botón "Abrir en TriciGo"). En dev client builds, ese setting parece bypassearse y el universal link SÍ se delega → 404 sin la ruta interna.

**Cómo diagnosticar este tipo de bug:**

1. **Si el user reporta "veo 404 en la app móvil después de un pago/share/deeplink"**: distinguir si es 404 del bridge web (curl da 404) o del Expo Router de la app (curl da 200, screenshot muestra dark theme matching `+not-found.tsx`).
2. **Screenshot via ADB**: `adb shell screencap -p /sdcard/X.png && adb pull /sdcard/X.png ./X.png` — con `cd` al directorio destino + `MSYS_NO_PATHCONV=1` para evitar git-bash path conversion (`adb pull` con paths Unix-style en Git Bash convierte mal).
3. **Confirmar la actividad foreground**: `adb shell dumpsys activity activities | grep topResumedActivity`. Si es `MainActivity` del app móvil (NO CustomTab), el 404 está adentro del app.
4. **Comparar el screenshot con `+not-found.tsx`** del app. Si match, el bug es de Expo Router falta de ruta.

**Patrón post-fix:** hacer el mismo cambio simétricamente en TODOS los apps que tengan `intentFilters` similares (cliente + driver), aunque solo uno reporte el bug. El otro app probablemente tiene el bug latente esperando que el user re-active el setting.

### Eliminar feature UI sin tocar la DB (patrón canónico)

**Verificado 2026-05-24 (PR #193).** Cuando el usuario quiere "eliminar X feature del menú" pero la feature tiene infra de DB ya aplicada a prod (tabla, columna JSONB, RPC, etc.), el patrón seguro es **poda quirúrgica de UI + código TS/RN, dejando la DB intacta**.

**Decisión tree:**

| Pregunta | Si SÍ | Si NO |
|---|---|---|
| ¿La feature tiene Edge Function/cron que escribe a la tabla? | Detener el writer antes de borrar UI. | Pasar al siguiente. |
| ¿La feature tiene Edge Function/cron que LEE la tabla y dispara efectos (notif, email, cron job)? | Considerar disable del consumer o usar feature flag. | Pasar al siguiente. |
| ¿Alguna RPC de matching engine usa la columna/tabla? | Verificar si los filtros son NULL-safe (`IS NULL OR …`). | Pasar al siguiente. |
| ¿La data existente en la tabla tiene valor analítico/legal? | DEJAR la tabla — solo borrar UI. | Considerar drop en otra PR. |

**Patrón típico para la PR:**

1. **Quitar items del menú** que llevan a las pantallas (la única "puerta" del usuario).
2. **DELETE** los archivos `.tsx` de las pantallas (Expo Router elimina la ruta automáticamente).
3. **DELETE** los services TS dedicados (`xxx-feature.service.ts`).
4. **Quitar exports** de `packages/api/src/index.ts` y `packages/types/src/index.ts`.
5. **Quitar tipos** dedicados (`XxxFeature` interface, etc.) y campos relacionados en interfaces padre.
6. **Quitar i18n** solo de namespaces exclusivos (ver patrón i18n abajo).
7. **DB / migraciones / matching engine queda intacto.** Documentar en commit + PR body que es decisión explícita.

**Ejemplo concreto (PR #193):**
- Eliminadas "Preferencias de viaje" + "Turnos recurrentes" del driver.
- DEJADAS: `driver_profiles.preferences` JSONB (00257), tabla `driver_recurring_shifts` (00259), matching engine 00262 (NULL-safe).
- Net: 12 archivos, –1322 líneas. Build verde, sin rollback risk.

**i18n cleanup minimal:**
- Solo borrar namespaces **driver-exclusivos** (ej: `shifts.*` en `driver.json`).
- NO borrar keys del namespace `preferences.*` en `common.json` — son compartidas con el rider's `ride-preferences.tsx`.
- Si una key usa `t('key', { defaultValue: '…' })` sin entrada en JSON (convención post-2026-04 de CLAUDE.md), no hay nada que borrar — el código se va con la pantalla.
- Verificar con grep antes: `grep -r "preferences\.shared_key_name" --include="*.tsx"` — si solo aparece en archivos que borraste, safe to remove. Si aparece en otro app, dejar.

**Verificación post-poda:**
- `pnpm check-types` (turbo) — debe pasar en los 4 apps.
- Grep paranoia: `grep -r "<symbol-borrado>" --exclude-dir=node_modules --exclude-dir=supabase/migrations` — debe devolver 0. Las migraciones quedan referenciando el símbolo en comments — eso está OK.
- `git diff --stat` — debe coincidir con los archivos planeados (sin sorpresas).

### Fix RN 0.83.x bug: `ReactActivityDelegate.onUserLeaveHint` NPE crash

**Bug verificado 2026-05-25 en `app.tricigo.client`** (PIDs 25688, 26797 — reproducido 2+ veces consecutivas). Stack trace canónico:

```
FATAL EXCEPTION: main
Process: app.tricigo.client
java.lang.NullPointerException
  at java.util.Objects.requireNonNull(Objects.java:235)
  at com.facebook.react.ReactActivityDelegate.onUserLeaveHint(ReactActivityDelegate.java:192)
  at com.facebook.react.ReactActivity.onUserLeaveHint(ReactActivity.java:139)
  at android.app.Activity.performUserLeaving(Activity.java:9543)
  at android.app.Instrumentation.callActivityOnUserLeaving(Instrumentation.java:1803)
  at android.app.ActivityThread.performUserLeavingActivity(ActivityThread.java:6121)
  at android.app.ActivityThread.handlePauseActivity(ActivityThread.java:6102)
```

**Causa raíz:** Android dispara `onUserLeaveHint()` cuando el user sale de la activity (home button, fast app switch, universal-link redirect post-pago). `ReactActivityDelegate` línea 192 hace `Objects.requireNonNull(mDelegate)`. Si Android llama `onUserLeaveHint()` ANTES de que `onCreate()` complete (race condition durante cold-start interrumpido), `mDelegate` es null → NPE → app crash.

**Reproducción más común en TriciGo:** universal links post-pago NETOPIA que redirigen al app cuando recién está booteando.

**Fix canónico** (PR #220, 2026-05-25): custom Expo config plugin `with-user-leave-hint-safe.js` que durante `expo prebuild` inserta un override en `MainActivity.kt`:

```kotlin
override fun onUserLeaveHint() {
  try {
    super.onUserLeaveHint()
  } catch (e: NullPointerException) {
    android.util.Log.w("TriciGo", "onUserLeaveHint NPE swallowed (RN 0.83.x delegate race)", e)
  }
}
```

**Por qué es seguro ignorar el NPE:**
1. La activity está siendo backgrounded — JS bridge no tiene UI work pendiente que pueda quedar incompleto.
2. Android Activity lifecycle sigue normal, solo el callback dispatch al JS se omite.
3. Próxima vez que la activity vuelva a foreground, `onResume()` reinicializa el delegate correctamente.

**Aplicado a cliente + driver** (`apps/<app>/plugins/with-user-leave-hint-safe.js` duplicado per-app porque Expo config plugins son per-app, no compartibles via packages monorepo).

**Patrón general "fix nativo via custom Expo plugin":**
- Cuando el bug es en RN/Expo core nativo y no se puede arreglar via JS, custom plugin que parchea `MainActivity.kt` o `AppDelegate.swift` durante `prebuild`.
- Idempotencia via sentinel string en el code injection (evita doble-inject).
- Anchor primary + fallback (insertar al final del class). El anchor primary suele ser un método estable como `getMainComponentName()`.
- Documentar en plugin comment: stack trace exacto + causa raíz + por qué es seguro el fix.
- **Verificación requiere rebuild APK** (15-20 min EAS Build). El dev client existente NO tiene el fix hasta que se compile un APK nuevo.

**Reproducir el bug si vuelve:**
1. Driver/cliente app en cold-start (apenas lanzada, 0-2s post launch).
2. Recibir un universal link o cambiar de app antes de que `onCreate()` complete.
3. Logcat capture `E/AndroidRuntime: FATAL EXCEPTION: main` → `java.lang.NullPointerException at ReactActivityDelegate.onUserLeaveHint:192`.

**Si el bug reaparece post-fix:** el plugin no aplicó. Verificar con `eas build --profile development --platform android` que el APK tiene el override (grep `TriciGo:user-leave-hint-safe` en logcat al lanzar).

#### Follow-up SDK 55: el anchor del plugin inyectaba el override FUERA de la clase (PR #288, 2026-05-29)

**Bug verificado.** Tras subir a Expo SDK 55 / RN 0.83.x, el APK dejó de compilar:

```
MainActivity.kt:51:5 Unresolved reference: override
> Task :app:compileDebugKotlin FAILED
```

**Causa raíz:** `with-user-leave-hint-safe.js` ancla la inyección después de `getMainComponentName()` con un regex `getMainComponentName\(\)[^}]*}`. En SDK ≤54 ese método tenía cuerpo con llaves (`{ return "main" }`), así que el `}` matcheaba el cierre del método. En **SDK 55** Expo migró el template de `MainActivity.kt` a **expression-body** (`override fun getMainComponentName(): String = "main"`, **sin llaves**). El `[^}]*}` entonces corría hasta la PRIMERA llave que encontraba — la del **cierre de la clase** — e inyectaba el `override fun onUserLeaveHint()` *después* de cerrar la clase → método suelto a nivel de archivo → `Unresolved reference: override`.

**Fix canónico (PR #288):** anclar al **header de la clase** en lugar de a un método, e insertar justo después de la llave de apertura de la clase:

```js
// Anchor robusto: la declaración de la clase + su llave de apertura.
const classHeader = /(class\s+\w+\s*:\s*ReactActivity\s*\([^)]*\)\s*\{)/;
// Insertar el override inmediatamente DESPUÉS de `{` → siempre dentro de la clase,
// sin importar si los métodos usan block-body o expression-body.
contents = contents.replace(classHeader, `$1\n${OVERRIDE_SNIPPET}`);
```

**Lección general:** los config plugins que parchean `MainActivity.kt`/`AppDelegate.swift` por regex **no deben anclar a cuerpos de método** (cambian entre SDKs: block-body ↔ expression-body). Anclar a estructuras estables: el header de la clase + su `{`. Verificar el plugin con un test Node que corra el `.replace` sobre el template del SDK nuevo y assertee que el snippet quedó **dentro** del bloque de la clase (contar llaves, o regex `class ... { ... <snippet> ... }`). Aplicado a cliente + driver (plugins duplicados per-app).

### Una función-estilo de `Pressable` PUEDE descartar su bloque de layout — pero NO siempre. Verificar en celu, nunca reescribir en masa

> **Ojo:** hasta 2026-07-31 esta sección afirmaba que los props de layout dentro de una función-estilo de `Pressable` **siempre** se descartan. **Eso es falso** y llevaba a reescribir código sano. Texto corregido abajo con las dos verificaciones en dispositivo real.

**Síntoma (PR #701, 2026-06-28).** En la wallet del cliente, botones `Pressable` con `flex: 1` (y después `width: '50%'`, y hasta `width: <px>`) **colapsaban al ancho de contenido** aunque su contenedor SÍ era full-width. `pnpm check-types` pasaba y el bundle era fresco (Metro `--clear` + `console.log` de `useWindowDimensions`: valores correctos, sin aplicarse al render).

**Segunda aparición (2026-07-31, perfil del conductor).** `renderMenuRow` en `apps/driver/app/(tabs)/profile.tsx` ponía TODO el layout de la fila dentro de `style={({ pressed }) => [{ flexDirection:'row', padding…, borderBottom… }, pressed && {…}]}`. En el celu la fila salía **apilada en vertical** (ícono / label / chevron), sin padding y sin separadores, mientras cada estilo-objeto de los hijos se aplicaba perfecto. Fix: mover la caja a un `View` interno con estilo-objeto y dejar solo el paint en children-as-function.

**NO es una regla universal — medido, no deducido.** En la MISMA app, mismo build y misma sesión, cinco `Pressable` con la **forma idéntica** (`[{layout inline}, pressed && {…}]`) renderizan **perfecto**, incluido uno con `flexDirection:'row'` + paddings:

| Call site | Layout dentro de la función | En celu |
|---|---|---|
| `driver/(tabs)/profile.tsx` `renderMenuRow` | `flexDirection`, paddings, `borderBottom*` | **ROTO** |
| `driver/wallet/recharge.tsx:379` | `flexDirection`, `gap`, paddings, bordes | sano |
| `driver/wallet/recharge.tsx:491` | `flex: 1`, paddings, bordes | sano |
| `driver/(tabs)/trips.tsx:255` | márgenes, `borderRadius`, sombra | sano |
| `driver/(tabs)/wallet.tsx:370` y `:502` | paddings / `width`+`height`+`borderRadius` | sano |

También sanos: los 3 botones flotantes del mapa en `driver/(tabs)/index.tsx` (`position:absolute` + `width/height`, función que devuelve **objeto**) y `AddressSearchBar` (array con refs de `StyleSheet.create`).

**Descartado como causa** (no volver a investigar por ahí): (a) **no** es dev-vs-release — reproduce igual en un dev client debug; (b) **no** fue un bump de dependencias — `nativewind` es **4.2.2 desde 2026-03-08** y `react-native` 0.83.4 / `expo` ~55.0.14 no se movieron nunca, así que el perfil **estuvo mal desde el rediseño #234**, no "se rompió"; (c) **no** es el interop de NativeWind por lo que se lee en `react-native-css-interop@0.2.2`: `cssInterop(Pressable, {className:"style"})` sin `className` deja `style` intacto (`cleanup()` sale temprano porque Pressable no tiene `nativeStyleToProp`). **El mecanismo real sigue sin explicación.**

**En iPhone también pasa, y en lugares sanos en Android (2026-12-10, TG-150).** En un iPhone 17 con iOS 27 perdían el tamaño, el borde y el fondo: dos botones del mapa del conductor, «Eliminar cuenta», «Agregar parada» del pasajero y los montos de Recargar, que la tabla de arriba da por sanos. Una prueba de pantalla no lo ve (react-native-web aplica la función): `pressableShape.test.ts` de cada app lee el código de esos botones. Un botón redondo sobre el mapa del conductor es un `MapRoundButton`.

**Regla operativa (lo importante):**
1. Cuando una fila/botón salga apilado o sin padding y el bloque de estilo viva en una función-estilo → aplicá el fix canónico de abajo.
2. **NO barras el repo reescribiendo todas las call sites con esa forma.** En 2026-07-31 se auditaron 17 puntos en 13 archivos del driver: **7 candidatos de forma idéntica, 0 rotos**. Reescribirlos habría sido churn con riesgo de regresión en pantallas de dinero.
3. Antes de tocar una call site sospechada, **verificala en celu** con el A/B de abajo.

**A/B decisivo (2 min, cero ambigüedad).** Con el dev client conectado a Metro: `git stash push -- <archivo>` → **reload completo** en el celu (no fast-refresh: los cambios de layout no recalculan en caliente) → mirar → `git stash pop`. Mismo build, mismo celu, misma sesión: lo único que cambia es el código. Si con el código viejo se ve roto y con el nuevo bien, la causalidad está probada. Este método reemplaza a las conjeturas sobre el mecanismo.

**Fix canónico** (y default recomendado para código nuevo — es inmune al problema sea cual sea su mecanismo, y es lo que ya hacen `@tricigo/ui/MenuRow` y `driver/src/components/settings/SettingsRow.tsx`, que renderizan bien):
- Poner el layout en un **estilo-objeto plano** — `style={{ width }}`, `style={styles.x}`, o un `View` interno que lleve la caja — nunca dentro de la función-estilo.
- Para el estado `pressed` sin tocar el layout, usar el **children-as-function** de `Pressable` y aplicar el prop de paint a un hijo con estilo-objeto:
  ```tsx
  <Pressable style={{ width }} android_ripple={{ color: 'rgba(255,255,255,0.18)' }}>
    {({ pressed }) => (
      <Inner style={{ width: '100%', opacity: pressed ? 0.9 : 1 }}>…</Inner>
    )}
  </Pressable>
  ```
- **Diagnóstico decisivo** cuando un flex-row "no llena el ancho": pintá el contenedor y los hijos con `backgroundColor` temporales + reload **limpio** (no fast-refresh: los cambios de layout en caliente no recalculan bien). Si el contenedor llena pero los hijos no → sospechar de la función-estilo. Un `console.log` de las dimensiones leído en el log de Metro confirma si los valores llegan correctos pero no se aplican.

### Un `Card` no se tiñe por `className`: NativeWind no respeta el orden en que se escriben las clases (verificado 2026-09-27)

**Síntoma:** `<Card theme="light" className="bg-orange-50 …">` se ve blanca; `<Card variant="filled" className="bg-error-light …">` se ve gris. Sin error ni warning: el tinte simplemente no aparece. Pasó en 5 tarjetas del driver (disputa, objeto perdido x2, reclamo, flota rechazada).

**Causa (medida con el compilador real, no deducida):** `react-native-css-interop` aplica las reglas que matchean ordenadas por especificidad y después por **orden en la hoja compilada** (`specificityCompare` en `dist/runtime/native/native-interop.js`); gana la última. Tailwind ordena las utilidades de un mismo plugin **alfabéticamente**, sin importar el orden del `className` ni del contenido escaneado. `Card` mete su propio fondo en el mismo `className` (`bg-white` en `theme="light"`, `bg-neutral-50` / `dark:bg-neutral-800` en `filled`…), así que un tinte solo gana si su nombre ordena después (`bg-primary-50` sí, `bg-orange-50` no). Un `dark:` pesa más que cualquier clase sin `dark:` en modo oscuro. Con `forceDark` / `theme="dark"`, `Card` pone el fondo como **estilo inline**, que le gana a toda clase.

**Regla:** una tarjeta con color propio es un `TintedCard` (`apps/driver/src/components/TintedCard.tsx`: la forma de `Card` sin fondo), nunca un `Card` con `bg-*` en `className`. `apps/driver/src/__tests__/cardTints.test.ts` compila cada `<Card>` y `<TintedCard>` del driver con NativeWind y falla si un color de `className` pierde o no existe en el tema. El cliente no tiene ese guard todavía.

**Lo mismo con `Text` de `@tricigo/ui`:** su color por defecto (`primary`) es `text-neutral-950 dark:text-neutral-50`. En modo claro, un `className="text-neutral-300"` o `text-error` pierde contra `text-neutral-950` (alfabéticamente va antes) y el texto sale oscuro; en modo oscuro gana `dark:text-neutral-50`. Así estaba la barra de navegación del conductor: los metros del paso, «Luego:» y «Salir» no se veían sobre la barra oscura (TG-78, TG-101). Un texto sobre un fondo propio lleva el color en `style`, que le gana a toda clase (`NavigationOverlay.tsx`).

**Trampa hermana:** una opacidad fuera de la escala de Tailwind (pasos de 5) no genera nada: `/10` existe, `/6` y `/12` no. Así estuvieron los bordes oscuros de `Card` (`dark:border-white/12` y `/6`) hasta #1048, que los pasó a `/[0.12]` y `/[0.06]`. Con esas clases por fin generadas, un `border-*` sin `dark:` que se le pase a un `Card` pierde en modo oscuro (por eso `ServiceTypeCard` usa `!border-primary-500`). Lo mismo pasaba en `MenuRow` (`forceDark`) y en el login del conductor (borde del `+53`, botón de Google y las líneas del divisor, que no se veían) hasta que se pasaron a `/[0.06]` y `/[0.12]`. En el admin, que también usa Tailwind 3.4, pasaba con `bg-primary-500/8` (la fila seleccionada en disputas, objetos perdidos y soporte no se marcaba) y con `from-primary-500/12` / `via-primary-500/6` en el ítem activo del `Sidebar`, hasta que se pasaron a `/[0.08]`, `/[0.12]` y `/[0.06]`. Ese ítem nunca tuvo fondo: sin la parada `from-`, `--tw-gradient-stops` queda sin definir y `bg-gradient-to-r` no dibuja nada aunque `to-transparent` sí exista. Con el tinte, `text-primary-600` en el rótulo activo quedaba en 3,6:1 en claro, por debajo de AA (sobre blanco ya estaba en 4,05:1), así que el rótulo pasó a `text-primary-700`: 4,9:1 en el peor punto del tinte. En oscuro sigue `dark:text-primary-400` (5,8:1). Un texto `primary-*` sobre un tinte de `primary-*` pierde contraste en los dos temas, así que hay que medirlo sobre el tinte y no sobre la superficie. La opción activa de `ProvinceSwitch` (`bg-primary-500/10`) tenía lo mismo y también pasó a `primary-700` (3,57 → 4,90:1). Lo mismo con el texto chico primario de `StatusBadge`, `FilterBar` (pestaña activa y chip de filtros), el rol `admin` de `users/page.tsx`, `toneBadge` en `app/page.tsx` y el chip "Asignármela" de disputas: 3,57 → 4,90:1 sobre el tinte, 4,60:1 en hover (`/15`). `KpiCard` queda en `primary-600` a propósito, porque lo usa en un ícono y en cifras de 44 px o más, que piden 3:1. Los otros tonos de esos mapas (`StatusBadge`, `FilterBar`, `toneBadge`, roles de usuarios) también estaban por debajo de AA en claro con `-600` sobre su `/10`, y pasaron a `-700` (verde, rojo, celeste) y `-800` (ámbar), igual que otras 48 líneas sueltas del admin con el mismo patrón (insignias, mapas de estado, chip de delta de `KpiCard`, acción destructiva de `DataTable`, fichas de `NotificationBell`). **Medir sobre todos los fondos donde se dibuja, no solo sobre el panel blanco:** el tinte se compone con lo que tenga abajo, y `surface`, el hover de fila de `DataTable` (`surface-sunken/60`) y `surface-sunken` son más oscuros. Con tinte `/10`, el peor caso de cada tono es: verde 4,54, rojo 5,16, celeste 4,88 y ámbar `-800` 5,98:1. El ámbar `-700` daba 4,65 sobre blanco pero 4,40 en el hover de fila y 4,24 sobre `sunken`, por eso es `-800`. `primary-700` pasa en panel, `surface` y hover de fila (4,63) y queda en 4,46 solo apoyado directo sobre el fondo de página `sunken`. Hoy ningún uso cae ahí: el peor contexto real es 4,60, el hover `/15` de "Asignármela" en un panel. Si se agrega una insignia primaria directo sobre la página, va con `primary-800` (6,17:1). Un tinte opaco (`bg-<hue>-50`/`100`) no depende del fondo de abajo. El verde y el naranja de Tailwind (`green`, `orange`; las cifras de verde de arriba son de `emerald`) en `-700` tampoco llegan sobre el fondo de página (4,19 y 4,26:1) y van en `-800`. Los chips del mapa en vivo son neutros con un punto de color; `apps/admin/src/browser/liveMapContrast.browser.test.ts` los mide en Chromium en los dos temas. El color del mapa (`STATE_COLORS`, `STATUS_COLORS`) es solo para puntos y marcadores, nunca para texto. El chip de Reportes (`primary-600` sobre `bg-primary-50`, 3,72:1) pasó a `primary-700` (5,10:1). Las insignias de estado del detalle de viaje (`-700` sobre `-100`) dan entre 4,52 y 5,49:1. **Texto suelto sin tinte, en claro:** `-600` no llega a 4,5:1 sobre blanco en verde (3,30), esmeralda (3,77), ámbar (3,19), amarillo (2,94), naranja (3,56), primario (4,05) ni celeste (4,10). Con `-700` (ámbar y amarillo `-800`) pasa en panel, `surface`, hover de fila y fondo de página (mínimo 4,53). El rojo `-600` pasa sobre blanco (4,83) pero no sobre el fondo de página (4,36) ni sobre `bg-red-50` (4,41). Las cifras grandes (≥24 px, o ≥18,66 px en negrita) y los íconos piden 3:1, así que ahí `-600` suele alcanzar. **Trampa del modo oscuro:** si el elemento no tiene variante `dark:text-`, oscurecer el color para el claro también lo oscurece en oscuro (verde `-700` sobre panel oscuro: 5,43 → 3,57). Hay que agregar `dark:text-<color>-600` para dejar el oscuro como estaba. La excepción son los fondos claros opacos sin `dark:bg-` (`bg-red-50`, `bg-orange-50`), que siguen claros en los dos temas. El campo `color` de `kpiCards` en `reports/page.tsx` no se usa: `KpiCard` no lo recibe. **El gris tenue `--ink-subtle` del admin** (318 usos de `text-ink-subtle`, más placeholders y algunos puntos) estaba en 2,67–2,96:1 en claro y 3,66–4,03:1 en oscuro. Se movió sobre la misma línea de tono hacia `--ink-muted`, hasta el valor más tenue que pasa 4,6 en todos sus fondos reales (panel, `surface`, hover de fila, página, fila seleccionada con tinte `/[0.08]`, contador `sunken/70`): claro `103 110 129` (mínimo 4,60, sobre la página) y oscuro `126 135 156` (mínimo 4,62, en fila seleccionada). La distancia con `ink-muted` baja de 2,36 a 1,37 en claro y de 1,96 a 1,44 en oscuro, pero la jerarquía se sigue notando. No lo aclares de nuevo para "recuperar" esa distancia: cualquier valor más tenue vuelve a quedar por debajo de AA. En oscuro todos siguen con `-400` (5,9 a 11,5:1). Regla para insignias y chips nuevos en claro: texto `-700` sobre un tinte `-500/10` (ámbar `-800`), nunca `-600`. Los `text-amber-700` que quedan van sobre `bg-amber-50`/`100` opaco, que es otro caso. Para buscarlas, un grep de `/N` con N no múltiplo de 5 en las clases (las fracciones como `w-1/3` o `top-1/2` son falsos positivos). Para chequear si una clase existe, compilarla: `postcss([tailwindcss({...config, content:[{raw:'<clases>', extension:'html'}]})]).process('@tailwind utilities;')`. El `tailwind.config.ts` del admin se carga con `require('jiti')(ruta, { interopDefault: true })(ruta)`, con la ruta absoluta: dentro de `node -e`, `__filename` vale `[eval]` y jiti falla.

### Animaciones de las apps: `Motion`, nunca `Animated` directo (TG-457, 2026-12-23)

`packages/ui/src/motion` decide un solo nivel por teléfono (`full`, `simple`, `basic`) con la memoria, «reducir movimiento» y las aperturas que fueron a tirones. Plan: `docs/superpowers/plans/2026-12-23-tg457-motion.md`.

- **Todo lo que se mueve usa `Motion.timing`, `spring`, `delay`, `stagger` o `loop`** de `@tricigo/ui/motion`: son los de `Animated`, y en `basic` van directo al final y avisan a quien espera; un bucle no corre. Lo mismo le pasa a lo que está en camino cuando la persona activa «reducir movimiento» (`moving.ts`): `Animated` directo no se entera. `motionGuard.test.ts` falla con una llamada directa. Lo que informa (el tiempo de una oferta, el toque sostenido del SOS, la búsqueda que sigue) va en su lista, con el motivo.
- **En el mapa del pasajero (TG-8), lo que decora mira `useMotionLevel()`** (halo, ondas, pines que se apartan, conductores que miran el viaje); **lo que informa, solo `useReducedMotion()`** (la cámara, y los vehículos entre dos posiciones): un teléfono con poca memoria también tiene que ver por dónde viene el conductor. `rideMapTrip.screen.test.tsx` compara el mapa entero cuadro a cuadro con «reducir movimiento».
- **Lo que se repite es un `Motion.loop(Animated.sequence([...]))`, nunca una animación que se vuelve a lanzar al terminar:** en `basic` termina al instante, se llama a sí misma sin fin y cierra la app. Lo comprueba `motionGuard.test.ts`.
- **`Animated.createAnimatedComponent(Pressable)` pierde las clases de NativeWind:** se envuelve un componente propio que dibuja el `Pressable` (`PlainPressable`, `pressMotion.tsx`), sin `cssInterop`.
- **React Native en Android funde cada imagen en 300 ms:** lo que tiene que verse en el primer cuadro lleva `fadeDuration={0}`.
- **El dev client esconde el splash nativo por su cuenta:** el paso del splash a la apertura solo se ve en un build de tienda.
- **El splash nativo se desvanece 400 ms encima de la app** si no se le dice otra cosa: las dos apps llaman a `SplashScreen.setOptions({ duration: 0, fade: false })`. Con el valor por defecto tapaba la mitad de la apertura.
- **La apertura («El rayo abre la pantalla») dura 2 s, más 0,7 para abrirse, y termina cuando su movimiento avisa**, no por un temporizador: el movimiento empieza cuando el hilo de la interfaz dibuja su primer cuadro. Todas sus medidas salen de `openingLayout` (`openingTimeline.ts`): si se cambia una, `openingSplash.screen.test.tsx` comprueba en nueve pantallas que las dos mitades cubren todo cerradas y nada abiertas. La primera apertura de cada teléfono es otra, «De salto en salto» (`hopsTimeline.ts`): sale una sola vez (`firstOpening.ts`, clave `@tricigo/first_opening_seen`), también para quien ya tenía la app. El teléfono la anota antes de mostrarla: si no puede guardar, sale el rayo. Para volver a verla hay que borrar esa clave. Si la apertura se rompe, la app sigue sin ella y quien la esperaba también (`OpeningGuard`).
- **Lo que se abre solo al arrancar espera a que la apertura se vaya** (`useOpeningCovers`, `openingGone`). El teclado, un `Modal` y un permiso del sistema son ventanas aparte y salen encima. `Input` con `autoFocus` ya espera; una hoja o un permiso nuevo tiene que hacerlo.
- **En las pruebas, react-native-web salta cada animación a su final:** para ver el camino, `playTimings()` de `@tricigo/screen-test/animated` con relojes falsos; para bucles, secuencias o algo que se detiene, `playAnimations()`, que pone el `Animated` real.

### Tema de la web: `data-theme` siempre está puesto (TG-125, 2026-12-10)

Las reglas oscuras de `globals.css` y `track.css` están escritas para `[data-theme="dark"]`. Hasta TG-125, con el teléfono en oscuro y sin elegir tema, nadie ponía el atributo: el texto salía claro sobre paneles blancos.

- **`THEME_SCRIPT`** (`apps/web/src/lib/themeScript.ts`) lo pone desde el `<head>`, antes de pintar, con lo guardado o con el tema del sistema. Está separado de `webTheme.ts` porque el layout es un componente de servidor y no puede importar hooks: `tsc` y las pruebas no lo ven, `next build` falla.
- **No agregar un hash ni un nonce al CSP por ese script:** con cualquiera de los dos, el navegador ignora `'unsafe-inline'` y bloquea los scripts de Next.
- **El tema se cambia solo con `setThemePreference`** (`webTheme.ts`). Lo que se ve antes de hidratar (el logo) se elige con CSS: `theme-light-only` y `theme-dark-only`.
- **Un campo de texto nuevo** lleva `input-base`, o fondo y color propios; lo exige `webTheme.test.tsx`. Un interruptor apagado usa `--switch-off` y un botón deshabilitado, `--border` con `--text-tertiary`.
- **Los mapas de la web (TG-8, 2026-12-23)** se arman con las piezas de `apps/web/src/lib/map/`: `useWebMap` crea el mapa, sigue el tema y el idioma, y da su estado (cargando, lento, falló, listo) con «Reintentar»; `route.ts` dibuja la ruta con sus dos trazos, `markers.ts` los pines, `vehicleMarker.ts` el vehículo y `useRideCamera` encuadra el viaje. Colores, grosores y tamaños salen de `packages/utils/src/mapBrand.ts` (`--map-*` en el CSS); `mapBrandGuard.test.ts` falla con un color o una URL de estilo escritos a mano.
  - **Lo que la página escribe sobre el mapa de un viaje lleva `data-covers-map`**: la cámara y los botones cuentan solo la parte del mapa que queda libre entre el encabezado, la hoja y esos avisos (`coveredInsets`). Sin esa marca, el conductor o el destino quedan detrás.
  - **Un dato que llega por su cuenta se escribe con el `setSourceData` de `useWebMap`**: mientras baja el estilo nuevo el mapa no tiene fuentes, y lo escrito con `getSource().setData` se pierde.
  - **El mapa sigue el tamaño de su caja** (`useWebMap`, con `trackResize: false`): el alfiler de «Mueve el mapa» está en el medio de la caja, y un lienzo de otro tamaño confirmaba un punto a 65 m del que se veía.
  - **Un mapa que es una caja en una página larga lleva `sharesScroll`**: un dedo desplaza la página y dos mueven el mapa. En `/book` se enciende recién con el viaje elegido, porque antes mover el mapa con un dedo es elegir el punto.
  - **Después de `map.remove()`, Mapbox lanza un error si se le pide una fuente o una capa**, y las limpiezas de React corren en el orden en que se declararon los efectos: una limpieza que toca el mapa pregunta antes `isChanging()`.
  - **Las pruebas** usan el mapa de mentira `src/screens/__tests__/support/fakeMapbox.ts`.
  - El respaldo de rutas de OSRM no anda en la web: el CSP no permite `router.project-osrm.org`.
  - Un servicio nuevo de la búsqueda de la dirección de un punto (`reverseGeocodeStructured`) va también en `connect-src` del CSP: lo exige `addressLookupCsp.test.ts`.

### Placeholders de carga: 1,35:1 contra su fondo, y con la forma de la pantalla (TG-115, 2026-12-18)

Las barras de `Skeleton` (`@tricigo/ui/Skeleton`) eran `#E2E8F0` y `#262626` al 40–80 % de opacidad: entre 1,03 y 1,27:1 contra su fondo en todas las pantallas de las dos apps, o sea invisibles (captura `pas/01`, el inicio del pasajero).
- **El color es `colors.skeleton`** (`packages/theme/src/colors.ts`): `#CFC7B9` en claro y `#33405F` en oscuro. El pulso va de `SKELETON_OPACITY.max` (1) a `.min` (0,85), y en ese punto todavía llega a 1,35:1 contra cada fondo donde se dibuja (no 3:1: un placeholder no es un control): las páginas de `Screen`, el papel y las tarjetas cubanas (`elev2` incluido) y las cajas de `SkeletonCard` y `SkeletonBalance`. Lo mide `apps/client/src/screens/__tests__/skeletonContrast.screen.test.tsx`; un fondo nuevo se suma ahí.
- **No pisar el color con `style={{ backgroundColor }}`.** Así lo hace todavía la lista de notificaciones del conductor (`neutral-200` sobre `#F8FAFC`, ~1,2:1). Un esqueleto propio usa `colors.skeleton` y `SKELETON_OPACITY`, y empieza en `.max`: con las animaciones apagadas se queda ahí.
- **`Skeleton` lee el tema de NativeWind salvo que reciba `mode`.** Una pantalla que pinta con los tokens del store de tema (`cubanLight`/`cubanDark`) le pasa `mode`, así la barra y su fondo salen del mismo tema; en las pruebas de pantalla el stub de NativeWind es siempre claro.
- **El estado de carga tiene la forma de la pantalla que reemplaza.** El del inicio del pasajero (`HomeLoadingState`) dibuja la barra de arriba, la tarjeta del saldo, «¿A dónde vamos hoy?» con su buscador y la fila de servicios, sobre el papel y las tarjetas `elev1` del inicio. Antes dibujaba el diseño viejo de mapa a pantalla completa (un bloque `elev2` y una hoja abajo), un mapa que el inicio ya no tiene. Lo comprueba `homeLoading.screen.test.tsx`.
- **Sin arreglar:** la lista de notificaciones del conductor.

### Superficies oscuras del pasajero: azul marino, nunca un gris (TG-101, 2026-12-24)

En oscuro, lo que dibuja el pasajero (`apps/client` y `packages/ui`) usa la familia `cuban-dark-*`, o `cubanDark` si el color va en el código. Se elige mirando qué hay detrás:
- **`paper`:** una página o una hoja (`Screen`, `BottomSheet`).
- **`elev1`:** lo que se apoya en ellas: tarjetas, campos, fichas.
- **`elev2`:** lo que se apoya en un `elev1`, lo presionado o lo elegido. También una forma sin borde que tiene que verse sobre las dos (la burbuja del otro en el chat, `IconButton` secundario).
- **`border`:** bordes y divisores. Es 1,2:1 sobre `elev1`: si el borde es la única señal de un control (una casilla vacía) va `ink-3`, y la línea de una ruta va `dusk`.
- `apps/client/src/__tests__/darkGreys.test.ts` falla con un `dark:bg|border|divide-neutral-600…900`, con `darkColors.background|border|card|hover` en el pasajero y con una clase `cuban-dark-*` mal escrita, que no pinta nada. Lo que se queda gris está en su lista, con el motivo.
- Una pantalla se mide en los dos temas con `darkSurfaces.screen.test.tsx`.

### `KeyboardAvoidingView` no sirve dentro de `Screen` (Android 2026-11-20, QA R2-07; iPhone 2026-12-10, TG-150)

**Síntoma:** al tocar el campo de texto, el teclado tapa el campo, el botón Enviar y lo que hay arriba. Pasaba en el chat de las dos apps, que usaba `behavior={undefined}` en Android.

**Pasar a `'height'` no lo arregla** (medido en el emulador de 360×800 con un log en el chat): el teclado medía 275 dp (`screenY` 501), pero el componente de RN 0.83 tomó como alto inicial el de su primer layout (800, antes de que el `SafeAreaView` aplique los márgenes; el real era 712) y compara su posición relativa al padre con `screenY`, que es absoluta. El campo siguió debajo del teclado.

**En iPhone falla por otra cosa (medido en un iPhone 17):** compara la posición de la vista dentro de su contenedor con la del teclado en la pantalla. Dentro de `Screen` el contenedor empieza debajo de la barra de estado, así que el contenido sube 62 puntos menos de lo que hace falta: justo la barra para escribir del chat. A pantalla completa, dentro de un `Modal`, mide bien: por eso `BottomSheet` y `CancelTripSheet` lo siguen usando.

**Lo que se usa:**
- **Pantalla con el campo abajo** (chat, ticket de soporte): `KeyboardAwareView` de `@tricigo/ui/KeyboardAwareView`, uno solo para las dos apps. En iOS mide la vista en la pantalla (`measureInWindow`) y deja libre lo que tapa el teclado. En Android, una `View` con `paddingBottom` igual a `endCoordinates.height` de `keyboardDidShow`, que RN calcula como el teclado menos la barra de navegación (`ReactRootView.checkForKeyboardEvents`).
- **Formulario que se desplaza:** `Screen scroll` y `DraggableSheet scrollable` pasan `automaticallyAdjustKeyboardInsets` (solo iOS), que hace lugar para llegar al final del formulario pero sube solo el renglón del cursor, una vez: un texto de varios renglones se seguía escribiendo detrás del teclado. Por eso, cuando el teclado terminó de abrir, `revealFocusedField` (`useRevealFocusedField.ts`) desplaza hasta mostrar el campo entero.
- **`DraggableSheet` a medio abrir:** gorhom traba la lista en el inicio y deshace cualquier desplazamiento (así quedaba tapado el código de entrega). La hoja se abre entera primero y muestra el campo cuando llegó. Un campo de un `Modal` dibujado dentro de la hoja (el motivo de cancelación) no cuenta: `measureLayout` también responde por él, así que se busca el `Modal` entre los padres.
- **Hoja propia pegada abajo** (la de elegir vehículo del pasajero): `useKeyboardInset(ref, campos)`, del mismo archivo, dice cuánto subirla. En Android cuenta solo el teclado de un campo que esté dentro de `campos`: lo oyen todas las pantallas montadas, también el de un `Modal` encima. En Android ese número no cuenta la barra de navegación: una pantalla que termina detrás de la barra, como la reserva, le suma `insets.bottom` (TG-84).
  - En Android nada corre la lista hasta el campo, y la hoja del envío se achica al subir: lo hace `useRevealTypedField` (`apps/client/src/hooks/useRevealOnOpen.ts`), al abrirse el teclado y en el `onFocus` de la lista.
  - **Desde Android 11, React Native avisa solo cuando el teclado aparece o desaparece, no cuando cambia de alto.** Gboard abre con el alto anterior y después lo ajusta: el de números mide unos 44 dp menos que el de letras. Por eso debajo de la hoja hay una franja de su mismo color (si no, se ve el mapa) y el campo se muestra encima del botón fijo, nunca pegado al teclado.
  - **El lugar del teclado al final de una lista no se quita cuando el teclado se cierra** (`SearchPanelList`, TG-355): Android pone en un cuadro en su nuevo final una lista que se acortó, y con `keyboardDismissMode="on-drag"` eso pasa bajo el dedo (156 puntos en la búsqueda). Se quita cuando la lista ya está donde puede estar sin ese lugar. Y un `paddingTop` en el `style` de un `ScrollView` no entra en su recorrido en Android: el final de la lista queda sin alcanzar. Va en una caja afuera.
- **`Modal` propio:** `KeyboardAvoidingView` con `behavior="padding"` solo en iOS, a pantalla completa, o directamente `BottomSheet`.
- **`BottomSheet` con campos (TG-327):** en Android el `Modal` no se achica con el teclado: React Native 0.83 hace edge-to-edge la ventana del `Modal` (`ReactModalHostView`, `decorFitsSystemWindows(false)`), y así el `adjustResize` que pide no hace nada; Expo SDK 55 no deja apagar edge-to-edge. Pasa `avoidKeyboard` (`packages/ui/src/BottomSheet.tsx`): en Android la hoja usa como relleno el `height` de `keyboardDidShow`, que es el inset del IME de la ventana menos la barra de navegación (`ReactRootView.checkForKeyboardEvents`), o sea lo que el teclado tapa de la ventana, sin coordenadas de pantalla ni medidas de la raíz (una ventana partida que no empieza en y=0 ya no confunde nada). Ese aviso llega solo cuando el teclado aparece: si `Dimensions` cambia el tamaño de la ventana o de la pantalla con el teclado abierto (girar, cambiar el tamaño de la ventana), la hoja olvida el cuadro y cierra el teclado, y el próximo toque en un campo trae el cuadro real. Con el teclado arriba, el panel usa toda la ventana bajo la barra de estado, esconde el asa y deja 8 dp de margen, así una ventana baja todavía tiene lugar para desplazar el formulario. iOS sigue con su `KeyboardAvoidingView`. Pon el formulario en un `ScrollView` con `style={{ flexShrink: 1 }}` y `keyboardShouldPersistTaps="handled"`, para que la nota y «Guardar» se alcancen. Ejemplo: `apps/client/app/profile/saved-locations.tsx`; la prueba `savedLocationsKeyboard.screen.test.tsx` lee el código de React Native instalado y falla si una actualización cambia esto. **El botón que envía un formulario más alto que la hoja va en `footer`** (TG-491): queda a la vista debajo de lo que se desplaza y encima del teclado; al final del formulario no se veía al abrir «Recargar». Si lo que marca un error puede quedar fuera de la vista, `scrollToView` (`@tricigo/ui/useRevealFocusedField`) lo trae. **Dos contenidos que se turnan en la misma hoja llevan cada uno su `ScrollView` con su `key`:** con una sola, la lista de países abría tan abajo como estaba el formulario, y con letra grande su buscador quedaba tapado.
- **Sección que se abre al final de una lista** (sin teclado, como «Código promocional» en la hoja de reserva, TG-84): `useRevealOnOpen` (`apps/client/src/hooks/`) corre la lista hasta mostrarla. Mide la lista y la sección, así que no depende del alto del pie. El espacio que se le pide debajo no puede pasar del `paddingBottom` de la lista: en iOS `scrollTo` no se frena en el final.
- **Un botón que aparece bajo el campo al escribir** («Dar propina», TG-479): el teclado ya está abierto y no avisa. Va en un `View` con `ref`, ese `ref` se pasa a `useRevealFocusedField` y a `useAndroidFieldReveal`, y lo que devuelven los dos va en el `onLayout` de lo que contiene el campo y el botón. Se mide el botón: con letra grande mide el doble.

**Sin revisar:** las demás pantallas con `KeyboardAvoidingView` (login, verificar teléfono, completar perfil, tickets de soporte, onboarding del conductor). Antes de cambiarlas, probar en el emulador con el teclado abierto: `uiautomator` devuelve la posición del botón aunque el teclado lo tape, así que la prueba es una captura.

### Dónde termina una pantalla abajo (TG-99, 2026-12-10)

`Screen` reservaba el borde inferior entero (34 pt en un iPhone, la barra de navegación en Android), así que las listas se cortaban antes del borde, con una franja de fondo debajo. El `SafeAreaView` nativo toma los márgenes del proveedor raíz sin mirar dónde está la vista: dentro de una pestaña también reservaba esos 34 pt, encima de la barra de pestañas. Ahora:
- **`Screen scroll` sin `edges`:** el desplazamiento llega al borde y el contenido termina con `insets.bottom`. No hace falta nada más.
- **Lista propia** (`FlatList`, `ScrollView`, también dentro de un `KeyboardAvoidingView`): `edges={SCREEN_EDGES_NO_BOTTOM}` (de `@tricigo/ui/Screen`) y la lista suma `useSafeAreaInsets().bottom` a su `paddingBottom`.
- **Caja de color propia adentro** (la crema del conductor sobre un `Screen` blanco): el margen va dentro de la caja; si no, queda una franja del color de `Screen` debajo.
- **Pestaña con la barra visible:** `edges={SCREEN_EDGES_NO_BOTTOM}` sin margen: la barra de pestañas ya cubre la barra de inicio.
- **Diseño fijo** (un botón al pie, el chat, el ticket con `KeyboardAwareView`): sin `edges`. En Android, `KeyboardAwareView` cuenta con que `Screen` reserve la barra de navegación.
- **Con `edges`, `Screen` no agrega nada abajo:** el contenido se encarga.
- **Pruebas:** `setSafeAreaInsets` de `@tricigo/screen-test/safe-area` (el stub rellena los bordes como la vista nativa) y los lectores de `@tricigo/screen-test/layout`.
- **Pendiente:** la tarjeta «HOY» del inicio del conductor, que tapa la barra de pestañas (es la hoja deslizable, no `Screen`), y Ganancias y Crédito del conductor, que todavía reservan el borde encima de las pestañas.

### Un encabezado, el margen de 20 pt y la tipografía de la marca en las apps (TG-104, 2026-12-18)

Antes, el pasajero tenía cinco formas de volver atrás (un círculo de 35 pt con el título a 62, 76 u 87 pt, un cuadrado de 39 pt, un enlace «Volver», una flecha suelta) y el conductor cinco botones y títulos a tres alturas; el margen lateral iba de 14 a 41 pt según la pantalla. Ahora:
- **NativeWind usa 14 pt por rem en las dos apps:** `px-4` es 14 pt en el teléfono, `px-5` es 17,5 y `pt-4` es 14, no 16, 20 y 16. Un tamaño que tiene que ser exacto va inline, con el token, no con una clase.
- **Encabezado:** `ScreenHeader` (`@tricigo/ui`): un círculo de 44 pt con el título en una línea de 44 pt al lado. `ProfileScreenHeader` es el mismo `ScreenHeader`. Para el espacio de abajo, la prop `marginBottom`: una clase `mb-*` no le gana al valor por defecto.
- **Altura del encabezado:** `SCREEN_HEADER_TOP` (`@tricigo/theme`, también `layout.screenHeaderTop`), 14 pt entre el área segura y la línea del encabezado, inline. Nunca encima de un segundo inset del área segura: `Screen` ya lo aplica. Una pantalla que se dibuja sin `Screen` suma la constante al inset real, no un número fijo.
- **Página clara fija:** `onLight` en `ScreenHeader` y `ScreenTitle` usa la tinta del tema claro aunque el tema guardado sea oscuro. Lo usa la respuesta a una disputa del conductor, sobre `#F8FAFC`: con la tinta oscura el título daba 1,085:1.
- **Margen:** `SCREEN_GUTTER` (`@tricigo/theme`, también `layout.screenGutter`), 20 pt, el de la home. `<Screen padded>` lo pone inline. Una pantalla que arma su propio contenedor (con `padded={false}` y la página hasta los bordes) usa el token, no un número propio, y no suma `px-*` dentro de un `Screen padded`.
- **Botones que se reparten una fila:** `flex: 1` de la fila, en un estilo-objeto plano (ver arriba), nunca `(ancho de la ventana − margen) / 2`: esa cuenta se rompe cuando cambia el margen. Así quedaron «Recargar» y «Regalar» en las dos billeteras.
- **Título y rótulo de sección:** `ScreenTitle` (Bricolage bold 24/30) y `SectionLabel` (el «RECIENTES» de la home: JetBrains Mono 600, 10 pt, mayúsculas). Los tamaños, colores y márgenes van inline, para que el orden de las clases de NativeWind no los pise (ver «Un `Card` no se tiñe por `className`»).
- **La página crema del conductor llega a los bordes:** su `Screen` va con `bg="cuban"` (#2096, lo revisa `pageBackground.test.ts`) y `padded={false}`, y el margen de 20 pt va dentro de la página, también en cada estado que la pantalla devuelve antes (cargando, lectura fallida). Dentro de un `Screen` con margen, el margen de `Screen` se suma al de la página, y con otro fondo queda una franja a cada lado. Lo revisan `creamPage.test.ts` (lee el código) y `creamPageEdges.screen.test.tsx` (dibuja las 20 pantallas).
- **Una acción al lado del título** le quita ancho: con el margen, «Notificaciones» (163,5 pt) y «Marcar todo leído» (89 pt) no entran en 320 dp y el título se partía dentro de la palabra. En las dos bandejas la acción va al final de la fila de filtros.
- **Cajas de ícono (decisión D26):** una sola caja, `IconTile`, en `MenuRow` y en la `ProfileRow` del pasajero. El tono `success` (verde), `warning` (ámbar) y `error` (rojo) conserva su color porque dice algo; `primary`, `info` y `neutral` son el naranja de la marca. No usar un color de estado para distinguir una fila de otra.
- **Guard:** `apps/{client,driver}/src/__tests__/sharedHeader.test.ts` falla si un archivo dibuja su propia flecha de volver o un enlace «←». La lista de excepciones solo se achica: una entrada que ya no encuentra nada falla.
- **Pruebas:** `@tricigo/screen-test/brand-layout` (`readSharedHeader`, `sectionLabels`, `recordClassNames`, `sideMargin`, `headerTop`, `rowFit`). `sideMargin` suma el espacio izquierdo subiendo el árbol con el rem de 14 pt, lee también `StyleSheet.create`, deja que el estilo propio de una vista le gane a sus clases y cuenta solo la clase que NativeWind aplica (`pl` antes que `px` antes que `p`). `packages/screen-test/src/__tests__/brandLayout.test.tsx` lo compara con el compilador de NativeWind. `headerTop` mide la línea del encabezado desde el área segura y no mide si hay algo dibujado arriba.
- **Pendiente:** unas 40 pantallas, casi todas porque PRs abiertos las cambian, y las que todavía hacen el margen con clases. La lista, pantalla por pantalla, está en `docs/superpowers/plans/2026-12-18-tg104-header-margin-type.md`. No hay todavía un guard del margen exterior.

### En Android el lector de pantalla lee el texto del campo, no `accessibilityLabel` (TG-315, 2026-12-18)

El texto de un campo vacío es su ejemplo (`placeholder`): TalkBack decía «Triciclo Eléctrico. Editar casilla» y nunca «Modelo». Un campo lleno tampoco decía su nombre. `Input` une el campo a su etiqueta con `accessibilityLabelledBy`, y TalkBack la lee al final («… de Modelo»).
- **Un `Input` sin `label` visible** (solo un ejemplo corto, como «L (cm)»): pasa `accessibleName` (TG-315). `Input` lo pone como texto oculto, sin ocupar lugar ni ser una parada propia del lector, y une el campo a ese texto igual que a una etiqueta.
- **Un `TextInput` suelto** necesita lo mismo a mano: `nativeID` en el texto que lo nombra y `accessibilityLabelledBy` en el campo. iOS lo ignora y sigue leyendo `accessibilityLabel`.
- **Poner el nombre en `accessibilityHint` no sirve:** TalkBack descarta una ayuda igual al nombre.
- **No quitar el enlace después de montado:** React Native 0.83 no lo borra.
- **Las pruebas solo ven las propiedades.** Lo que se oye se comprueba con TalkBack en el emulador, que ya lo trae: se activa con `settings put secure enabled_accessibility_services com.google.android.marvin.talkback/com.google.android.marvin.talkback.TalkBackService` y `settings put secure accessibility_enabled 1`.

### `accessible` en un contenedor esconde sus botones en iPhone (TG-476, 2026-12-24)

Un `View` con `accessible` es un solo elemento para el lector de pantalla, y VoiceOver no llega a nada de lo que tiene adentro. `Card` y `TintedCard` lo ponían siempre: en Configuración, «Eliminar cuenta» no existía para quien usa VoiceOver. En Android los botones de adentro sí se alcanzan, así que ahí no se nota.
- **Una tarjeta es un contenedor.** Si solo tiene texto y se lee de una vez, quien la usa pasa `accessible` y su `accessibilityLabel`.
- **Un texto agrupado con un botón al lado** son dos piezas: el grupo en su propio `View accessible`, y el botón afuera (las filas de movimientos de las billeteras, `WalletMigrationBanner`).
- **Un `Pressable` ya es una sola pieza:** un botón o un enlace dentro de otro tampoco se alcanza («Leer los Términos», dentro de la casilla de aceptar).
- `packages/utils/src/__tests__/readAsOnePiece.test.ts` falla con el primer caso y con una fila que dice `accessible`; el tercero no lo ve.

### `Alert.prompt` existe en Android y no hace nada (TG-150, 2026-12-10)

«Eliminar cuenta» del conductor preguntaba `if (Alert.prompt)`, que en Android también es verdadero: React Native define la función en las dos plataformas, con el cuerpo solo para iOS. El botón no hizo nada en Android desde abril. Una confirmación escrita va en una hoja nuestra (`DeleteAccountSheet`), igual en las dos. La app del pasajero usa `Alert.alert`, que anda en las dos.

### Un texto que se achica para entrar puede salir a 4 puntos en iPhone (TG-150, 2026-12-10)

Con `adjustsFontSizeToFit` y `numberOfLines={1}`, iOS también mira el alto. Si el renglón tiene un alto fijo y la caja queda medio punto más baja por redondeo, el texto «no entra» a ningún tamaño y sale diminuto: el saldo de la billetera se dibujaba a 4 puntos. `Text` de `@tricigo/ui` le da un `minHeight` un punto mayor que el renglón en ese caso. Un `Text` de React Native suelto con esa opción necesita lo mismo.

### Tres medidas que el navegador resuelve bien y el teléfono no (TG-38, 2026-12-26)

Una prueba de pantalla no ve ninguna de las tres, porque `react-native-web` las resuelve como el navegador.
- **Una imagen de la app (`require`) con `width` y `aspectRatio` sale con el alto de su archivo.** React Native pone los píxeles del archivo debajo del estilo, en Android y en iPhone. Pasó con la foto del login y con la calle de La Piquera en Ayuda. Va una caja con `aspectRatio` y la imagen adentro, al 100 % de ancho y de alto. Una imagen por URL no lo necesita. `pictureSize.test.ts` falla con la próxima.
- **Una fila con `flexWrap: 'wrap'` no baja de línea si su único hijo flexible crece y se encoge** (`flex: 1`, o `flexGrow` con `flexShrink`, aunque lleve `flexBasis`): Yoga le da 0 de ancho propio, y con letra grande el texto se parte por la mitad. Ese hijo lleva `flexGrow: 1` y `maxWidth: '100%'`, o un `minWidth`.
- **Una vista que pasa a `flex: 1` con la pantalla abierta conserva el ancho que tenía,** y como `flex: 1` no encoge, su texto se sale. Pasó con «Asistente automático» al abrir el teclado. Va `flexGrow: 1` con `flexShrink: 1`.
- **Para comprobar una fila sin teléfono,** Yoga está en `node_modules/react-native/ReactCommon/yoga` y se compila con `clang++` en unos segundos. React Native lo usa con `YGErrataAll`. Un estilo que cambia en marcha se cambia sobre los mismos nodos (`setStyle` y `setDirty(true)`, como `updateYogaProps`): armada de cero, la fila sale bien.

### Un `useTranslation` que se renderiza antes de `initI18n` tira la app (1.8.0 del pasajero, verificado 2026-10-17)

**Síntoma:** al abrir la 1.8.0 del pasajero aparece "App Error: Should have a queue. You are likely calling Hooks conditionally…" (Sentry `TRICIGO-MOBILE-19`, stack `AppProviders → useDeepLinkHandler → useTranslation → useState`). Hubo 9 eventos en 8 dispositivos desde el 16/10, prácticamente todas las instalaciones de esa versión.

**Causa:**
- El pasajero inicializaba i18n en un `useEffect` de `AppProviders`, o sea después del primer render.
- #1134 agregó un `useTranslation` en `useDeepLinkHandler`, que corre dentro de `AppProviders`.
- En `react-i18next` 15, si todavía no hay instancia, `useTranslation` vuelve sin llamar a sus hooks. En el render siguiente ya la hay y los llama, y React ve otro orden de hooks.
- Lo dispara cualquier render de `AppProviders` posterior a la inicialización: un cambio de usuario o el fin del splash de 2,5 s.
- Los componentes que montan después de la inicialización no se ven afectados.
- El `"sideEffects": false` de `@tricigo/i18n` (#1154) no tuvo que ver.

**Arreglo:**
- `bootI18n()` (`apps/client/src/lib/i18nStartup.ts`) inicializa en español cuando carga el módulo de `AppProviders`, antes del primer render.
- El efecto solo cambia al idioma guardado o al del dispositivo, con `applyStartupLanguage`.
- Mientras quede la 1.8.0 instalada, "Reintentar" en la pantalla de error recupera la app: vuelve a montar todo con i18n ya listo.

**Regla:** i18n se inicializa antes del primer render. El conductor usa el mismo patrón desde el 2026-10-17 (`apps/driver/src/lib/i18nStartup.ts`), con su propia regla de idioma: el guardado y, si no hay, español, sin mirar el idioma del celular. Una app nueva hace lo mismo.

**Para probarlo:** no hay renderer de React Native en el repo. Una prueba temporal con `// @vitest-environment jsdom` y `react-dom/client` (están en el `node_modules` de la raíz) renderiza un componente con `useTranslation` dos veces. Si i18n se inicializa entre los dos renders, falla; con `bootI18n()` antes, anda.

---

### Colores de la web: el naranja como texto (TG-57, 2026-12-05)

El naranja de la marca (`--primary`, `#FF4D00`; en el tema oscuro `#FF6D38`) da 3,3:1 sobre blanco y no llega a los 4,5:1 que pide un texto chico. Decisión de Eduardo: el naranja de la marca no cambia, y en `apps/web/src/app/globals.css` hay cuatro tokens para usarlo bien:

- **`--primary-text`** para texto y enlaces naranjas: `#b23600` en claro (4,56:1 o más sobre los fondos claros y sobre los tintes naranjas de 10 % y 20 %); en oscuro queda `#FF6D38`.
- **`--on-primary`** (negro) para el texto sobre un botón o una superficie naranja. El blanco da 3,3:1 en claro y 2,8:1 en oscuro.
- **`--primary-on-white`** para texto naranja sobre algo que es blanco en los dos temas (un botón blanco dentro de una sección naranja). `--primary-text` no sirve ahí: en oscuro vale `#FF6D38`, que da 2,8:1 sobre blanco.
- **`--primary-display`** (el naranja de la marca) solo para el acento de un título grande (h1, h2): un texto grande pide 3:1.

`color: var(--primary)` no se usa en ningún lado, y un fondo naranja fijo con texto blanco fijo tampoco: `apps/web/src/__tests__/textContrast.test.ts` falla en los dos casos. Los fondos, bordes e íconos siguen con `--primary`.

**El color del texto sobre naranja tiene que sobrevivir al `:hover`.** `.rides-filter-tab:hover` (dos clases) le ganaba por especificidad a `.rides-filter-tab--active` (una) y, con el mouse encima, pintaba el texto naranja sobre la pestaña naranja: 1,85:1 en claro y 1:1 en oscuro, medido en Chrome. Un `:hover` que cambia el color de algo que también puede estar lleno de naranja deja afuera ese estado (`.rides-filter-tab:hover:not(.rides-filter-tab--active)`). La misma prueba resuelve la cascada de los CSS de la web (`globals.css` y `track.css`: `!important`, especificidad, orden y `@media`) para cada regla con un relleno naranja, en reposo, con el mouse, con foco y apretada, en los temas claro, oscuro y oscuro del sistema. Arma el elemento desde el selector (una clase `bloque--mod` lleva también `bloque`, como en el marcado), así que un botón naranja nuevo entra solo; uno sin texto adentro va a `NO_TEXT_FILLS` con el motivo. `ORANGE_FILLS` queda para los casos que necesitan el marcado real (la pestaña dentro de `.rides-filter-tabs`). jsdom no puede poner el mouse sobre un elemento: la prueba marca los estados con atributos `data-state-*` y cambia cada `:hover`, `:focus` o `:active` del selector por ese atributo.

**El chequeo lee el código con TypeScript, no con regex (2026-12-11).** La primera versión buscaba `var(--primary)` y bloques `{{ … }}` con expresiones regulares, y se le escaparon cuatro formas: un fallback (`var(--primary, #FF4D00)`: el botón «Sí, lo veo» de `/track/[id]` tenía texto blanco, 3,33:1 en claro y 2,80:1 en oscuro), un objeto de estilo que devuelve una función (`btnStyle(enabled)` de `/login` y `/verify-phone`), una rama de una condición (`color: enabled ? 'white' : …`) y un degradado (`linear-gradient(135deg, var(--primary), #FB923C)`, cortado en su primera coma). Ahora `textContrast.test.ts` recorre con TypeScript cada objeto de estilo, cada `style="…"` de un HTML armado como texto (marcadores de mapa), cada `el.style.x = …` de un handler y cada regla de los CSS; evalúa todas las combinaciones de las condiciones y resuelve cada color en los tres temas, con fallbacks y degradados. Exige:
- todo texto sobre un relleno naranja llega a 4,5:1 (naranja por tono: también literales como `#ea580c`), y un elemento con relleno naranja y texto adentro tiene su propio `color`;
- ningún `color` es un naranja por debajo de 4,5:1 sobre blanco, salvo los tokens de texto o cuando el JSX del archivo lo pinta sobre un relleno opaco donde llega (el «Listo» del recorte de foto, sobre negro). El ámbar oscuro de los avisos (`#b45309`, `#92400e`) pasa;
- `--primary-display` va solo en un elemento JSX cuyo tamaño, calculado con su estilo inline, las reglas CSS que lo alcanzan y los valores del navegador para los títulos, es texto grande (24 px, o 18,66 px en negrita) a 375 y a 1280 px de ancho. Si el archivo no fija el tamaño, falla. No se usa en los CSS ni en un HTML armado como texto. El título «TriciGo» de `/track/share/[token]` lo usaba a 16 px (`--text-lg`) y pasó a `--primary-text`.

jsdom descarta un `font-size` que no entiende (`clamp()` incluido): la prueba lo lee como la propiedad personalizada `--raw-font-size`. Los íconos SVG con `stroke="#fff"` sobre un relleno naranja (decorativos) no se revisan: el chequeo mira la propiedad `color`.

### Grises y ámbar legibles en las apps (TG-100, 2026-12-18)

Todo texto de las apps llega a 4,5:1 en los dos temas, medido sobre el fondo real donde se dibuja. Dos tokens de `packages/theme`:

- **`subtleText`** (`#666666` claro, `#8A9AAA` oscuro): texto secundario chico en pantallas que ponen su propio fondo (fechas, IDs, leyendas, placeholders).
- **`accent.warmText`** (`#8A5200` claro, `#FFB547` oscuro): ámbar usado como texto, por ejemplo la línea en dólares de las billeteras. `accent.warm` (`#FFB547`) queda para puntos, rellenos y bordes: como texto sobre blanco da 1,4–1,8:1.

- **Medir la pantalla renderizada, no la paleta.** `renderedContrast.ts` (uno en `src/screens/__tests__` de cada app) compone el color del texto con el fondo y la opacidad de cada ancestro. Una opacidad en el contenedor baja el contraste del texto: las tarjetas de servicio de la home web atenúan solo la imagen, nunca el texto.
- **El guard** `apps/client/src/__tests__/lowContrastGreysGuard.test.ts` lee pasajero, conductor y `packages/ui`, y falla con un gris que no llega a 4,5:1 sobre la más oscura de las superficies claras (`neutral[100]`, `bg.elev2`), sin importar cómo esté escrito: token, hexadecimal o clase con cualquier variante menos `dark:`. Por eso `neutral[500]` (#737373) no sirve para texto: 4,7:1 en blanco y 4,2:1 en un campo; se usa `neutral[600]`. Su allowlist comentada cubre ramas oscuras, superficies oscuras fijas e íconos (que piden 3:1); una entrada que ya no coincide también falla. Las tintas de los paneles oscuros del conductor (`midnightEmber.map.text`) solo pueden estar en los archivos de su lista `DARK_PANELS`, y ahí nunca sobre un fondo claro. No sigue un gris guardado antes en una variable.
- **«muted» y «subtle» en los paneles Expo-web del pasajero** (`(tabs)/index.tsx`, `(tabs)/rides.tsx`, `WebActiveRideView`, `WebAddressInput`): dos grises y ningún tercero, decisión de Eduardo del 2026-12-18. «muted» es `textMuted` (`colors.text.secondary`, `#525252` en claro; `#B7C4CF` en oscuro) y «subtle» es `textSubtle`/`textFaint` (`subtleText`). Se separan por tamaño, no por peso: «subtle» solo en texto de apoyo de 12 px o menos (fechas, IDs, notas, los rótulos en mayúsculas de 10 y 11 px), y «muted» en todo lo demás, placeholders incluidos. Lo exige `apps/client/src/__tests__/mutedSubtleBySize.test.ts`, que lee esos archivos con el parser de TypeScript y le da a cada uso el tamaño de su texto: el de su estilo, el de un estilo en que se esparce o el de un ancestro, y 16 px si no hay ninguno. Íconos, bordes y fondos no cuentan. Un panel nuevo con esa paleta se suma a `PANEL_FILES`.
- **Una tarjeta de servicio de la home web que no se puede elegir** (sin ruta, sin estimado para la ruta o una Moto Deportiva que no se puede pedir) muestra «No disponible» (`home.web_not_available`) junto al nombre, ignora el clic (`aria-disabled`) y no muestra el cursor de enlace. Solo la imagen se atenúa. No usa `disabled`: un botón deshabilitado se traga el clic del «Avísame» que lleva adentro.
- **La burbuja naranja propia del chat del conductor** tiene el texto, la hora y las marcas en el azul marino `midnightEmberScreen.text.primary` (5,37:1), en los dos temas: el blanco da 3,33:1. Enviado y leído se distinguen por la forma del ícono.
- **Pendiente:** íconos por debajo de 3:1, dos rótulos ámbar del conductor (`HomeBottomSheet` y Ganancias), `cubanDark.ink.subtle` (TG-101), `StatusBadge` neutro y `recurring-rides.tsx`. La regla de tamaño de «muted» y «subtle» no se aplicó al panel admin (`ink-muted` e `ink-subtle`, 353 usos de `text-ink-subtle`) ni a `apps/web`.

### Checklist de paridad cross-app (auditoría 2026-06-10, PRs PARITY-1/2)

**Regla:** toda feature de pasajero debe existir en paridad **web ↔ app móvil**, con contraparte **driver** (si interactúa) y **admin** (si se gestiona/configura). La auditoría 2026-06-10 (informe en `~/.claude/plans/necesito-un-analisis-para-bright-hamming.md`) encontró la paridad casi perfecta — el único gap funcional era recurrentes en web (cerrado en PARITY-1) — porque ~95% de la lógica vive en `packages/api` y ambas superficies consumen los mismos services.

**Todo PR que toque una feature de pasajero debe responder en su body:**
1. ¿Existe/actualicé el equivalente en **client** Y en **web**? (si no aplica, decirlo explícitamente — ej. corporativo avanzado con facturas/reportes es web-first por decisión)
2. ¿El **driver** ve/reacciona correctamente? (card de oferta, viaje activo, wallet, earnings)
3. ¿El **admin** puede verlo/gestionarlo/configurarlo? (página de detalle/gestión; si agregás un tunable a `platform_config`, sumalo a `KNOWN_KEYS` de `settings/platform-config` + help text es/en/pt en `admin.json` — las filas sin metadata se renderizan crudas)
4. ¿i18n es/en/pt en los namespaces correctos? (keys de copy real a los 3 locales; labels triviales con `defaultValue`)
5. ¿Tipos de notificación nuevos mapeados en los **3 inboxes** (client/driver/web: icono + navegación al tocar)? Los inboxes mapean por las categorías reales que `send-push` escribe en `notifications.type` (`ride`, `announcement`, `blog`…), no por el enum legacy.

**Patrón canónico para fixes cross-surface:** PRs apareados como PASS#3 — #477 (client/driver) + #478 (web/admin) — cada uno con branch fresh desde `origin/master`.

**Trampas verificadas al auditar paridad (2026-06-10):**
- Los agentes Explore reportan gaps falsos con frecuencia — **verificar cada gap con grep/Read directo antes de reportarlo**. De ~14 gaps reportados, 10 eran falsos (la web SÍ tenía shared ride, add-stop en vivo, gift+QR, preview de cancelación, tier badge, anuncios, tags de review; el driver SÍ tenía OTP de entrega+foto; el admin SÍ tenía incidents/[id] y override de nivel).
- La página admin `settings/platform-config` lista **todas** las filas de `platform_config` (KNOWN_KEYS solo agrega tipo/help) — un tunable "ausente" del UI suele estar presente pero sin metadata.
- Rutas web espejo de pantallas móviles: la web usa páginas con inline styles + CSS vars (`var(--primary)`, `var(--bg-card)`) y los mismos services de `@tricigo/api` — ver `apps/web/src/app/profile/recurring-rides/page.tsx` como referencia del patrón (flag check con `useFeatureFlag`, auth con `getSession`, `WebSkeletonList`/`WebEmptyState`).

### Auditoría de frescura de datos (clase "stale-on-mount") — dimensión PERMANENTE

**Clase de bug a chequear en TODA auditoría de UI mobile.** En las apps Expo (cliente/driver), los **tabs no se desmontan** al cambiar de tab. Una pantalla que trae **dato mutable** con `useEffect(() => Service.getX(...), [userId])` (o `[]`) y **no tiene** mecanismo de refresco queda **congelada** en el valor que tenía al abrir la app, hasta un reinicio completo — aunque el dato cambie por fuera (crédito de admin, regalo, pago de viaje, rating, estado de aprobación, penalización, contador). Caso real: el saldo del home no se actualizaba tras un crédito del admin (la billetera sí, porque refetchea al foco) → **PR #631**.

**Regla:** toda pantalla que muestre dato mutable-externamente debe refrescarse al ganar foco + al volver del background. El primitivo canónico es **`useRefreshOnFocus(refetch)`** (`apps/<app>/src/hooks/useRefreshOnFocus.ts` — `useFocusEffect` + listener de `AppState 'active'`; pasar un `refetch` estable con `useCallback`). Para update instantáneo-sin-foco hace falta realtime (`supabase.channel(...postgres_changes...)`), que el codebase evita a propósito (BUG-277) salvo casos puntuales (driver `driver_profiles`, ride offers) — `useRefreshOnFocus` cubre el caso práctico sin el costo/RLS de realtime.

**Cómo barrer (en cada auditoría):**
1. `grep -rL "useFocusEffect" --include=*.tsx apps/<app>/app` cruzado con pantallas que tengan `useEffect(...Service.get...,[deps])` renderizando dato mutable → candidatas stale-prone.
2. **Cross-check sibling:** si el mismo dato es reactivo en una pantalla (ej. billetera, `useFocusEffect`) y fetch-once en otra (ej. home, rides) → bug fuerte (asimetría).
3. **NO confundir** con dato store-synced: lo que vive en `useAuthStore`/`useDriverStore` y se actualiza por `setUser`/realtime (ej. tier/level, nombre, rating del profile-tab del driver) ya es reactivo — no tocar.
4. Excluir lectura de `AsyncStorage` local single-device (ej. auto-accept): no hay mutación externa, es otra sub-clase.

**Fix canónico:** envolver el fetch existente en un `refetch` (`useCallback`) y llamar `useRefreshOnFocus(refetch)`. Mirar `apps/client/app/(tabs)/wallet.tsx` (useFocusEffect) y `apps/client/app/(tabs)/index.tsx` (#631) como referencia. Cambio mobile → **requiere rebuild de APK**. Estado del barrido + las pantallas migradas: `docs/AUDIT_DATA_FRESHNESS_2026-06-21.md`. **`useRefreshOnFocus` no vuelve a leer cuando solo cambia la función:** si lo que se lee depende de algo que cambia con la pantalla abierta (el idioma, un filtro), va en un componente con `key` de ese dato, así no queda en pantalla ni llega tarde lo del valor anterior (TG-38, preguntas de la Ayuda).

### Una sola cola sin conexión, y un fallo definitivo se avisa (TG-334, 2026-12-23)

Las dos apps guardan en el teléfono lo que no pudieron enviar en una sola cola, `packages/api/src/lib/offlineQueue.ts` (`@tricigo/offline-queue`). Hoy la usan los tickets de soporte y las calificaciones. Los pasos del viaje del conductor siguen con su propio guardado (TG-96) y la web no usa ninguna cola. La segunda cola, la de `packages/utils`, se borró: nadie le agregaba nada.

- **Una pantalla no llama a `createTicket` ni a `submitReview` en las apps:** usa `sendTicketOrQueue` (una tarjeta de uno de los dos asistentes, `sendCardTicketOrQueue`, con `'rider'` la del pasajero) o `sendReviewOrQueue` (`offlineMutations.ts`). Responden `'sent'` o `'queued'` (la pantalla dice «Ticket guardado · Se enviará cuando vuelva la conexión») y lanzan si no es válido, si el servidor lo rechazó o si no se pudo enviar ni guardar. Una calificación puede responder además `'already'`: ya hay una de ese viaje esperando o saliendo.
- **Primero se guarda y después se envía,** también con conexión: cerrar la app durante el primer envío no pierde nada. Lo que el servidor nunca va a aceptar se revisa antes de guardarlo (`validate`), para que no espere en el teléfono.
- **Sin conexión no es un rechazo.** supabase-js avisa de una red caída con un objeto, no con un `Error`, y la cola lo contaba como rechazo: a los 90 s borraba el ticket. Un servicio que se suma a la cola lanza `NetworkError` con `isPostgrestTransportError` y `SERVER_UNAVAILABLE` con `isServerUnavailable` (`errors.ts`), también en la lectura con la que busca lo que ya estaba guardado (23505): si esa lectura falla, no se sabe nada y no es un rechazo. Una base ocupada o reiniciando y una sesión vencida tampoco gastan un intento. Sin conexión se detiene toda la cola; si el servidor no pudo con un trabajo, los que están detrás siguen.
- **`getOnlineStatus()` es lo que dice el teléfono,** no lo que le pasó al último pedido de la cola: un ticket sin respuesta ponía toda la app «sin conexión» hasta 30 s.
- **La cola reintenta cada 30 s, no con cada aviso de NetInfo.** Cada pedido sin respuesta hace que las apps le pregunten de nuevo a NetInfo, y su respuesta volvía a la cola como «hay conexión»: un ticket se reenviaba cada 5 s (visto en el emulador). Después de un reenvío que falló, solo una reconexión de verdad o el tic vuelven a enviar. Además, NetInfo pasa por `isInternetReachable: null` en cada revisión: `null` conserva lo que se sabía (`isOnlineFromNetInfo(state, last)`), nunca «en línea».
- **«Con conexión» lo dice solo nuestra comprobación, no Android** (2026-12-25). NetInfo 11.5.2 les pasa a sus oyentes el dato de Android aunque pidamos `useNativeReachability: false`: con Android validado y TriciGo sin contestar, cada revisión se leía como «volvió la conexión» (un ticket salió 25 veces en dos minutos y medio), y con Google inalcanzable la app quedaba «sin conexión» aunque TriciGo contestara. Lo corrige `patches/@react-native-community__netinfo@11.5.2.patch` para todo lo que escucha a NetInfo. El mismo parche deja **una sola comprobación a la vez:** NetInfo no guardaba las que lanza su reloj, así que se acumulaban (148 en dos minutos y medio), y cada `refresh()` cancelaba la que estaba en camino, con lo que un servidor que no contesta nunca llegaba a verse como «sin conexión». Una comprobación en camino la reemplaza solo un cambio de red (tipo, conexión, nombre, dirección u operador), y eso lo decide `update` comparando los dos estados, no quien la llama. Por eso, **al subir NetInfo hay que conservar el parche** mientras no lo traiga la versión nueva. Lo prueban los dos `connectivityAndroid.test.ts`, con la librería real sobre un Android de mentira. En el conductor, algo que tiene que hacerse al volver la conexión escucha `subscribeConnectivity`, no a NetInfo.
- **Al tercer rechazo queda como fallido** (`failedAt`), también después de reiniciar, hasta que la persona toca «Reintentar» (un intento) o «Descartar». El último intento se guarda como fallido antes de salir: si el teléfono no acepta más escrituras, la próxima apertura no lo repite sola. Si ese intento llegó y la app se cerró antes de la respuesta, el aviso dice que no se pudo enviar, y «Reintentar» no duplica nada. Lo muestra `UnsentNotice` (`@tricigo/ui`) dentro de `OfflineBanner`, también con conexión y sin nada pendiente, y sin repetir lo que escribió. Tiene la superficie de los avisos de marca (TG-103), igual en claro y en oscuro: negro con borde e ícono naranja. Varios avisos juntos se desplazan dentro del 40 % de la pantalla. Detrás de la hora del teléfono va el papel del tema en la app del pasajero y un gris que se lee con tinta negra o blanca en la del conductor, donde cada pantalla elige la tinta.
- **El trabajo tiene dueño** (`owner` al registrarlo, leído de sus datos): se envía y se ve solo con esa cuenta abierta (`setOfflineQueueAccount`, en los dos `app-providers`) y con su sesión lista. Todo envío, también el primero, sale por `send()`, que compara esa cuenta con la de la sesión real (`currentCallerId`) antes de salir y otra vez si lo rechazan: un rechazo que llega cuando la cuenta ya cambió no gasta un intento. Cerrar sesión lo deja esperando a esa cuenta.
- **Eliminar la cuenta borra lo suyo del teléfono** desde un solo lugar, `packages/api/src/accountDeletion.ts`: quien guarda algo de una cuenta en el teléfono se anota con `onAccountDeleted`, y el servicio que elimina la cuenta llama a `forgetOnDevice` (como mucho 3 s). Una pantalla no limpia nada por su cuenta. Tampoco se guarda lo que traiga después un pedido que seguía en camino. Si la cuenta se elimina desde otro teléfono, lo escrito queda en este, sin enviarse ni mostrarse.
- **Cada trabajo es una entrada propia del teléfono,** `@tricigo/offline-queue:<cuenta>:<acción>:<viaje o id>`. **No volver a una lista que se lee y se reescribe entera:** así, una lectura que fallaba al abrir hacía que el siguiente ticket pisara a los que ya estaban, dos cambios a la vez dejaban en el teléfono algo distinto de lo que mostraba la app, y la calificación de una cuenta borraba la de otra (Codex en #2033). Primero cambia el teléfono y después lo que se ve. Una lectura que falla no es una cola vacía: se repite en el tic siguiente. Una llamada al almacenamiento que no contesta en 10 s cuenta como fallo, porque frenaba todo lo demás.
- **La lista de versiones viejas** (`@tricigo/offline-queue`, sin nada detrás) se pasa a entradas al abrir y se borra al final. Nada se ve ni se envía hasta que pasó entera, así que repetir el paso no trae de vuelta lo que alguien ya envió o descartó. En la app del conductor, `driverQueueStorage.ts` aparta de esa lista los cobros viejos: nunca llegan a la cola.
- **Un cambio que el teléfono no aceptó no se da por hecho.** La cola lo intenta de nuevo en cada tic. Si al eliminar una cuenta no pudo quitar su trabajo, deja una nota por cuenta (`@tricigo/offline-queue-cleanup:<cuenta>`) y lo quita al abrir. `discardFailedMutation` responde `false` si no pudo, y el aviso sigue ahí con «No se pudo descartar. Inténtalo de nuevo.».
- **Repetir no duplica.** El `id` del ticket se elige en el teléfono antes del primer envío: si se perdió solo la respuesta, el segundo pedido choca con la clave (23505) y encuentra el ticket. A un ticket que una versión vieja guardó sin `id` se le pone uno, y se guarda, antes de reenviarlo (`complete`).
- **Vale la primera calificación,** una por cuenta y viaje (`key`), igual que en el servidor. Mientras una espera o está saliendo, otra no entra y la pantalla dice «Ya calificaste este viaje». Solo una que falló del todo se puede escribir de nuevo, y reemplaza a la fallida y a su aviso. **No volver a reemplazar la que espera:** su primer envío pudo haber llegado, y la nueva se perdía sin aviso.
- **Una lista que muestra lo que la cola envía** se vuelve a leer con `onQueuedWorkSent(acción, …)`, no cuando quedó guardado: sin red esa lectura falla, y Ayuda se volvía «Error», como si el ticket se hubiera perdido. Una lectura posterior que falla deja lo que ya se veía.
