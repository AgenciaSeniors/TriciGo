# Guía para hacer una ronda de pruebas

Es para un dev del equipo que hace rondas de pruebas con su propio Claude, en su PC y con su teléfono Android (o con un emulador). Al final de cada ronda le pasa a Eduardo los bugs que encontró.

**Cómo se usa:** el dev clona el repo, abre Claude Code en su copia y le pide: "Haz una ronda de pruebas siguiendo `docs/qa/guia-rondas.md`". También puede pegar este archivo entero en el chat de Claude. Claude lee la guía, revisa que esté todo lo de la sección 3 y, si falta algo, se lo pide al dev antes de empezar.

Las rondas anteriores y sus bugs están en `docs/qa/bugs-rondas.md`. Los detalles del emulador y de las cuentas de prueba están en `CLAUDE.md` § "Rondas de prueba en el emulador", que Claude carga solo al abrir el repo.

**Todo pasa en producción.** Las apps hablan con la base real, y los viajes, pushes, SMS y correos son reales. Por eso existen las reglas de la sección 4.

## 1. Cómo trabajamos

Una ronda es una pasada por la app como la haría una persona, buscando lo que está mal. Las rondas no arreglan nada: el arreglo va aparte. El ciclo completo es este:

1. **La ronda.** Claude maneja la app en el teléfono o en el emulador desde la PC: lee la pantalla como texto, toca, escribe y crea viajes de prueba por SQL. Cada hallazgo lo reproduce dos veces y lo anota con los pasos para volver a probarlo.
2. **El reporte.** El dev se lo pasa a Eduardo (sección 10), y Eduardo pasa los bugs a `docs/qa/bugs-rondas.md`. Ahí cada bug tiene un ID (R6-01 es el primero de la ronda 6), una ficha y un estado: abierto, en arreglo, arreglado, verificado o descartado.
3. **El arreglo.** Lo hace Eduardo con su Claude, y para los bugs más grandes lo delega a Codex: Claude escribe qué hay que arreglar, Codex lo implementa con pruebas en su propia copia del repo, y Claude revisa el resultado. Cada arreglo lleva una prueba que falla sin el cambio. Después va en un PR con CI y, si toca dinero, despacho o acceso, con la revisión cruzada del modelo contrario. El merge necesita el OK de Eduardo.
4. **La salida.** Un cambio que es solo JavaScript llega a los teléfonos por OTA, primero al 10 % y después al 100 %. Un cambio nativo necesita un build nuevo en las tiendas.
5. **La ronda siguiente** empieza volviendo a probar lo que quedó "arreglado". Si ya no pasa, queda "verificado". Si vuelve a pasar, se reabre con una nota.

Puede haber varias rondas a la vez. Cada una tiene su número, su dispositivo y su parte de la app, y nunca usan la misma cuenta.

**Dónde estamos (2026-11-23):** las rondas 1 a 8 probaron la app del pasajero en Android: buscar, elegir el servicio, el viaje, las notificaciones, la accesibilidad, la billetera, el perfil, los ajustes y los idiomas. Los arreglos de las rondas 1 a 7 están en master y salieron por OTA. R7-02 y los diez bugs de la ronda 8 siguen abiertos. La sección 9 dice qué falta probar.

## 2. Herramientas

| Herramienta | Para qué | Cómo conseguirla |
|---|---|---|
| Claude Code (app de escritorio o CLI) | Hace la ronda: maneja el teléfono, lee el código, escribe el reporte | claude.com/claude-code |
| El repo `AgenciaSeniors/TriciGo` | El código, esta guía, el registro de bugs y los scripts | `git clone https://github.com/AgenciaSeniors/TriciGo` |
| Node 20 o más nuevo y pnpm 9.15.4 | Instalar las dependencias y correr Metro | nodejs.org; `corepack enable` y `corepack prepare pnpm@9.15.4 --activate` |
| Android SDK Platform-Tools (`adb`) | Conectar el teléfono, instalar el APK, leer la pantalla | developer.android.com/tools/releases/platform-tools, o con Android Studio |
| Python 3 | `scripts/qa/adb_ui.py`, que lee la pantalla como texto (no necesita paquetes) | python.org |
| GitHub CLI (`gh`) | Bajar el APK de desarrollo | cli.github.com, y `gh auth login` |
| El dev client de TriciGo (APK) | La app que carga el código desde Metro, en la PC | sección 3 |
| Metro (Expo) | Sirve el código de la app al teléfono. Viene con el repo | sección 7 |
| Un teléfono Android | Donde se prueba. iPhone no sirve: el dev client es solo de Android | Opciones de desarrollador activadas (sección 5) |
| Emulador de Android (opcional) | Probar sin teléfono, y las pruebas sin internet | Android Studio, sección 6 |
| MCP de Supabase (opcional) | Acceso SQL a prod para manejar los choferes de prueba. Lo decide Eduardo | sección 3 |

