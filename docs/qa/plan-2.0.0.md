# Plan de pruebas de la 2.0.0

Es el plan de la versión de Año Nuevo (épica TG-1 en Jira) y el detalle de TG-11, la tarea madre de las cuatro rondas: TG-12 (app del conductor), TG-13 (app del pasajero), TG-14 (web) y TG-15 (panel admin).

Dice qué rondas hay, cuándo, qué cubre cada una, cómo se clasifica y se carga un bug, y cuándo se puede mandar la versión a las tiendas. Cómo se hace una ronda (el montaje, las reglas de producción y el formato del reporte) está en `docs/qa/guia-rondas.md`. Los bugs se registran en `docs/qa/bugs-rondas.md`.

**Estado al 2026-12-04.** La 1.8.1 está publicada en las dos tiendas. De las tareas de la versión, TG-25, TG-34 y TG-41 están en revisión, TG-6 está en curso y las demás no empezaron. Las rondas 1 a 9 probaron solo la app del pasajero en Android: nunca se probó en una ronda la app del conductor, iOS, la web ni el panel.

## 1. Calendario

Las fechas salen de la decisión de Eduardo en TG-1 (27/11): código congelado el 15/12, rondas del 15/12 al 20/12 y builds a las tiendas el 20/12. La ronda A es anterior al congelamiento, para encontrar antes lo que ya está roto.

| Fecha | Qué | Sobre qué código |
|---|---|---|
| Hasta el 7/12 | Lo de la sección 7: volver a probar los bugs arreglados, APK nuevos, cuentas y responsables | `master` |
| 8/12 al 12/12 | **Ronda A**, completa en las cuatro superficies | `master` y lo publicado (la 1.8.1 con sus OTA, tricigo.com y admin.tricigo.com) |
| 15/12 | Congelamiento: desde ahí solo entran arreglos de las rondas | `release/2.0.0` |
| 15/12 al 17/12 | **Ronda B**: las funciones nuevas y lo que arreglaron después de la ronda A | `release/2.0.0` |
| 19/12 | **Ronda C**: los builds candidatos de tienda | TestFlight y la prueba interna de Google Play |
| 20/12 | Builds enviados a revisión | |

**Para decidir antes de la ronda B: cómo se prueban la web y el panel de la rama.** El deploy de la web y del panel corre solo desde `master` (`deploy-web.yml`, `deploy-admin.yml`), y TG-1 dice que `release/2.0.0` se mergea a `master` recién cuando las dos tiendas publicaron. Hay dos caminos:

1. Mergear antes a `master` lo de la web y del panel que no depende de la versión nativa. Así llega a tricigo.com y se prueba como siempre.
2. Levantar la web y el panel de la rama en la PC (`next build` y `next start`) contra producción, con los `.env.local` que pasa Eduardo, y probarlos ahí.

El primero es más simple y prueba lo que va a correr de verdad. El segundo no toca producción antes de tiempo.

## 2. Rondas y superficies

Cada ronda de cada superficie es una ronda con su propio número, como en la guía (sección 1). Propuesta de numeración, que Eduardo confirma al asignar cada una:

| Superficie | Tarea en Jira | Ronda A | Ronda B | Ronda C |
|---|---|---|---|---|
| App del conductor | TG-12 | R10 | R14 | R18 |
| App del pasajero | TG-13 | R11 | R15 | R19 |
| Web (tricigo.com) | TG-14 | R12 | R16 | R20 |
| Panel admin, por rol | TG-15 | R13 | R17 | R21 |

**Qué cubre cada ronda:**

- **A:** la lista completa de la sección 4 de cada superficie. Para el conductor, la web y el panel es la primera vez.
- **B:** las funciones nuevas que entraron al congelamiento (sección 4, última tabla), los bugs graves y medios de la ronda A que figuren como arreglados, y una pasada corta por el camino principal de cada superficie.
- **C:** con los builds de tienda, en un Android y en un iPhone: entrar, pedir y completar un viaje en efectivo y otro con TriciCoin, un envío, el conductor de punta a punta, y los arreglos que entraron después de la ronda B. Una prueba que falla acá frena el envío del 20/12.

