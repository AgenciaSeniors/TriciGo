# Guía para hacer una ronda de pruebas

Es para un dev del equipo que hace una ronda de pruebas con su propio Claude, en su máquina, y al final le pasa a Eduardo los bugs que encontró. El dev abre Claude Code en su copia del repo y le pide: "Haz una ronda de pruebas siguiendo `docs/qa/guia-rondas.md`". También se puede pegar este archivo entero.

Las rondas anteriores y sus bugs están en `docs/qa/bugs-rondas.md`. Los detalles del emulador y de las cuentas de prueba están en `CLAUDE.md` § "Rondas de prueba en el emulador", que Claude carga solo al abrir el repo.

**Todo pasa en producción.** Las apps del emulador hablan con la base real, y los viajes, pushes, SMS y correos son reales. Por eso existen las reglas de la sección 2.

## 1. Antes de empezar: lo que el dev le pide a Eduardo

Nada de esto está en el repo. Si falta algo, Claude no empieza y se lo dice al dev.

1. **El número de ronda y qué probar.** Dos devs no prueban lo mismo a la vez. Los IDs de los bugs llevan ese número (R5-01, R5-02…).
2. **Los archivos de configuración, por un canal privado** (nunca por el repo, un issue o un chat de grupo):
   - `apps/client/.env` y `apps/driver/.env`;
   - `apps/client/google-services.json` y `apps/driver/google-services.json`. Sin ellos, Metro no sirve el manifest y la app queda en el splash.

   Tienen que ser la versión para pruebas: sin `EXPO_PUBLIC_SENTRY_DSN` ni `EXPO_PUBLIC_POSTHOG_API_KEY` (las pruebas no van a Sentry ni a PostHog de prod), con `EXPO_PUBLIC_DEMO_MODE=false` y con `EXPO_NO_METRO_LAZY=1`. No se commitean: están en `.gitignore`.
3. **Una cuenta de prueba propia.** El dev entra con su número de teléfono y Eduardo marca esa cuenta como de prueba (`users.is_test = true`, `sms_notifications_enabled = false`). Desde la migración 00685, un viaje de una cuenta de prueba solo se le ofrece a choferes de prueba. **Nunca se usan las cuentas de María Pérez ni de Carlos Hernández:** son las de los revisores de las tiendas, y solo Eduardo puede entrar con ellas.
   - Para probar la app del conductor, esa misma cuenta tiene que ser un conductor aprobado y de prueba. La aprobación paga el bono de conductor (00691), así que Eduardo decide cómo aprobarla.
4. **Si Claude va a tener acceso SQL a prod** (el MCP de Supabase). Con él se manejan los choferes y el pasajero QA de la tabla de abajo, que no pueden iniciar sesión. Sin él, un viaje de pasajero llega hasta "Buscando conductor" y nada más. En la app del conductor no llegan ofertas, salvo que otro dev o Eduardo cree el viaje.
5. **Los APK de desarrollo** (dev client):
   - Pasajero: el artifact `tricigo-client-dev-apk` del run 42969497071 de `android-dev-client-client.yml` (11-11-2026; dura 90 días). Se baja con `gh run download 42969497071 --name tricigo-client-dev-apk`.
   - Conductor: no hay ninguno vigente. Eduardo lo pasa o se arma con `gh workflow run android-dev-client-driver.yml --ref master` (10 a 15 minutos).
   - Un APK viejo sirve mientras no cambien los módulos nativos. Para saberlo: `git diff <commit del APK> origin/master -- apps/<app>/package.json apps/<app>/app.json` tiene que salir vacío.

**Cuentas de prueba que ya existen** (todas `is_test`, sin SMS, con números de ficción, así que nadie puede iniciar sesión con ellas: se manejan solo por SQL):

| Cuenta | `users.id` / `driver_profiles.id` | Vehículo |
|---|---|---|
| QA Pasajero | `ebdf285e-5016-4a86-9d52-013da2eadb25` | |
| QA Moto | `defc7431-e647-4f66-972d-468416624750` / `2cde9fb0-8d2c-4a4d-9d3f-5310a3771a3f` | Moto |
| QA Auto | `49d106b1-a128-4a3f-821d-7017a8d93e80` / `2d148ee0-9080-4df2-a45e-d8938ef070c8` | Auto |
| QA Confort | `c657f1d9-40a6-4560-8b70-2cce4c1b8bf6` / `ac85d5e2-a073-477e-99cb-ed6a167892c4` | Confort |

Los choferes QA son de todo el equipo. Si dos personas los manejan a la vez, se pisan: el que hace la ronda avisa que los está usando.

## 2. Reglas

Si una prueba choca con una de estas reglas, no se hace. Se anota en el reporte como "no probado" y por qué.

- **Antes de pedir cualquier viaje, confirmar que la cuenta es de prueba.** Con SQL: `SELECT is_test FROM users WHERE id = '<id>'`. Sin SQL, que lo confirme Eduardo. El viaje de una cuenta real le suena a los choferes reales de La Habana.
- **Antes de crear un viaje por SQL, ver qué choferes de prueba están en línea:**
  ```sql
  SELECT u.full_name, dp.id FROM driver_profiles dp JOIN users u ON u.id = dp.user_id
  WHERE u.is_test AND dp.is_online;
  ```
  Si aparece Carlos Hernández, puede ser un revisor de la tienda probando la app: no crear el viaje y avisar a Eduardo.