## 3. Antes de empezar: lo que el dev le pide a Eduardo

Nada de esto está en el repo. Si falta algo, Claude no empieza y se lo dice al dev.

1. **El número de ronda y qué probar.** Dos devs no prueban lo mismo a la vez. Los IDs de los bugs llevan ese número (R9-01, R9-02…).
2. **Los archivos de configuración, por un canal privado** (nunca por el repo, un issue o un chat de grupo):
   - `apps/client/.env` y `apps/driver/.env`;
   - `apps/client/google-services.json` y `apps/driver/google-services.json`. Sin ellos, Metro no sirve el manifest y la app queda en el splash.

   Tienen que ser la versión para pruebas: sin `EXPO_PUBLIC_SENTRY_DSN` ni `EXPO_PUBLIC_POSTHOG_API_KEY` (las pruebas no van a Sentry ni a PostHog de prod), con `EXPO_PUBLIC_DEMO_MODE=false` y con `EXPO_NO_METRO_LAZY=1`. No se commitean: están en `.gitignore`.
3. **Una cuenta de prueba propia.** El dev entra a la app con su número de teléfono y Eduardo marca esa cuenta como de prueba (`users.is_test = true`, `sms_notifications_enabled = false`). Desde la migración 00685, un viaje de una cuenta de prueba solo se le ofrece a choferes de prueba. Sin esa marca, su viaje le suena a los choferes reales de La Habana. **Nunca se usan las cuentas de María Pérez ni de Carlos Hernández:** son las de los revisores de las tiendas, y solo Eduardo puede entrar con ellas.
   - Para probar la app del conductor, esa misma cuenta tiene que ser un conductor aprobado y de prueba. La aprobación paga el bono de conductor (00691), así que Eduardo decide cómo aprobarla.
4. **Si Claude va a tener acceso SQL a prod** (el MCP de Supabase). Con él se manejan los choferes y el pasajero QA de la tabla de abajo, que no pueden iniciar sesión. Sin él, un viaje de pasajero llega hasta "Buscando conductor" y ahí se queda. En la app del conductor no llegan ofertas, salvo que Eduardo cree el viaje.
5. **Los APK de desarrollo** (dev client):
   - Pasajero: el artifact `tricigo-client-dev-apk` del run 42969497071 de `android-dev-client-client.yml`, armado el 11-11-2026 desde `cd0a3b0d`. Vence el 2027-02-09. Se baja con `gh run download 42969497071 --name tricigo-client-dev-apk`. El 2026-11-22 seguía sirviendo con master, porque desde entonces no cambió nada nativo de esa app.
   - Conductor: no hay ninguno vigente. Eduardo lo pasa o se arma con `gh workflow run android-dev-client-driver.yml --ref master` (10 a 15 minutos).
   - Un APK viejo sirve mientras no cambien los módulos nativos. Para saberlo: `git diff <commit del APK> origin/master -- apps/<app>/package.json apps/<app>/app.json` no tiene que mostrar dependencias, plugins ni permisos nuevos (la versión y los textos no importan).

**Cuentas de prueba que ya existen** (todas `is_test`, sin SMS, con números de ficción, así que nadie puede iniciar sesión con ellas: se manejan solo por SQL):

| Cuenta | `users.id` / `driver_profiles.id` | Vehículo |
|---|---|---|
| QA Pasajero | `ebdf285e-5016-4a86-9d52-013da2eadb25` | |
| QA Moto | `defc7431-e647-4f66-972d-468416624750` / `2cde9fb0-8d2c-4a4d-9d3f-5310a3771a3f` | Moto |
| QA Auto | `49d106b1-a128-4a3f-821d-7017a8d93e80` / `2d148ee0-9080-4df2-a45e-d8938ef070c8` | Auto |
| QA Confort | `c657f1d9-40a6-4560-8b70-2cce4c1b8bf6` / `ac85d5e2-a073-477e-99cb-ed6a167892c4` | Confort |