## 3. Dispositivos

| Dispositivo | Para qué | Estado al 2026-12-04 |
|---|---|---|
| Android chico (360 dp) | Pasajero y conductor; textos cortados y botones tapados | El emulador `tricigo-test` de la PC Windows (guía, sección 6) |
| Android de gama media | Pasajero y conductor en un teléfono real | El Samsung de las rondas 5 y 6 y el Pixel 6a de la ronda 9 |
| iPhone con TestFlight | Pasajero y conductor en iOS | Falta dar acceso a TestFlight a quien haga la ronda |
| Chrome de escritorio, Chrome de Android y Safari de iPhone | Web y panel | |

La Mac de Eduardo no tiene Android SDK ni Xcode, así que hoy no puede correr el emulador de Android ni el simulador de iOS. Las rondas con emulador se hacen en la PC Windows. El dev client es solo de Android: en iPhone se prueba con TestFlight, a mano, y Claude arma el reporte.

## 4. Qué se prueba en cada superficie

Las listas son el piso de la ronda A, no un guion: la ronda recorre la app como lo haría una persona (guía, sección 8). Todo lo que la guía (sección 4) prohíbe tocar en producción sigue prohibido.

En las cuatro superficies se prueba también:

- en español, inglés y portugués;
- el modo oscuro;
- el lector de pantalla (TalkBack, VoiceOver);
- una pantalla de 360 dp;
- sin internet, o con Wi-Fi sin internet (en el emulador, guía sección 6);
- con el reloj del teléfono adelantado una hora, como lo tienen muchos teléfonos en Cuba desde el 1/11 (R9-04).

### App del conductor (TG-12)

Necesita la cuenta de conductor de prueba de la guía (sección 3).

- **Entrar y registrarse:** el código por SMS, Google, los datos personales, el vehículo, los documentos y la selfie.
  - Un documento se puede volver a subir mientras el registro está en revisión.
  - Después de la revisión responde "documento bloqueado" (TG-25).