- **No tocar, aunque la pantalla lo ofrezca:**
  - **SOS:** le manda un push a todo el equipo de soporte, y SMS a los contactos de confianza.
  - **"Pedir ayuda" mientras se busca conductor:** avisa por push y por correo a soporte.
  - **Contactos de confianza con números o correos reales:** reciben SMS y correos de cada viaje.
  - **Recargar con tarjeta:** el cobro es real. Se llega hasta la pantalla de pago y se vuelve.
  - **Regalos, referidos y códigos de promoción hacia cuentas que no son de prueba.**
  - **Eliminar la cuenta o cambiar el teléfono.**
  - **Llamar o escribir a choferes, pasajeros o al soporte real.**
- **SQL en prod: solo sobre cuentas de prueba y sus viajes,** con las recetas de `CLAUDE.md` § "Rondas de prueba en el emulador". Nada de DDL, nada de `platform_config`, nada de `send-push`.
- **En esta ronda no se arregla nada.** No se edita código, no se hace commit, no se hace push ni se abre un PR. El resultado es el reporte de la sección 6.
- **Al terminar:**
  - cancelar los viajes de prueba que hayan quedado abiertos: desde la app, o por SQL con `cancel_ride('<viaje>', 'qa')` actuando como el pasajero del viaje. Mientras busca conductor es gratis. Si el chofer ya aceptó, al pasajero de prueba le queda una marca de cancelación tardía, y no importa porque es de prueba;
  - desconectar a los choferes QA que se usaron (`is_online = false`);
  - sacar `CI=1` de los `.env` si se agregó.

## 3. Armar el emulador

Lo mismo que `CLAUDE.md` § "Rondas de prueba en el emulador", sin lo que es propio de la PC de Eduardo:

1. **Crear el emulador:** Android 14 con `system-images;android-34;google_apis;x86_64`, 720×1600 a 320 dpi (360 dp de ancho, como un teléfono chico), 4 GB de RAM y GPU de la PC.
   ```
   avdmanager create avd -n tricigo-test -k "system-images;android-34;google_apis;x86_64" -d pixel_6
   emulator -avd tricigo-test -gpu host -no-snapshot -no-boot-anim -no-audio -feature -QuickbootFileBacked
   ```
   Con poco disco, las dos últimas opciones evitan un archivo de 4 GB por arranque.
2. **Animaciones en 0**, o `uiautomator dump` falla en las pantallas que se mueven:
   ```
   adb shell settings put global window_animation_scale 0
   adb shell settings put global transition_animation_scale 0
   adb shell settings put global animator_duration_scale 0
   ```
3. **Idioma, hora y GPS de La Habana:**
   ```
   adb root
   adb shell setprop persist.sys.locale es-US
   adb shell setprop ctl.restart zygote
   adb shell service call alarm 3 s16 America/Santo_Domingo
   adb emu geo fix -82.3597 23.1352
   ```
   Se usa `America/Santo_Domingo` y no `America/Havana` porque Cuba mantiene el horario de verano hasta el 2027-11-07 y el emulador aplica la regla vieja. La zona horaria, el GPS y los `adb reverse` se pierden en cada arranque: hay que volver a ponerlos.
4. **Instalar los APK:** `adb install -r <apk>`.
5. **Copiar los archivos de configuración** de la sección 1 a `apps/client/` y `apps/driver/`.

## 4. Levantar las apps

1. `pnpm install` en la raíz del repo, si no se hizo.
2. **Metro en modo producción**, uno por app:
   ```
   cd apps/client
   npx expo start --dev-client --no-dev --minify --port 8081
   ```
   El conductor va en `apps/driver` con `--port 8082`. Al arrancar, Metro tiene que imprimir `env: load .env` y la lista de `EXPO_PUBLIC_*`: si no aparece, falta el `.env` y el mapa se cierra.
3. **Conectar el emulador con Metro:** `adb reverse tcp:8081 tcp:8081` (y `tcp:8082 tcp:8082` para el conductor).
4. **Armar el paquete antes de abrir la app.** La primera vez tarda unos 2 minutos, y si la app lo pide antes falla con `unexpected end of stream`. Para armarlo, pedir el manifest con `curl -H "expo-platform: android" http://localhost:8081` y después la URL de `launchAsset.url` que trae.
5. **Abrir la app:** `python scripts/qa/adb_ui.py open client` (o `driver`). Si `adb` no está en el PATH, la variable `ADB` le dice al script dónde está.
6. **Si Metro muere con `Failed to start watch mode`,** agregar `CI=1` al `.env` de esa app: apaga el watcher y Metro arranca en segundos. Sin watcher, un cambio de código no llega, pero en esta ronda no se cambia código. Hay que sacarlo al terminar.

## 5. Cómo hacer la ronda