Los choferes QA son de todo el equipo. Si dos rondas los manejan a la vez, se pisan: el que hace la ronda le avisa a Eduardo cuál está usando, y Eduardo le dice si otra ronda lo tiene tomado.

## 4. Reglas

Si una prueba choca con una de estas reglas, no se hace. Se anota en el reporte como "no probado" y por qué.

- **Antes de pedir cualquier viaje, confirmar que la cuenta es de prueba.** Con SQL: `SELECT is_test FROM users WHERE id = '<id>'`. Sin SQL, que lo confirme Eduardo.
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
  - **Un envío completo (Mensajería):** al aceptarse, le sale un SMS real al teléfono del destinatario. Solo con un número de ficción puesto por SQL.
  - **Tickets de soporte:** los ve el equipo de soporte real.
  - **Regalos, referidos y códigos de promoción hacia cuentas que no son de prueba.**
  - **Eliminar la cuenta o cambiar el teléfono.**
  - **Llamar o escribir a choferes, pasajeros o al soporte real.**
- **SQL en prod: solo sobre cuentas de prueba y sus viajes,** con las recetas de `CLAUDE.md` § "Rondas de prueba en el emulador". Nada de DDL, nada de `platform_config`, nada de `send-push`.
- **En una ronda no se arregla nada.** No se edita código, no se hace commit, no se hace push ni se abre un PR. El resultado es el reporte de la sección 10.
- **Al terminar:**
  - cancelar los viajes de prueba que hayan quedado abiertos: desde la app, o por SQL con `cancel_ride('<viaje>', 'qa')` actuando como el pasajero del viaje. Mientras busca conductor es gratis. Si el chofer ya aceptó, al pasajero de prueba le queda una marca de cancelación tardía, y no importa porque es de prueba;
  - desconectar a los choferes QA que se usaron (`is_online = false`);
  - devolver el teléfono a como estaba (sección 5, último paso);
  - sacar `CI=1` de los `.env` si se agregó.

## 5. Conectar el teléfono por depuración inalámbrica

Así se hicieron las rondas 5 y 6, con un Samsung de Android 16. El teléfono y la PC tienen que estar en la misma red Wi-Fi: una red de invitados, o la de 5 GHz contra la de 2,4 GHz en algunos routers, los aísla.

1. **Opciones de desarrollador:** tocar 7 veces "Número de compilación" (en un Samsung está en Ajustes → Acerca del teléfono → Información de software; en otros teléfonos, directo en Acerca del teléfono). Después, en Ajustes → Opciones de desarrollador, activar "Depuración inalámbrica" (Android 11 o más nuevo).
2. **Vincular la PC, una sola vez:** en "Depuración inalámbrica", tocar "Vincular dispositivo con código de vinculación". El teléfono muestra una IP con un puerto y un código de 6 dígitos:
   ```
   adb pair <ip>:<puerto de vinculación>
   ```
   `adb` pide el código.
3. **Conectar:** la pantalla principal de "Depuración inalámbrica" muestra otra IP con otro puerto (el de conexión):
   ```
   adb connect <ip>:<puerto de conexión>
   adb devices
   ```
   Tiene que aparecer `<ip>:<puerto> device`. El puerto de conexión cambia cada vez que se apaga y se prende la depuración inalámbrica.
4. **Instalar el dev client:**
   ```
   adb install -r <ruta del APK>
   ```
   Si el teléfono ya tiene TriciGo de Play, la instalación falla con `INSTALL_FAILED_UPDATE_INCOMPATIBLE`: los dos usan el mismo paquete (`app.tricigo.client`) con firmas distintas. Hay que desinstalar primero la de Play, y con ella se pierde su sesión.
5. **Conectar el teléfono con Metro**, por el túnel de `adb` (no hace falta abrir el firewall):
   ```
   adb reverse tcp:8081 tcp:8081
   adb shell curl -s http://localhost:8081/status
   ```
   El segundo comando tiene que imprimir `packager-status:running` (con Metro ya levantado, sección 7).
6. **Preparar el teléfono para la ronda.** Antes, anotar cómo estaba, para devolverlo igual al final:
   ```
   adb shell settings get system screen_off_timeout
   adb shell settings get global window_animation_scale
   ```
   Después:
   ```
   adb shell settings put global window_animation_scale 0
   adb shell settings put global transition_animation_scale 0
   adb shell settings put global animator_duration_scale 0
   adb shell settings put system screen_off_timeout 1800000
   adb shell svc power stayon true
   ```
   Sin animaciones, `uiautomator dump` lee la pantalla. Si la pantalla se apaga y se bloquea, la desbloquea una persona, y además se cae la conexión inalámbrica. `stayon` solo sirve con el teléfono cargando.