- **La aprobación,** desde el panel. Paga el bono de conductor (00691), así que la decide Eduardo.
- **Cambiar el tipo o la placa del vehículo** vuelve a revisión y saca de línea (00650).
- **Conectarse y desconectarse:**
  - los latidos llegan;
  - cerrar la app desde Recientes no saca de línea (#1264);
  - el aviso "Te desconectamos a las…".
- **La oferta:**
  - la tarjeta, con la distancia, la ganancia y la cuenta regresiva (TG-34);
  - el sonido y la vibración;
  - que la app se abra sola con la pantalla apagada (#817);
  - aceptar;
  - rechazar: el rechazo llega al servidor y la ronda siguiente sale enseguida (TG-41);
  - una oferta que vence.
- **El viaje:**
  - "Llegué", que exige estar cerca;
  - iniciar y las paradas;
  - terminar y cobrar en efectivo;
  - "Ya terminé el viaje" cerca del destino (00697);
  - cancelar con cada motivo, también "el pasajero no apareció";
  - un viaje que soporte libera o termina desde el panel.
- **Un envío:** el código del destinatario y la foto.
- **El chat y la llamada** al pasajero.
- **Ganancias, la billetera TriciCoin y el historial.** Recargar se prueba hasta la pantalla de pago.
- **Perfil, documentos, ajustes y notificaciones,** con el permiso y el canal de Android.

### App del pasajero (TG-13)

- **Lo que las rondas 1 a 9 ya cubrieron,** en una pasada:
  - entrar;
  - buscar origen y destino;
  - elegir el servicio y ver el precio;
  - un código de promoción;
  - pedir y esperar conductor;
  - el viaje con chofer;
  - pagar en efectivo, con TriciCoin y mixto;
  - calificar;
  - Mis viajes;
  - la billetera, el perfil, los ajustes y las notificaciones.
- **Lo que quedó afuera de esas rondas.** La ronda 9 ya probó la tarjeta de Moto Deportiva, un envío de punta a punta, un regalo por código y cancelar dentro de los 2 minutos después de que el chofer aceptó. Falta:
  - en un teléfono real, los arreglos que solo se probaron en el emulador (R6-01, R7-01) y volver a compartir el enlace del viaje después de "Dejar de compartir" (#1261);
  - lo que la ronda 8 vio en el código sin verlo en pantalla (sus notas en `docs/qa/bugs-rondas.md`):
    - tocar "¿Llegaste a tu destino?" en la bandeja de notificaciones abre el detalle del viaje, sin los botones para responder;
    - un viaje pagado en parte con TriciCoin y en parte en efectivo dice solo TriciCoin en el detalle;
    - una segunda "Casa" no reemplaza a la primera en Lugares guardados;
    - en Recargar, "25,50" se lee como 25;
  - dividir la tarifa con un invitado que paga con su billetera (R9-02 lo dejó sin probar);
  - un viaje programado, que solo se pide desde la web;
  - objetos perdidos y disputas, si se encienden (hoy están apagados por flag, R9-08);
  - Lugares guardados, Notificaciones y Ayuda en inglés y en portugués.
- **iPhone:** la primera ronda en iOS. Se miran los idiomas y los textos de los permisos de la 1.8.1 (#1263). Apple no muestra el pedido de calificación en TestFlight: ese punto no se ve ahí.

### Web, tricigo.com (TG-14)

- **El inicio, las páginas de transporte por provincia y el blog,** que se leen bien en el teléfono.
- **Entrar** con el código por SMS y con Google.
- **Pedir un viaje** (`/book`) y seguirlo. Un viaje programado se pide solo desde la web.
- **El enlace de seguimiento** (`/track/share/…`): se ve sin sesión y deja de verse al dejar de compartir.
- **La recarga desde el exterior** (`/recargar`), hasta la pantalla de pago.
- **El perfil, la billetera y los regalos.**
- **Que funcione igual que la app del pasajero** (TG-18), y la misma lista de idiomas y de lector de pantalla.

### Panel admin, por rol (TG-15)

- **Con cuentas del equipo, y solo mirando:** ninguna acción sobre cuentas o viajes reales. Las acciones se prueban sobre cuentas `is_test` y sus viajes.
- **Por cada rol:** super_admin, admin, operator y marketing.
  - Cada uno ve exactamente sus páginas, y una página de otro rol lo manda a su inicio.
  - Cada uno ve solo sus botones.
  - Un botón escondido tampoco funciona llamando a la función a mano: lo rechaza el servidor.
- **Operator,** sobre viajes de prueba:
  - asistir un viaje que busca conductor;
  - liberar, avanzar y terminar uno trabado;
  - aprobar un conductor de prueba;
  - responder un ticket.
- **Marketing:**
  - métricas;
  - promociones;
  - campañas, creadas y canceladas antes de que salgan;
  - anuncios;
  - blog;
  - segmentos y su exportación.

  Ve viajes y conductores en solo lectura.

### Funciones nuevas de la 2.0.0 (ronda B)

Se prueban cuando entran a `release/2.0.0`. Lo que no llegue al congelamiento queda fuera de la versión (TG-1).

| Tarea | Qué probar | Estado al 2026-12-04 |
|---|---|---|
| TG-3, plantillas de correos y SMS | Cada correo en la app de Gmail, en claro y en oscuro, y cada SMS en un teléfono | Por hacer |
| TG-4, conductores en bicicleta | Registro con bicicleta; solo recibe envíos, nunca un viaje de pasajero | Por hacer |
| TG-5, locales que venden | Según el modelo que se decida | Por hacer, falta la decisión |
| TG-6, más de un vehículo | Elegir el vehículo activo; el despacho usa ese vehículo; un vehículo nuevo pasa por revisión | En curso |
| TG-7, rediseño de las apps | Todas las pantallas en 360 dp, en oscuro y en los tres idiomas | Por hacer |
| TG-8, mapas | Pasajero y conductor; sin internet | Por hacer |
| TG-9, lógica de la mensajería | Envíos de punta a punta con un destinatario de ficción | Por hacer |
| TG-10, viaje para otra persona | Quién recibe cada aviso, y qué ve el pasajero real; en la app y en la web | Por hacer |
| TG-16, TG-17, TG-18, web | SEO (metadatos y mapa del sitio), el rediseño y la paridad con la app | Por hacer |
| TG-19, TG-23, TG-24, rotaciones de seguridad | Después de cada una, entrar con el código por SMS en las dos apps y en la web, y la cuenta demo de las tiendas | Por hacer |
| TG-25, documentos del conductor | Volver a subir antes de la revisión; "documento bloqueado" después | En revisión (#1304), ya en producción |
| TG-32, documentación y términos | Que los términos de la app y de la web sean los nuevos | Por hacer |
| TG-34, ofertas al conductor | La cuenta regresiva con la hora del servidor; "Sube tu oferta" está apagada hasta la 2.0.0 | En revisión |
| TG-40, canal de Android para las ofertas | Sonido y vibración propios; el canal aparece en los ajustes de Android | Por hacer (es nativo) |
| TG-41, rechazar una oferta | El rechazo queda en el servidor y la ronda siguiente sale enseguida | En revisión (#1306), 00711 ya en producción |

## 5. Bugs

### Gravedad

- **Grave:**
  - se pierde o se cobra mal dinero;
  - no se puede pedir, aceptar o terminar un viaje;
  - un dato llega a quien no debe;
  - la app se cierra.
- **Media:** algo funciona mal, pero hay una forma de seguir.
- **Menor:** algo visual o de textos.

### Dónde se carga

1. **En el reporte de la ronda,** con el formato de la guía (sección 10) y una línea más: **Gravedad.**
2. **En `docs/qa/bugs-rondas.md`,** con el formato de esa tabla. La ficha suma la línea **Jira:** con la clave del Error.
3. **En Jira, como "Error":**
   - padre: TG-1;
   - etiquetas `ronda-a`, `ronda-b` o `ronda-c`, y la de la superficie (`conductor`, `pasajero`, `web` o `panel-admin`);
   - un enlace "se relaciona con" a la tarea de la ronda;
   - prioridad: grave es Highest, media es Medium y menor es Low;
   - el texto: qué pasa, qué se esperaba, los pasos para repetirlo, una captura o un video, y el dispositivo, la versión de la app y la hora.

   TG-11 pedía que el Error fuera hijo de la ronda, pero Jira no lo permite: un Error está al mismo nivel que una Tarea y su padre solo puede ser la épica.

Cada bug medio que no se arregle antes del 20/12 necesita una decisión escrita en su Error: se arregla en la 2.0.0, o pasa a la versión siguiente.

## 6. Cuándo se puede mandar a las tiendas

- Las rondas A, B y C están hechas en las cuatro superficies, con su reporte en Jira.
- No hay ningún bug grave abierto.
- Los bugs medios tienen su decisión escrita.
- La tabla de bugs y la guía están al día.
- Hay al menos un flujo de punta a punta del pasajero corriendo en CI (sección 8).
- Eduardo da el visto bueno.

## 7. Antes de la ronda A

1. **Volver a probar los 20 bugs que figuran como "arreglado"** (TG-43) en `docs/qa/bugs-rondas.md`, con los pasos de su ficha. Son R6-01, R7-01, R7-02, R8-01 a R8-10, R9-01 a R9-03 y R9-05 a R9-08. Todos son del pasajero, y todos salieron por OTA. Cada uno pasa a "verificado" o vuelve a "abierto".
2. **APK de desarrollo nuevos** (TG-44), armados desde `master`:
   - el del pasajero del 11/11 ya no sirve, porque la 1.8.1 agregó un módulo nativo (`expo-store-review`);
   - el del conductor es del 31/07.

   Se arman con `android-dev-client-client.yml` y `android-dev-client-driver.yml` (guía, sección 3).
3. **Una persona por ronda,** asignada en TG-12 a TG-15, con su número de ronda.
4. **Cada persona tiene:**
   - su cuenta `is_test`;
   - para el conductor, una cuenta de conductor de prueba aprobada (paga el bono: lo decide Eduardo);
   - los archivos de configuración de la guía (sección 3);
   - acceso al repositorio, que es privado;
   - para iPhone, acceso a TestFlight.
5. **Decidir** cómo se prueban la web y el panel de la rama (sección 1).

## 8. Pruebas automáticas

**Qué hay hoy:**

- unos 316 archivos de prueba (vitest), casi todos de lógica con mocks;
- los ensayos de migraciones (`supabase/tests/`), que corren en CI;
- desde #1300, pruebas que dibujan pantallas enteras en vitest (`packages/screen-test`). Por ahora cubren entrar y escribir el código en las dos apps, la web y el panel.

**Lo que falta, cada cosa con su subtarea en TG-11:**

- **Un flujo de punta a punta del pasajero en CI (TG-45).** Los flujos de `.maestro/flows/` usan `com.tricigo.client`, que no existe (el paquete es `app.tricigo.client`), y no los corre ningún workflow.
  - El de entrar escribe `51234567`, un número cubano posible. Corrido contra producción le mandaría un SMS a esa persona. Un flujo de CI entra con un número de ficción o con el servidor de mentira de `packages/screen-test`, nunca con un número real.
  - Hay que decidir si se arregla Maestro (con `testID` en los flujos de entrar y pedir un viaje, y un emulador en GitHub Actions) o se cubre el flujo de punta a punta de otra forma. Es lo que pide la sección 6.
- **Un smoke con Playwright (TG-46)** de las páginas principales de la web y del panel, con una sesión de prueba. Hoy el build solo pide 9 rutas sin navegador (`scripts/ci/smoke-next.sh`), y un 200 no prueba que la página funcione.
- **Pruebas de handler (TG-47) para las Edge Functions de dinero y de acceso que no tienen:**
  - dinero: `create-netopia-payment-intent`, `create-netopia-recharge-intent`, `create-stripe-payment-intent`, `create-stripe-recharge-intent`, `process-stripe-webhook`, `create-ride-payment-link`, `resolve-recharge-recipient`, `generate-recharge-receipt` y `mint-netopia-proxy-credential`;
  - acceso: `confirm-email`, `request-password-reset`, `send-login-email-link`, `set-password-after-otp`, `upload-delivery-photo`, `broadcast-emergency`, `verify-whatsapp-otp` y `generate-driver-contract`.

  `storage-upload` ya tiene la suya en #1304.

**En curso (04/12), PRs sin mergear:**

- **TG-45:** #1321 agrega una prueba de pantalla que pide un viaje de punta a punta en el inicio del pasajero (sesión, destino, tarifa, "Solicitar viaje" y "Buscando conductor") y el caso de un viaje que el servidor rechaza. Corre en cada PR. Los flujos de `.maestro/flows/` siguen rotos: borrarlos o arreglarlos es la decisión que queda.
- **TG-47:** #1313 (NETOPIA, 66 pruebas), #1314 (acceso, 86) y #1315 (Stripe, 80). Salieron tres bugs, cada uno con su PR: #1316 (el webhook de Stripe no se puede reintentar si el abono falla), #1317 (`__proto__` en el enlace de login) y #1318 (sin límite de tamaño en la recarga con Stripe). Esos tres esperan la revisión cruzada.
- **TG-44:** los dos APK de desarrollo fallaron el 04/12 (el del pasajero por falta de disco en el runner, el del conductor por el límite de 45 minutos). El arreglo está en la rama local `fix/dev-client-apk-disk-space` y no se pudo subir: el token de `gh` no tiene el permiso `workflow`.