1. **Primero, volver a probar** los bugs de la app asignada que figuran como "arreglado" en `docs/qa/bugs-rondas.md`, con los pasos de su ficha. Si vuelve a pasar, va al reporte como "volvió a pasar".
2. **Después, recorrer el área asignada como lo haría una persona.** La lista de abajo es un punto de partida, no un guion.
3. **Leer la pantalla como texto:** `python scripts/qa/adb_ui.py dump`, `find <texto>`, `tap <texto>`, `type <texto>` y `wait <texto>`.
   - Las capturas (`adb_ui.py screenshot <archivo>`) quedan para las pantallas que `dump` no puede leer: el mapa, el radar de búsqueda y el viaje con chofer. Antes de leer una captura, achicarla a 360×800.
   - `type` escribe solo ASCII (el buscador ignora las tildes). Tocar el campo antes y confirmar que el teclado está abierto: `adb shell dumpsys input_method | grep mInputShown` tiene que dar `true`. Si no, las letras disparan atajos del dev client.
   - Con el teclado abierto, cerrarlo (`key BACK`) antes de tocar un botón de abajo: `dump` da la posición del botón aunque el teclado lo tape.
4. **Para un viaje con chofer** (solo con SQL), seguir `CLAUDE.md` § "Rondas de prueba en el emulador": el chofer QA se pone en línea cerca de la recogida, late con `driver_heartbeat` y acepta con `accept_ride_v2` actuando como esa cuenta. La oferta dura 60 s.
5. **Cada hallazgo se reproduce dos veces** antes de anotarlo. Si la causa se ve rápido en el código, va con archivo y línea. Si no, se anota sin causa: no hace falta encontrarla.
6. **Además del camino feliz, probar:**
   - la app en inglés y en portugués;
   - el modo oscuro;
   - sin internet (cómo cortarlo está en `CLAUDE.md`);
   - el lector de pantalla: las etiquetas salen en el `content-desc` de `dump --all`;
   - textos cortados en una pantalla de 360 dp.

### Qué falta probar

Las cuatro primeras rondas (17 a 20 de noviembre de 2026) probaron solo la app del pasajero en Android. Lo que sigue no lo probó nadie.

- **App del conductor, entera:**
  - entrar, el registro y los documentos;
  - conectarse y desconectarse;
  - la tarjeta de la oferta, aceptar, llegar, iniciar y terminar el viaje, y cobrar en efectivo;
  - el chat, las ganancias, la billetera, el perfil y las notificaciones.
- **Pasajero, lo que quedó afuera:**
  - envíos (Mensajería) con la prueba de entrega;
  - viajes programados;
  - dividir la tarifa;
  - regalos entre cuentas de prueba;
  - la tarjeta de Moto Deportiva;
  - lugares guardados;
  - códigos de promoción;
  - calificar al chofer;
  - cancelar después de que el chofer aceptó;
  - objetos perdidos y disputas, solo en viajes de prueba.
- **Web (tricigo.com):** pedir un viaje, seguir un viaje compartido y la recarga desde el exterior, hasta la pantalla de pago.
- **Panel admin:** solo con una cuenta del equipo, y solo mirar: ninguna acción sobre cuentas o viajes reales.

## 6. El reporte

Al terminar, Claude escribe el reporte en un archivo fuera del repo (por ejemplo, `ronda-<número>-<nombre del dev>.md` en la carpeta del usuario) y se lo muestra al dev, que se lo pasa a Eduardo. Eduardo pasa los bugs a `docs/qa/bugs-rondas.md`.

El reporte tiene cuatro partes:

1. **Encabezado:** número de ronda, fecha, quién la hizo, el commit de `master` desde el que corrió Metro, la versión de los APK, el emulador y la cuenta (nombre, sin el teléfono).
2. **Tabla de resumen**, con las mismas columnas que la de `docs/qa/bugs-rondas.md`:

   | ID | App | Dónde | Qué pasa | Estado |
   |---|---|---|---|---|
   | R5-01 | Conductor | Tarjeta de la oferta | Qué se ve, en una línea | abierto |

3. **Una ficha por bug**, con este formato:

   ```
   ### R5-01 · Título corto de lo que pasa

   - **Ronda 5, AAAA-MM-DD.** Pantalla y app, y con qué cuenta o viaje.
   - **Qué pasa:** lo que se ve, con el texto exacto entre comillas.
   - **Esperado:** lo que tendría que pasar.
   - **Causa:** archivo:línea y por qué, si se vio. Si no, no va esta línea.
   - **Volver a probar:** los pasos exactos, con los comandos de `adb_ui.py` o la consulta SQL que lo muestran.
   - **Evidencia:** el pedazo de `dump`, la línea de `logcat` o el nombre de la captura.
   ```

4. **Notas:** lo que no es un bug todavía pero conviene decidir (textos raros, mayúsculas, cosas que confunden), lo que no se pudo probar y por qué, y los problemas del entorno (el emulador, Metro), para que el siguiente no los vuelva a descubrir.

Los bugs que se vuelven a probar de la lista de "arreglado" van en el reporte con su ID de siempre y el resultado: "verificado" o "volvió a pasar".