7. **Si hay más de un dispositivo conectado** (por ejemplo, el teléfono y el emulador), `adb_ui.py` y `adb` necesitan saber cuál usar: `ANDROID_SERIAL=<ip>:<puerto>`, o `adb -s <ip>:<puerto> …`.
8. **Al terminar**, devolver los valores que se anotaron en el paso 6, apagar `stayon` (`adb shell svc power stayon false`), sacar el túnel (`adb reverse --remove-all`) y apagar la depuración inalámbrica.

**Lo que costó tiempo en el teléfono:**

- **La ubicación de prueba no dura:** `cmd location providers add-test-provider` se borra a los 2 segundos, aun con `appops … mock_location allow`. Para poner el GPS en La Habana hace falta una app de ubicación falsa, elegida en Opciones de desarrollador → "Seleccionar app de ubicación de prueba". Sin eso, se escribe la recogida a mano (por ejemplo, El Capitolio) y el viaje funciona igual.
- **La conexión inalámbrica se cae** cuando la pantalla se apaga, cuando alguien reinicia el servidor de `adb` en la PC y a veces sin causa clara. Se arregla con `adb connect <ip>:<puerto>`, y después hay que repetir `adb reverse`.
- **Cortar internet en el teléfono corta también `adb`.** Las pruebas sin internet se hacen en el emulador (sección 6).
- **`uiautomator dump` falla** en las pantallas que se mueven: el radar de "Buscando conductor" y el mapa del viaje con chofer. Ahí se usa una captura: `adb shell screencap -p /sdcard/captura.png` y `adb pull /sdcard/captura.png` (por Wi-Fi tarda menos de un segundo). No redirigir `adb exec-out screencap` a un archivo desde PowerShell: la redirección cambia los bytes y la imagen queda rota. Antes de leerla, achicarla a 360×800.
- **El botón "Tools" del dev client** tapa "Centrar en mi ubicación". Tocarlo abre el menú del dev client, no la app.
- **Metro se detiene** cuando se cierra la terminal o la pestaña que lo levantó. El teléfono sigue con el código que tiene en memoria hasta que Android cierra la app, así que un cambio de rama no llega hasta reiniciar Metro y la app.

## 6. Armar el emulador

Sirve sin teléfono, y es la única forma de probar sin internet. Lo mismo que `CLAUDE.md` § "Rondas de prueba en el emulador", sin lo que es propio de la PC de Eduardo:

1. **Crear el emulador:** Android 14 con `system-images;android-34;google_apis;x86_64`, 720×1600 a 320 dpi (360 dp de ancho, como un teléfono chico) y GPU de la PC.
   ```
   avdmanager create avd -n tricigo-test -k "system-images;android-34;google_apis;x86_64" -d pixel_6
   emulator -avd tricigo-test -gpu host -memory 2048 -no-snapshot -no-boot-anim -no-audio -feature -QuickbootFileBacked
   ```
   Las dos últimas opciones evitan un archivo de 4 GB por arranque. Con poco disco, `-memory 2048`: con 4 GB, Windows agrandó el archivo de paginación hasta dejar el disco sin espacio. Cerrar el emulador apenas termina la prueba.
2. **Animaciones en 0**, con los mismos tres comandos de la sección 5, paso 6.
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
5. **Sin internet, sin cortar Metro:** `adb root` y `adb shell iptables -I OUTPUT -p tcp --dport 443 -j REJECT` (lo mismo con `ip6tables`). Para devolverlo, lo mismo con `-D` en vez de `-I`.

## 7. Levantar las apps

1. **Copiar los archivos de configuración** de la sección 3 a `apps/client/` y `apps/driver/`.
2. `pnpm install` en la raíz del repo, si no se hizo.
3. **Metro en modo producción**, uno por app:
   ```
   cd apps/client
   npx expo start --dev-client --no-dev --minify --port 8081
   ```
   El conductor va en `apps/driver` con `--port 8082`. Al arrancar, Metro tiene que imprimir `env: load .env` y la lista de `EXPO_PUBLIC_*`: si no aparece, falta el `.env` y el mapa se cierra. El modo producción es para que la app se comporte como la de la tienda; sin `EXPO_NO_METRO_LAZY=1` en el `.env`, los `import()` dinámicos fallan y parecen bugs que no son.
4. **Conectar el dispositivo con Metro:** `adb reverse tcp:8081 tcp:8081` (y `tcp:8082 tcp:8082` para el conductor).
5. **Armar el paquete antes de abrir la app.** La primera vez tarda unos 2 minutos, y si la app lo pide antes falla con `unexpected end of stream`. Para armarlo, pedir el manifest con `curl -H "expo-platform: android" http://localhost:8081` y después la URL de `launchAsset.url` que trae.
6. **Abrir la app:** `python scripts/qa/adb_ui.py open client` (o `driver`). Si `adb` no está en el PATH, la variable `ADB` le dice al script dónde está.
7. **Entrar a la app** con la cuenta de prueba propia. El código de acceso le llega por SMS al teléfono del dev, y lo escribe él.
8. **Si Metro muere con `Failed to start watch mode`,** agregar `CI=1` al `.env` de esa app: apaga el watcher y Metro arranca en segundos. Sin watcher, un cambio de código no llega, pero en una ronda no se cambia código. Hay que sacarlo al terminar.

## 8. Cómo hacer la ronda

1. **Primero, volver a probar** los bugs del área asignada que figuran como "arreglado" en `docs/qa/bugs-rondas.md`, con los pasos de su ficha. Si vuelve a pasar, va al reporte como "volvió a pasar".
2. **Después, recorrer el área asignada como lo haría una persona.** La lista de la sección 9 es un punto de partida, no un guion.
3. **Leer la pantalla como texto:** `python scripts/qa/adb_ui.py dump`, `find <texto>`, `tap <texto>`, `type <texto>` y `wait <texto>`. `logs` muestra los errores de la app desde el último `logs --clear`.
   - Las capturas (`adb_ui.py screenshot <archivo>`) quedan para las pantallas que `dump` no puede leer: el mapa, el radar de búsqueda y el viaje con chofer. Antes de leer una captura, achicarla a 360×800.
   - `type` escribe solo ASCII (el buscador ignora las tildes). Tocar el campo antes y confirmar que el teclado está abierto: `adb shell dumpsys input_method | grep mInputShown` tiene que dar `true`. Si no, las letras disparan atajos del dev client.
   - Con el teclado abierto, cerrarlo (`key BACK`) antes de tocar un botón de abajo: `dump` da la posición del botón aunque el teclado lo tape.
   - Para leer una notificación con `adb shell dumpsys notification --noredact`, mandar antes la app a segundo plano (`key HOME`): al frente, la app borra sus notificaciones.
4. **Para un viaje con chofer** (solo con SQL), seguir `CLAUDE.md` § "Rondas de prueba en el emulador": el chofer QA se pone en línea cerca de la recogida, late con `driver_heartbeat` y acepta con `accept_ride_v2` actuando como esa cuenta. La oferta dura 60 s; si vence, el sistema la vuelve a mandar unos 2 minutos después.
5. **Cada hallazgo se reproduce dos veces** antes de anotarlo. Si la causa se ve rápido en el código, va con archivo y línea. Si no, se anota sin causa: no hace falta encontrarla.
6. **Antes de anotar un bug, descartar que venga del montaje:** el `.env` que falta, el paquete lazy, el GPS fijado después de abrir la app, la zona horaria del emulador, Metro sirviendo una versión vieja o la laptop sin batería (tumbó el emulador dos veces).
7. **Además del camino feliz, probar:**
   - la app en inglés y en portugués;
   - el modo oscuro;
   - sin internet (en el emulador);
   - el lector de pantalla: las etiquetas salen en el `content-desc` de `dump --all`;
   - textos cortados en una pantalla de 360 dp.

## 9. Qué falta probar

Las rondas 1 a 8 (del 17 al 22 de noviembre de 2026) probaron solo la app del pasajero, y solo en Android. Esto es lo que queda, de lo más urgente a lo menos. Los bugs que figuran como "abierto" en `docs/qa/bugs-rondas.md` no se vuelven a anotar: si se ven distintos, se suma una nota a su ficha.

1. **Volver a probar en un teléfono real** los arreglos que ya salieron por OTA y solo se probaron en el emulador o en ningún lado:
   - R6-01 y R7-01 (#1265), con los pasos de sus fichas;
   - volver a compartir el enlace del viaje (#1261): después de "Dejar de compartir" y compartir otra vez, tiene que volver a aparecer "Dejar de compartir";
   - el turno del conductor (#1264): con el conductor en línea, cerrar la app desde Recientes ya no lo saca de línea, y los latidos siguen llegando. Para salir de línea hay que tocar "Desconectar". Necesita la cuenta de conductor de la sección 3.
2. **Confirmar o descartar** lo que la ronda 8 vio en el código sin llegar a verlo en pantalla (sus notas en `docs/qa/bugs-rondas.md`):
   - tocar "¿Llegaste a tu destino?" en la bandeja de notificaciones de la app abre el detalle del viaje, sin los botones para responder;
   - en un viaje pagado en parte con la billetera y en parte en efectivo, el detalle dice solo TriciCoin;
   - una segunda "Casa" no reemplaza a la primera en Lugares guardados;
   - en Recargar, "25,50" se lee como 25.
3. **App del conductor, entera** (necesita la cuenta de conductor de prueba de la sección 3):
   - entrar, el registro y los documentos;
   - conectarse y desconectarse;
   - la tarjeta de la oferta, aceptar, llegar, iniciar y terminar el viaje, cobrar en efectivo y "Ya terminé el viaje";
   - el chat, las ganancias, la billetera, el perfil y las notificaciones.
4. **iPhone.** Ninguna ronda se hizo en iOS. La 1.8.1 (#1263) declara español, inglés y portugués en iOS y traduce los textos de los permisos, así que hay que verlos con el build de TestFlight. Apple no muestra el pedido de calificación en TestFlight: ese punto no se ve ahí. Esta guía maneja teléfonos Android: con un iPhone, el dev prueba a mano y Claude le arma el reporte.
5. **Pasajero, lo que quedó afuera:**
   - envíos (Mensajería) con la prueba de entrega, con un destinatario de ficción (completarlo manda un SMS real a ese número);
   - viajes programados (la app todavía no deja elegir la hora; la web sí);
   - dividir la tarifa y regalos entre cuentas de prueba (el código de QA Pasajero para recibir regalos está en las notas de la ronda 8);
   - la tarjeta de Moto Deportiva;
   - cancelar dentro de los 2 minutos después de que el chofer aceptó;
   - objetos perdidos y disputas, solo en viajes de prueba;
   - Lugares guardados, Notificaciones y Ayuda en inglés y en portugués.
6. **Web (tricigo.com):** pedir un viaje, seguir un viaje compartido y la recarga desde el exterior, hasta la pantalla de pago.
7. **Panel admin:** solo con una cuenta del equipo, y solo mirar: ninguna acción sobre cuentas o viajes reales.

## 10. El reporte

Al terminar, Claude escribe el reporte en un archivo fuera del repo (por ejemplo, `ronda-<número>-<nombre del dev>.md` en la carpeta del usuario) y se lo muestra al dev, que se lo pasa a Eduardo. Eduardo pasa los bugs a `docs/qa/bugs-rondas.md`.

El reporte tiene cuatro partes:

1. **Encabezado:** número de ronda, fecha, quién la hizo, el commit de `master` desde el que corrió Metro, la versión de los APK, el dispositivo (modelo y versión de Android, o el emulador) y la cuenta (nombre, sin el teléfono).
2. **Tabla de resumen**, con las mismas columnas que la de `docs/qa/bugs-rondas.md`:

   | ID | App | Dónde | Qué pasa | Estado |
   |---|---|---|---|---|
   | R9-01 | Conductor | Tarjeta de la oferta | Qué se ve, en una línea | abierto |

3. **Una ficha por bug**, con este formato:

   ```
   ### R9-01 · Título corto de lo que pasa

   - **Ronda 9, AAAA-MM-DD.** Pantalla y app, y con qué cuenta o viaje.
   - **Qué pasa:** lo que se ve, con el texto exacto entre comillas.
   - **Esperado:** lo que tendría que pasar.
   - **Causa:** archivo:línea y por qué, si se vio. Si no, no va esta línea.
   - **Volver a probar:** los pasos exactos, con los comandos de `adb_ui.py` o la consulta SQL que lo muestran.
   - **Evidencia:** el pedazo de `dump`, la línea de `logcat` o el nombre de la captura.
   ```

4. **Notas:** lo que no es un bug todavía pero conviene decidir (textos raros, mayúsculas, cosas que confunden), lo que no se pudo probar y por qué, y los problemas del entorno (el teléfono, el emulador, Metro), para que el siguiente no los vuelva a descubrir.

Los bugs que se vuelven a probar de la lista de "arreglado" van en el reporte con su ID de siempre y el resultado: "verificado" o "volvió a pasar".
