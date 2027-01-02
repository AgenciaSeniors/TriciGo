# Bugs de las rondas de prueba

Registro de lo que encuentran las rondas de prueba en el emulador. Sirve para volver a probar cada bug cuando se arregla. Cómo se arma el emulador y con qué cuentas se prueba: `CLAUDE.md` § "Rondas de prueba en el emulador". Para que otro dev haga una ronda con su Claude y reporte lo que encuentre: `docs/qa/guia-rondas.md`.

For the [TG-12 driver regression checklist](driver-round/tg12.md), use the dated index of 43 resolved Jira errors and the four device result columns. Earlier reports below retain their original status at the time of testing.

**Estados:**
- **abierto:** nadie lo está arreglando.
- **en arreglo:** hay una sesión o un PR trabajando en él (va anotado).
- **arreglado:** el PR se mergeó; falta volver a probarlo.
- **verificado:** se volvió a probar en el emulador con los pasos de su ficha y ya no pasa.
- **descartado:** no era un bug (se anota por qué).

Cada ronda empieza volviendo a probar los que están en "arreglado". Si vuelve a pasar, regresa a "abierto" con una nota.

Desde las rondas de la 2.0.0, cada bug nuevo también va en Jira como "Error", y su ficha lleva dos líneas más: **Gravedad** (grave, media o menor) y **Jira** (la clave del Error). Cómo se clasifica y se carga: `docs/qa/plan-2.0.0.md`, sección 5.

## Driver email receipt (TG-509)

| Jira | App | Reproduction | Severity | Status |
| --- | --- | --- | --- | --- |
| [TG-509](https://edua56621636.atlassian.net/browse/TG-509) | Driver Expo web | Ask for a sign-in link. Edit the address while waiting. The receipt names the edited address although only the original was submitted. | Media | abierto |

2026-12-29, 16:41–16:43 UTC · 1.8.1 · master 21da320ab · Linux Chromium,
touch emulation at 320, 360 and 412 px. One local request per case.
[Pending](driver-round/tg509-pending.png) · [Receipt](driver-round/tg509-receipt.png) ·
[Control](driver-round/tg509-control.png) · [Steps and proposed fix](../superpowers/plans/2026-12-29-tg509-driver-email.md).
No real email was sent. Native checks are pending.

## Driver sign-in preflight (TG-508)

| Jira | App | Reproduction | Severity | Status |
| --- | --- | --- | --- | --- |
| [TG-508](https://edua56621636.atlassian.net/browse/TG-508) | Driver Expo web | Submit 1234567 and switch to email while the phone error is visible. It blocks the first tap on “Volver”. The same tap works once the message clears. | Media | abierto |

2026-12-29, 16:14–16:15 UTC · 1.8.1 · master 21da320ab · Linux Chromium,
touch emulation at 320, 360 and 412 px. [First tap](driver-round/tg508-early.png)
and [later tap](driver-round/tg508-late.png) show the screen before each touch.
[Reproduction and proposed fix](../superpowers/plans/2026-12-29-tg508-driver-toast.md).
Native confirmation is pending.

## Contact sheet check before device QA (TG-116)

| Jira | App | Reproduction | Severity | Status |
| --- | --- | --- | --- | --- |
| TG-211 | Rider and driver | [Open the contact form at 360 × 720](../superpowers/plans/2026-12-18-tg116-contact-layout-qa.md). Save falls below the viewport in React Native Web on f2cdfe01 and with the new text. The scroll change in #1607 keeps it visible in 48 simulated checks with the new text. | Medium | Fixed (#1607; Android and iOS pending) |

## Resumen

| ID | App | Dónde | Qué pasa | Estado |
|---|---|---|---|---|
| R1-01 | Pasajero | Viaje completado | "★ 5.0 · 1 viajes": falta el singular | verificado (ronda 3) |
| R1-02 | Pasajero | Tarjeta del conductor | La etiqueta de accesibilidad dice "plate" en inglés | verificado (ronda 3) |
| R1-03 | Pasajero | Perfil | Con el teléfono en inglés, mezcla inglés y español | verificado (ronda 3) |
| R1-04 | Pasajero | Elegir servicio | Atrás de Android cierra la app | verificado (ronda 3) |
| R1-05 | Pasajero | Inicio → elegir servicio | Si se toca un destino antes de que la app tenga la ubicación, el origen queda vacío para siempre | verificado (ronda 3) |
| R2-01 | Pasajero | Buscando conductor | En un teléfono de 360×800 dp, "Cancelar viaje" queda debajo del borde y la parte de arriba queda vacía | verificado (ronda 3) |
| R2-02 | Pasajero | Buscando conductor | El diálogo de cancelar avisa de una "tarifa de cancelación" que ya no existe, y no está traducido | verificado (ronda 3) |
| R2-03 | Pasajero | Buscando conductor | El primer paso del indicador sale cortado: "Buscando cond…" | verificado (ronda 3) |
| R2-04 | Pasajero | Hoja de cancelar | "Sin penalización (primera cancelación del día)" también sale cuando el motivo es otro | verificado (ronda 3) |
| R2-05 | Pasajero | Viaje cancelado por otro | La notificación del teléfono dice siempre "Tu conductor canceló el viaje" | verificado (ronda 3) |
| R2-06 | Pasajero | Viaje con chofer | Muestra "Viaje compartido · Dejar de compartir" aunque la persona no compartió nada | verificado (ronda 7) |
| R2-07 | Pasajero y conductor | Chat del viaje | En Android, el teclado tapa los mensajes, el campo de texto y el botón Enviar | verificado (ronda 3) |
| R2-08 | Pasajero | Viaje en curso | Con Wi-Fi pero sin internet no aparece ningún aviso de "sin conexión" | verificado (ronda 7) |
| R2-09 | Pasajero | Inicio y billetera | El mismo saldo vale $60.18 en el inicio y ≈ $60.51 en la billetera | verificado (ronda 7) |
| R2-10 | Pasajero | Recargar | El monto muestra "20" pero "Pagar con tarjeta" sigue deshabilitado | verificado (ronda 3) |
| R2-11 | Pasajero | Ajustes → elegir servicio | El método de pago predeterminado no se usa: los viajes salen en efectivo | verificado (ronda 3) |
| R2-12 | Pasajero | Inicio | Con la app en inglés, el inicio sigue casi todo en español | verificado (ronda 3) |
| R2-13 | Pasajero | Ajustes | Tocar "Idioma preferido" cambia el idioma al instante, sin mostrar opciones | verificado (ronda 3) |
| R2-14 | Pasajero | Calificar y chat | Lector de pantalla: estrellas sin número y remitente del chat genérico | verificado (ronda 3) |
| R3-01 | Pasajero | Inicio → "Tu último viaje" | "Volver a [destino]" termina en "Ubicación inválida" y no deja pedir el viaje | verificado (ronda 4) |
| R3-02 | Pasajero | Elegir servicio | Con la app en inglés, el selector de servicio sigue casi todo en español | verificado (ronda 4) |
| R3-03 | Pasajero | Buscar destino y parada | El campo de búsqueda no toma el foco al abrirse: hay que tocarlo | verificado (ronda 5) |
| R3-04 | Pasajero | Buscar destino | Las direcciones de Google llegan en inglés ("Vedado, Havana, Cuba") | verificado (ronda 4) |
| R3-05 | Pasajero | Buscar destino | Elegir una zona de Google ("Vedado") ya no pide confirmar el punto en el mapa | verificado (ronda 4) |
| R3-06 | Pasajero y conductor | Notificaciones | Abrir la app o volver al inicio borra todas sus notificaciones del teléfono | verificado (ronda 4) |
| R3-07 | Pasajero | Notificaciones | Si el permiso se da durante la sesión, las notificaciones del viaje caen en el canal "Miscellaneous" | verificado (ronda 7) |
| R3-08 | Pasajero | Accesibilidad | "Back" en inglés, y "Copiado" en un botón que todavía no copió | verificado (ronda 4) |
| R3-09 | Pasajero | Buscar destino | "23 y 12" sugiere "12 e/ Calle 12" | verificado (ronda 4) |
| R4-01 | Pasajero | Buscar destino | Lugares con "Havana" como municipio ("Reparto Bahia · Havana, La Habana"): el sync semanal pisa el municipio que corrigió 00580 | verificado (ronda 6) |
| R4-02 | Pasajero | Confirmar el pin de una zona | Confirmar sin mover el pin deja el barrio ("Cayo Hueso, La Habana") como dirección, aunque la pantalla mostraba la dirección exacta | verificado (con #1234) |
| R4-03 | Pasajero | Pantallas claras | La hora y la batería de la barra de estado salen en blanco sobre el fondo crema (a confirmar fuera del dev client) | verificado (con #1234) |
| R4-04 | Pasajero | Buscar destino y parada | "BUSCAR CERCA" sale en filas de 6 y 2, con las etiquetas pegadas ("HospitalesFarmaciasRestaurantes") | verificado (con #1234) |
| R4-05 | Pasajero | Inicio → "Recientes" | La fila sale apilada: el punto, el nombre, "Hace 5h" y la flecha uno debajo del otro | verificado (con #1234) |
| R4-06 | Pasajero | Centro de Seguridad | "Reportar Problema de Seguridad" lleva a la Ayuda, y la Ayuda dice que se reporta desde el Centro de Seguridad | verificado (ronda 5) |
| R4-07 | Pasajero | Elegir servicio | El subtítulo de Mensajería es "Delivery" en español, y repite el nombre en inglés y portugués | verificado (ronda 5) |
| R5-01 | Pasajero | Regalo y formularios | Los avisos de validación salen técnicos: "Validation error: : Número cubano inválido…" | verificado (ronda 6) |
| R5-02 | Pasajero | Hojas con campos | Atrás con el teclado abierto cierra la hoja entera y se pierde lo escrito | verificado (ronda 6) |
| R5-03 | Pasajero | Ajustes | Los interruptores no tienen etiqueta para el lector de pantalla | verificado (ronda 6) |
| R5-04 | Pasajero | Buscar destino y elegir servicio | Volver, la X de borrar e Intercambiar recogida y destino no tienen etiqueta | verificado (ronda 6) |
| R5-05 | Pasajero | Elegir servicio | Con la recogida fuera de Cuba no hay precios y el botón dice "Selecciona recogida y destino", sin explicar por qué | verificado (ronda 6) |
| R5-06 | Pasajero | Buscar destino | Los lugares de Mapbox llegan en inglés ("Havana, Havana Province, Cuba") | verificado (ronda 5) |
| R5-07 | Pasajero | Buscar destino | Sin ubicación o fuera de Cuba, la búsqueda no devuelve ninguno de nuestros lugares (El Capitolio no aparece) | verificado (ronda 5) |
| R5-08 | Pasajero | Elegir servicio | Un código promocional que no existe no muestra ningún mensaje | verificado (ronda 6) |
| R5-09 | Pasajero | Notificaciones | Tres notificaciones al aceptar y dos al cancelar; las de la app caen en "Miscellaneous" | verificado (ronda 6) |
| R5-10 | Pasajero | Notificaciones | "Conductor cerca" sale sin el nombre del conductor | verificado (ronda 6) |
| R5-11 | Pasajero | Mensajería | Se puede pedir un envío con el formulario vacío: se crea sin destinatario, sin teléfono y sin vehículo | verificado (ronda 6) |
| R6-01 | Pasajero | Buscar recogida o destino | Sin ubicación en Cuba, "reparto bahia" muestra primero un lugar de Google ubicado en Camagüey y esconde el nuestro, de Habana del Este | verificado (TG-43) |
| TG-408 | Rider | Pickup and destination search | Matching history hides the Havana result in a national search | verificado (TG-43) |
| R6-02 | Pasajero | Buscar destino | Direcciones con la ciudad repetida: "Reparto Reynold García, Matanzas, Matanzas, Matanzas" | verificado (ronda 7) |
| R6-03 | Pasajero | Elegir servicio | Lector de pantalla: el servicio y el método de pago elegidos no se anuncian como elegidos | verificado (ronda 7) |
| R6-04 | Pasajero | Viaje en curso | Al empezar el viaje, "4.7 km restantes · ~1 min": sigue el tiempo que faltaba hasta la recogida | verificado (ronda 7) |
| R6-05 | Pasajero | Viaje en curso | "Llegas ~1:24 AM": con la hora del teléfono y "AM" en inglés | verificado (ronda 7) |
| R6-06 | Pasajero | Chat del viaje | Con el viaje terminado, el chat deja escribir y el mensaje desaparece sin aviso | verificado (ronda 7) |
| R6-07 | Pasajero | Viaje en curso | Después de confirmar una parada, la hoja "Agregar parada" se vuelve a abrir | verificado (ronda 7) |
| R6-08 | Pasajero | Viaje completado y Mis viajes | El viaje terminado no muestra la parada | verificado (ronda 7) |
| R7-01 | Pasajero | Buscar destino y parada | En un teléfono lento, el teclado se abre y se vuelve a cerrar solo al abrir el buscador | verificado (TG-43) |
| R7-02 | Pasajero | Buscar destino y recogida | Un lugar del historial que también sale en la búsqueda aparece dos veces: "Capitolio Nacional de Cuba." primero y cuarto | verificado (TG-43) |
| R8-01 | Pasajero | Billetera, Recargar, Regalo y detalle del viaje | Con la app en inglés o portugués siguen en español "SALDO DISPONIBLE", "Regalar", los filtros, "Pago de viaje", casi toda la hoja de recarga, toda la pantalla de Regalo y "Tarifa del viaje" | verificado (TG-43) |
| R8-02 | Pasajero | Billetera | El historial es una franja de 33 dp en un teléfono de 360×800: se ve una sola fila, cortada, y no hay forma de ver las demás | verificado (TG-43) |
| R8-03 | Pasajero | Mis viajes → Filtros | "Tipo de servicio" y "Método de pago" se abren vacíos: el menú queda recortado | verificado (TG-43) |
| R8-04 | Pasajero | Recargar | Con más de $500, "Pagar con tarjeta" no hace nada visible: el aviso queda detrás de la hoja y la vista previa no dice cuál es el máximo | verificado (TG-43) |
| R8-05 | Pasajero | Ayuda | Dos respuestas contradicen la regla de cancelación: "la primera cancelación del día es gratis" y "si el conductor no aparece, puedes cancelar sin penalización" | verificado (TG-43) |
| R8-06 | Pasajero | Ajustes | "Método de pago predeterminado" cambia con cada toque y se guarda en la cuenta, sin mostrar opciones | verificado (TG-43) |
| R8-07 | Pasajero | Inicio y Billetera | La tarjeta del saldo tiene un rectángulo de color con bordes duros donde debería haber un brillo suave | verificado (TG-43) |
| R8-08 | Pasajero | Chat del viaje | Con el viaje en curso, las respuestas rápidas siguen siendo "5 minutos más", "Ya salgo" y "Espera un momento" | verificado (TG-43) |
| R8-09 | Pasajero | Agregar parada | La confirmación dice "+403 CUP" en un viaje en TRC y "El total final se calcula según la ruta real", pero se cobra el estimado más la parada | verificado (TG-43) |
| R8-10 | Pasajero | Notificaciones | "Viaje completado · Pago: $2.974 CUP": signo de dólar, punto de miles y "CUP" también en un viaje pagado con TriciCoin | verificado (TG-43) |
| R9-01 | Pasajero | Viaje con TriciCoin | "Dividir tarifa" no aparece en ninguna pantalla: el botón está en una vista que no se muestra desde abril | verificado (TG-43) |
| R9-02 | Pasajero | Viaje completado con tarifa dividida | Con un invitado sin saldo dice "Tú 4,120 TRC" y "QA Pasajero ✓ Pagado 0 TRC", y arriba "2,060 CUP con TriciCoin + 2,060 CUP en efectivo" | verificado (TG-43) |
| R9-03 | Pasajero | TriciCoin y Mis viajes | Al volver a la pestaña no se actualizan: el saldo, el historial y los viajes nuevos aparecen recién al deslizar | verificado (TG-43) |
| R9-04 | Pasajero | Viaje en curso (y toda hora que calcula la app) | En un teléfono con la hora puesta a mano desde el 1/11 dice "Llegas ~2:28 a. m." con el reloj en 1:27 | en parte (#1319): los viajes programados los elige la base; las horas que se ven siguen el reloj del teléfono, decidido el 2026-12-10 |
| R9-05 | Pasajero | Envío en curso y terminado | Le habla al remitente como si viajara ("Llegaste a tu destino", "¡Disfruta el trayecto!", "Viaje completado") y no muestra la entrega | verificado (TG-43) |
| R9-06 | Pasajero | Formulario del envío | Con la app en inglés siguen en español los vehículos, las categorías y "Nombre" | verificado (TG-43) |
| R9-07 | Pasajero | Formulario del envío | Lector de pantalla: la categoría elegida no se anuncia como seleccionada | verificado (TG-43) |
| R9-08 | Pasajero | Objeto perdido y disputa | Con la función apagada, la pantalla dice "Feature not available", en inglés | verificado (TG-43) |
| R9-09 | Pasajero | Historial de TriciCoin | Un regalo recibido no aparece en el historial de quien lo recibe, ni deslizando: solo se ven los movimientos que creó la propia cuenta | verificado (TG-43) |
| TG-510 | Pasajero | Buscar destino | Con el GPS en La Habana, «reparto bahia» no muestra el Reparto Bahía, que nuestra búsqueda devuelve primero a 5,1 km | verificado (TG-43) |
| TG-511 | Pasajero | Envío en curso y detalle | «Toca para copiar», debajo del código de entrega, sale cortado: se lee «Toca para» | verificado (TG-43) |
| TG-513 | Conductor | Notificaciones y Ganancias | Al tocar «Marcar todo leído» y enseguida «Todas», los avisos vuelven a salir sin leer; en Ganancias, a 320 y 200 %, se parten «Cobraste», «Comisión» y «Semana» | abierto |
| TG-514 | Pasajero | TriciCoin | La sombra de la tarjeta del saldo se corta arriba en línea recta | abierto |
| TG-177 | Rider | Rating after a trip | A hidden category is submitted with the stars | arreglado (#1645) |

## Before round A · Footer downloads · TG-14 item 1 (2026-12-18)

- **Medium · In review** [TG-314](https://edua56621636.atlassian.net/browse/TG-314). Local WebFooter on Chromium 156, Linux, 23:58 UTC, base `3a6086eb`.
- **Reproduce** Use a 360 × 640 viewport and 40 px root text. Focus App Store in the footer without opening it.
- **Observed** The two store names are forced together and require a page width of 390 px. The right edge of App Store is clipped.
- **Expected** Keep the names on a single line when they fit. On narrow screens show the whole second link underneath without a separate line for the dot.
- **Retest** [Browser measurements and screenshots](../superpowers/plans/2026-12-18-tg314-footer-stores.md). Device and integrated site checks remain pending.

## Before round A · Home page text and downloads · TG-14 item 1 (2026-12-18)

| ID | App | Dónde | Qué pasa | Estado |
|---|---|---|---|---|
| TG-277 | Web | Home | Enlarged text pushes the second passenger download off screen and clips the invitation | arreglado (#1683) |
| TG-283 | Web | Home | With enlarged text the four feature cards extend beyond the screen | arreglado (#1683) |
| TG-288 | Web | Home | Enlarged headings, steps and service columns still require horizontal scrolling | arreglado (#1683) |

- **Gravedad:** menor. **Jira:** [TG-277](https://edua56621636.atlassian.net/browse/TG-277).
- **Observed at 21:05 UTC** in isolated Chromium on web 0.0.1, base `435897fa`.
  At 769 px with 32 px root text the closing App Store link began at the right edge.
  The invitation clipped both links at 360 px.
- **Expected** that both stores are visible in each group. Tab between
  the links without horizontal scrolling. Repeat in the full page and
  on devices using the [captures and steps](../superpowers/plans/2026-12-18-tg14-passenger-downloads.md).

- **Gravedad:** menor. **Jira:** [TG-283](https://edua56621636.atlassian.net/browse/TG-283).
- **Observed at 21:12 UTC** in the same browser after the download fix.
  At 360 px with doubled text, the feature grid needed 375 px within 280 px.
  At 769 px, the second column extended past the viewport.
- **Expected** all four cards and their contents fit without sideways scrolling.
  Compare [mobile captures and the desktop control](../superpowers/plans/2026-12-18-tg14-passenger-downloads.md)
  and retest both sections on devices.

- **Gravedad:** menor. **Jira:** [TG-288](https://edua56621636.atlassian.net/browse/TG-288).
- **Observed at 21:21 UTC** after both fixes above. With doubled text, the
  document reached 361 px on a 360 px viewport, 1000 px at 768 px and
  1290 px at 1025 px. Verify the FAQ with Enter and Space and check that
  all steps and services fit. See [measurements and captures](../superpowers/plans/2026-12-18-tg14-passenger-downloads.md).

## Before round A · Web guest contact fields · TG-10 (2026-12-20)

- **Jira** [TG-414](https://edua56621636.atlassian.net/browse/TG-414), related to TG-10 and TG-14. Medium severity. Fix proposed.
- **Observed** In a 320 px Chromium fixture with forced colors, Tab to the name and phone under “Para otra persona”. On `f60c0ff7` the browser removed the shadow and the field had no outline. The remaining one-pixel border changed color by less than 3:1.
- **Expected** The active field has a distinct keyboard outline in system colors. Ordinary color themes keep their existing focus treatment.
- **Retest** [Synthetic field checks and captures](../superpowers/plans/2026-12-20-tg10-web-forced-focus.md). Check forward and reverse Tab with native high contrast on the full booking page before closing.

## Before round A · Sharing a blog article · TG-14 item 1 (2026-12-18)

- **Gravedad:** media. **Jira:** [TG-298](https://edua56621636.atlassian.net/browse/TG-298).
- **Environment** Web 0.0.1 at `1f02fec4`, 23:01 UTC, Chromium 156 on Linux. Synthetic post and simulated Web Share and clipboard responses.
- **Steps** On a blog post, press Compartir twice with the first request pending. Have the second reject as busy, then cancel the first.
- **Observed** One clipboard write and a copy confirmation after canceling. Two presses also duplicate writes when the clipboard alone is pending.
- **Expected** One outstanding action, no copy on cancellation and a working retry after completion.
- **Retest** The [article share checks and screenshots](../superpowers/plans/2026-12-18-tg14-blog-share-retry.md) cover touch and mouse. Physical devices and native share sheets remain pending.

## Before round A · Company registration · TG-14 item 9 (2026-12-18)

- **Jira** [TG-234](https://edua56621636.atlassian.net/browse/TG-234), related to TG-14. Open, medium severity.
- **Environment** Web 0.0.1 on `cc2c5d23`, Linux, 16:09 UTC. Vitest and jsdom with synthetic HTTP responses. Device verification is pending.
- **Steps** In `/empresas/registro` or `/profile/corporate`, return success for registration, fail the details update, then press Submit again.
- **Observed** Both forms send another registration with the same payload. The two controls without a failure send one request each. No live account was created.
- **Expected** Retrying after a confirmed registration must not create a second account.
- **Retest** Follow the [failure sequence and controls](../superpowers/plans/2026-12-18-tg234-company-registration-retry.md). Compare the number of committed accounts after the correction.

## Before round A · Offline web navigation · TG-14 item 1 (2026-12-18)

- **Gravedad:** media. **Jira:** [TG-293](https://edua56621636.atlassian.net/browse/TG-293).
- **Environment** Web 0.0.1 at `5e2bf3d3`, 22:05 UTC, Chromium on Linux. Local layout and header with simulated services.
- **Steps** Open Home signed out at 360 or 1366 px, go offline and click a quarter of the way down the theme button. Reconnect, scroll down 450 px and repeat.
- **Observed** The status covers the top 32 px of the navigation and receives the click. Clicking lower on the button still works.
- **Expected** The full button remains usable. The status stays visible and leaves no gap after reconnection.
- **Retest** The [browser checks and screenshots](../superpowers/plans/2026-12-18-tg14-offline-nav.md) cover both positions and the last link in a short mobile menu. Integrated site and physical device checks remain pending.

## Before round A · Waiting for the passenger at the destination · TG-403 (2026-12-23)

Driver 1.8.1, base `7eba0610`, made-up backend that answers as the server of today and as the one with 00783.

| Where | What was wrong | Status |
|---|---|---|
| Notice of «Llegué» | It gave the straight line (260 m) next to the title's 338 m | Verified on Android (TG-43) |
| Trip sheet | No way to call the passenger from the wait | Verified on Android (TG-43) |
| Notice of the yes | Lost when the app coming back was the first to read it | Verified on Android (TG-43), 00783 simulated |
| Trip sheet | With the yes, nothing on the sheet and the step button stayed outlined | Verified on Android (TG-43), 00783 simulated |
| Trip sheet, seen on the emulator (3 of 3) | Once the passenger confirmed, the sheet went down to the button and stayed there | Verified on Android (TG-43) |
| Server of today | A yes at the pickup opens the destination for 5 minutes; after that, nobody asks the passenger again | Server, closed by 00783 |
| Distance | «40 m» with the pin 195 m past the end of the road, and the arrival still held | Verified on Android (TG-43) |

- **Retest, server of today.** With test accounts, tap «Llegué al destino» 100 to 500 m from the pin. The wait shows over the
  button, which does not move; the title and the wait give the same distance; «Llamar al pasajero» opens the
  dialer. When the passenger confirms, the notice comes once and the wait goes, as before.
- **Retest, with 00783 and 2.0.0 on both phones.** Confirm with the driver's app in the background, and open it: the
  notice comes once, the sheet says it and the button leads again.
- Captures: [states](arrival-wait/states.png), [whole screens](arrival-wait/screens.png).
- **Verified on 2027-01-01 (TG-43)** on the Android 15 emulator, 360 × 800, normal text, driver with `master` `a158b75f4`,
  simulated ride and server answers. 260 m from the pin, the title and the wait both say 690 m, which is the route. With the
  pin out at sea, both say 494 m. «Llamar al pasajero» opens the dialer with the number. As the server of today, with the app
  in front, the notice comes once and the wait goes. As 00783, with the app coming back from the background, the notice
  comes once, the sheet says it and the button is filled. Not tested against the real 00783 or with two phones.

## Before round A · Rider rating · TG-13 item 7 (2026-12-18)

- **Gravedad:** media. **Jira:** [TG-177](https://edua56621636.atlassian.net/browse/TG-177).
- **Environment:** rider 1.8.1 source, base `97b084b7`, 06:54 UTC. Real completion component and review service in jsdom with synthetic HTTP.
- **Steps:** turn off categorized ratings in the fixture. Choose three stars on a completed trip and submit. Repeat with four stars. Neither run shows the tag choices.
- **Observed:** after saving the correct stars, the client attempts to attach a tag. The simulated definitions resolve to dirty vehicle and clean vehicle respectively.
- **Expected:** no tag request for controls the rider cannot see. No real review was submitted.
- **Retest:** run the [two reproduction cases](../superpowers/plans/2026-12-18-tg13-rating-tags.md#verification-commands-for-the-reviewer) and check both switch states on a QA device. Device recording is pending.

## Automated panel findings awaiting a browser round

These TG-15 findings use the real screens with synthetic HTTP on `97b084b7` unless noted.
Device checks remain pending. No live account, delivery or payment was involved.

| Jira | Screen | Reproduction and expected behavior | Severity | Status |
| --- | --- | --- | --- | --- |
| TG-300 | Users | [Sort by name with any panel role](../superpowers/plans/2026-12-18-tg15-table-sort.md#tg-300) on `1f02fec4`. The arrow changed without a programmatic sort direction. Only the sorted header should expose its direction. | Medium | Code review pending |
| TG-201 | Lost items | [Select a report with a null photo list](../superpowers/plans/2026-12-18-tg15-lost-photos.md) on `7a138576`. All four roles hit a rendering error. Show the detail without photo links. | Medium | Plan reviewed, code review pending |
| TG-275 | CSV downloads | [Intercept the download name at 23:59:59 in Cuba](../superpowers/plans/2026-12-18-tg15-csv-filename.md#tg-275) in jsdom on `435897fa`. It showed the next UTC day. The name should change at midnight in Cuba. | Low | Code review pending |
| TG-308 | Table pagination | [Render the shared footer in the preview card](../superpowers/plans/2026-12-18-tg15-pager-reflow.md#tg-308) on `efedcd29` in offline Chromium. At 360 px with 32 px root text the Next button was clipped. Both groups should wrap within the card. | Medium | Code review pending |
| [TG-382](https://edua56621636.atlassian.net/browse/TG-382) | Confirmation dialog | [Open with 200% text at 320 × 800](../superpowers/plans/2026-12-19-tg15-panel-confirm-layout.md#tg-382) on `5f505512`. Cancel received focus 144 px outside the dialog. Both actions now wrap inside it. | Medium | In review |
| TG-174 | Announcements | [Change only a title](../superpowers/plans/2026-12-18-tg15-content-editor-qa.md). The update clears the city, making a city-specific card global on activation. Editing text should leave the audience untouched. | Medium | Fixed (#1648) |
| [TG-262](https://edua56621636.atlassian.net/browse/TG-262) | Fraud alerts | [Delay All and return to Unresolved](../superpowers/plans/2026-12-18-tg15-fraud-alert-reads.md#tg-262) on `fa0d993e`. Old rows or an error replace the latest result. Keep only the selected tab's result. [Capture](../superpowers/plans/2026-12-18-tg-262-fraud.png) | Medium | Fixed (#1725) |
| [TG-263](https://edua56621636.atlassian.net/browse/TG-263) | Fraud alerts | [Return 503 at load](../superpowers/plans/2026-12-18-tg15-fraud-alert-reads.md#tg-263) on `fa0d993e`. The summary still says there are no pending alerts. Report zero only after a successful read. [Capture](../superpowers/plans/2026-12-18-tg-263-fraud.png) | Medium | Fixed (#1725) |
| [TG-341](https://edua56621636.atlassian.net/browse/TG-341) | User actions | [Press End at 320 × 160 with 200% text](../superpowers/plans/2026-12-19-tg341-actions-menu-focus.md#browser-check) on `6f4e9bf2`. The focused label was hidden. Keep the focused option visible inside the menu. | Medium | Code review pending |
| TG-178 | Segments | [Return PGRST202 for counts](../superpowers/plans/2026-12-18-tg15-segment-export-qa.md). The page shows a generic server error. It should explain that segments are temporarily unavailable. | Low | Fixed (#1572) |
| TG-259 | Unmatched requests | [Fail the coupon read on entry or refresh](../superpowers/plans/2026-12-18-tg15-missed-reads.md#tg-259) on `fa0d993e`. The card claimed no coupon exists or advertised the previous one. Fixed on branch `claude/tg-259-coupon-read-states-dsoz51`: the card says the status could not be loaded and offers a reload; "Sin cupón" only after a confirmed empty answer. Pending review and merge. | Medium | In fix |
| TG-186 | Promotions | [Activate from an outdated edit form](../superpowers/plans/2026-12-18-tg15-promotions-qa.md). Saving replaces a newer discount and activates the old terms. The editor should preserve the newer terms and request review before activation. | Medium | Fixed (#2023) |
| TG-187 | Promotions | [Save after another editor deletes the promotion](../superpowers/plans/2026-12-18-tg15-promotions-qa.md). The panel reports success when no row changed. It should explain that the record is gone and refresh the list. | Medium | Fixed (#2023) |
| TG-235 | Disputes | [Select BBB while AAA is loading](../superpowers/plans/2026-12-18-tg15-dispute-reads.md#tg-235). On `cc2c5d23` a late reply puts AAA's proposal under BBB. Only a proposal for the selected dispute should be actionable. [Synthetic capture](../superpowers/plans/2026-12-18-tg15-dispute-selection.png). | Highest | Fixed (#1623) |
| TG-319 | Panel search | [Clear a search with Enter and type another query](../superpowers/plans/2026-12-19-tg319-filterbar-focus.md#browser-check) on `d9899c48`. Focus moved to the document body. The same input should accept the new query immediately. | Medium | In progress |
| TG-324 | Panel search | [Focus a nonempty search in Chromium](../superpowers/plans/2026-12-19-tg324-search-decoration.md#browser-results) on `e53af15b`. The browser and panel draw overlapping clear icons. Only the panel button should appear, clear of the text. | Minor | In progress |
| TG-233 | Disputes | [Switch from Open to Closed](../superpowers/plans/2026-12-18-tg15-dispute-reads.md#tg-233). On `cc2c5d23` an older reply replaces the current rows or shows a stale error. Only the current filter should update the list. [Synthetic capture](../superpowers/plans/2026-12-18-tg15-dispute-tray.png). | Medium | Fixed (#1623) |
| TG-289 | Segments | [Return a province preview after opening the list](../superpowers/plans/2026-12-18-tg15-segment-count.md#tg-289) on `5e2bf3d3`. The card showed 41 while the list and export button showed 2. Both should keep the newer total. | Medium | Code review pending |
| [TG-348](https://edua56621636.atlassian.net/browse/TG-348) | Panel error banner | [Show the read-only driver error at 320 px and 200% text](../superpowers/plans/2026-12-19-tg348-panel-error-banner.md#browser-check) on `513b6b3a`. Retry extended 137 px outside the viewport. Keep the message and controls visible without horizontal scrolling. | Medium | Code review pending |
| TG-190 | Referral amounts | [Save only the driver bonus when the passenger key is missing](../superpowers/plans/2026-12-18-tg15-referral-amounts-qa.md). The passenger field drops from 500 to 0 CUP until reload. It should keep showing the default. [Synthetic test capture](../superpowers/plans/2026-12-18-tg15-referral-amounts.png) | Low | Fixed (#2023) |
| TG-271 | Driver contract | [Return 403 only for the contract read](../superpowers/plans/2026-12-18-tg15-contract-read.md#tg-271) on `fa0d993e`. The full record reported no contract and offered generation. Fixed on this branch: the record shows the contract as unavailable with a retry and offers generation only after a confirmed empty read. Regression tests in `driverContractRead.screen.test.tsx`. Pending independent review. | Medium | Fixed, pending review |
| TG-197 | Moto Deportiva | [Select 7 days, then 90, and return the 7-day reply last](../superpowers/plans/2026-12-18-tg15-moto-deportiva-qa.md). The older reply replaces or clears the 90-day totals. Only the latest request should update the selected period. [Synthetic test capture](../superpowers/plans/2026-12-18-tg15-moto-deportiva.png) | Medium | Fixed (#2023) |
| TG-199 | Fleet directory | [Load exactly 20 or 40 accounts](../superpowers/plans/2026-12-18-tg15-fleet-directory-qa.md) on `e98aee66`. Next opens an empty page. The last page should disable Next even when full. [Synthetic test capture](../superpowers/plans/2026-12-18-tg15-fleet-directory.png) | Medium | Fixed (#2028) |
| TG-204 | Support | [Type in A, then open B](../superpowers/plans/2026-12-18-tg15-support-drafts.md#tg-204). On `071d86a1` the intercepted reply action targets B with A's draft. Keep drafts with their original ticket. | High | Fixed (#1592) |
| TG-205 | Support | [Switch while reading or replying](../superpowers/plans/2026-12-18-tg15-support-drafts.md#tg-205). On `071d86a1` B can show messages or status from A. Preserve the selected conversation. | Medium | Fixed (#1592) |
| TG-296 | Notifications | [Pick a user for a one-person push, then edit or clear the search](../superpowers/plans/2026-12-18-tg296-notification-recipient.md) on `fbbf4021`. The old pick stays selected and Send stays enabled for admin, super admin and operator. Editing must drop the pick until a result is chosen again. | High | Fixed on the branch, code review and browser check pending |
| TG-297 | Wallet | [Reject A with Alpha, cancel a draft on A, then reject B](../superpowers/plans/2026-12-18-tg297-recharge-reason.md) on `32eb7cb9`. The service received an empty reason for A and A's cancelled text for B. Each rejection should carry only the reason typed for that request. | High | Fixed in code on `claude/wallet-recharge-reason-fix-5yrex3`; browser round and review pending |

## Fichas

### R1-01 · "1 viajes" en la tarjeta del conductor

- **Ronda 1, 2026-11-17.** Pantalla "Viaje completado" de la app del pasajero, viaje con QA Moto.
- **Qué pasa:** la tarjeta dice "★ 5.0 · 1 viajes".
- **Esperado:** "1 viaje" en singular, en es, en y pt.
- **Volver a probar:** completar un viaje con un chofer QA que tenga exactamente 1 viaje completado (QA Auto y QA Confort tenían 0 el 2026-11-17) y leer la tarjeta con `python scripts/qa/adb_ui.py find viaje`. Mirar también la tarjeta del conductor durante el viaje.
- **Arreglado en #1215:** `ride.driver_rides_count` y `ride.driver_profile_trips` tienen singular y plural en es, en y pt. Vale para la tarjeta durante el viaje, "Viaje completado", el perfil del conductor y la versión web del viaje activo.
- **Verificado (ronda 3, 2026-11-20):** en "Viaje completado" de un viaje con QA Auto, que quedó con 1 viaje: "★ 5.0 · 1 viaje". Durante el viaje, la tarjeta abierta con "Ver más" muestra "★ 5.0" sin la cantidad (QA Auto tenía 0 viajes).

### R1-02 · "plate" en inglés en la etiqueta de accesibilidad

- **Ronda 1, 2026-11-17.** Tarjeta del conductor, app del pasajero en español.
- **Qué pasa:** la descripción para lectores de pantalla es "QA Moto, ★ 5.0 · 1 viajes, 2022 Suzuki GN125 · Negro, plate QA-0141".
- **Esperado:** "placa" (o la palabra del idioma de la app).
- **Volver a probar:** con un viaje aceptado, `python scripts/qa/adb_ui.py find QA-01` y leer el `desc=`.
- **Arreglado en #1215:** la palabra sale de `ride.plate_label` ("Placa QA-0141" con la app en español).
- **Verificado (ronda 3, 2026-11-20):** "Placa QA-0141" (QA Moto) y "Placa QA-0142" (QA Auto) en "Viaje completado".

### R1-03 · Perfil mezcla idiomas con el teléfono en inglés

- **Ronda 1, 2026-11-17.** Pestaña Perfil, con el emulador en inglés (antes de ponerlo en `es-US`).
- **Qué pasa:** "Saved locations", "ACCOUNT" y "Diamond" salen en inglés, pero "Modo oscuro" y "SEGURIDAD" salen en español.
- **Esperado:** todo en el idioma de la app.
- **Volver a probar:** con la app cerrada, poner en `en` el idioma guardado de la app, sin tocar la cuenta:
  ```
  adb root
  adb shell "sqlite3 /data/data/app.tricigo.client/databases/RKStorage \"UPDATE catalystLocalStorage SET value='en' WHERE key='tricigo_language';\""
  ```
  Abrir Perfil y hacer `python scripts/qa/adb_ui.py dump`: todo tiene que salir en inglés (ACCOUNT, SAFETY, ACTIVITY, MORE, Dark mode, Corporate, Blog). Al terminar, lo mismo con `es`.
  - No cambiar el idioma desde Ajustes: también escribe `preferred_language` en la fila de la cuenta (`apps/client/app/profile/settings.tsx`), y en las rondas la cuenta es la de María.
  - Poner el emulador en `en-US` no alcanza: la app usa el idioma que tiene guardado y solo mira el del teléfono si no hay ninguno.
- **Arreglado en #1215:** se agregaron las seis claves que faltaban en los tres idiomas (`profile.section_safety`, `section_activity`, `section_more`, `corporate`, `blog` y `dark_mode`). El inicio en inglés es otro caso (R2-12).
- **Verificado (ronda 3, 2026-11-20):** con la app en inglés, Perfil sale entero en inglés. El selector de servicio todavía no (R3-02).

### R1-04 · Atrás de Android cierra la app al elegir el servicio

- **Ronda 1, 2026-11-17.** Pantalla de elegir el servicio (después de poner el destino).
- **Qué pasa:** el botón Atrás de Android cierra la app. Al volver a abrirla, el pedido sigue guardado.
- **Esperado:** volver al inicio.
- **Volver a probar:** poner un destino, llegar a la lista de servicios y `python scripts/qa/adb_ui.py key BACK`. La app tiene que seguir en primer plano (`dump` muestra `foreground: app.tricigo.client/...`).
- **Arreglado en #1215:** Atrás hace lo mismo que la ✕: vuelve al inicio y descarta el pedido. Con la búsqueda abierta, cierra solo la búsqueda; en "Elegir en el mapa", cierra el selector y vuelve a la búsqueda.
- **Verificado (ronda 3, 2026-11-20):** Atrás en la pantalla de elegir servicio vuelve al inicio.

### R1-05 · Si se toca un destino antes de tener la ubicación, el origen queda vacío

- **Ronda 1, 2026-11-17.** Inicio de la app del pasajero, abierta antes de fijar el GPS del emulador: el origen quedó vacío y el mapa se fue a zoom 25,5 (todo gris).
- **Confirmado en la ronda 2:** con el GPS ya fijado, se tocó un destino reciente apenas apareció el inicio. El origen quedó en "Punto de recogida" y no se llenó nunca, ni con un geo fix nuevo con la app abierta. Esperando unos 10 s en el inicio antes de tocar, se llena bien.
- **Causa** (`apps/client/app/(tabs)/index.tsx`): la ubicación solo la busca el efecto de `IdleView`, y su limpieza cancela todo al desmontarse. Al tocar un destino, `flowStep` pasa a `selecting`, `IdleView` se desmonta y nadie vuelve a pedir la ubicación. `SelectingView` solo copia `prefetchedPickup`, que nunca se llegó a escribir. Tocar una predicción (`handleOneTapPrediction`) sí tiene un respaldo con GPS; tocar un reciente (`handleRecentTap`), no.
- **En un teléfono real:** pasa cuando el GPS tarda (arranque en frío, interior) y la persona toca rápido. También pasa después de cancelar un viaje: tocando un destino un par de minutos después de que el chofer canceló, el origen seguía vacío. Volviendo al inicio y esperando 20 s, se llenó.
- **Cómo sale la persona hoy:** tocar "Punto de recogida" → "Usar mi ubicación" lo llena. "Centrar en mi ubicación" (el botón del mapa) no lo llena.
- **Volver a probar:** hay que lograr que el GPS no tenga posición al tocar el destino. Si no, el emulador la da enseguida desde su caché y el bug puede no aparecer ni sin el arreglo.
  1. Reiniciar el emulador (`adb reboot`) para vaciar la caché, y volver a poner la zona horaria y los `adb reverse` (CLAUDE.md § "Rondas de prueba en el emulador").
  2. Antes de abrir la app, cambiar los proveedores `gps` y `network` por proveedores de prueba sin posición (sin el `appops`, `cmd location providers` falla con `SecurityException ... MOCK_LOCATION`):
     ```
     adb root
     adb shell appops set --uid 0 MOCK_LOCATION allow
     adb shell cmd location providers add-test-provider gps
     adb shell cmd location providers set-test-provider-enabled gps true
     adb shell cmd location providers add-test-provider network
     adb shell cmd location providers set-test-provider-enabled network true
     adb shell am force-stop com.google.android.gms
     ```
  3. Abrir la app y tocar un destino reciente en cuanto aparece el inicio (`wait "Hace"` y después `tap "Hace"`). El origen queda en "Punto de recogida" y el mapa no tiene que ponerse gris.
  4. Mandar la posición: `adb shell cmd location providers set-test-provider-location gps --location 23.1352,-82.3597`, y lo mismo con `network`. En unos segundos el origen tiene que llenarse solo, con el trayecto y los precios.
  5. Al terminar: `adb shell cmd location providers remove-test-provider gps` (y `network`), `adb shell appops set --uid 0 MOCK_LOCATION default` y `adb emu geo fix -82.3597 23.1352`.
- **Arreglado en #1215:** la pantalla de elegir el servicio sigue buscando la ubicación mientras el origen está vacío o en "Detectando dirección...", y lo llena cuando llega, sin pisar un origen que la persona eligió. Con un solo punto en el mapa, el encuadre ya no va al zoom 25,5. "Centrar en mi ubicación" sigue sin llenar el origen.
- **Verificado (ronda 3, 2026-11-20):** con el emulador recién reiniciado y los proveedores de prueba sin posición, se tocó un reciente apenas apareció el inicio. El origen quedó en "Punto de recogida" y el mapa no se puso gris. Al mandar la posición, el origen, el trayecto y los precios aparecieron en menos de 3 s.

### R2-01 · "Cancelar viaje" queda fuera de la pantalla mientras busca

- **Ronda 2, 2026-11-17.** Pantalla "Buscando conductor cercano…", emulador de 360×800 dp (un teléfono chico).
- **Qué pasa:** la parte de arriba de la pantalla queda vacía y el botón "Cancelar viaje · 1:39" queda debajo del borde, apenas asomado. Hay que deslizar para encontrarlo. Lo único visible abajo es "¿No aparece conductor? Pide ayuda", que avisa a soporte.
- **Esperado:** el botón de cancelar a la vista sin deslizar.
- **Volver a probar:** pedir un viaje sin choferes de prueba conectados y sacar una captura (`adb_ui.py screenshot`): `dump` no sirve en esta pantalla porque la animación del radar no deja leerla.
- **Arreglo (#1219):** "Cancelar viaje" quedó fijo abajo, fuera del scroll, y el mapa mide 150 dp en pantallas de menos de 860 dp de alto. Probado en el emulador de 360×800: el botón entero a la vista con "¿No aparece conductor? Pide ayuda" también visible. El espacio vacío de arriba es el mapa, que en el emulador no dibuja nada mientras busca (en el viaje con chofer sí); no se investigó.
- **Verificado (ronda 3, 2026-11-20):** en el emulador de 360×800 dp, "Cancelar viaje" se ve entero mientras busca.

### R2-02 · El diálogo de cancelar la búsqueda habla de una tarifa que no existe

- **Ronda 2, 2026-11-17.** Botón "Cancelar viaje" mientras busca (`apps/client/app/(tabs)/index.tsx`, `SearchingView`).
- **Qué pasa:** el diálogo dice "¿Cancelar la búsqueda?" y "Perderás el progreso de la búsqueda actual. Si un conductor ya aceptó, podría aplicar una tarifa de cancelación." Cancelar no cobra nada desde 00372–00374: lo que baja es la calificación. Además `ride.cancel_ride_title` y `ride.cancel_ride_msg` no están en `packages/i18n/src/locales/*/rider.json`, así que en inglés y portugués sale en español. El botón dice "Cancelar viaje" bajo un título que dice "la búsqueda".
- **Esperado:** el texto de la regla actual, traducido en es, en y pt.
- **Volver a probar:** pedir un viaje, tocar "Cancelar viaje" y leer el diálogo con `adb_ui.py dump` (el diálogo sí se puede leer).
- **Arreglo (#1219):** el diálogo dice "Todavía no hay conductor asignado, así que cancelar ahora no baja tu calificación.", con los botones "Seguir buscando" y "Cancelar búsqueda", en es, en y pt. Probado en el emulador con `dump`.
- **Verificado (ronda 3, 2026-11-20):** con los pasos de la ficha.

### R2-03 · "Buscando cond…" cortado en el indicador de pasos

- **Ronda 2, 2026-11-17.** Indicador de pasos debajo de la tarjeta de búsqueda, pantalla de 360 dp.
- **Qué pasa:** el primer paso sale como "Buscando cond…"; los otros ("Aceptado", "En camino", "En viaje") entran.
- **Esperado:** una etiqueta que entre ("Buscando").
- **Volver a probar:** captura de la pantalla de búsqueda.
- **Arreglo (#1219):** el primer paso usa `ride.step_searching` ("Buscando", "Searching", "Buscando"). Probado en el emulador: entra entero.
- **Verificado (ronda 3, 2026-11-20):** el primer paso dice "Buscando" entero.

### R2-04 · "Sin penalización (primera cancelación del día)" con el motivo equivocado

- **Ronda 2, 2026-11-17.** Hoja de cancelar con chofer asignado (`apps/client/src/components/CancelRideSheet.tsx`).
- **Qué pasa:** cuando no hay castigo, la hoja siempre dice "Sin penalización (primera cancelación del día)". Con "Me siento inseguro/a" (que nunca castiga) dice lo mismo. Por el código, también sale dentro de los 2 minutos gratis después de que el chofer acepta. El paréntesis es falso en esos casos, y la ventana es de 24 horas, no "del día".
- **Esperado:** el motivo verdadero, o solo "Sin penalización".
- **Volver a probar:** con un viaje aceptado, abrir la hoja, elegir "Me siento inseguro/a" y leer el recuadro verde con `adb_ui.py dump`. Tocar "Volver" sin cancelar.
- **Arreglo (#1219):** dice solo "Sin penalización", y con "Me siento inseguro/a" agrega "Cancelar por seguridad nunca baja tu calificación." (`lib/cancelPenaltyNotice.ts`, con pruebas). Probado en el emulador con un viaje aceptado de QA Moto, sin cancelar.
- **Verificado (ronda 3, 2026-11-20):** viaje aceptado de QA Auto, motivo "Me siento inseguro/a": "Sin penalización" y "Cancelar por seguridad nunca baja tu calificación.". Se tocó "Volver" sin cancelar.

### R2-05 · "Tu conductor canceló el viaje" aunque no lo canceló el conductor

- **Ronda 2, 2026-11-17.** `apps/client/src/hooks/rideStatusEffects.ts`, al cancelarse un viaje sin que lo pida el pasajero.
- **Qué pasa:** el aviso en pantalla distingue bien tres casos (viaje interrumpido, cancelado sin chofer, cancelado por el chofer), pero después la línea 187 manda siempre la misma notificación al teléfono: "Tu conductor canceló el viaje". Si soporte cancela un viaje que nunca tuvo chofer, el aviso dice lo correcto y la notificación culpa a un conductor que no existió. Además `ride.driver_canceled_title` y `ride.driver_canceled_msg` no están en los JSON de idiomas.
- **Esperado:** la notificación con el mismo texto que el aviso de cada caso.
- **Volver a probar:** pedir un viaje sin choferes conectados, cancelarlo desde el panel (`admin_cancel_ride`) y mirar la notificación del emulador (`adb shell dumpsys notification --noredact | grep -A3 tricigo`).
- **Arreglo (#1219):** la notificación del teléfono usa el mismo título y texto que el aviso de cada caso, y las claves están en los tres idiomas. Lo cubre `rideStatusEffects.test.ts`. No se probó en el emulador: hace falta que un admin cancele un viaje sin chofer.
- **Verificado (ronda 3, 2026-11-20):** se cancelaron desde el panel viajes de María sin chofer. Con la app abierta sale el aviso "Viaje cancelado · Tu viaje fue cancelado. Puedes pedir otro cuando quieras.". Con la app en segundo plano llega el push del servidor "Viaje cancelado · Tu viaje fue cancelado", y al volver a la app salen el aviso y la notificación del teléfono con el texto de arriba. Para leer la notificación hay que dar el permiso de notificaciones al dev client y mandar la app a segundo plano antes de cancelar: con la app al frente, la notificación se borra en menos de un segundo (R3-06). En la primera prueba el aviso salió tres veces para una sola cancelación; en tres intentos más salió una vez.

### R2-06 · "Viaje compartido · Dejar de compartir" sin haber compartido

- **Ronda 2, 2026-11-17.** Pantalla del viaje con chofer asignado (`apps/client/src/components/RideActiveView.tsx:1438`).
- **Qué pasa:** el servidor crea el enlace de seguimiento en todo viaje aceptado (para los SMS a contactos de confianza), y la app muestra "Viaje compartido · Dejar de compartir" siempre que existe ese enlace. María no tiene contactos de confianza y no compartió nada (`share_access_log` vacío para ese enlace), y la app le dice que el viaje está compartido.
- **Esperado:** el indicador solo cuando la persona compartió el viaje o tiene contactos de confianza que reciben el enlace.
- **Volver a probar:** con un viaje aceptado de María, deslizar hasta "Compartir viaje" y ver si aparece "Viaje compartido".
- **Sigue pasando (ronda 3, 2026-11-20):** viaje aceptado de QA Auto, "Viaje compartido · Dejar de compartir".
- **Arreglado en #1257:** el indicador sale solo si la persona compartió el enlace de ese viaje o tiene contactos de confianza con envío automático (`isTripShared`). La marca se guarda por viaje (`useRideSharedMark`), y todo botón que manda el enlace la pone: "Compartir viaje", el enlace con código de un envío, el panel de seguridad, Perfil → Seguridad y el detalle del viaje (`shareRideLink`). En Android, abrir el menú de compartir y cancelarlo también cuenta, porque React Native no avisa la cancelación. Queda un caso aparte: volver a compartir desde el panel de seguridad después de "Dejar de compartir" no muestra el indicador (reserva de la revisión, se arregla en #1261).
- **Verificado (ronda 7, emulador con master `48d487f9`):** viaje `dce7f65d` de María (sin contactos de confianza) aceptado por QA Moto, con el enlace ya creado por el servidor (`share_token` no nulo): solo se ve "Compartir viaje". Después de tocarlo y cerrar el selector de Android con Atrás, aparece "Viaje compartido · Dejar de compartir", como quedó decidido en #1257 (en Android, abrir el selector cuenta como compartir).

### R2-07 · En Android, el teclado tapa el chat

- **Ronda 2, 2026-11-17.** Chat del viaje, app del pasajero (`apps/client/app/chat/[rideId].tsx:239`). La del conductor tiene el mismo código (`apps/driver/app/chat/[rideId].tsx:243`).
- **Qué pasa:** al tocar "Escribe un mensaje…", el teclado tapa todo menos la cabecera: no se ven los mensajes, ni lo que se escribe, ni el botón Enviar. Tocando donde estaba Enviar se toca la tecla Intro del teclado y se agregan saltos de línea. Con el teclado cerrado, el mensaje sí se envía.
- **Causa probable:** el chat usa `behavior={Platform.OS === 'ios' ? 'padding' : undefined}` en `KeyboardAvoidingView`. Las otras pantallas con teclado (login, verificar teléfono, completar perfil, ticket de soporte) usan `'height'` en Android. Con edge-to-edge (Expo 55), Android ya no achica la ventana solo.
- **Esperado:** el campo y el botón Enviar arriba del teclado, como en las demás pantallas.
- **Volver a probar:** con un viaje aceptado, tocar "Mensaje", tocar el campo de texto y sacar una captura. Se tienen que ver el campo y el botón Enviar arriba del teclado.
- **Arreglo (#1219):** `'height'` no alcanzaba. En el emulador el teclado medía 275 dp (screenY 501), pero `KeyboardAvoidingView` tomaba como alto inicial 800 (antes de los márgenes seguros; el real es 712) y comparaba una posición relativa con una absoluta. Los dos chats usan `KeyboardAwareView`: en Android baja el contenido con un relleno igual al alto del teclado que informa el sistema. Probado en el emulador: mensajes, respuestas rápidas, campo y Enviar quedan arriba del teclado, Enviar funciona con el teclado abierto y todo vuelve a su lugar al cerrarlo. Las demás pantallas con `KeyboardAvoidingView` (login, verificar teléfono, ticket de soporte) no se revisaron.
- **Verificado (ronda 3, 2026-11-20):** con el teclado abierto se ven el mensaje del chofer, las respuestas rápidas, el campo y Enviar. Enviar mandó el mensaje con el teclado abierto.

### R2-08 · Con Wi-Fi pero sin internet, ningún aviso

- **Ronda 2, 2026-11-17.** Viaje en curso. Se cortó el HTTPS del emulador 60 s (`iptables -I OUTPUT -p tcp --dport 443 -j REJECT`) con la red Wi-Fi arriba.
- **Qué pasa:** la pantalla siguió en "En viaje, 0 %, 4.7 km restantes" sin ningún aviso, mientras el chofer ya había llegado al destino. Al volver internet, en menos de 15 s pasó a "Llegaste a tu destino" (eso funciona bien).
- **Causa:** `OfflineBanner` usa `useConnectivity`, que solo mira `NetInfo.isConnected` (si hay red), no si hay internet. En Cuba lo común es justamente tener red sin internet.
- **Esperado:** un aviso cuando las llamadas al servidor fallan aunque haya red (por ejemplo, con `isInternetReachable` o contando pedidos fallidos).
- **Volver a probar:** con un viaje en curso, cortar el HTTPS como arriba, esperar 30 s y sacar una captura. Después borrar la regla (`-D` en lugar de `-I`).
- **Arreglado en #1257:** NetInfo prueba nuestro servidor (`GET /auth/v1/health` con la clave pública; HEAD da 405) en vez de Google, y el estado en línea usa `isInternetReachable` (`isOnlineFromNetInfo`).
- **Verificado (ronda 7, emulador con master `48d487f9`):** viaje `dce7f65d` en curso, HTTPS cortado con `iptables` y `ip6tables` y la red Wi-Fi arriba. La franja amarilla "Sin conexión" ya estaba en la primera captura, a más tardar 75 s después del corte, y siguió en la de los 90 s. Sin internet, QA Moto llegó al destino y pidió terminar el viaje: al devolver internet, la franja se fue en menos de 15 s y la pantalla mostró al chofer en el destino y la tarjeta "¿Llegaste a tu destino?". NetInfo vuelve a mirar el servidor cada 60 s mientras hay conexión (`reachabilityLongTimeout`), así que el aviso puede tardar hasta un minuto y pico.

### R2-09 · Dos valores en dólares para el mismo saldo

- **Ronda 2, 2026-11-17.** María, 55.972 TC.
- **Qué pasa:** el inicio muestra "↗ $60.18 USD" y la billetera "≈ $60.51". El inicio divide el saldo por la tasa del día (930); la billetera muestra el ancla en dólares (`anchor_usd_cents` = 6051). Las dos coinciden recién cuando la revaluación diaria ajusta el saldo a la tasa nueva.
- **Esperado:** el mismo número en las dos pantallas.
- **Volver a probar:** el día que cambie la tasa (`exchange_rates`), comparar el inicio con la pestaña TriciCoin antes de la revaluación diaria.
- **Arreglado en #1257:** el inicio usa el ancla en dólares cuando la billetera la tiene, como la pantalla de la billetera (`balanceUsdValue`).
- **Verificado (ronda 7, emulador con master `48d487f9`):** la tasa pasó a 965 durante la ronda. María tenía 39,759 TC y un ancla de 4,143.43 centavos: dividiendo por la tasa daría $41.20, y el inicio ("↗ $41.43 USD") y la billetera ("≈ $41.43") muestran lo mismo. Antes, con la tasa en 960 y el saldo ya revaluado, las dos decían $45.02.

### R2-10 · Recargar: "20" en el monto, pero el botón deshabilitado

- **Ronda 2, 2026-11-17.** TriciCoin → Recargar.
- **Qué pasa:** el campo de monto muestra "20" y "Pagar con tarjeta" está deshabilitado. El 20 es solo un texto de ejemplo; el botón se habilita recién al tocar "$20". Parece que hay un monto y el botón no responde.
- **Esperado:** un monto elegido de entrada (y el chip marcado), o el campo vacío.
- **Volver a probar:** abrir Recargar y leer con `dump` si el botón está `disabled`. No pagar.
- **Arreglo (#1219):** la hoja abre con $20 elegido (el menor monto que permite el mínimo), la vista previa del cobro visible y "Pagar con tarjeta" habilitado; el campo dice "Otro monto" cuando está vacío. Probado en el emulador sin pagar.
- **Verificado (ronda 3, 2026-11-20):** con los pasos de la ficha.

### R2-11 · El método de pago predeterminado no se usa

- **Ronda 2, 2026-11-17.** Ajustes dice "Método de pago predeterminado: TriciCoin", y los dos viajes de hoy salieron en efectivo ("Pagado en efectivo").
- **Causa:** `customer_profiles.default_payment_method` solo lo usa `apps/client/app/profile/settings.tsx`; el viaje arranca siempre con `paymentMethod: 'cash'` (`apps/client/src/stores/ride.store.ts:115`) y nada lo cambia con la preferencia.
- **Esperado:** el viaje arranca con el método elegido en Ajustes.
- **Volver a probar:** con TriciCoin como predeterminado, pedir un viaje y mirar `rides.payment_method` (y en la pantalla final, cómo se pagó).
- **Arreglo (#1219):** al elegir el servicio, el viaje toma `default_payment_method` del perfil; lo que la persona elija en ese viaje vale solo para ese viaje, y el siguiente vuelve al de Ajustes. El "último método usado" que había nunca se aplicaba y se quitó. Probado en el emulador: los precios salieron en TRC y el viaje quedó con `payment_method = tricicoin` (los dos anteriores, en efectivo).
- **Verificado (ronda 3, 2026-11-20):** con TriciCoin como método predeterminado, el viaje se creó con `payment_method = tricicoin`.

### R2-12 · Con la app en inglés, el inicio sigue en español

- **Ronda 2, 2026-11-17.** Inicio con la app en English (Ajustes → Idioma preferido).
- **Qué pasa:** siguen en español "29 grados, La Habana", "Cambiar tema", "SALDO DISPONIBLE", "¿A dónde vamos hoy?", "Buscar dirección o lugar…", "RECIENTES", "Hace un rato", "TU ÚLTIMO VIAJE" y "¿Volver a …?". Solo "Where to?", "Notifications" y las pestañas salen en inglés. Es un caso aparte de R1-03, que es del Perfil.
- **Esperado:** el inicio entero en el idioma elegido (también en portugués).
- **Volver a probar:** poner la app en English, abrir Inicio y hacer `dump`.
- **Arreglo (#1219):** se agregaron las 22 claves del inicio que no estaban en ningún idioma, y el clima se lee traducido ("23 degrees, La Habana"). Una prueba revisa que toda clave del inicio exista en es, en y pt. Probado en el emulador en inglés.
- **Verificado (ronda 3, 2026-11-20):** con la app en inglés, el inicio sale en inglés. El selector de servicio todavía no (R3-02).

### R2-13 · "Idioma preferido" cambia el idioma con un toque

- **Ronda 2, 2026-11-17.** Ajustes.
- **Qué pasa:** cada toque en "Idioma preferido" pasa al idioma siguiente (Español → English → Português → Español) sin mostrar la lista. Quien toca para ver las opciones queda con la app en otro idioma.
- **Esperado:** una lista para elegir el idioma.
- **Volver a probar:** tocar "Idioma preferido" una vez y ver si aparece una lista.
- **Arreglo (#1219):** "Idioma preferido" abre una lista con cada idioma en su propio nombre y el actual marcado. Probado en el emulador: el toque no cambia el idioma; elegir English lo cambia. Ojo: elegir un idioma también escribe `preferred_language` en la cuenta (ver R1-03).
- **Verificado (ronda 3, 2026-11-20):** con los pasos de la ficha.

### R2-14 · Lector de pantalla: estrellas sin número y remitente genérico en el chat

- **Ronda 2, 2026-11-17.**
- **Qué pasa:** en "Viaje completado", cada estrella de la calificación se anuncia solo como "★", sin decir cuántas. En el chat, los mensajes del chofer se anuncian como "Chat con conductor dijo: …", no con su nombre.
- **Esperado:** "1 estrella" … "5 estrellas", y el nombre del chofer.
- **Volver a probar:** `dump` en la pantalla final del viaje y en el chat, y leer los `desc=`.
- **Arreglo (#1219):** cada estrella se lee "1 estrella" … "5 estrellas" y queda marcada al elegirla; los mensajes del chat nombran al chofer por su primer nombre. Probado en el emulador ("QA dijo: Estoy llegando"; QA Moto se llama "QA Moto").
- **Verificado (ronda 3, 2026-11-20):** en "Viaje completado" las estrellas se leen "1 estrella" … "5 estrellas" y la elegida queda marcada. En el chat, "QA dijo: Estoy llegando, voy en un Lada blanco".

### R3-01 · "Volver a [destino]" termina en "Ubicación inválida"

- **Ronda 3, 2026-11-20.** Inicio de la app del pasajero, tarjeta "TU ÚLTIMO VIAJE" (`apps/client/app/(tabs)/index.tsx:2578`).
- **Qué pasa:** al tocar "¿Volver a Hotel Nacional de Cuba…?" se abre la pantalla de elegir servicio sin precios ni trayecto, el botón queda en "Selecciona recogida y destino" deshabilitado y sale el aviso "Ubicación inválida · Selecciona la recogida y destino de nuevo". Desde "RECIENTES", el mismo destino funciona.
- **Causa:** `rideService.getRideHistoryFiltered` (`packages/api/src/services/ride.service.ts:1474`) devuelve las filas de `rides` tal cual, y `pickup_location`/`dropoff_location` llegan como texto WKB, no como `{ latitude, longitude }`. La tarjeta guarda ese texto y lo pasa a `setDropoff`, y la validación de `requestEstimate` (`apps/client/src/hooks/useRide.ts:91`) ve `NaN`. Los demás servicios pasan las filas por `transformRideCoordinates` (`_ride-coordinates.ts`), que usa las columnas `dropoff_lat`/`dropoff_lng`. El respaldo de `useDestinationPredictions.ts:72` lee las mismas filas, aunque solo corre cuando falla la función del servidor.
- **Esperado:** el destino del último viaje con sus coordenadas, y los precios en pantalla.
- **Volver a probar:** con un viaje completado, abrir el inicio, tocar la tarjeta "TU ÚLTIMO VIAJE" y hacer `dump`: tienen que aparecer los precios y "Solicitar viaje …".
- **Arreglo (#1224):** `getRideHistoryFiltered` y `getRideHistory` pasan cada fila por `transformRideCoordinates`, así que el historial devuelve `{ latitude, longitude }`. Arregla también el respaldo de `useDestinationPredictions`. El aviso "Ubicación inválida" de `useRide` ahora está traducido.
- **Verificado (ronda 4, 2026-11-20):** "¿Volver a Hotel Nacional de Cuba…?" abre el trayecto con los precios y "Solicitar viaje Triciclo · 2,153 TRC".

### R3-02 · Con la app en inglés, el selector de servicio sigue en español

- **Ronda 3, 2026-11-20.** Pantalla de elegir servicio con la app en English.
- **Qué pasa:** siguen en español los subtítulos de cada servicio ("Económico", "Rápido", "Cómodo", "Exclusiva"), "~N min de viaje" (`index.tsx:4141`), "Envío", "Pasajeros", "AGREGAR PARADA · 0/3" (`index.tsx:4331`, escrito sin `t()`) y "CUP por km" (`index.tsx:4358`). La tarjeta dice "Triciclo" y el botón "Tricycle".
- **Esperado:** la pantalla entera en el idioma elegido, también en portugués.
- **Volver a probar:** poner la app en English (con la app cerrada, `sqlite3 /data/data/app.tricigo.client/databases/RKStorage "UPDATE catalystLocalStorage SET value='en' WHERE key='tricigo_language';"`), elegir un destino y hacer `dump`. Después volver a `es`.
- **Arreglo (#1224):** la tarjeta usa `service_type.*` (el mismo nombre que el botón; en español, "Envío" pasa a "Mensajería"), y el subtítulo `service_desc.*`. Se agregaron `ride.trip_minutes`, `ride.add_stop_counter` y `ride.cup_per_km`, y 15 claves del selector que solo tenían `defaultValue` en español (compartir viaje, código promocional, pasajeros, "Selecciona recogida y destino", mal tiempo…), en es, en y pt. Los métodos de pago usan `payment.*` ("Cash", "Mixed"). "N asientos libres" ahora tiene singular.
- **Verificado (ronda 4, 2026-11-20):** con la app en English, "Tricycle · Budget", "Motorcycle · Fast", "Passengers", "ADD STOP · 0/3", "Estimated fare", "593 CUP per km", "Bad weather ×1.3", "Cash" y "Mixed", "Promo code" y "Share ride". Queda el subtítulo de Mensajería (R4-07).

### R3-03 · El buscador no toma el foco al abrirse

- **Ronda 3, 2026-11-20.** "¿A dónde vas?" en el inicio y "AGREGAR PARADA" en elegir servicio.
- **Qué pasa:** se abre el buscador, pero el teclado no sale y el campo no tiene el foco (`dumpsys input_method` da `mInputShown=false`). Hay que tocar el campo para escribir. En la web, el campo de origen tiene `autoFocus`.
- **Esperado:** el teclado abierto en el campo de búsqueda.
- **A confirmar:** en un teléfono real, por si en el emulador es un tema de tiempos.
- **Volver a probar:** abrir cada buscador y mirar `adb shell dumpsys input_method | grep mInputShown` sin tocar nada.
- **Arreglo (#1224):** `AddressSearchInput` tiene `autoFocus`, que llama a `focus()` 150 ms después de montarse (con el `autoFocus` de `TextInput`, Android a veces no abre el teclado). Lo usan el buscador del inicio (destino, recogida y parada) y el de agregar parada durante el viaje. La etiqueta del campo para el lector de pantalla ya no está fija en "Buscar dirección": es el texto del campo.
- **Vuelve a pasar (ronda 4, 2026-11-20), solo en el buscador de parada.** El de destino abre el teclado unos 4 s después (el emulador estaba cargado). El de "AGREGAR PARADA", en elegir servicio, queda con el foco pero sin teclado: `mInputShown=false` 30 s después, en dos intentos. logcat muestra `ImeTracker … onRequestShow at ORIGIN_CLIENT_SHOW_SOFT_INPUT` y enseguida `onFailed at PHASE_CLIENT_VIEW_SERVED`: el `focus()` de los 150 ms llega antes de que Android conecte el campo con el teclado. En el de destino, y en "Agregar parada" durante un viaje en curso, el mismo pedido termina en `onShown`. Para verlo: `adb logcat -d | grep ImeTracker` después de abrir cada buscador.
- **Arreglo (#1234):** `scheduleAutoFocus` (`apps/client/src/lib/autoFocusInput.ts`) vuelve a intentar a los 600 ms y a los 1,4 s, con `blur()` y `focus()`, mientras el campo tenga el foco y el teclado no haya abierto. Un segundo `focus()` solo no sirve: React Native no enfoca de nuevo el campo que cree enfocado. Si la persona tocó otra cosa, no le saca el foco.
- **Verificado (ronda 5, 2026-11-21):** en el teléfono, "AGREGAR PARADA · 0/3" abre "Buscar parada intermedia" con el teclado abierto sin tocar el campo (`mInputShown=true` al segundo intento de leerlo).
- **Ronda 7:** en el emulador, los reintentos de este arreglo a veces cierran el teclado que estaba por abrirse. Es R7-01.

### R3-04 · Las direcciones de Google llegan en inglés

- **Ronda 3, 2026-11-20.** Buscar destino: "Vedado" da "Vedado, Havana, Cuba", y "capitolo" da "National Capitol of Cuba" primero.
- **Causa:** la búsqueda de Google pide `languageCode: 'es'` (`supabase/functions/search-places-google/_shared/google.ts:73`), pero la segunda llamada, la de los detalles del lugar (`google.ts:186`), no lo pide, y la dirección (`formattedAddress`) sale de esa. El nombre "National Capitol of Cuba" viene de la búsqueda: falta ver si Google lo da así también en español.
- **Esperado:** direcciones y nombres en español.
- **Ojo:** `google_places_cache` guarda cada respuesta 30 días por consulta y zona. Después del arreglo, las consultas ya guardadas siguen en inglés hasta que venzan o se borren.
- **Volver a probar:** buscar un barrio con una consulta que no esté en `google_places_cache` y leer la dirección.
- **Arreglo (#1224):** la llamada de detalles del lugar pide `languageCode=es` y `regionCode=CU`. La clave del caché pasó a `v2`, así que las respuestas guardadas en inglés dejan de usarse sin borrar nada. **Desplegado el 2026-11-20 (versión 21).** En el caché de los 30 días anteriores, el 19 % de las direcciones decía "Havana" sin "La Habana", casi todas de lugares sin calle ("4JVC+8MH, Havana, Cuba"). Después del despliegue, esos lugares llegan con "La Habana", y "Cayo Hueso" también. **Queda:** el barrio Vedado sigue llegando como "Vedado, Havana", aun pidiendo español: es el dato de Google. Para cambiarlo haría falta reescribir "Havana" en las direcciones, y eso queda para decidir.
- **Verificado (ronda 4, 2026-11-20):** "reparto kohly", una consulta que no estaba en el caché, devolvió "2809 La Av. 41, La Habana" y "4H5R+V62, La Habana". El "Havana" de filas como "Reparto Bahia · Havana, La Habana" o "Cayo Cruz · Havana, La Habana" no viene de Google sino de `cuba_pois`: es R4-01.

### R3-05 · Elegir "Vedado" ya no pide confirmar el punto

- **Ronda 3, 2026-11-20.** Buscar destino → "Vedado, Vedado, Havana, Cuba".
- **Qué pasa:** el destino queda en "Vedado, Havana, Cuba", el centro del barrio, sin pasar por el mapa con "Es una zona amplia" (#989).
- **Causa:** la función guarda solo el primer tipo que da Google (`matchedCategory: d.types[0]`, `google.ts:268`). Para Vedado, Google daba `political` el 2026-11-09 a las 00:24 y da `geocode` desde las 00:43 (`google_places_cache`). `isZoneLevelResult` (`packages/utils/src/addressSearch.ts:265`) dice que no es zona cuando la categoría no está en `ZONE_LEVEL_CATEGORIES`, y no prueba el nombre del barrio.
- **Esperado:** cualquier barrio, municipio o ciudad pide confirmar el punto.
- **Volver a probar:** buscar "Vedado" y elegir el resultado de Google: tiene que abrir el mapa para confirmar el punto.
- **Arreglo (#1224):** la función guarda el tipo de zona más específico de todos los que da Google (`pickMatchedCategory`), no solo el primero. Para Vedado queda `sublocality` aunque Google ponga `geocode` primero. Mismo despliegue que R3-04. **Desplegado el 2026-11-20 (versión 21):** buscando "cayo hueso", Google devolvió el barrio como `neighborhood`, y al elegirlo la app pidió "Es una zona amplia — ajusta el pin al lugar exacto". Una zona se ordena debajo de los lugares concretos (#989), así que con "vedado" no entra entre los 6 primeros.
- **Verificado (ronda 4, 2026-11-20):** "cayo hueso" muestra el barrio con "Zona amplia — te pediremos ajustar el pin", y al elegirlo aparece "Es una zona amplia — ajusta el pin al lugar exacto". Lo que pasa al confirmar sin mover el pin es R4-02.

### R3-06 · Abrir la app o volver al inicio borra todas sus notificaciones

- **Ronda 3, 2026-11-20.** Las dos apps.
- **Qué pasa:** cada vez que la app vuelve al frente, desaparecen del teléfono todas sus notificaciones (chat, "tu conductor llegó", ofertas en la del conductor). Con la app abierta pasa también al volver al inicio: al cancelarse el viaje, la notificación "Viaje cancelado" se borró en menos de un segundo (`dumpsys notification`: 4 publicadas y 4 borradas por la misma app).
- **Causa:** las dos apps llaman a `Notifications.setBadgeCountAsync(0)` al volver al frente (`apps/client/src/hooks/useNotifications.ts:475` y `:485`, `apps/driver/src/hooks/useNotifications.ts:433` y `:443`). En Android, expo-notifications 55.0.18 hace `NotificationManager.cancelAll()` cuando el número es 0 (`BadgeHelper.kt`). Además, el inicio del pasajero pide el permiso de ubicación cada vez que se monta (`index.tsx:2104`), aunque ya esté dado. Android abre y cierra su pantalla de permisos en medio segundo, y la app lo cuenta como salir y volver.
- **Esperado:** a decidir. Limpiar el número del ícono no debería borrar notificaciones que la persona no vio. El inicio podría mirar el permiso con `getForegroundPermissionsAsync` antes de pedirlo.
- **Volver a probar:** con el permiso de notificaciones dado, mandar la app a segundo plano, recibir una notificación, abrir la app y mirar `numRemovedByApp` en `adb shell dumpsys notification --noredact | grep -A12 "key='app.tricigo.client'"`.
- **Arreglo (#1224):** en Android ya no se llama a `setBadgeCountAsync(0)` (`clearAppBadge`, en las dos apps): ahí el número del ícono sale de las notificaciones mismas. En iOS 16+ se sigue limpiando, porque allá solo borra el número. El inicio mira el permiso de ubicación antes de pedirlo (`ensureForegroundLocationPermission`). Cuándo borrar una oferta vieja del conductor queda para otra decisión.
- **Verificado (ronda 4, 2026-11-20):** push de prueba solo al token del emulador (API de Expo, canal `rides`) con la app en segundo plano. Después de traerla al frente dos veces, la notificación seguía (`numRemovedByApp=0`) y no apareció la pantalla de permisos.

### R3-07 · Las notificaciones del viaje caen en "Miscellaneous"

- **Ronda 3, 2026-11-20.** App del pasajero, permiso de notificaciones dado con la app abierta.
- **Qué pasa:** logcat dice `Channel 'rides' doesn't exists. Fallback to 'expo_notifications_fallback_notification_channel'`. Las notificaciones locales del viaje salen en el canal genérico "Miscellaneous", sin la vibración del canal "rides".
- **Causa:** el canal `rides` se crea solo en `registerForPushNotifications` (`apps/client/src/services/push.service.ts:60`), que `_layout.tsx:147` llama al arrancar y que corta antes si todavía no hay permiso. `registerPushTokenForUser`, que es lo que pide el permiso desde 2026-09-10, no crea el canal. Se crea recién en el próximo arranque en frío.
- **Esperado:** el canal creado apenas hay permiso, o siempre al arrancar (crear un canal no necesita permiso).
- **Volver a probar:** con una instalación nueva, dar el permiso desde la app, provocar una notificación del viaje y buscar `Channel 'rides'` en logcat.
- **Arreglo (#1224):** el canal `rides` se crea en cada arranque, antes del chequeo de permiso y de `Device.isDevice`, y también al registrar el token después de dar el permiso. El nombre que muestra Android en Ajustes pasó de "Ride updates" a "Viajes".
- **Verificado en parte (ronda 4, 2026-11-20):** el canal `rides` existe ("Viajes", importancia 4, con vibración) y la notificación de prueba cayó en él. No se probó en una instalación nueva: borrar los datos de la app cierra la sesión de María, y solo Eduardo puede volver a entrar con ella.
- **Verificado (ronda 7, emulador con master `48d487f9`):** instalación nueva sin tocar la sesión de María, en un segundo usuario de Android. Antes de abrir la app, ese usuario no tenía ningún canal; al primer arranque, sin sesión y sin permiso de notificaciones, ya tenía `rides` ("Viajes", importancia 4). Como el canal existe desde el primer arranque, una notificación local no puede caer en el genérico aunque el permiso se dé durante la sesión. Cómo se armó:
  ```
  adb shell pm create-user qa-r7                 # da el id, por ejemplo 10
  adb shell am start-user 10
  adb shell pm install-existing --user 10 app.tricigo.client
  adb shell am switch-user 10                    # sin esto, el JS no carga
  adb shell am start --user 10 -a android.intent.action.VIEW -d "exp+tricigo-client://expo-development-client/?url=http%3A%2F%2Flocalhost%3A8081" app.tricigo.client
  adb shell dumpsys notification | grep -A3 "AppSettings: app.tricigo.client (1010192)"
  adb shell am switch-user 0
  adb shell pm remove-user 10
  ```

### R3-08 · "Back" en inglés y "Copiado" antes de copiar

- **Ronda 3, 2026-11-20.** Lector de pantalla.
- **Qué pasa:** el botón de volver se lee "Back" en el chat y en el detalle del viaje (`packages/ui/src/ScreenHeader.tsx:32` lo tiene fijo, y `ProfileScreenHeader.tsx:57` lo usa por defecto). En el detalle del viaje, el botón de copiar el ID se lee "Copiado" antes de tocarlo (`apps/client/app/ride/[id].tsx:221` usa `common:copied` como etiqueta).
- **Esperado:** "Volver" traducido, y "Copiar ID del viaje" en el botón.
- **Volver a probar:** `dump` en el chat y en el detalle de un viaje.
- **Arreglo (#1224):** `ScreenHeader` y `ProfileScreenHeader` leen `common:back` ("Volver"). El botón de copiar dice "Copiar ID del viaje" (`common:copy_ride_id`).
- **Verificado (ronda 4, 2026-11-20):** en el detalle del viaje, "Volver" y "Copiar ID del viaje"; la etiqueta no cambia al tocarlo.

### R3-09 · "23 y 12" sugiere "12 e/ Calle 12"

- **Ronda 3, 2026-11-20.** Buscar "23 y 12".
- **Qué pasa:** el primer resultado es la esquina correcta ("Calle 23 y Calle 12, Plaza de la Revolución"). El cuarto es "12 · 12 e/ Calle 12": una calle "entre" ella misma. El primero, además, se lee dos veces con el lector de pantalla, porque el nombre y la dirección son iguales.
- **Esperado:** sin el resultado que se nombra a sí mismo.
- **Volver a probar:** buscar "23 y 12" y hacer `dump`.
- **Arreglo (#1224):** `searchStreetsSupabase` descarta las filas en que una calle se cruza consigo misma (`isSelfIntersectionLabel`: compara los nombres sin "Calle", "Avenida" y otros prefijos, y con el alias entre paréntesis). Los datos de `street_intersections` no se tocaron. El lector de pantalla lee una sola vez un resultado cuyo nombre y dirección son iguales (`searchResultA11yLabel`).
- **Verificado (ronda 4, 2026-11-20):** "23 y 12" ya no trae "12 e/ Calle 12", y la esquina se lee una sola vez.

### R4-01 · Lugares con "Havana" como municipio

- **Ronda 4, 2026-11-20.** Buscar "reparto kohly" o "cayo hueso": "Reparto Bahia · Havana, La Habana" y "Cayo Cruz · Havana, La Habana".
- **Qué pasa:** el municipio de esas filas es "Havana", que no es un municipio. Medido en prod: 792 lugares activos tienen "Havana" o una variante ("Havana, Cuba", "Old Havana", "Centro Havana"…) y 7.106 de 19.702 tienen un municipio distinto del de su polígono (`_poi_admin_area`). Hay 637 municipios distintos; 00580 los había dejado en 212.
- **Causa:** el sync semanal (`bulk_upsert_pois`) hace `municipality = COALESCE(s.municipality, p.municipality)` con el municipio que trae la fuente (Overture dice "Havana"), y reescribe `location` con el mismo punto. El trigger de 00580 (`tg_cuba_pois_admin_area`) sale enseguida si la ubicación no cambió (`IF TG_OP = 'UPDATE' AND NEW.location::text = OLD.location::text THEN RETURN NEW`), así que el municipio de la fuente queda. Las filas afectadas se actualizaron entre el 2026-09-14 y el 2026-11-16, después de 00580.
- **Esperado:** el municipio y la provincia salen siempre del polígono cuando el punto cae en uno, también después del sync.
- **Volver a probar:**
  ```sql
  WITH a AS (SELECT p.municipality, (public._poi_admin_area(p.location)).municipality AS m6
             FROM cuba_pois p WHERE p.is_active AND p.merged_into IS NULL)
  SELECT count(*) FILTER (WHERE m6 IS NOT NULL AND municipality IS DISTINCT FROM m6) AS drift FROM a;
  ```
  Tiene que dar 0 después del arreglo y seguir en 0 después del sync semanal siguiente. En la app, buscar "cayo hueso" y mirar la fila de "Cayo Cruz".
- **Arreglo (#1234):** migración `00693`. El trigger solo sale temprano si no cambió ninguno de los tres campos (ubicación, municipio y provincia), así que una escritura del sync vuelve a tomar los valores del polígono. Cambia solo el cuerpo de la función, sin lock sobre `cuba_pois`. Además corrige las 13.530 filas. Ensayo (`supabase/tests/00693`): sin la migración fallan 4 chequeos y con ella aplicada dos veces da PASS. **No está aplicada en prod.**
- **Aplicada en prod (2026-11-21):** la función por MCP (`00693_poi_admin_area_survives_sync_part1_function`, md5 `5000135d…`, sin retornos de carro) y el backfill en 8 tandas por rango de id: 14.071 filas, de 0,1 a 12,6 s cada una. Después: 0 filas con un municipio o una provincia distintos de su polígono, 5 lugares activos con "Havana" (caen fuera de todo polígono) y 210 municipios distintos entre los activos. Una escritura como la del sync sobre "Reparto Bahia", en un bloque que se deshizo, dejó "Habana del Este · La Habana". **Falta:** volver a correr la consulta de la ficha después del próximo sync semanal.
- **Verificado en la base (ronda 6):** `cuba_pois` 214002, "Reparto Bahia", está en Habana del Este, La Habana. En la app no se ve, por R6-01.

### R4-02 · Confirmar el pin de una zona deja el barrio como dirección

- **Ronda 4, 2026-11-20.** Buscar "cayo hueso" → elegir el barrio → "Confirmar ubicación" sin mover el pin.
- **Qué pasa:** la pantalla del mapa muestra la dirección exacta del pin ("Casa Rooms Victoria · Zanja e/ Soledad y Castillejo, Centro Habana", con "Dirección exacta"), pero el destino queda como "Cayo Hueso, La Habana". Al conductor le llega el nombre del barrio, que es lo que la confirmación quería evitar (#989).
- **Causa:** `index.tsx:4048` abre el mapa con `keepAddress: true` también para las zonas, y `ConfirmLocationScreen.tsx:295` conserva el texto elegido si el pin se movió menos de 20 m. Para una calle eso está bien (el texto elegido es más rico que la geocodificación inversa); para una zona es al revés.
- **Esperado:** con una zona, al confirmar se usa la dirección exacta del pin.
- **Volver a probar:** los pasos de arriba y leer el destino con `dump` en elegir servicio.
- **Arreglo (#1234):** con una zona, el mapa no recibe el texto elegido (`pickerInitialAddress`), así que "Confirmar" usa la dirección exacta del pin. Verificado en el emulador: el destino quedó "Casa Rooms Victoria, Zanja e/ Soledad y Castillejo, Centro Habana, La Habana".

### R4-03 · La barra de estado sale en blanco sobre fondo claro

- **Ronda 4, 2026-11-20.** Inicio, buscadores y "Agregar parada" recién abierta la app, en tema claro.
- **Qué pasa:** la hora, el Wi-Fi y la batería salen en blanco sobre el crema `#FFFBF5` y casi no se ven. `adb shell dumpsys window | grep mLastAppearance` da `LIGHT_NAVIGATION_BARS`, sin `LIGHT_STATUS_BARS`. Después de pasar por la pantalla del viaje, que usa `Screen`, el inicio queda bien (`LIGHT_STATUS_BARS LIGHT_NAVIGATION_BARS`, íconos oscuros).
- **Causa probable:** el inicio no usa `Screen` (que pone `dark-content` en tema claro) ni monta otro `StatusBar`, así que hereda lo que haya antes: la pantalla de arranque oscura (`#0F0F23`) o el lanzador del dev client.
- **A confirmar:** en un teléfono con la app de la tienda, recién abierta. Si allí se ve bien, es del montaje y se descarta.
- **Volver a probar:** abrir la app en frío en tema claro, `dumpsys window | grep mLastAppearance`, y una captura de la parte de arriba del inicio.
- **Arreglo (#1234):** el inicio y la selección de servicio montan un `StatusBar` según el tema. Verificado en el emulador: al abrir la app en frío, `LIGHT_STATUS_BARS LIGHT_NAVIGATION_BARS` y la hora se ve.

### R4-04 · "BUSCAR CERCA" en filas de 6 y 2, con las etiquetas pegadas

- **Ronda 4, 2026-11-20.** Buscador de destino y de parada, pantalla de 360 dp.
- **Qué pasa:** las 8 categorías salen 6 en la primera fila y 2 en la segunda, y las etiquetas se tocan: "HospitalesFarmaciasRestaurantesHoteles". Los centros quedan en x = 84, 188, 305, 418, 514 y 617 px: cada botón ocupa solo lo que mide su texto.
- **Causa probable:** el `width: '25%'` está dentro de una función-estilo de `Pressable` (`apps/client/src/components/AddressSearchInput.tsx:1359`), el caso de CLAUDE.md § "Una función-estilo de `Pressable` PUEDE descartar su bloque de layout". Confirmarlo con el A/B de esa sección antes de cambiarlo.
- **Esperado:** dos filas de 4, con aire entre etiquetas.
- **Volver a probar:** abrir "¿A dónde vas?" y `dump`: los centros de la primera fila tienen que quedar en 4 columnas iguales.
- **Arreglo (#1234):** el ancho pasó a un estilo plano, y la opacidad al tocar va en un hijo. Verificado en el emulador: 4 + 4, con los centros en x = 114, 278, 442 y 606. Antes, en el mismo emulador, salían 6 + 2.

### R4-05 · La fila de "Recientes" del inicio sale apilada

- **Ronda 4, 2026-11-20.** Inicio, sección "RECIENTES".
- **Qué pasa:** el punto naranja, el nombre, "Hace 5h" y la flecha "›" salen uno debajo del otro, todos alineados a la izquierda, en vez de una fila. En `dump`, el nombre, la hora y la flecha tienen el mismo centro horizontal (x = 360). El lector de pantalla además lee la flecha ("…, Hace 5h, ›").
- **Causa probable:** `flexDirection: 'row'` está dentro de la función-estilo del `Pressable` (`packages/ui/src/RecentPlacesList.tsx:50`), el mismo caso que R4-04 y que el perfil del conductor de 2026-07-31.
- **Esperado:** punto, texto y flecha en una sola fila, y la flecha fuera de la etiqueta de accesibilidad.
- **Volver a probar:** `dump` del inicio: la flecha tiene que quedar a la derecha (x cerca de 680) y a la altura del nombre.
- **Arreglo (#1234):** la fila pasó a un estilo plano, y la etiqueta para el lector de pantalla es "nombre, hace cuánto", sin la flecha. Verificado en el emulador: la flecha queda en x = 666, a la altura de la fila.

### R4-06 · "Reportar Problema de Seguridad" lleva a la Ayuda

- **Ronda 4, 2026-11-20.** Perfil → Centro de Seguridad → "Reportar Problema de Seguridad".
- **Qué pasa:** se abre la Ayuda (preguntas frecuentes). La respuesta a "¿Cómo reporto un problema de seguridad?" dice "Desde el Centro de Seguridad puedes reportar cualquier incidente", que es de donde se vino. Fuera de un viaje en curso, no hay forma de crear un reporte de incidente: el único formulario es el de seguridad del viaje activo (`SafetySheet`). Queda "Crear ticket de soporte", al final de la Ayuda.
- **Causa:** `apps/client/app/profile/safety.tsx:235` hace `router.push('/profile/help')`.
- **Esperado:** a decidir. Un formulario para elegir el viaje y contar qué pasó, o un ticket de soporte con el tema de seguridad ya elegido. Como mínimo, que la respuesta de la Ayuda no mande de vuelta al mismo lugar.
- **Volver a probar:** los pasos de arriba.
- **Arreglo (#1234):** el Centro de Seguridad abre la Ayuda con `?newTicket=safety`, que abre el formulario de ticket con el asunto "Problema de seguridad" ya escrito (`helpTicketPreset`). La respuesta de la pregunta frecuente ahora dice que durante un viaje se usa Seguridad o SOS y, si el viaje ya terminó, un ticket desde esa pantalla. No hay categoría de seguridad en los tickets: sumarla necesita migración y cambios en el panel.
- **Verificado (ronda 5, 2026-11-21):** en el teléfono, "Reportar Problema de Seguridad" abre "Nuevo ticket" con "Problema con viaje" marcado y el asunto "Problema de seguridad". La pregunta frecuente dice "Durante un viaje, toca Seguridad o el botón SOS…".

### R4-07 · El subtítulo de Mensajería es "Delivery"

- **Ronda 4, 2026-11-20.** Elegir servicio.
- **Qué pasa:** en español la tarjeta dice "Mensajería · Delivery". En inglés, "Delivery · Delivery", y en portugués, "Entregas · Entregas".
- **Causa:** `service_desc.mensajeria` en `rider.json` (#1224 copió el texto que había).
- **Esperado:** un subtítulo que diga algo y no repita el nombre ("Envía paquetes", por ejemplo), en los tres idiomas.
- **Volver a probar:** `dump` de elegir servicio en cada idioma.
- **Arreglo (#1234):** el subtítulo es "Paquetes", "Packages" y "Pacotes".
- **Verificado (ronda 5, 2026-11-21):** en elegir servicio, la fila es "Mensajería, Paquetes, … Según vehículo".

### R5-01 · "Validation error: : …" en los avisos de los formularios

- **Ronda 5, 2026-11-21.** Enviar regalo → Teléfono → "+12025550140" → Buscar.
- **Qué pasa:** el aviso dice "Validation error: : Número cubano inválido (+53 5XXXXXXX o 6XXXXXXX)".
- **Causa:** `validate()` (`packages/api/src/schemas.ts:304`) lanza `Validation error: ${path}: ${mensaje}`, con el camino vacío cuando se valida un valor suelto, y las pantallas muestran el texto tal cual. Le pasa a todo lo que valida así: regalo por teléfono y por código, ticket de soporte, reseña, disputa, recarga y crear viaje. El chat lo detecta aparte (`chat.service.ts:18`) y la reserva web también (`book/page.tsx:994`).
- **Esperado:** solo el mensaje en español ("Número cubano inválido…").
- **Para decidir:** el regalo por teléfono acepta solo números cubanos (`cubanPhoneSchema`), aunque `find_user_by_phone` encuentra cuentas con número extranjero.
- **Volver a probar:** los pasos de arriba y leer el aviso con `dump` en el primer segundo.
- **Verificado (ronda 6, teléfono con master `a7e90c05`):** regalo por teléfono a +12025550140: el aviso dice "Número cubano inválido (+53 5XXXXXXX o 6XXXXXXX)".

### R5-02 · Atrás con el teclado abierto cierra la hoja entera

- **Ronda 5, 2026-11-21.** Perfil → Lugares guardados → Agregar lugar → tocar "Casa" → tocar "Buscar dirección..." → Atrás.
- **Qué pasa:** se cierra el teclado y también la hoja "Agregar lugar", y se pierde lo elegido. Pasó 2 de 2 veces.
- **Causa probable:** `BottomSheet` (`packages/ui/src/BottomSheet.tsx:25`) es un `Modal` con `onRequestClose={onClose}`, y en Android ese aviso llega aunque Atrás solo haya cerrado el teclado. Lo usan muchas hojas con campos (ticket de soporte, lugares, regalos).
- **Esperado:** el primer Atrás cierra solo el teclado.
- **Volver a probar:** los pasos de arriba; también en "Nuevo ticket" de Ayuda con el teclado abierto.
- **Probado en el teléfono con el código de la rama:** con el teclado abierto en "Detalles de la recogida", el primer Atrás cerró solo el teclado (la hoja siguió abierta) y el segundo cerró la hoja. Tocar el fondo la sigue cerrando.
- **Verificado (ronda 6, teléfono con master `a7e90c05`):** en "Agregar lugar", con "Prueba" escrito, el primer Atrás cerró solo el teclado y el texto quedó; el segundo cerró la hoja.

### R5-03 · Los interruptores de Ajustes no tienen etiqueta

- **Ronda 5, 2026-11-21.** Perfil → Ajustes.
- **Qué pasa:** los `Switch` de Notificaciones, Actualizaciones de viaje, Mensajes de chat, Créditos y pagos, Promociones y Mapa detallado salen sin texto ni descripción (`uiautomator dump`: `android.widget.Switch`, `text=""`, `content-desc=""`). El lector de pantalla dice "Activado, interruptor" sin decir de qué.
- **Causa:** `apps/client/app/profile/settings.tsx:310`, `:328`, `:349`, `:362` y `:394`, sin `accessibilityLabel`.
- **Esperado:** cada interruptor lleva el nombre de su fila.
- **Volver a probar:** `uiautomator dump` en Ajustes y buscar los nodos `checkable="true"`.
- **Probado en el teléfono con el código de la rama:** los siete interruptores tienen su nombre, también "Alertas por SMS" y "Novedades por WhatsApp, SMS y correo".
- **Además:** se etiquetaron los otros 10 interruptores de la app (modo oscuro, preferencias de viaje, contactos de confianza y los de compartir viaje y seguro en la reserva). La guardia `apps/client/src/__tests__/a11yLabels.test.ts` falla si aparece un `Switch` sin etiqueta en la app, o un botón de solo ícono sin etiqueta en el buscador o en la reserva.
- **Verificado (ronda 6, teléfono con master `a7e90c05`):** los ocho interruptores de Ajustes tienen su nombre en `dump`.

### R5-04 · Botones de ícono sin etiqueta

- **Ronda 5, 2026-11-21.** Buscar destino y elegir servicio.
- **Qué pasa:** salen con `desc=""`: Volver del buscador, Volver de elegir servicio, la X que borra el texto del buscador e Intercambiar recogida y destino.
- **Causa:** por ejemplo, el de intercambiar (`apps/client/app/(tabs)/index.tsx:3965`) es un `Pressable` con un ícono y sin `accessibilityLabel`. En la ronda 3 (R3-08), "Back" pasó a español en otros botones, pero estos quedaron sin nada.
- **Esperado:** "Volver", "Borrar" e "Intercambiar recogida y destino".
- **Volver a probar:** `python scripts/qa/adb_ui.py dump | grep 'desc=""'` en esas dos pantallas.
- **Probado en el teléfono con el código de la rama:** "Cerrar", "Intercambiar recogida y destino", "Volver" y "Borrar búsqueda".
- **Verificado (ronda 6, teléfono con master `a7e90c05`):** "Cerrar", "Intercambiar recogida y destino", "Volver" y "Borrar búsqueda".

### R5-05 · Con la recogida fuera de Cuba, no hay precios ni explicación

- **Ronda 5, 2026-11-21.** Teléfono en Foz do Iguaçu, con la recogida en la ubicación del GPS y el destino en el Hotel Nacional.
- **Qué pasa:** ningún servicio muestra precio y el botón dice "Selecciona recogida y destino", deshabilitado, aunque las dos están elegidas. El log de la app dice `[MAP:route] fail … both mapbox and osrm returned null`.
- **Causa:** el estimado falla y `useRide.ts` guarda el error con `setError`, pero la pantalla de elegir servicio no lo muestra. El aviso "El punto de recogida está fuera de Cuba. TriciGo solo opera dentro del país." existe (`useRide.ts:787`), pero solo sale al crear el viaje.
- **Esperado:** el aviso de fuera de Cuba apenas se calcula el precio. Le pasa a quien pide un viaje para un familiar desde el exterior.
- **Volver a probar:** sin ubicación de prueba, con un teléfono fuera de Cuba, o eligiendo como recogida una dirección de otro país.
- **Probado en el teléfono con el código de la rama:** con la recogida en Foz do Iguaçu sale "El punto de recogida está fuera de Cuba. TriciGo solo opera dentro del país." y el botón dice "No pudimos calcular la tarifa"; intercambiando, sale el aviso del destino.
- **Verificado (ronda 6, teléfono con master `a7e90c05`):** con la recogida en Foz do Iguaçu, el aviso de fuera de Cuba y el botón "No pudimos calcular la tarifa".

### R5-06 · Mapbox devuelve los lugares en inglés

- **Ronda 5, 2026-11-21.** Buscar "capitolio" con la ubicación fuera de Cuba.
- **Qué pasa:** "Cine Capitolio · Havana, Havana Province, Cuba" y "Las Tunas, Las Tunas Province, Cuba".
- **Causa:** es lo que devuelve Mapbox aunque se le pida español. Se reprodujo con un pedido directo a `search/searchbox/v1/forward?q=capitolio&country=cu&language=es&types=poi,…`. De paso: Mapbox sí tiene algunos lugares de Cuba (cines, al menos).
- **Esperado:** "La Habana" y el nombre de la provincia en español.
- **Volver a probar:** el mismo pedido o la misma búsqueda.
- **Verificado (ronda 5, teléfono con el código de master):** "cine capitolio" sale todo en español, sin "Province" ni "Havana".

### R5-07 · Sin ubicación o fuera de Cuba, la búsqueda no devuelve ninguno de nuestros lugares

- **Ronda 5, 2026-11-21.** Buscar "capitolio" con el teléfono fuera de Cuba.
- **Qué pasa:** El Capitolio no aparece. Solo salen resultados de Mapbox y Google.
- **Causa:** el cliente llama a `search_pois_smart` con `radius_m: 30000` (`packages/utils/src/geo.ts:3917`), y la función corta sin ubicación. Medido en prod: `search_pois_smart('capitolio', …)` devuelve 0 filas desde Paraguay, 0 con la ubicación NULL y 10 desde La Habana.
- **Esperado:** sin ubicación, o con una ubicación fuera de Cuba, la búsqueda es nacional. También alcanza a quien está en Cuba y negó el permiso de ubicación.
- **Volver a probar:** la consulta de arriba con NULL y desde (-25.4572, -54.5894), y en la app buscar "capitolio" sin permiso de ubicación.
- **Arreglado (#1245):** junto con R5-06, con la migración 00696.
- **Verificado (ronda 5, teléfono con el código de master, GPS en Foz do Iguaçu):** "el capitolio" muestra "El Capitolio · Paseo de Marti, La Habana Vieja, La Habana" de `cuba_pois`, y `edge_logs` registra `search_pois_smart` desde el teléfono. Sin permiso de ubicación, "capitolio" muestra resultados de La Habana.
- **Aparte, no es de R5-07:** sin permiso de ubicación, nuestro "El Capitolio" no aparece porque `dedupeSearchResults` se queda con los de Google ("Capitolio · 5M3V+44M" y "Capitolio Nacional de Cuba."). Pasa igual dentro de Cuba. Sí aparece "Capitolio Km 0 · Calle Prado" (`cuba_pois`).

### R5-08 · Un código promocional que no existe no muestra ningún mensaje

- **Ronda 5, 2026-11-21.** Elegir servicio → Código promocional → "NOEXISTE" → Aplicar.
- **Qué pasa:** no aparece nada debajo del campo. El servidor sí respondió (`rpc_attempt_log`: `validate_promo_code`, `invalid`, `{"code":"NOEXISTE"}`).
- **Causa:** el bloque de la pantalla de elegir servicio dibuja solo el caso válido (`apps/client/app/(tabs)/index.tsx:4450`). La otra vista de la reserva sí muestra el error (`index.tsx:5118`).
- **Esperado:** "Código no válido" (o el error que trae el servidor) debajo del campo.
- **Segunda causa, encontrada al probar el arreglo:** el mensaje aparecía y se borraba al minuto. La pantalla vuelve a calcular el precio cada 60 s (BUG-223) con `requestEstimate`, que borra el resultado del código. A un código válido le pasaba lo mismo: el descuento desaparecía del botón sin aviso y el viaje salía sin la promoción. Ahora ese refresco conserva el resultado y vuelve a validar el código solo si cambió el precio (`promoNeedsRevalidation`, `apps/client/src/lib/promoRefresh.ts`).
- **Probado en el teléfono con el código de la rama:** "Código inválido" seguía a los 79 s y a los 139 s. Con BIENVENIDA, "¡Descuento de 850 CUP aplicado!" y el botón en 2,548 TRC siguieron igual después de dos refrescos, con una sola validación en `rpc_attempt_log`.
- **Volver a probar:** los pasos de arriba.
- **Verificado (ronda 6, teléfono con master `a7e90c05`):** "XYZ999" muestra "Código inválido", y el aviso siguió ahí después del recálculo de cada minuto (75 s).

### R5-09 · Las notificaciones del viaje llegan repetidas y en "Miscellaneous"

- **Ronda 5, 2026-11-21.** Viaje en Moto aceptado por QA Moto y después cancelado por el conductor.
- **Qué pasa:** al aceptar llegaron tres notificaciones: "Conductor asignado · Un conductor aceptó tu viaje" (canal `rides`, la del servidor), "Conductor asignado · Un conductor ha aceptado tu viaje" y "¡Conductor asignado! · Tu conductor viene en camino". Las dos últimas cayeron en el canal `expo_notifications_fallback_notification_channel`. Al cancelar llegaron dos: "Viaje cancelado · Tu viaje fue cancelado" (`rides`) y "Viaje cancelado · El conductor canceló el viaje. Puedes buscar otro conductor." (canal genérico).
- **Causa:** `scheduleLocalNotification` (`apps/client/src/services/push.service.ts:81`) pone `channelId: 'rides'` dentro de `content`. En expo-notifications 55.0.18 el canal va en el `trigger` (`ChannelAwareTriggerInput`), así que Android usa el canal genérico. Además, la app publica su propia notificación del mismo evento que ya mandó el servidor (`rideStatusEffects.ts:62`, `:184`).
- **Esperado:** una notificación por evento, en el canal `rides`.
- **Volver a probar:** un viaje aceptado y cancelado, y leer `adb shell dumpsys notification --noredact` filtrando `pkg=app.tricigo.client` (título, texto y canal).
- **Segunda causa, encontrada al probar el arreglo:** al volver a la app después de que el chofer aceptó, el chequeo del vigilante y el tick de 3 s corrían juntos y los dos anunciaban el cambio: dos "¡Conductor asignado!" en el mismo segundo. Con red lenta pasa sin salir de la app. `rideWatcher` ahora hace un chequeo a la vez.
- **Probado en el teléfono con el código de la rama:** al aceptar (con la app en segundo plano y al volver), el push del servidor y una sola local; al cancelar, lo mismo. Todas en el canal `rides`. La app en segundo plano no corre su JS: sus locales salen al volver a abrirla.
- **Para decidir:** el push del servidor y la local siguen saliendo los dos por cada evento.
- **Verificado (ronda 6, teléfono con master `a7e90c05`):** con la app en segundo plano, al aceptar llegó solo el push "Conductor asignado"; al volver salió una local, "¡Conductor asignado!". Con la app al frente sale un push y una local por evento. Todas en `rides`.

### R5-10 · "Conductor cerca" sin el nombre del conductor

- **Ronda 5, 2026-11-21.** El mismo viaje, apenas aceptado (QA Moto a ~2 min).
- **Qué pasa:** la notificación dice " está a ~2 minutos del punto de recogida", sin nombre.
- **Causa:** `useProximityAlert.ts:83` arma el texto con `driverName ?? ''`, y el nombre todavía no llegó: `rideStatusEffects.ts` lo pide aparte con `getRideWithDriver` después de aceptar.
- **Esperado:** "QA Moto está a ~2 minutos…" o, sin nombre, "Tu conductor está a ~2 minutos…".
- **Volver a probar:** un viaje con el chofer a menos de 2 minutos al aceptar.
- **Probado con pruebas unitarias** (sin nombre, vacío, solo espacios y "Ana", con los textos reales de los tres idiomas). En el teléfono no se pudo forzar: con QA Moto a 110 m de la recogida, la app calculaba 4 min por la ruta. El push del servidor (00402) ya dice "Tu conductor está a ~2 minutos…".
- **Verificado (ronda 6, teléfono con master `a7e90c05`):** con QA Moto en el punto de recogida, el aviso dentro de la app dijo "Conductor cerca · QA Moto está a ~2 minutos". La notificación del sistema es el push del servidor, que no lleva nombre.

### R5-11 · Se puede pedir un envío con el formulario vacío

- **Ronda 5, 2026-11-21.** Elegir servicio → Mensajería → sin llenar "Datos del envío" → "Solicitar viaje Mensajería".
- **Qué pasa:** se crea un viaje de carga real (`062a40b8…`) con `recipient_name = ''`, `recipient_phone = ''`, `package_description = 'Delivery'` y `delivery_vehicle_type` nulo, y queda buscando conductor. Se canceló mientras buscaba: no salió ninguna oferta y María no recibió marca de cancelación.
- **Causa:** `deliveryValid` y `canEstimate` se calculan en `apps/client/app/(tabs)/index.tsx:3771`, pero nada los usa: el botón sigue habilitado. `useRide.ts` no valida los campos antes de `createRide`, y `createDeliveryDetails` guarda los textos vacíos (`package_description || 'Delivery'`). El servidor (`delivery_details_client_guard`, 00655) tampoco los rechaza.
- **Esperado:** el botón deshabilitado, o un aviso, hasta que estén el paquete, el destinatario, su teléfono y el vehículo. Además, el servidor debería rechazar un envío sin destinatario.
- **Volver a probar:** los pasos de arriba, y comprobar por SQL que no se creó ningún viaje.
- **Probado en el teléfono con el código de la rama:** con el formulario vacío, "Solicitar envío" queda deshabilitado con "Completa los datos del envío: qué envías, quién lo recibe, su teléfono y el vehículo."; con los cuatro datos se habilita. No se pidió el envío.
- **Verificado (ronda 6, teléfono con master `a7e90c05`):** "Solicitar envío · 3,410 TRC" queda deshabilitado, con el aviso de los datos que faltan.

### R6-01 · Sin ubicación en Cuba, "reparto bahia" muestra un lugar de Google en Camagüey y esconde el nuestro

- **TG-43 retest** [Android 14, `8cde30c28`](https://edua56621636.atlassian.net/browse/TG-43?focusedCommentId=13282) and [iPhone 17 simulator, `466a4f10`](https://edua56621636.atlassian.net/browse/TG-43?focusedCommentId=10640) both showed the Havana result without a Cuban origin. Camagüey still ranked first. This covers the original case only. TG-408 tracks a separate search with matching history. Recheck both paths together when that change lands.
- **Ronda 6, 2026-11-22.** Buscador de recogida, con el GPS en Foz do Iguaçu (la búsqueda no tiene origen en Cuba).
- **Qué pasa:** el primer resultado es "Reparto Bahia Habana del este · G6C9+PG4, Camagüey". En `google_places_cache` (query 'reparto bahia') está en 21.5218, −77.7812, en la ciudad de Camagüey. Nuestro "Reparto Bahia" (`cuba_pois` 214002, Habana del Este, 23.1425, −82.3104) es el primero que devuelve `search_pois_smart`, y no aparece. Elegir el de Google pone la recogida a unos 500 km.
- **Causa probable:** `scoreSearchResult` (`packages/utils/src/addressSearch.ts`) le resta 0,35 a una zona (`isZoneLevelResult`: "Reparto …"), y la fila de Google viene como `apartment_building`, sin esa resta. Sin origen en Cuba no hay distancia que hunda una fila mal ubicada, y con el tope de resultados la nuestra queda afuera. No es `dedupeSearchResults`: para dar por repetidos dos nombres parecidos exige que estén a menos de 5 km.
- **Esperado:** nuestro "Reparto Bahia" en la lista.
- **Volver a probar:** sin ubicación, o con el GPS fuera de Cuba, buscar "reparto bahia" en el buscador de recogida.
- **Arreglado en #1257:** en la búsqueda nacional, la mejor fila de nuestra base que sobrevivió al dedupe siempre entra en la lista: toma el último lugar si el tope la dejaba afuera (`capSearchResults`). En la app, su versión web y la web.
- **Vuelve a pasar (ronda 7, emulador con master `48d487f9`, GPS en Foz do Iguaçu):** "reparto bahia" en el buscador de destino muestra, en este orden, "Reparto Bahia Habana del este · G6C9+PG4, Camagüey", "Chef Bahía", "Villa BahÍA Real", "BAHIA Rooftop", "Hostal Morro_Bahia" y "El Bahía". No está ni nuestro "Reparto Bahia" ni otro lugar de Habana del Este, aunque `search_pois_smart('reparto bahia', NULL, NULL, 30000, 6)` lo sigue devolviendo primero.
- **Causa (ronda 7):** Google devuelve dos filas para esa consulta (`google_places_cache`, clave nacional): "Reparto Bahía · Reparto Antonio Güiteras, La Habana" (`sublocality`, en 23.1441, −82.3099) y la de Camagüey. Nuestra fila está a unos 180 m de la primera y tiene el mismo nombre, así que `dedupeSearchResults` (`packages/utils/src/geo.ts`) la descarta. La fila de Google que la reemplaza es una zona: `isZoneLevelResult` le resta puntos, `rankSearchResults` la deja séptima y el tope de 6 la corta. `capSearchResults` (`packages/utils/src/addressSearch.ts`) solo rescata filas de `dedupedPois`, donde nuestra fila ya no está: toma "Chef Bahía", que ya estaba visible, y no cambia nada. El resultado es el de la pantalla: ni nuestra fila ni la de Google que la absorbió. Se reprodujo fuera de la app pasando esas dos filas de Google y las 6 de `search_pois_smart` por `dedupeSearchResults`, `rankSearchResults`, `searchResultCap` y `capSearchResults` (el script quedó en las notas de la sesión, no en el repo): la lista sale idéntica a la de la pantalla.
- **Para arreglar:** el rescate tiene que contar también la fila de Google que absorbió a nuestra mejor fila, o mirar `poiResults` antes de la deduplicación.
- **Arreglado en #1265:** si nuestra mejor fila desapareció en la deduplicación, `capSearchResults` deja a la vista la fila más cercana que es el mismo lugar, con la regla con que deduplica `dedupeSearchResults` (ahora `isSameSearchPlace`, compartida). La app nativa le pasa sus filas de antes de la deduplicación, como ya hacían la web y la versión web de la app. Lo cubre `packages/utils/src/__tests__/qaRound7.test.ts`, que repite la búsqueda con las filas reales.
- **Probado en el teléfono con el código de la rama (GPS real en Foz do Iguaçu):** "reparto bahia", en el buscador de destino (dos veces) y en el de recogida, muestra como sexta fila "Reparto Bahía · Reparto Antonio Güiteras, La Habana", el lugar de Habana del Este, en lugar de "El Bahía". Al tocarla abre "Es una zona amplia — ajusta el pin al lugar exacto". La fila de Google en Camagüey sigue primera.
- **Verificado el 2027-01-01 (TG-43)** en el emulador Android 15, 360 × 800, letra normal, pasajero con `master` `a158b75f4` y datos inventados: con el GPS en Foz do Iguaçu, «reparto bahia» muestra «Reparto Bahía · Reparto Antonio Güiteras, La Habana» en los buscadores de destino y de recogida; al tocarla pide ajustar el pin. La fila de Camagüey sigue primera entre los resultados. Con el GPS en La Habana el barrio no sale: es TG-510.

### TG-408 · Search history pushes Havana out of the final list

- **Jira** [TG-408](https://edua56621636.atlassian.net/browse/TG-408), related to TG-43. Medium severity.
- **Observed** on 2026-12-20 at 14:53 UTC in the rider 1.8.1 screen harness, master `52b8b410`, with simulated HTTP and location. This is a separate variant of R6-01.
- **Reproduce** with GPS outside Cuba. Search for “reparto bahia” as in R6-01. Repeat with a different recent match such as “Reparto Bahía Norte”. The final list drops the Havana neighborhood even though the search kept it. Camagüey remains.
- **Expected** the Havana row stays reachable with or without matching history. Selecting the neighborhood still requests pin confirmation.
- **Retest** on Android and iOS with the keyboard open. Check pickup and destination, scrolling to the end with two recent matches, then repeat from a Cuban origin. No device verdict yet.
- **Found while reviewing the fix, 2026-12-23** (screen tests of the rider app, simulated network, `7eba0610`), all fixed in the same pull request:
  - Without internet the search said “No se encontraron resultados” and never showed the results it keeps from earlier searches: every search service answers an empty list when nobody answers. It now says “No pudimos buscar”, shows the saved rows and offers **Reintentar**.
  - A slow answer for words the rider had already changed replaced the rows of the new ones.
  - “Usar mi ubicación” that answered after the rider picked another place replaced that place.
  - The completions of a street (“Infanta e/ …”) shared one React key, so rows of the previous street stayed on the list.
- **Retest of these** in airplane mode: search twice for the same words, first online. Turn the network back on and check that the list refreshes by itself. On a slow network, type one place, change it to another and check that the first one never comes back.
- **Verified on 2027-01-01 (TG-43)** on the Android 15 emulator, 360 × 800, normal text, rider with `master` `a158b75f4`, simulated data: with the GPS in Foz do Iguaçu and two matching recents, both recents and the Havana row are on the list, in the destination and the pickup search, with the keyboard open. Selecting Havana asks to adjust the pin. From a Cuban origin the neighborhood is missing, with or without history: TG-510. Not retested: the network cases found while reviewing the fix.

### R6-02 · Direcciones con la ciudad repetida

- **Ronda 6, 2026-11-22.** Buscar "reparto bahia" o "chef bahia".
- **Qué pasa:** "Chef Bahía · Calle 129 #14402 /144 y 146, Reparto Reynold García, Matanzas, Matanzas, Matanzas".
- **Causa:** `searchPoisSupabase` (`packages/utils/src/geo.ts`) arma `[address, municipality, province].join(', ')` sin mirar si la dirección ya termina en el municipio. Medido en prod: 345 lugares activos tienen la dirección terminada en su municipio y 141 en su provincia, y 48 direcciones empiezan con un espacio (" Calle 129 …").
- **Esperado:** cada parte una sola vez.
- **Volver a probar:** buscar "chef bahia".
- **Arreglado en #1257:** `joinAddressParts` recorta los espacios y compara segmento por segmento, así que tampoco deja una repetición que ya venía dentro de la dirección ("Calle X, Matanzas, Matanzas").
- **Verificado (ronda 7, emulador con master `48d487f9`):** "Chef Bahía · Calle 129 #14402 /144 y 146, Reparto Reynold García, Matanzas", sin la ciudad repetida y sin el espacio inicial.

### R6-03 · Lector de pantalla: el servicio y el pago elegidos no se anuncian

- **Ronda 6, 2026-11-22.** Elegir servicio, con Moto y TriciCoin elegidos.
- **Qué pasa:** en `uiautomator dump`, las filas de Triciclo, Moto, Auto y Confort y los botones Efectivo, TriciCoin y Mixto tienen `selected="false"`, también los elegidos. Con TalkBack no se sabe cuál está elegido.
- **Causa:** la fila de servicio (`apps/client/app/(tabs)/index.tsx:4116`) tiene `accessibilityState={{ disabled: motoLocked }}`, sin `selected`, y el botón de pago (`:4393`) no tiene `accessibilityState`. `ServiceTypeCard` (`packages/ui`) sí lo tiene, pero esta pantalla arma sus propias filas.
- **Esperado:** `selected: true` en el servicio y el pago elegidos.
- **Volver a probar:** `uiautomator dump` y buscar `selected="true"` en esas filas.
- **Arreglado en #1257:** la fila de servicio y los botones de pago llevan `accessibilityState.selected`.
- **Verificado (ronda 7, emulador con master `48d487f9`):** en el XML de `uiautomator dump`, Triciclo tiene `selected="true"` y los demás `false`; al tocar Moto, pasa a Moto. Con TriciCoin elegido, ese botón tiene `selected="true"`; al tocar Efectivo, pasa a Efectivo, y vuelve al tocar TriciCoin.

### R6-04 · Al empezar el viaje, sigue el tiempo que faltaba hasta la recogida

- **Ronda 6, 2026-11-22.** Viaje en Moto: QA Moto pasa a "En viaje" sin moverse del punto de recogida.
- **Qué pasa:** "En viaje · 4.7 km restantes · ~1 min". El ~1 min es lo que faltaba para llegar a la recogida.
- **Causa:** `useETA` (`apps/client/src/hooks/useETA.ts`) no recalcula si el chofer se movió menos de `MIN_MOVE_M` desde el último cálculo, aunque haya cambiado el destino: al pasar a `in_progress` deja de ser la recogida y pasa a ser el destino. Se corrige cuando el chofer avanza.
- **Esperado:** al cambiar de estado, el tiempo se calcula hasta el destino nuevo.
- **Volver a probar:** un viaje que arranca sin que el chofer se mueva (por SQL, como en esta ronda).
- **Arreglado en #1257:** con un destino nuevo, `useETA` recalcula aunque el chofer no se haya movido (`etaNeedsRecalc`), y solo escribe la respuesta del último pedido.
- **Verificado (ronda 7, emulador con master `48d487f9`):** QA Moto llegó al punto de recogida y pasó a "En viaje" sin moverse (viaje `dce7f65d`, El Capitolio → Hotel Nacional). La pantalla dijo "4.7 km restantes · ~12 min", el tiempo hasta el destino.

### R6-05 · "Llegas ~1:24 AM": hora del teléfono y en inglés

- **Ronda 6, 2026-11-22.** El mismo viaje, en curso.
- **Qué pasa:** "Llegas ~1:24 AM" con la hora del teléfono (en Brasil, UTC−3). El chat del mismo viaje dice "12:27 a.m.", en hora de Cuba.
- **Causa:** `formatArrivalTime` (`packages/utils/src/date.ts:222`) usa `getHours()` en la zona del teléfono y escribe "AM" o "PM" a mano.
- **Esperado:** hora de Cuba y el mismo formato que el resto de la app.
- **Volver a probar:** un viaje en curso con el teléfono en otra zona horaria.
- **Arreglado en #1257:** `formatArrivalTime` usa la hora de Cuba y el formato en español con el ciclo de 12 horas fijo (`hourCycle: 'h12'`): con `hour12: true`, el Node 20 de CI daba "0:24 a. m.". Vale también para la web.
- **Verificado (ronda 7, emulador con master `48d487f9`):** con el emulador en hora de São Paulo (`service call alarm 3 s16 America/Sao_Paulo`, el reloj en 3:53), el mismo viaje en curso dijo "Llegas ~3:04 p. m.": la hora de Cuba (2:53 p. m.) más los 12 minutos. En "En camino", "llega ~3:53 p. m." también salió en hora de Cuba.

### R6-06 · Con el viaje terminado, el chat deja escribir y el mensaje desaparece sin aviso

- **Ronda 6, 2026-11-22.** Viaje completado mientras el chat estaba abierto.
- **Qué pasa:** el campo y "Enviar" siguen activos. El mensaje sale con su ✓ y a los segundos desaparece. No se vio ningún aviso, ni en `dump` ni en la captura. El servidor rechazó los dos intentos: `POST /rest/v1/ride_messages` respondió 400 a las 04:32:57 y a las 04:35:55 UTC (`chat_closed`, 00653).
- **Causa a confirmar:** `useChat.ts:164` saca la burbuja y muestra un toast cuando el error es definitivo, pero el toast no apareció. La pantalla tampoco deshabilita el campo cuando el viaje termina.
- **Esperado:** con el viaje terminado, el campo deshabilitado y un texto que diga que el chat se cerró.
- **Volver a probar:** terminar un viaje con el chat abierto y escribir.
- **Arreglado en #1257:** con el viaje fuera de los estados en que el servidor acepta mensajes (`isRideChatOpen`, 00653), el chat muestra "El chat se cerró al terminar el viaje." en lugar del campo. Si el chat se abrió desde una notificación y el viaje no está en la app, pregunta el estado cada 20 s mientras siga abierto (`useRideChatStatus`). Sigue sin saberse por qué no se vio el toast de `useChat.ts:164`.
- **Verificado (ronda 7, emulador con master `48d487f9`):** con el chat del viaje `dce7f65d` abierto, QA Moto terminó el viaje (`complete_ride_and_pay`). En menos de 8 s, el campo y las respuestas rápidas se reemplazaron por "El chat se cerró al terminar el viaje.". Queda arriba "Empieza la conversación · Toca una respuesta rápida o escribe abajo", que ya no aplica (ver las notas de la ronda 7).

### R6-07 · Después de confirmar una parada, la hoja "Agregar parada" se vuelve a abrir

- **Ronda 6, 2026-11-22.** Viaje en curso → "Agregar parada" → Coppelia → "Confirmar parada".
- **Qué pasa:** la parada se agrega (en el servidor, la tarifa pasa de 3,140 a 3,542 TRC), pero la hoja "Agregar parada" queda abierta, vacía y con el teclado. Hay que cerrarla con Atrás.
- **Esperado:** la hoja se cierra y se ve el viaje con la parada.
- **Volver a probar:** los pasos de arriba.
- **Arreglado en #1257:** `confirmAddStop` cierra la hoja al agregar la parada.
- **Verificado (ronda 7, emulador con master `48d487f9`):** viaje `dce7f65d` en curso → "Agregar parada" → Coppelia → "¿Agregar esta parada? · +1.0 km · +401 CUP" → "Confirmar parada". La hoja se cerró sola, el teclado quedó cerrado y el viaje mostró "PRÓXIMA PARADA · Coppelia" con la tarifa en 1,923 TRC.

### R6-08 · El viaje terminado no muestra la parada

- **Ronda 6, 2026-11-22.** El mismo viaje, terminado.
- **Qué pasa:** "Viaje completado" y el detalle en Mis viajes muestran solo Recogida → Destino; Coppelia no aparece. El desglose dice "Tarifa del viaje 3,542 CUP", sin separar los +402 de la parada.
- **Esperado:** la parada en el recorrido.
- **Volver a probar:** terminar un viaje con una parada.
- **Arreglado en #1257:** "Viaje completado" y el detalle muestran las paradas de ese viaje (`useRideStops`). El desglose todavía no separa el recargo de la parada.
- **Verificado (ronda 7, emulador con master `48d487f9`):** el viaje `dce7f65d`, terminado, muestra Recogida → "Parada 1 · Coppelia, Calle 23 e/ Calle K y Calle L…" → Destino en "Viaje completado" y en el detalle de Mis viajes, y la etiqueta para el lector de pantalla incluye la parada. La tarjeta de la lista de Mis viajes sigue mostrando solo recogida y destino, y el desglose dice "Tarifa del viaje 1,923 CUP" sin separar los +401.

### R7-01 · En un teléfono lento, el teclado del buscador se abre y se vuelve a cerrar solo

- **Ronda 7, 2026-11-22.** Emulador `tricigo-test` con master `48d487f9`, cuenta de María. "¿A dónde vas?" en el inicio y "Agregar parada" durante un viaje en curso.
- **Qué pasa:** el campo queda con el foco pero sin teclado: `adb shell dumpsys input_method | grep mInputShown` da `false` a los 6 s, y hay que tocar el campo para escribir. Pasó en 4 de 6 aperturas: tres con el emulador cargado (Metro armando el paquete web) y una con el emulador tranquilo. En las otras dos, el teclado apareció a los 1 a 2,5 s.
- **Causa probable:** los reintentos de `scheduleAutoFocus` (`apps/client/src/lib/autoFocusInput.ts`, el arreglo de R3-03 en #1234). A los 600 ms y a los 1,4 s, si `Keyboard.isVisible()` sigue en falso, hacen `blur()` y `focus()`. En un teléfono donde el teclado tarda más que eso en aparecer, `Keyboard.isVisible()` todavía es falso aunque el teclado ya está en camino, y el `blur()` lo cierra. En logcat se ve así: `onRequestShow`, `onRequestHide … HIDE_SOFT_INPUT` y otra vez `onRequestShow` en menos de 300 ms; después `onShown`, y enseguida `onRequestHide … HIDE_SOFT_INPUT_BY_INSETS_API` y `onHidden`. En el Samsung de la ronda 5, donde el teclado aparece rápido, no pasó.
- **Esperado:** el teclado abierto, también en teléfonos lentos, que en Cuba son la mayoría.
- **Volver a probar:** con el emulador, abrir cada buscador varias veces y en cada una mirar `mInputShown` a los 6 s y `adb logcat -d | grep "ImeTracker: app.tricigo.client"`. Para que pase más seguido, abrirlo mientras Metro arma un paquete.
- **Arreglado en #1265:** el reintento ya no hace `blur()`. Le manda al campo el comando nativo `focus` (`UIManager.dispatchViewManagerCommand(findNodeHandle(input), 'focus', [])`), que `ReactTextInputManager` convierte en `ReactEditText.requestFocusFromJS` y que vuelve a llamar a `showSoftInput`. No pasa por `focus()` de JS, que no hace nada si React Native ya registra el campo como enfocado, y no pide cerrar el teclado. Lo cubre `apps/client/src/lib/__tests__/autoFocusInput.test.ts`.
- **Trampa encontrada al probarlo:** la primera versión usaba `TextInput.State.blurInput`, pero `TextInput.State` solo expone `currentlyFocusedInput`, `currentlyFocusedField`, `focusTextInput` y `blurTextInput` (`blurInput` está en el módulo `TextInputState`, no en ese objeto). Las pruebas pasaban con un doble, y en el emulador el reintento no mandaba nada: solo se vio en el dispositivo.
- **Probado en el teléfono con el código de la rama:** en el Samsung el teclado abrió en las cinco aperturas (buscador de destino y de recogida), con un solo pedido (`onRequestShow` y `onShown`) y sin reintentos, así que R3-03 sigue bien ahí.
- **Probado en el emulador con el código de la rama:**
  - Con los dos teclados de Android deshabilitados (`adb shell ime disable …`), abrir el buscador da tres `onRequestShow` (el primer `focus()` y los dos reintentos) y ningún `onRequestHide`. Con la primera versión salía uno solo.
  - Con Metro armando un paquete (la PC cargada), en 7 aperturas válidas los reintentos corrieron mientras el teclado todavía no aparecía, y en las 7 el teclado terminó abierto, sin ningún pedido de cerrarlo. Con el código anterior, en las mismas condiciones, se cerró en 4 de 6.
- **Verificado el 2027-01-01 (TG-43)** en el emulador Android 15, 360 × 800, letra normal, pasajero con `master` `a158b75f4` y datos inventados: seis aperturas en frío del buscador de destino, con `mInputShown=true` a los 6 s en las seis. No se probó «Agregar parada» con el teléfono cargado.

### R7-02 · Un lugar del historial sale dos veces en la búsqueda

- **Ronda 7, 2026-11-22.** Samsung con el código de #1265, antes del merge, cuenta de María, buscador de destino.
- **Qué pasa:** "el capitolio" muestra "Capitolio Nacional de Cuba. · 66 Cienfuegos, La Habana 10200" en la primera fila y otra vez en la cuarta. La primera no tiene emoji de categoría (es una fila del historial: reciente, guardado o sugerido) y la cuarta sí (🏛️, el resultado de Google). Pasó 2 de 2 veces.
- **Causa:** la deduplicación final de `AddressSearchInput` (`mergedResults`) nunca junta un resultado de búsqueda con nombre (`source: 'poi'`) con una fila de otro tipo (`isPoiVsStreet`), para no juntar un hotel con la calle de su entrada. Las filas del historial no son `poi`, así que un lugar reciente que también sale en la búsqueda nunca se junta con su resultado. No viene de `capSearchResults`: nuestro "El Capitolio" ya estaba a la vista, y en ese caso devuelve los primeros seis tal cual.
- **Esperado:** una sola fila por lugar.
- **Volver a probar:** con un lugar del historial que también devuelva la búsqueda, buscarlo y mirar con `dump` si sale dos veces y cuál tiene emoji.
- **Arreglado en #1269:** la selección de filas de `AddressSearchInput` pasó a `selectSearchRows` (`apps/client/src/lib/searchRowSelection.ts`). Una fila del historial y un resultado son el mismo lugar si están a menos de 100 m y tienen el mismo nombre (normalizado, el historial hasta su primera coma), y la fila del historial sale solo mientras su resultado está a la vista, así el lugar aparece una vez y nunca desaparece. La superposición de palabras ya no junta "Bar 21" con "Bar 23". **Probado en el emulador:** "Hotel Nacional" muestra "Hotel Nacional de Cuba" una vez, como resultado, sin la fila de recientes.
- **Probado en el teléfono con el código de #1269, antes del merge (Samsung, cuenta de María, GPS real en Foz do Iguaçu):** "el capitolio" en el buscador de destino muestra "Capitolio Nacional de Cuba." una sola vez, en tercer lugar, como resultado (🏛️, sin el reloj del historial). La lista completa: "El Capitolio · 8M58+G4, Baire", "El Capitolio · Paseo de Marti", "Capitolio Nacional de Cuba. · 66 Cienfuegos", "El Café" y "Capitolio Residences". La primera no es un duplicado: es un negocio real de Baire (20.309, −76.335 en `google_places_cache`), que aparece porque sin GPS en Cuba la búsqueda cubre todo el país.
- **Verificado el 2027-01-01 (TG-43)** en el emulador Android 15, 360 × 800, letra normal, pasajero con `master` `a158b75f4` y datos inventados: con «El Capitolio» y «Hotel Nacional de Cuba» en los recientes, cada uno sale una sola vez al buscarlo.

### R8-01 · Billetera, Recargar, Regalo y el detalle del viaje siguen en español en inglés y portugués

- **Verified in TG-43** [Android 14, `8cde30c28`](https://edua56621636.atlassian.net/browse/TG-43?focusedCommentId=13282) showed the wallet, top-up sheet, gift and trip detail in English and Portuguese. The separately reported date formatting issue remains outside this string check.
- **Ronda 8, 2026-11-22.** App del pasajero con María, idioma cambiado en `RKStorage` como en R1-03.
- **Qué pasa:**
  - **Billetera:** en inglés salen bien "Trip credits", "Top up", "THIS MONTH" y "History", pero siguen en español "SALDO DISPONIBLE", "Regalar", los filtros "Todos", "Recargas", "Viajes", "Bonos" y "Ajustes", y cada fila del historial ("Pago de viaje #8de0d270"). En portugués, lo mismo.
  - **Hoja de recarga:** en inglés solo el título dice "Request top-up". Siguen en español "Monto (USD)", "Pagas $20.60 USD (incluye $0.60 de comisión)", "Acreditas 19,300 TriciCoin…", "Pagas con tarjeta de forma segura sin salir de la app.", el aviso de que el saldo se canjea solo por viajes y "Pagar con tarjeta".
  - **Regalo:** la pantalla entera sale en español ("Enviar regalo", "Tu saldo", "¿A quién le regalas?", "Código", "Teléfono", "Monto del regalo", "Saldo insuficiente", "Compartir mi código").
  - **Detalle del viaje:** "Tarifa del viaje" en español entre "Fare breakdown" y "Final fare".
- **Causa:** las claves no existen en ningún idioma y la pantalla muestra el `defaultValue` en español. Barrido de las pantallas con un script (cada `t()` contra `packages/i18n/src/locales/{en,pt}`):
  - `apps/client/app/(tabs)/wallet.tsx`: `wallet.balance_label`, `wallet.gift`, `wallet.filter_*`, `wallet.recharge_amount_usd`, `wallet.recharge_preview_charge`, `wallet.recharge_preview_credit`, `wallet.recharge_inapp_hint`, `wallet.physical_service_disclaimer`, `wallet.pay_with_card`, `wallet.invalid_amount` y los textos de pago en curso. 43 claves en total, algunas de la versión web de la pantalla.
  - `apps/client/app/wallet/gift.tsx`: 24 claves `gift.*`, todas.
  - `apps/client/app/ride/[id].tsx`: `ride.trip_fare`, `ride.wait_charge`, `ride.tip` y las de la prueba de entrega (`delivery.*`).
  - `apps/client/app/(tabs)/rides.tsx`: `service_types.*` (las opciones del filtro, que hoy no se ven por R8-03), `rides_history.no_rides_*`, `rides_history.error_title` y `ride.scheduled_rides_label`.
  - Los errores de aplicar un código de referido están escritos en español en `packages/api/src/services/referral.service.ts:165`.
- **Esperado:** todo en el idioma elegido. Una prueba como la del inicio (R2-12) que revise las claves de estas pantallas en es, en y pt.
- **Volver a probar:** con la app en `en` y después en `pt`, `dump` en TriciCoin, en "Top up", en "Regalar" y en el detalle de un viaje completado.
- **Evidencia:** en inglés, `#33 "SALDO DISPONIBLE"`, `#45 desc="Regalar"`, `#63 desc="Todos"` y `#80 "Pago de viaje #8de0d270"`, en dos aperturas de la app; en portugués, los mismos.
- **Arreglado en #1269:** las 80 claves que faltaban en es, en y pt (billetera, hoja de recarga, Regalo, Mis viajes, detalle del viaje), y `qaRound8Copy.test.ts` falla si vuelve a faltar una. Las filas del historial traducen solo los textos fijos del servidor medidos en producción ("Pago de viaje #…", "Ajuste por tipo de cambio (ancla USD)", "Regalo", …); una nota de un admin, un código de bono o la nota de un regalo quedan como están (`transactionTitle`). Los errores de referidos llevan un código que la pantalla traduce, también en el enlace de invitación. **Probado en el emulador en inglés:** billetera ("AVAILABLE BALANCE", "Ride payment #5f7ffc10", "Balance recharge"), Regalo, Mis viajes y el detalle del viaje.

### R8-02 · El historial de la Billetera es una franja de 33 dp

- **Ronda 8, 2026-11-22.** Pestaña TriciCoin, emulador de 360×800 dp.
- **Qué pasa:** la tarjeta del saldo, Recargar y Regalar, "ESTE MES" y los filtros ocupan toda la pantalla, y el historial queda en una franja de 67 px (33 dp) arriba de las pestañas. Se ve una sola fila, cortada arriba y abajo ("Pago de viaje #8de0d270 · Today"). Deslizar desde la tarjeta o las estadísticas no mueve nada; deslizar dentro de la franja mueve la lista de a una fila. Las otras filas no se ven.
- **Causa:** la pantalla no se desplaza: todo el encabezado va en un `View` fijo (`apps/client/app/(tabs)/wallet.tsx:1309`) y la `FlatList` del historial (`:1598`) se lleva lo que sobra de alto. En `uiautomator`, la pantalla es un `ScrollView` con `scrollable=false` y la lista un `ScrollView` de `[28,1317][692,1384]`.
- **Esperado:** el encabezado se desplaza junto con el historial (por ejemplo, dentro del `ListHeaderComponent` de la lista) y se pueden ver todos los movimientos.
- **Volver a probar:** abrir TriciCoin en el emulador de 360×800 y deslizar hacia arriba; leer los límites de la lista con `uiautomator dump` (el `ScrollView` del historial tiene que ocupar casi toda la pantalla, o la pantalla entera tiene que desplazarse).
- **Evidencia:** capturas antes y después de deslizar desde tres puntos distintos, iguales; y la lista de `[28,1317][692,1384]`.
- **Arreglado en #1269:** la tarjeta del saldo, las acciones, "Este mes" y los filtros pasaron a ser el encabezado de la lista (`ListHeaderComponent`). **Probado en el emulador:** al deslizar, el encabezado sube y el historial ocupa la pantalla.
- **Verificado el 2027-01-01 (TG-43)** en el emulador Android 15, 360 × 800, letra normal, pasajero con `master` `a158b75f4` y datos inventados: el historial se desliza con el saldo y se ven los 12 movimientos, hasta el último.

### R8-03 · Los filtros "Tipo de servicio" y "Método de pago" de Mis viajes se abren vacíos

- **Ronda 8, 2026-11-22.** Mis viajes → Filtros.
- **Qué pasa:** al tocar "Service type" (o "Tipo de servicio") la flecha se da vuelta, pero no aparece ninguna opción. Lo mismo con "Payment method". No se puede filtrar por servicio ni por método de pago. Los filtros de estado (Todos, Completados, Cancelados) sí funcionan.
- **Causa:** el menú es un `View` con `absolute top-10` (`packages/ui/src/HistoryFilters.tsx:125`) dentro de un `ScrollView horizontal` (`:255`). En Android el `ScrollView` recorta lo que sale de su alto, y el menú queda invisible.
- **Además, cuando se vea:** la lista de servicios (`apps/client/app/(tabs)/rides.tsx:473`) ofrece "Triciclo Premium", que está inactivo en `service_type_configs`, y no ofrece Confort (`auto_confort`, activo).
- **Esperado:** el menú con las opciones a la vista, y la lista de servicios igual a la de los servicios activos.
- **Volver a probar:** Mis viajes → Filtros → "Tipo de servicio", y una captura.
- **Evidencia:** capturas con "Service type ⌃" y "Payment method ⌃" abiertos y sin opciones; `dump --all` sin ningún `menuitem`.
- **Arreglado en #1269:** las opciones del filtro abierto se muestran debajo de la fila de filtros, no en un menú recortado (`HistoryFilters`, también en el historial del conductor). La lista de servicios es la de hoy (Triciclo, Moto, Moto Deportiva, Auto, Confort, Mensajería), "Mensajería" busca los envíos por `ride_mode` y "Mixto" se sumó a los pagos. **Probado en el emulador:** las dos listas se abren, "Moto" filtra y "Delivery" (en inglés) encontró un envío cancelado del 21/11.
- **Verificado el 2027-01-01 (TG-43)** en el emulador Android 15, 360 × 800, letra normal, pasajero con `master` `a158b75f4` y datos inventados: los dos filtros abren sus opciones sin recorte. Los servicios son los siete activos en producción, y «Moto» deja solo viajes en moto.

### R8-04 · Con más de $500, "Pagar con tarjeta" no hace nada visible

- **Verified in TG-43** [Android 14, `8cde30c28`](https://edua56621636.atlassian.net/browse/TG-43?focusedCommentId=13282) and [iPhone 17 simulator, `466a4f10`](https://edua56621636.atlassian.net/browse/TG-43?focusedCommentId=10640) both displayed the maximum and disabled card payment at 600 USD. This records the tested configuration only.
- **Ronda 8, 2026-11-22.** TriciCoin → Recargar → "Otro monto" = 600.
- **Qué pasa:** la vista previa dice "Pagas $618.00 USD (incluye $18.00 de comisión)" y "Acreditas 579,000 TriciCoin…", sin decir que el máximo es $500, y "Pagar con tarjeta" está habilitado. Al tocarlo no pasa nada a la vista: la hoja sigue igual. Se tocó dos veces y no se creó ningún pago (`payment_intents` de María sin filas nuevas).
- **Causa:** `submitRecharge` corta con el aviso "Monto inválido" cuando el monto pasa de `RECHARGE_LIMITS.customer.max` (`apps/client/app/(tabs)/wallet.tsx:925`), pero el aviso (`Toast`) se dibuja debajo del `Modal` de la hoja (`BottomSheet`, `:1644`) y no se ve. El botón solo se deshabilita por debajo del mínimo (`:1745`), y la vista previa solo avisa el mínimo.
- **Esperado:** la vista previa avisa "Máximo $500 USD por recarga" y el botón queda deshabilitado, igual que con el mínimo.
- **Volver a probar:** los pasos de arriba, sin pagar. Con 600 el código corta antes de crear el pago; con un monto válido el botón abre el pago de verdad.
- **Evidencia:** captura 0,6 s después de tocar "Pagar con tarjeta", sin aviso; `SELECT … FROM payment_intents WHERE user_id = <María> AND created_at > now() - interval '30 minutes'` vacío.
- **Arreglado en #1269:** `rechargeAmountIssue` decide el aviso y el botón: arriba de $500 la vista previa dice "Máximo $500 USD por recarga." y "Pagar con tarjeta" queda deshabilitado. **Probado en el emulador** con 600.

### R8-05 · La Ayuda contradice la regla de cancelación

- **Ronda 8, 2026-11-22.** Perfil → Ayuda → Preguntas frecuentes.
- **Qué pasa:**
  - "¿Cómo cancelo un viaje?": "La primera cancelación del día es gratis; las siguientes pueden tener penalización."
  - "El conductor no llegó, ¿qué hago?": "Si el conductor no aparece, puedes cancelar sin penalización y solicitar otro viaje."
- **Causa:** los textos (`packages/i18n/src/locales/*/common.json`, `profile.faq_a3` y `profile.faq_a5`) son de antes de 00372–00374. `cancel_ride` no baja la calificación mientras se busca conductor ni en los 120 s después de que acepta. Pasado eso, la primera cancelación tardía de 24 horas no cuenta y las siguientes bajan la calificación. Los únicos motivos que nunca cuentan son `no_show`, `passenger_no_show`, `passenger_gone`, `breakdown`, `safety` y `emergency`: el pasajero que cancela porque el conductor no llega (`driver_delay`) sí recibe la marca. Es el mismo problema que R2-02 y R2-04, en la Ayuda.
- **Esperado:** la regla actual, sin prometer "sin penalización" cuando la hay.
- **Volver a probar:** abrir las dos preguntas y leerlas con `dump`.
- **De paso:** la respuesta 4 dice que se recarga "con tarjeta o transferencias" (en la app solo hay tarjeta), y la 10 manda a "Perfil > Configuración" (la pantalla se llama "Ajustes").
- **Arreglado en #1269:** las respuestas 3 y 5 dicen la regla de `cancel_ride` sin fijar minutos (la ventana depende del servicio: 120 s, 180 s en Mensajería) y mandan a la hoja de cancelar, que avisa si cuenta. La 4 ya no menciona transferencias, y la pantalla de ajustes se titula "Configuración", como la fila que la abre. **Probado en el emulador.**
- **Verificado el 2027-01-01 (TG-43)** en el emulador Android 15, 360 × 800, letra normal, pasajero con `master` `a158b75f4` y datos inventados: las dos respuestas dicen la regla actual y ninguna promete cancelar sin que cuente.

### R8-06 · "Método de pago predeterminado" cambia con cada toque

- **Verified in TG-43** [iPhone 17 simulator, `466a4f10`](https://edua56621636.atlassian.net/browse/TG-43?focusedCommentId=10640) opened the payment list without changing the default. [Android 14, `8cde30c28`](https://edua56621636.atlassian.net/browse/TG-43?focusedCommentId=13282) also displayed the current choice.
- **Ronda 8, 2026-11-22.** Perfil → Ajustes (en portugués: "Método de pagamento padrão").
- **Qué pasa:** cada toque pasa al método siguiente (TriciCoin → Mixto → Efectivo → TriciCoin) y lo guarda en la cuenta al instante, sin mostrar las opciones. Quien toca para ver qué hay deja cambiado el método de los viajes siguientes (desde R2-11 el viaje arranca con este método). Es el caso de R2-13, que ya se arregló para el idioma.
- **Causa:** `togglePaymentMethod` (`apps/client/app/profile/settings.tsx:167`) recorre `PAYMENT_CYCLE`.
- **Esperado:** una lista para elegir, como la del idioma.
- **Volver a probar:** tocar la fila una vez y ver si aparece una lista. Si cambia, volver a tocar hasta dejar el valor de antes.
- **Evidencia:** dos vueltas completas; con un solo toque, `customer_profiles.default_payment_method` pasó a `mixed`. Quedó otra vez en `tricicoin`. `customer_profiles.updated_at` no cambia con estas escrituras (sigue en 2026-06-07).
- **Arreglado en #1269:** la fila abre una lista (Efectivo, TriciCoin, Mixto) con el actual marcado; elegir guarda una sola vez y avisa si falla. **Probado en el emulador:** el toque solo abre la lista, y elegir el mismo método no mandó ninguna escritura (registros de la API).

### R8-07 · La tarjeta del saldo tiene un rectángulo con bordes duros

- **Ronda 8, 2026-11-22.** Inicio y TriciCoin, tema claro.
- **Qué pasa:**
  - **Inicio:** arriba a la derecha de "SALDO DISPONIBLE" hay un rectángulo rosado liso que corta la tarjeta y termina a dos tercios del alto, con una esquina redondeada en el medio.
  - **Billetera:** el brillo naranja termina en una línea vertical recta arriba de la tarjeta, y a la izquierda queda un rectángulo blanco.
- **Causa:**
  - **Inicio:** el "brillo radial" es un `View` de color plano de 140 px (`packages/ui/src/BalanceHeroCard.tsx:102`).
  - **Billetera:** es un `LinearGradient` dentro de un cuadrado de 180 × 180 (`apps/client/app/(tabs)/wallet.tsx:1345`) que todavía no llegó a transparente en su borde izquierdo.
- **Esperado:** un brillo que se desvanece sin bordes.
- **Volver a probar:** captura del inicio y de TriciCoin en tema claro, y mirar la tarjeta del saldo.
- **Arreglado en #1269:** en el inicio, 16 anillos concéntricos muy tenues en vez del bloque plano (sin dependencias nuevas en `packages/ui`); en la billetera, el degradado cubre toda la tarjeta. **Probado en el emulador:** con el contraste aumentado no se ve ningún borde ni escalón.
- **Verificado el 2027-01-01 (TG-43)** en el emulador Android 15, 360 × 800, letra normal, pasajero con `master` `a158b75f4` y datos inventados: sin rectángulos en el inicio ni en TriciCoin, en tema claro, tampoco con el contraste de la captura aumentado.

### R8-08 · Con el viaje en curso, el chat ofrece "Ya salgo" y "Espera un momento"

- **Reopened in TG-43** [iPhone 17 simulator, iOS 27.2](https://edua56621636.atlassian.net/browse/TG-43?focusedCommentId=13958), rider build 1.8.1 (1), Spanish. With a different ride cached, the three pickup replies appeared until the chat status request returned. Only the thank-you reply remained after the in-progress response. Simulated route, no live push. [Reproduction and retest plan](../superpowers/plans/2026-12-21-tg449-pending-rider-replies.md).
- **Severity** Minor.
- **Jira** [TG-449](https://edua56621636.atlassian.net/browse/TG-449).
- **Ronda 8, 2026-11-22.** Viaje `5f7ffc10` de María con QA Moto, chat abierto con el viaje aceptado y otra vez en curso. Ya lo había anotado la ronda 6 en el teléfono.
- **Qué pasa:** en los dos estados, las respuestas rápidas son "5 minutos más", "Ya salgo" y "Espera un momento". Con la persona ya arriba de la moto no tienen sentido.
- **Causa:** `getQuickRepliesForRole('rider')` (`packages/utils/src/chatQuickReplies.ts`) filtra solo por rol y el chat (`apps/client/app/chat/[rideId].tsx:98`) no le pasa el estado del viaje.
- **Esperado:** las respuestas de espera solo antes de la recogida. Con el viaje en curso, otras (por ejemplo, "Gracias").
- **Volver a probar:** abrir el chat con el viaje aceptado y después en curso, y hacer `dump`.
- **Arreglado en #1269:** `getQuickRepliesForRole(rol, estado)` saca las respuestas de antes de la recogida cuando el viaje está en curso, en el destino o cerrado. Lo pasan el chat del pasajero, el del conductor y el de la web (que lee el estado cada 20 s). **Probado en el emulador** con QA Moto: aceptado, "5 minutos más", "Ya salgo" y "Espera un momento"; en curso, solo "¡Gracias!".
- **Verificado el 2027-01-01 (TG-43)** en el emulador Android 15, 360 × 800, letra normal, pasajero con `master` `a158b75f4` y datos inventados: aceptado y en la recogida, «5 minutos más», «Ya salgo» y «Espera un momento»; en curso, solo «¡Gracias!». Con la lectura del viaje demorada 15 s y otro viaje en memoria (el caso de TG-449), solo «¡Gracias!» durante la espera y después.

### R8-09 · El aviso de la parada dice CUP y "según la ruta real", y se cobra el estimado

- **Ronda 8, 2026-11-22.** El mismo viaje en curso → "Agregar parada" → Coppelia. Ya lo había anotado la ronda 6 en el teléfono.
- **Qué pasa:** la confirmación dice "Tarifa adicional estimada +403 CUP" y "Es una estimación. El total final se calcula según la ruta real.". El viaje va en TRC ("Tarifa estimada 2,571 TRC"), y `complete_ride_and_pay` cobró 2.974, exactamente 2.571 + 403, con `strict_parity_applied: true`: la ruta real no cambia nada. En la ronda 6 pasó lo mismo (3.140 + 402 = 3.542).
- **Esperado:** el recargo en la moneda del viaje, y un texto que diga lo que pasa: se suma ese monto al precio acordado.
- **Volver a probar:** agregar una parada en un viaje en curso, leer la confirmación con `dump` y comparar el cobro final con el estimado más el recargo.
- **Arreglado en #1269:** el recargo sale en TRC si el viaje se paga con TriciCoin, y la nota dice "Este monto se suma a la tarifa del viaje." Si el cálculo falla, la hoja lo dice en vez de mostrar "+0". En la app y la web. **Probado en el emulador:** Coppelia en un viaje en curso con TriciCoin muestra "+403 TRC" y la nota nueva.
- **Verificado el 2027-01-01 (TG-43)** en el emulador Android 15, 360 × 800, letra normal, pasajero con `master` `a158b75f4` y datos inventados: en un viaje en curso con TriciCoin, «+403 TriciCoin» y «Este monto se suma a la tarifa del viaje.». No se comparó con un cobro real. Las pantallas de la división dicen CUP a propósito.

### R8-10 · "Viaje completado · Pago: $2.974 CUP"

- **Ronda 8, 2026-11-22.** Notificación al terminar el viaje `5f7ffc10`, pagado con TriciCoin.
- **Qué pasa:** el push dice "Pago: $2.974 CUP. ¡Gracias por viajar con TriciGo!". Lleva un signo de dólar delante de un monto en CUP, usa punto de miles (la app usa coma: "2,974 TRC") y dice CUP aunque se pagó con TriciCoin. Sale igual en los últimos 6 viajes completados de María (`notifications`), en efectivo y con TriciCoin. Con la app en inglés o portugués llega en español.
- **Causa:** `notify_ride_status_change` arma el texto fijo: `'Pago: $' || replace(to_char(NEW.final_fare_cup, 'FM999,999,999'), ',', '.') || ' CUP. …'`.
- **Esperado:** el mismo formato que la pantalla "Viaje completado" ("2,974 TRC", o "CUP" si fue en efectivo), sin el "$".
- **Arreglado en #1270 (migración 00699):** el push dice "Pago: 2,974 TRC. ¡Gracias por viajar con TriciGo!" en un viaje pagado con TriciCoin y "CUP" en cualquier otro. Sale al confirmar la transacción, desde el trigger diferido `trg_push_ride_completed`, así un viaje que `complete_ride_and_pay` pasa a `mixed` por falta de saldo también dice CUP. El texto sigue en español, como todos los pushes de esa función. Aplicada en prod el 2026-11-23.
- **Volver a probar:** terminar un viaje y leer la notificación con `adb shell dumpsys notification --noredact`, o la fila en `notifications`. Probar también un viaje TriciCoin sin saldo: tiene que decir CUP.
- **Verificado el 2027-01-01 (TG-43)** con datos de producción, solo lectura. Un push real no llega al emulador, así que se leyeron las filas de `notifications`: desde la 00699 son 75 al pasajero y ninguna lleva «$». La función viva escribe «TriciCoin» si el viaje se pagó así y «CUP» en los demás.

### R9-01 · "Dividir tarifa" no se puede abrir desde la app

- **Ronda 9, 2026-11-23.** Pixel 6a con la app de Play 1.8.0 y la OTA de producción `01a2065d` (master `34e6130b`), una pasajera de prueba y QA Auto. Viaje `845c7811` (Auto, TriciCoin).
- **Qué pasa:** en ningún estado del viaje aparece "Dividir tarifa". Aceptado: "Compartir viaje", la ruta, "Tarifa estimada 4,120 TRC" y "Cancelar viaje". En curso: lo mismo y "Agregar parada". Tampoco aparece en la selección de servicio antes de pedir. `find "Dividir"` → `not found`.
- **Causa:**
  - El botón y `FareSplitSheet` están solo en `ReviewingView` (`apps/client/app/(tabs)/index.tsx:5175-5214`), que se dibuja con `flowStep === 'reviewing'` (`index.tsx:1981`). Nada pone ese paso: `a298a627` (2026-04-19) quitó el último `setFlowStep('reviewing')`, cuando el pedido pasó a mostrar los precios en la misma pantalla.
  - Además, el botón pide `activeRide?.id`, que antes de pedir el viaje no existe.
  - `RideActiveView` se suscribe a `ride_splits` (`RideActiveView.tsx:479-513`) pero no dibuja los invitados ni "Tu parte".
  - El botón se ofrecía también con el viaje `in_progress`, y la política `split_insert` solo deja invitar en `searching`, `accepted`, `driver_en_route` y `arrived_at_pickup`.
  - En producción hay una sola fila en `ride_splits`: la de esta ronda.
- **Esperado:** poder invitar a alguien a dividir un viaje con TriciCoin mientras el servidor lo acepta, y ver en la pantalla del viaje quién aceptó y cuánto paga cada uno.
- **Para decidir:** la hoja busca al invitado con `walletService.findUserByPhone`, que valida con `cubanPhoneSchema` (`FareSplitSheet.tsx:71-78`). Con un número de otro país dice "Usuario no encontrado", así que QA Pasajero (+1 202 555 0140) no se puede invitar desde la app. Es lo mismo que R5-01 dejó abierto para el regalo por teléfono.
- **Arreglado en #1273:** el botón y `FareSplitSheet` pasaron a `RideActiveView`, en una tarjeta debajo de la tarifa, y se borró el bloque de `ReviewingView`. Decide `canInviteToSplit` (`packages/utils/src/fareSplit.ts`): viaje con TriciCoin en `searching`, `accepted`, `driver_en_route` o `arrived_at_pickup`, lo mismo que acepta `split_insert`. La tarjeta muestra "Tu parte" (`requesterShareTrc`) y cada invitado con "Aceptado" o "Pendiente" y su parte; cuando el viaje empieza quedan a la vista, sin el botón, y la hoja se cierra sola. La lista se vuelve a leer con cada cambio de estado del viaje, así una invitación rechazada no queda como "Pendiente". Mientras busca chofer se ve `SearchingView`, que no tiene la tarjeta: el botón aparece desde que un chofer acepta. Si el viaje arranca justo cuando se invita, la hoja dice "El viaje ya empezó: ya no puedes invitar a nadie a dividir." en vez de "Error". Los números de otros países siguen sin poder invitarse (queda para decidir). Sin probar en un teléfono todavía.
- **Volver a probar:** pedir un viaje con TriciCoin, que QA Auto lo acepte por SQL (`accept_ride_v2`) y buscar el botón en cada estado. En las pantallas del viaje `dump` falla: captura.
- **Para seguir la prueba,** la invitación se creó por SQL como la pasajera, igual que `rideService.createSplitInvite` (`is_split = true` y una fila en `ride_splits`), y QA Pasajero la aceptó por SQL. El servidor le puso 50 %.
- **Verificado el 2027-01-01 (TG-43)** en el emulador Android 15, 360 × 800, letra normal, pasajero con `master` `a158b75f4` y datos inventados: «Dividir tarifa» aparece en un viaje con TriciCoin aceptado y en la recogida; en curso y en efectivo, no. Se abrió la hoja y no se invitó a nadie. La hoja muestra la tarifa en CUP a propósito, en la app y en la web: no es un error.

### R9-02 · Viaje dividido con un invitado sin saldo: el resumen dice otra cosa que el cobro

- **Verified in TG-43** [iPhone 17 simulator, `466a4f10`](https://edua56621636.atlassian.net/browse/TG-43?focusedCommentId=10640) showed the two equal shares in TRC for the requester and cash for the guest without funds, matching the recorded settlement.
- **Ronda 9, 2026-11-23.** "Viaje completado" del viaje `845c7811` (4.120 TRC, 50 % para QA Pasajero, que aceptó con 0 de saldo).
- **Qué pasa:** la pantalla dice "Pagado: 2,060 CUP con TriciCoin + 2,060 CUP en efectivo" y, debajo, en "Dividir tarifa": "Tú · 4,120 TRC" y "QA Pasajero ✓ Pagado · 0 TRC". En la base:
  - a la pasajera se le descontaron 2.060, y a QA Pasajero 0, con un asiento de 0 en su historial ("Pago parcial viaje #845c7811");
  - el viaje quedó `mixed`, con `cash_amount_cup = 2060`;
  - la fila del invitado quedó `amount_trc = 0` y `payment_status = paid`.

  Nadie le avisó a quien pidió el viaje que la parte del invitado se cobraba en efectivo, ni al invitado que no tenía saldo.
- **Causa:** "Tú" se calcula como la tarifa menos los `amount_trc` de los invitados (`RideCompleteView.tsx:515`), y con `amount_trc = 0` no resta nada. "✓ Pagado" sale de `payment_status`, que `complete_ride_and_pay` pone en `paid` aunque el monto sea 0 por falta de saldo (00637 pasa esa parte a efectivo).
- **Esperado:** "Tú · 2,060 TRC" y la parte del invitado como "2,060 en efectivo", no "✓ Pagado · 0".
- **Para decidir:**
  - si se avisa a quien pidió el viaje que la parte del invitado se cobra en efectivo;
  - si alguien sin saldo puede aceptar la invitación, o se le avisa al aceptar;
  - si el servidor debería marcar esa parte como efectivo en vez de `paid`. Es un cambio en `complete_ride_and_pay` y necesita la revisión cruzada de dinero.
- **Arreglado en #1273:** las filas de "Dividir tarifa" en "Viaje completado" salen de `completedSplitBreakdown` (`packages/utils/src/fareSplit.ts`), con las mismas cuentas que `complete_ride_and_pay`: la parte de cada invitado que aceptó es `ROUND(tarifa × share_pct / 100)`; lo que `amount_trc` no cubre se muestra en efectivo ("En efectivo · 2,060 CUP", o "Parte en efectivo" con la parte de la billetera y "+ … en efectivo"); "Tú" es `requesterShareTrc` sobre las invitaciones aceptadas, más la propina, que paga solo quien pidió el viaje. Una invitación sin responder no aparece: su parte la pagó quien pidió el viaje. Si a quien pidió el viaje tampoco le alcanzó el saldo, su fila muestra su propia parte en efectivo: lo que queda de `cash_amount_cup` después del efectivo de los invitados. No cambia el servidor ni los avisos (queda para decidir). Sin probar en un teléfono todavía.
- **Volver a probar:** un viaje con TriciCoin con un invitado al 50 % sin saldo (por SQL, como en R9-01). Completarlo como QA Auto con `complete_ride_and_pay`, leer "Viaje completado" con `dump` y comparar con:
  ```sql
  SELECT share_pct, amount_trc, payment_status FROM ride_splits WHERE ride_id = '<viaje>';
  SELECT payment_method, cash_amount_cup, final_fare_cup FROM rides WHERE id = '<viaje>';
  ```
- **No probado:** el invitado que paga con su billetera. Para darle saldo a QA Pasajero había que regalárselo, y el regalo ya no se podía devolver entero.

### R9-03 · TriciCoin y Mis viajes no se actualizan al volver a la pestaña

- **Ronda 9, 2026-11-23.** Pestañas TriciCoin y Mis viajes, dos veces cada una.
- **Qué pasa:**
  - **TriciCoin:** después de mandar un regalo de 200, la pestaña siguió en "5,794 TC" y sin la fila del regalo, con el inicio ya en 5,594. Cambiar a Inicio y volver no la actualizó; deslizar hacia abajo sí. Cuando QA Pasajero devolvió el regalo por SQL, llegó el push "Recibiste un regalo" y el inicio pasó a 5,794, pero TriciCoin siguió en 5,594.
  - **Mis viajes:** el viaje dividido recién terminado, y después el cancelado, aparecieron recién al deslizar.
- **Causa:** en las dos pantallas, la versión web se actualiza al volver y la nativa no. Es la clase "stale-on-mount" de `CLAUDE.md`.
  - En `apps/client/app/(tabs)/wallet.tsx`, `useFocusEffect` y el aviso de `AppState` están solo en `WebWalletScreen` (líneas 289-305). `NativeWalletScreen` (desde la línea 616) carga una sola vez.
  - En `apps/client/app/(tabs)/rides.tsx`, `useRefreshOnFocus` está en `WebRidesScreen` (línea 162) y no en `NativeRidesScreen` (desde la línea 452).
- **Esperado:** que se actualicen al volver a la pestaña, como el inicio.
- **Arreglado en #1277:** las dos pestañas nativas vuelven a leer sus datos al recibir el foco y al volver la app al frente, sin tapar la pantalla, y releen todas las páginas que ya muestran. Una respuesta vieja que llega tarde no pisa una más nueva. De paso se arregló "Cargar más" de la billetera, que pedía la página equivocada, y deslizar en Mis viajes ya no vacía "VIAJES PROGRAMADOS". Lo cubre `apps/client/src/__tests__/tabsRefreshOnFocus.test.ts`.
- **Volver a probar:** con TriciCoin abierta, mandar un regalo, volver y leer el saldo con `dump`. Comparar con `SELECT balance FROM wallet_accounts WHERE user_id = '<cuenta>' AND account_type = 'customer_cash'`. Con Mis viajes abierta, terminar o cancelar un viaje y volver.
- **Evidencia:** TriciCoin `#28 "5,594 TC"` con la base en 5794 y el inicio en `SALDO DISPONIBLE, 5,794, TC`, dos veces.
- **Verificado el 2027-01-01 (TG-43)** en el emulador Android 15, 360 × 800, letra normal, pasajero con `master` `a158b75f4` y datos inventados: al volver a la pestaña cambian el saldo, el historial y Mis viajes, sin deslizar.

### R9-04 · En un teléfono con la hora puesta a mano, las horas que calcula la app salen una hora adelantadas

- **Ronda 9, 2026-11-23.** Envío `3d80b6a7` en curso. El reloj del teléfono marcaba 1:27, faltaba ~1 min y la app decía "Llegas ~2:28 a. m.".
- **Qué pasa:** el 2026-11-01 se apagó la hora automática del Pixel y se adelantó el reloj a mano, porque Android tiene la regla vieja de Cuba (UTC−5 desde el 1/11). El reloj se ve bien, pero la hora UTC del teléfono quedó 59 min adelantada. La app calcula con `Date.now()` y formatea en `America/Santo_Domingo` (UTC−4), así que muestra una hora de más. Las horas que vienen del servidor salen bien ("Creado 01:21").

  | Teléfono | UTC del teléfono | Reloj que ve la persona | La app |
  |---|---|---|---|
  | Hora automática, regla vieja | correcta | una hora atrasado | bien (R6-05) |
  | Hora puesta a mano | una hora adelantada | bien | una hora adelantada |

- **Causa:** `cubaTimeZone()` (`packages/utils/src/date.ts:23-29`) arregla la zona horaria y supone que la UTC del teléfono es correcta. Lo usa `formatArrivalTime`, y todo lo que formatea a partir de `Date.now()` hereda el error.
- **El desfase ya se mide:** `packages/api/src/serverClock.ts` (#1181, 2026-11-01) lo calcula con la cabecera `Date` de cada respuesta de Supabase y da `serverNowMs()`. Lo usan la app del conductor y `ride.service`, pero no las horas que muestra la app del pasajero.
- **Esperado:** la hora real de Cuba en los dos tipos de teléfono.
- **Volver a probar:** en un Android con zona `America/Havana` y la regla vieja, apagar la hora automática, adelantar el reloj una hora y abrir un viaje en curso. Para ver el desfase: `adb shell settings get global auto_time` (da `0`) y `adb shell dumpsys time_detector | grep "origin=manual"`.
- **Evidencia:** `dumpsys time_detector` registra un ajuste manual el 2026-11-01 a las 13:08 UTC de +3.549 s, y el log de la app traía `06:36:34Z` cuando eran las 05:36 UTC. En pantalla se vio una vez.
- **Además:** las horas que la app manda con hora propia (`recorded_at` de los puntos del viaje) también se corren. Lo que se cobra ya usa la hora del servidor (00659).
- **Lo que decide el servidor (#1319 y los commits que quedaron fuera de él):** los viajes programados que todavía no llegaron los elige la base con su propio reloj (`getScheduledRides` pide `scheduled_at > now`), en la app y en la web, también antes de la primera respuesta. El aviso "Posición desactualizada" no usa la hora del punto, que es del teléfono del conductor: el servidor dice cuántos segundos hace que supo de él (`get_driver_position_v2`, 00741), y hasta que se aplique la 00741 el aviso sigue como antes. Lo cubren `ride.test.ts`, `server-clock-display.test.ts`, `rideActive.screen.test.tsx`, `useDriverPosition.test.tsx` y `supabase/tests/00741`.
- **Lo que se ve sigue el reloj del teléfono (decidido el 2026-12-10):** la hora de llegada, "hace 5 min", "Hoy"/"Ayer" y los segundos de "N conductores evaluando · N s", en la app del pasajero y en la web. #1319 las corregía con `serverNowMs()`, el reloj del teléfono más el desfase que da la cabecera `Date` de cada respuesta. Esa cabecera tiene la edad de la respuesta, y la revisión de #1319 encontró que la hora quedaba mal hasta la próxima respuesta rápida: una respuesta vieja, con el teléfono 30 min 10 s atrasado, devolvía los segundos de una ronda ya terminada; atrasar la hora con un pedido abierto y el teléfono dormido corría la llegada media hora; y después de acertar la hora, 31 min dormido traían la corrección vieja. Cada arreglo encontró casos nuevos, así que se quitó: en un teléfono con la UTC una hora adelantada, "Llegas ~" sale otra vez una hora tarde y la ronda no muestra los segundos. Lo cubren `phoneClockTimes.test.ts`, `tripProgressPhoneClock.test.tsx`, `rideActive.screen.test.tsx`, `searching.screen.test.tsx`, `phoneClock.test.ts` (web) y `qaRound9.test.ts`. Sin probar en un teléfono. Los `recorded_at` que manda la app quedan como estaban.

### R9-05 · En un envío, la app le habla al remitente como si viajara y no muestra la entrega

- **Ronda 9, 2026-11-23.** Envío `3d80b6a7` (Auto, efectivo, destinatario de ficción "QA Destinatario" con +1 202 555 0199), sin "Acompaño el envío".
- **Qué pasa:**
  - **En curso:** "Llegando a destino · Estás a ~2 minutos de tu destino" y "En viaje · Llegas ~…".
  - **En destino:** "En destino · Llegaste a tu destino".
  - **Notificaciones**, push y locales: "Viaje iniciado · Tu viaje ha comenzado. ¡Disfruta el trayecto!", "Llegaste a tu destino · Tu conductor ha llegado al punto de destino" y "Viaje completado · Pago: $4.120 CUP. ¡Gracias por viajar con TriciGo!" (el formato del monto es R8-10).
  - **Al terminar:** "Viaje completado", la tarifa y "¿Cómo fue tu experiencia con QA?". No dice que se entregó, a quién, ni que el código se validó.
  - **Mis viajes:** el detalle no muestra la entrega (destinatario, código, foto) y la lista no distingue el envío de un viaje.

  Lo que sí está bien: la tarjeta "Comparte con el destinatario" con el código mientras dura el envío, y el código es el que valida el servidor.
- **Causa:**
  - `RideCompleteView.tsx` no mira `ride_mode`.
  - Los textos de estado de `RideActiveView.tsx` (`statusMessage`, línea 957) son solo los del pasajero.
  - `app/ride/[id].tsx` muestra el bloque del envío solo mientras está activo (`isCargoActive`, línea 212).
  - En producción, `notify_ride_status_change` no menciona `ride_mode`.
- **Esperado:** textos de envío ("Tu paquete va en camino", "Tu paquete llegó", "Entregado a …") y, al terminar y en el detalle, la prueba de entrega.
- **Para decidir:** los textos, y si el push del servidor va en una migración aparte. Esa función ya perdió casos por copiar un cuerpo viejo (00124): partir de `pg_get_functiondef`.
- **Volver a probar:** pedir un envío con un destinatario de ficción y avanzarlo como QA Auto (los pasos están en las notas de la ronda 9). Leer cada pantalla y `adb shell dumpsys notification --noredact` con la app en segundo plano.
- **Arreglado en #1276, la parte de la app:** `rideCopyKey` (`apps/client/src/lib/deliveryCopy.ts`) cambia cada texto `ride.*` por su variante `delivery_trip.*` en un envío (`ride_mode = 'cargo'`), también cuando el remitente acompaña el envío. La usan la pantalla del viaje, los avisos de proximidad y de llegada, las notificaciones locales, el final del viaje y el recordatorio de calificación. `DeliveryProofCard` muestra a quién se entregó, a qué hora se confirmó el código y la foto, al final y en el detalle. Mis viajes marca "Envío" y "Entregado". Los textos, en es, en y pt, están en `docs/superpowers/plans/2026-11-23-r9-05-delivery-copy.md`.
- **Probado en el Samsung con el código de `fix/qa-r9-05` (envío `afecddad`, María, QA Auto por SQL, efectivo):** en curso, "En camino · 4/5" (después de la revisión de zona, ese paso dice "Paquete en camino" para que no se confunda con el 2/5), "Tu paquete va en camino" y "Llega ~1:29 p. m."; en el destino, "Entregando · 5/5" y "Tu paquete llegó al destino"; las notificaciones locales "Tu paquete va en camino · El conductor recogió tu paquete y va al destino." y "Tu paquete llegó al destino · El conductor está entregando tu paquete"; al terminar, "Paquete entregado", la tarjeta "Entrega" con "Entregado a QA Destinatario", "Código confirmado a las 13:21" y la foto, y "¿Cómo fue el envío con QA?"; en Mis viajes, "Hoy · Envío" y "ENTREGADO", y el detalle con la misma tarjeta. El aviso de proximidad de la app no saltó con las posiciones puestas por SQL; su texto lo cubre `proximityMessage.test.ts`.
- **El servidor, en #1279 (00702, aplicada en producción el 2026-11-23):** `notify_ride_status_change` y `check_proximity_notification` miran `ride_mode`. En un envío, el remitente recibe "Tu paquete va en camino", "Tu paquete está por llegar", "Tu paquete llegó al destino" y "Paquete entregado · Pago: … ¡Gracias por enviar con TriciGo!". "Conductor asignado", "Viaje cancelado", los avisos cerca de la recogida y los push del conductor no cambian. Probado en producción, en un bloque revertido, con QA Pasajero y QA Moto: un envío completo da esos textos, y un viaje de pasajero da los mismos de antes.
- **Falta:** el OTA del pasajero (los textos de la app llegan con él), y el SMS de "Viaje completado" y el aviso a los contactos de confianza al terminar un envío, que siguen hablando de un viaje (en una sesión aparte).
- **Verificado el 2027-01-01 (TG-43)** en el emulador Android 15, 360 × 800, letra normal, pasajero con `master` `a158b75f4` y datos inventados: en camino, en destino y «Paquete entregado», con a quién, a qué hora y la foto, al terminar y en el detalle. No se probaron las notificaciones. Aparte, «Toca para copiar» sale cortado: TG-511.

### R9-06 · Formulario del envío: vehículos, categorías y "Nombre" fijos en español

- **Ronda 9, 2026-11-23.** Selección de servicio → Mensajería, con la app en English.
- **Qué pasa:** lo demás sale en inglés ("Delivery details", "Delivery vehicle", "Recipient", "Category", "Request delivery"). Pero los vehículos dicen "Moto", "Triciclo", "Auto" y "Confort", el campo del destinatario dice "Nombre", y las categorías "Documentos", "Alimentos", "Paquete pequeño", "Paquete grande" y "Frágil" (esta queda fuera de la pantalla).
- **Causa:** textos fijos en `apps/client/app/(tabs)/index.tsx`: los vehículos en la línea 4188 (`vLabel`), el campo en la 4227 (`placeholder="Nombre"`) y las categorías en la 4248 (`catLabels`).
- **Esperado:** en el idioma elegido, también en portugués.
- **Arreglado en #1277:** los vehículos usan las claves de `service_type`, y las categorías y el campo del destinatario tienen claves `delivery.*` nuevas en es, en y pt.
- **Volver a probar:** con la app en `en` y en `pt`, `dump` del formulario de Mensajería.
- **Evidencia:** `#91 "Moto"`, `#93 "Triciclo"`, `#100 "Nombre"`, `#106 "Documentos"` y `#110 "Paquete pequeño"`, junto a `#89 "Delivery vehicle"` y `#102 "Category"`.
- **Verificado el 2027-01-01 (TG-43)** en el emulador Android 15, 360 × 800, letra normal, pasajero con `master` `a158b75f4` y datos inventados: el formulario entero en inglés y en portugués.

### R9-07 · Lector de pantalla: la categoría elegida del envío no se anuncia

- **Ronda 9, 2026-11-23.** Formulario de Mensajería con "Documentos" elegido (resaltado en naranja).
- **Qué pasa:** en el XML de `uiautomator`, "Documentos" tiene `selected="false"`, como las otras categorías. En la misma pantalla, el vehículo elegido y el pago tienen `selected="true"`. Pasó en dos aperturas.
- **Causa:** el `Pressable` de las categorías (`index.tsx:4257`) no tiene `accessibilityRole` ni `accessibilityState`. El de los vehículos sí (líneas 4206-4207).
- **Esperado:** la categoría elegida con `selected="true"`, como el vehículo (R6-03 lo arregló para el servicio y el pago).
- **Arreglado en #1277:** las categorías son botones con estado de seleccionado, como los vehículos.
- **Volver a probar:** elegir una categoría y buscar su nodo en `adb shell uiautomator dump`.
- **Verificado el 2027-01-01 (TG-43)** en el emulador Android 15, 360 × 800, letra normal, pasajero con `master` `a158b75f4` y datos inventados: la categoría tocada queda con `selected="true"`, y solo esa.

### R9-08 · "Feature not available" en inglés en objeto perdido y disputa

- **Ronda 9, 2026-11-23.** Con la app en español, se abrieron `tricigo://ride/lost-item/<viaje>` y `tricigo://ride/dispute/<viaje>` con `adb shell am start -a android.intent.action.VIEW -d …`.
- **Qué pasa:** las dos pantallas dicen solo "Feature not available".
- **Causa:** texto fijo en `apps/client/app/ride/lost-item/[rideId].tsx:48` y `apps/client/app/ride/dispute/[rideId].tsx:57`. Se muestra porque `lost_and_found_enabled` y `formal_disputes_enabled` están apagados en producción desde marzo.
- **Esperado:** el texto en el idioma de la app.
- **Arreglado en #1277:** las dos pantallas usan `common:errors.feature_unavailable`.
- **Volver a probar:** los dos `am start` y `dump`.
- **Verificado el 2027-01-01 (TG-43)** en el emulador Android 15, 360 × 800, letra normal, pasajero con `master` `a158b75f4` y datos inventados: objeto perdido y disputa, con las dos funciones apagadas, en español, inglés y portugués, con el botón de soporte.

### R9-09 · Un regalo recibido no aparece en el historial de quien lo recibe

- **Ronda 9, 2026-11-23**, visto al probar la rama de R9-03 en el Samsung con María.
- **Qué pasa:** QA Pasajero le devolvió a María un regalo de 200 TC por SQL con `send_gift`. El saldo de TriciCoin pasó a 37,010, pero el historial no muestra el movimiento, ni al volver a la pestaña ni deslizando hacia abajo.
- **Causa:** la política `lt_select` de `ledger_transactions` es `(created_by = auth.uid()) OR is_admin()`. Un regalo es una sola transacción que crea quien lo manda, así que quien lo recibe no la puede leer, aunque su propio `ledger_entries` esté en ella. Por lo mismo, la lista nunca muestra los ajustes por tipo de cambio (`fx_revaluation`, que crea la cuenta de plataforma): María tiene 89 y no se ve ninguno. Como SQL actuando como María, la transacción del regalo no aparece y la de su propio envío sí.
- **Esperado:** quien recibe un regalo lo ve en su historial, con la nota.
- **Para decidir:** si los ajustes por tipo de cambio también se muestran, o se siguen ocultando a propósito. Cambiar la política toca un área de revisión (acceso a datos de dinero) y necesita la revisión cruzada.
- **Volver a probar:** mandarle un regalo a una cuenta de prueba y mirar su historial; en la app que trae #1546, en TriciCoin → Regalos.
- **Arreglado:** la política no cambió. El historial ya no lee `ledger_transactions`: lee `get_my_wallet_movements` (00778, #1546) y, si no está, `get_my_wallet_transactions` (00729, #1405). Las dos devuelven todo movimiento de la propia billetera, lo haya creado quien lo haya creado, con la nota del regalo. También salen los ajustes por tipo de cambio, en Ajustes. Comprobado el 2026-12-25 en el código, con el ensayo de la 00778 (un regalo recibido, con su nota) y las dos funciones presentes en producción; falta verlo en un teléfono. Una app anterior a #1405 sigue leyendo la tabla.
- **Verificado el 2027-01-01 (TG-43)** en el emulador Android 15, 360 × 800, letra normal, pasajero con `master` `a158b75f4` y datos inventados: un regalo recibido sale en el historial con su nota. Aparte, `get_my_wallet_movements`, leída en producción como QA Pasajero, devuelve sus tres regalos recibidos.

### TG-510 · Desde La Habana, «reparto bahia» no muestra el Reparto Bahía

- **Gravedad:** media. Se puede marcar el punto en el mapa.
- **Jira:** [TG-510](https://edua56621636.atlassian.net/browse/TG-510).
- **Al volver a probar TG-43, 2027-01-01.** Emulador Android 15, pasajero con `master` `a158b75f4`, GPS en El Capitolio. Tres de tres veces: dos sin historial y una con dos recientes.
- **Qué pasa:** salen Hostal Morro_Bahia, BAHIA Rooftop, Bahia, «Reparto» (una calle de Plaza), Restaurante La Bahia y Policlínico del Bahía. El barrio no está, aunque `search_pois_smart` con ese punto lo devuelve primero, a 5,1 km, y la app lo muestra al buscar «reparto electrico».
- **Causa:** `capSearchResults` (`packages/utils/src/addressSearch.ts`) rescata nuestra mejor fila solo en la búsqueda nacional. Con origen en Cuba corta en 6. Sin comprobar: que la deje afuera la resta de las zonas, como en R6-01, y si cambió con #2193.
- **Alcance:** desde el mismo punto salen bien reparto eléctrico, Alamar, Santos Suárez, Casino Deportivo y reparto Flores.
- **Esperado:** «Reparto Bahia, Habana del Este» en la lista.
- **Volver a probar:** con el GPS en El Capitolio, buscar «reparto bahia» en los buscadores de destino y de recogida, sin historial y con dos recientes que coincidan.
- **Arreglado en #2224. Verificado el 2027-01-02 (TG-43)** en el emulador Android 15, pasajero con esa rama (`241d01bb6`), GPS en El Capitolio: el barrio sale en los buscadores de destino y de recogida, sexto sin recientes que coincidan y octavo con dos.

### TG-511 · «Toca para copiar» sale cortado en un envío

- **Gravedad:** menor.
- **Jira:** [TG-511](https://edua56621636.atlassian.net/browse/TG-511).
- **Al volver a probar TG-43, 2027-01-01.** Emulador Android 15, 360 × 800, letra normal, pasajero con `master` `a158b75f4`, envío inventado.
- **Qué pasa:** debajo del código de entrega se lee «Toca para». Pasó en las cuatro aperturas del envío y en la del detalle del viaje. El lector de pantalla tiene el texto entero. Tocarlo copia el código y avisa «Código copiado».
- **Dónde:** `delivery.tap_to_copy` en `RideActiveView.tsx` y en `app/ride/[id].tsx`. La causa exacta está sin comprobar, y no se probó en un teléfono real ni en iPhone.
- **Esperado:** «Toca para copiar» completo.
- **Volver a probar:** abrir un envío con conductor, bajar a «Comparte con el destinatario» y sacar una captura, porque `dump` muestra el texto entero. Repetirlo en el detalle del viaje.
- **Arreglado en #2224. Verificado el 2027-01-01 (TG-43)** en el emulador Android 15, 360 × 800, letra normal, pasajero con esa rama (`241d01bb6`): el texto sale entero en el envío en curso y en el detalle del viaje.

### TG-513 · Avisos que vuelven a salir sin leer, y palabras partidas en Ganancias

- **Gravedad:** menor.
- **Jira:** [TG-513](https://edua56621636.atlassian.net/browse/TG-513).
- **Dónde:** emulador Android 15, conductor con #2224 `a36387316`, respuestas inventadas, 2027-01-02.
- **Avisos:** en «No leídas», tocar «Marcar todo leído» y antes de medio segundo «Todas». Las filas salen sin leer y el botón reaparece, 3 de 4 vueltas con un servidor que tarda medio segundo. Quedaron leídas en el servidor: la lista pedida antes llega después y pisa lo marcado (`apps/driver/app/notifications/index.tsx`). El pasajero vuelve a preguntar en ese caso (`askAfterReads`), visto en el código y sin probar.
- **Ganancias:** a 320 puntos de ancho y 200 % se parten «Cobraste», «Comisión» y «Semana», y «0% vs período anterior» llega al borde de la tarjeta.
- **Inicio del conductor:** a 320 y 200 %, «En línea» se parte en dos renglones y el segundo se corta por abajo (`241d01bb6`).
- **Volver a probar:** los dos toques seguidos con el servidor a medio segundo, y Ganancias y el inicio a 320 y 200 %.

### TG-514 · La sombra de la tarjeta del saldo se corta arriba

- **Gravedad:** menor, solo visual.
- **Jira:** [TG-514](https://edua56621636.atlassian.net/browse/TG-514), con captura.
- **Dónde:** emulador Android 15, 360 × 800, pasajero con `master` `a158b75f4`, tema claro, 2027-01-01.
- **Qué pasa:** la sombra naranja rodea la tarjeta por los lados y por abajo, y arriba termina en una línea recta.
- **Volver a probar:** abrir TriciCoin sin deslizar y mirar el borde de arriba de «Saldo disponible».

## Before round A · Last Android pass of #2224 (2027-01-02)

Android 15 emulator with the development apps, both bundled from `a36387316`. Rides, messages, notices and balances were simulated answers.

- **Rider summary** at 360 × 640 and 200 % text: on a first ride the total stays in view after the greeting changes. «Dar propina · 250 TriciCoin» fits above the keyboard, and the line «Califica a tu conductor» goes to the stars and leaves.
- **Mis viajes** redraws from 100 to 200 % and back with the app open.
- **Driver chat:** 150 messages open in 3 to 4 s (about 29 s before `a41dde08f`), and 22 messages in 3, 4 and 11 s (13, 24 and 13 s before). A new message shows within 1 or 2 s. Going up in the 150 does not jump, and a new message takes the reader down.
- **Driver notices:** with a slow «Marcar todo leído» and «Todas» opened meanwhile, the list stays and ends read.
- **Driver earnings:** the name of the daily goal stays in its card at 194 and 200 %, and at 320.
- **Seen in `241d01bb6`, not repeated:** TG-510 and TG-511, the bell with 70 notices, the driver assistant after «No me sirvió» and «Ahora no», and the rider chat with 150 messages.
- **Summary touched before the greeting:** with a tap or a drag first, the list stays where it was; without one, it follows the total.
- **Approved sport motorcycle:** a new model saved in «Editar vehículo» says that the mark goes back to review.
- **Address search without a connection**, later the same day, with the phone really offline (Mapbox too) and our server down: «reparto bahia» and «hotel nacional de cuba» say «No pudimos buscar. Mostramos resultados guardados.» and keep the place, in the same session and after reopening the app. Two similar recents were saved on purpose. Seen together with #2237, which marks the kept row.

## Before round A · Android pass of #2229, #2234 and #2237 (2027-01-02)

Same emulator, both bundles from one local union of the four pull requests (`2fdc92054`, `5b03a6061`, `854e8cbe8` and `934755d95` on `0c210e936`). Every answer that writes was simulated: no fleet, upload, SMS or payment left the phone.

- **Fleets (#2229), passes.** Rider: the request with a cut, a time-out, a forced close (the same `p_request_id` in the three sends) and «ya había llegado»; the list, its six states and every action; adding a driver with and without the photo; «Tu flota cambió desde otro lugar» keeps what was written; leaving a fleet. Driver: the request, the list and that same notice.
- **Payments (#2234), passes.** Both apps: the payment window, a payment that fails after it opens, one that does not open (502, a page of HTML, 429), in Spanish, English and Portuguese, and at 320 dp with 200 % text. Rider: the company top-up and its 403. Driver: `5`, `900` and `20abc` say why under the field.
- **Large text and notices (#2237), passes.** «Cobraste», «Comisión», «Semana», the trend and «En línea» are whole at 320 dp and 200 %. «Marcar todo leído» and then «Todas» stays read, four times out of four. The shadow of the balance card fades above it. A 504 and a page of HTML say «Error del servidor» in the three languages.
- **Seen, older than these pull requests and not fixed here:**
  - The drivers of a fleet at 320 dp and 200 %: names and phones go down letter by letter, «Aprobada» leaves the card, and the longest notice loses its last word.
  - «Agregar conductor»: the keyboard covers the last field until the form is scrolled or the keyboard closed.
  - A company top-up that fails says only «El pago no se procesó.», without «mira si el saldo ya llegó».
  - Under our message of a payment page that does not load, a screen reader can still find «Error loading page», in English.
  - Driver earnings at 320 dp and 200 %: «Tu calificación» breaks in two and the hours of «Actividad por hora» are cut.

## Before round A · Driver legal fallback · TG-12, item 13 (2026-12-20)

### [TG-425](https://edua56621636.atlassian.net/browse/TG-425) · Terms and Privacy when the document cannot be read

- **Medium severity, web build of the driver app only.** Driver 1.8.1 on `757db753`. When the
  document could not be read, both pages embedded tricigo.com, which refuses to be embedded: an
  empty page without «Reintentar».
- **Fixed.** The page says the document could not be loaded, with a link that opens it in another
  tab and «Reintentar». Phones still open the public page inside the app. The message, the link
  and the button scroll, so large text never covers them.
- **Retest.** On a phone without data, Perfil → Acerca de → Términos de servicio shows the error
  with «Reintentar»; with data again, the button loads the document. Repeat with 200 % text.

## Before round A · Driver profile pages · TG-7 (2026-12-23)

| Where | What was wrong | Status |
|---|---|---|
| Acerca de, Blog | A white strip of 14 dp on each side of the cream page | Verified on Android (TG-43) |
| Acerca de | On a 320 dp phone at 200 % text the app name took two lines aligned to the left | Verified on Android (TG-43) |
| Términos, Privacidad | The text started 3.5 dp to the right of the title | Verified on Android (TG-43) |
| Términos, Privacidad | In the dark theme «Reintentar» was white on orange, 3.2:1 | No longer applies: the driver app is always light (TG-358) |
| Blog | A card without a summary kept an empty line; in the dark theme the title was almost white on white | Verified on Android (TG-43) in light; dark no longer applies (TG-358) |
| Missing page (404) | Grey page with a small button, whatever the theme | Verified on Android (TG-43) |

Before and after: [pages](driver-round/pages.png), [large text and dark theme](driver-round/large-text-and-dark.png).
The same white strips are in 12 more driver pages (vehicles, trusted contacts, documents, gift,
settings, safety, referral, help, edit profile, edit vehicle, devices, cargo settings): not fixed here.

**Verified on 2027-01-01 (TG-43)** on the Android 15 emulator, driver with `master` `a158b75f4`, simulated session, articles
and legal text. 360 × 800 with normal text, plus Acerca de and the 404 page at 320 dp and 200 %. The legal text starts at the
page margin, 20 dp. Without internet, Términos shows «Reintentar» in black on orange, and the button loads the document once
the connection is back. A dark theme saved on the phone leaves the pages light.

## Before round A · Driver legal document contrast · TG-12, item 13 (2026-12-19)

| ID | App | Where | Reproduction | Status |
|---|---|---|---|---|
| [TG-322](https://edua56621636.atlassian.net/browse/TG-322) | Driver | Terms and Privacy | Open a document with dark mode saved. Paragraph contrast was 2.54:1 on navy. Expected at least 4.5:1. | No longer applies: the driver app is always light (TG-358). Seen with a saved dark theme on Android (TG-43) |

Medium severity. Driver 1.8.1, simulated screens on `d9899c48`, 03:09 UTC.
[Reproduction, measurements and device checks](../superpowers/plans/2026-12-19-tg322-driver-legal-contrast.md).

## Before round A · Driver legal documents · TG-12, item 13 (2026-12-18)

| ID | App | Where | Reproduction | Status |
|---|---|---|---|---|
| [TG-236](https://edua56621636.atlassian.net/browse/TG-236) | Driver | Terms and privacy | Return after a CMS update. The previous version stays on screen. | In review |
| [TG-237](https://edua56621636.atlassian.net/browse/TG-237) | Driver | Terms and privacy | Retry after a browser error. Another failed CMS read and a late error leave the public fallback hidden. | In review |
| [TG-238](https://edua56621636.atlassian.net/browse/TG-238) | Driver | Terms and privacy | Supply a whitespace-only translation. The readable alternative or public page is missing. | In review |

Medium severity. Driver 1.8.1, 16:22 UTC, baseline `373eda8d`.
[Reproduction and expected results](../superpowers/plans/2026-12-18-tg12-driver-legal-reads.md) · [Vitest evidence](../superpowers/plans/2026-12-18-tg12-driver-legal-reads.png).
Synthetic CMS and simulated WebView callbacks. Device confirmation remains open.

## Before round A · Public blog index · TG-14 item 1 (2026-12-19)

| Jira | App | Reproduction | Severity | Status |
| --- | --- | --- | --- | --- |
| [TG-317](https://edua56621636.atlassian.net/browse/TG-317) | Web | A failed first read at `/blog` or `/blog?q=viaje` reports an empty list. [Retry check](../superpowers/plans/2026-12-19-tg14-blog-recovery.md#tg-317) | Medium | Fixed (#1734) |
| [TG-321](https://edua56621636.atlassian.net/browse/TG-321) | Web | Visit `/blog?q=viaje&q=otro`. Page and metadata throw before rendering. [Query check](../superpowers/plans/2026-12-19-tg14-blog-recovery.md#tg-321) | Medium | Fixed (#1734) |

## Before round A · Web Profile Help · TG-14, item 10 (2026-12-18)

| ID | App | Dónde | Qué pasa | Estado |
|---|---|---|---|---|
| TG-248 | Web | Profile → Help | The question button does not announce whether the answer is open | arreglado (#1665) |
| TG-249 | Web | Profile → Help | Large text pushes the support address outside its card | arreglado (#1665) |

Reproduced offline on web 0.0.1 at 16:32 UTC with synthetic session data.
[Steps, captures and measurements](../superpowers/plans/2026-12-18-tg14-profile-help.md)
compare master `373eda8d` and the local patch on `codex/tg-14-profile-help`.

- **Gravedad:** media. **Jira:** [TG-248](https://edua56621636.atlassian.net/browse/TG-248).
  Open with Enter, close with Space and switch questions. The exposed
  button state should follow the visible answer. Check with a screen reader.
- **Gravedad:** menor. **Jira:** [TG-249](https://edua56621636.atlassian.net/browse/TG-249).
  At 360 × 780 with 32 px root text, the original document reached 488 px
  wide. Verify that the entire email fits and its link still works on a device.

## Before round A · Web Help language restoration · TG-18 (2026-12-20)

| Jira | App | Reproduction | Severity | Status |
| --- | --- | --- | --- | --- |
| [TG-431](https://edua56621636.atlassian.net/browse/TG-431) | Web | Search Help for `can` in Spanish and open cancellation. Restoring saved English opens payment methods instead. With the fix, the same question stays open, and none opens when it leaves the results (`helpFaq.screen.test.tsx`). | Medium | arreglado (#2041) |

## Before round A · Driver approval · TG-12, case 1 (2026-12-18)

| ID | App | Dónde | Qué pasa | Estado |
|---|---|---|---|---|
| TG-182 | Driver | Waiting for approval | An older profile response requests registration after the approved driver has entered the tabs | arreglado (#2027) |

- **Gravedad:** media. **Jira:** [TG-182](https://edua56621636.atlassian.net/browse/TG-182).
- **Expected:** once the waiting screen unmounts, no delayed response from it should request navigation. An older response must not override the approved route.
- **Repeated at 08:08 UTC** on `e65be1e1`. The router spy recorded `/(tabs)` then `/onboarding/personal-info`. In a second case, a late approval requested the tabs after unmount. The final screen on a phone is unknown.
- **Automated reproduction only** (jsdom, driver 1.8.1, base `97b084b7`). The next poll picks up approval within 15 seconds on the simulated connection. Focus and foreground do not trigger an immediate read. With a delayed unsent response, the router recorded a return to personal details after entering the tabs.
- **Repeat locally** using the [baseline and four failing cases](../superpowers/plans/2026-12-18-tg-12-approval-refresh.md#reproduction-before-implementation). The waiting screen is unchanged. The fix needs a separate review.
- **Still to check on a device** with a QA applicant. Background the app on the waiting screen, approve the test application, return before the next poll and record the route and delay. Repeat with slow data and record any return to registration.

## Before round A · Shared controls · TG-11 (2026-12-18)

- [TG-279](https://edua56621636.atlassian.net/browse/TG-279) · Medium. MenuRow supplied a title but no native value or hint for a visible distance and subtitle. A custom trailing control must suppress the hidden value.
- [TG-280](https://edua56621636.atlassian.net/browse/TG-280) · Medium. Home service cards lacked a native button role. Each card now identifies its translated name and selection state.

[Reproduction and test results](../superpowers/plans/2026-12-18-tg11-controls.md).
The harness checked component props and button activation. Verify actual speech on iOS and Android.

## Before round A · Driver offer expiry · TG-12, item 5 (2026-12-18)

| ID | App | Dónde | Qué pasa | Estado |
|---|---|---|---|---|
| TG-185 | Driver | Incoming offer | The card still shows a second remaining after expiry and master starts an acceptance on tap | arreglado (#1591) |

- **Gravedad:** media. **Jira:** [TG-185](https://edua56621636.atlassian.net/browse/TG-185).
- **Expected:** withdraw the offer at the server deadline without sending a refusal. Stop advertising time to accept and block new acceptances.
- **Automated reproduction only** (08:50 UTC, driver 1.8.1, jsdom). With 1250 ms left at mount, tap at 1500 ms. Both master `97b084b7` and [PR 1539](https://github.com/AgenciaSeniors/TriciGo/pull/1539) at `5ad721a3` showed “Vence en 1s”. Only master called the acceptance handler. No server verdict was requested.
- **Repeat locally** with the [two probes and nine controls](../superpowers/plans/2026-12-18-tg12-offer-expiry.md#tg-185-reproduction). Coordinate the action check with TG-113.
- **Device check pending.** Record a QA offer that expires between two countdown updates and compare the last displayed second and tap response with the server deadline.

## Before round A · Driver invitation copy feedback · TG-14 item 1 (2026-12-18)

- **Gravedad:** media. **Jira:** [TG-305](https://edua56621636.atlassian.net/browse/TG-305).
- **Environment** Web 0.0.1 at `db1d03bc`, 23:09 UTC, Linux Chromium 156. Local card with a simulated query and clipboard.
- **Steps** On `/conductores?ref=QA01`, copy once. Before two seconds pass, deny the next copy or display QA02 in the same card.
- **Observed** The button still reports success after failure or for a different code. An earlier timer also cuts short a newer confirmation.
- **Expected** Confirm only a successful copy of the current code for two seconds. Leave the code visible for manual copying on failure.
- **Retest** The [checks and captures](../superpowers/plans/2026-12-18-tg14-driver-copy-state.md) cover repeated copies and late completion. Integrated navigation and device checks remain pending.

## Before round A · Web driver landing · TG-14, item 1 (2026-12-18)

| ID | App | Dónde | Qué pasa | Estado |
|---|---|---|---|---|
| TG-265 | Web | /conductores | Large text pushes onboarding steps and invitation codes outside their cards | arreglado (#1658) |

- **Gravedad:** menor. **Jira:** [TG-265](https://edua56621636.atlassian.net/browse/TG-265).
- **Observed at 20:24 UTC** on web 0.0.1, Linux Chromium, base `fa0d993e`.
  At 360 px wide with a 32 px root font, the page reached 376 px or 474 px
  with a maximum-length synthetic invitation.
- **Expected** all text fits the viewport and stays inside its card. Compare
  [steps and invitation captures](../superpowers/plans/2026-12-18-tg14-driver-landing-size.md)
  with the local patch on `codex/tg-14-driver-landing-size`. Repeat in the
  full site layout and on mobile devices before closing.

## Before round A · Driver deliveries · TG-12, item 7 (2026-12-18)

| ID | App | Dónde | Qué pasa | Estado |
|---|---|---|---|---|
| TG-172 | Driver | Reopen a delivery | The photo or code is requested before saved progress loads and remains visible on read failure | arreglado (#1591) |

- **Gravedad:** media. **Jira:** [TG-172](https://edua56621636.atlassian.net/browse/TG-172).
- **Observed** on driver 1.8.1 source, base `97b084b7`, 06:27–06:30 UTC. A fresh jsdom mount with a delayed read showed a saved pickup step or a validated code prompt. A successful read corrected the step. A 503 left the wrong prompt and no visible retry.
- **Expected:** wait for saved progress or offer a retry after a failed read. Never skip a required step.
- **Retest:** use the [two synthetic network probes](../superpowers/plans/2026-12-18-tg12-delivery-recovery.md#tg-172-reproduction), then repeat on a QA phone after a cold start at each step. Device video and camera testing are pending.

## Before round A · Driver penalty history · TG-12, item 13 (2026-12-18)

| ID | Severity | Where | Reproduction | Status |
|---|---|---|---|---|
| [TG-255](https://edua56621636.atlassian.net/browse/TG-255) | Medium | Driver profile | After a 503, return with a working connection. The old error hides the latest rows. | Fixed (#1652; device check pending) |
| [TG-256](https://edua56621636.atlassian.net/browse/TG-256) | Medium | Driver profile | Finish a delayed read after a newer empty result. Old amounts or an error replace the empty list. | Fixed (#1652; device check pending) |
| [TG-257](https://edua56621636.atlassian.net/browse/TG-257) | Low | Driver profile | Press Retry after a 503. The empty message appears before the next response arrives. | Fixed (#1652; device check pending) |

Driver 1.8.1, 20:23 UTC, baseline `fa0d993e`. Simulated HTTP, focus and foreground in jsdom.
[Five probes and expected results](../superpowers/plans/2026-12-18-tg12-driver-penalty-reads.md) · [Vitest evidence](../superpowers/plans/2026-12-18-tg12-driver-penalty-reads.png).
Device checks remain open. No actual penalties or balance changes.
**Fix in** `claude/driver-penalties-race-fix-7ln1c8` (`apps/driver/app/profile/penalties.tsx`): only the newest read writes the screen, the list is keyed by account, Retry shows progress until it settles. 18 screen tests in `driverPenaltyReads.screen.test.tsx` cover the five probes and the plan's boundaries. Retest on a QA phone: pull to refresh with connectivity cut and restored, leave and return, foreground.

## Before round A · Driver cancellation · TG-12, item 8 (2026-12-18)

| ID | App | Dónde | Qué pasa | Estado |
|---|---|---|---|---|
| TG-180 | Driver | Wait at pickup | The no-show action stays hidden when the timer reaches five minutes without a trip update | arreglado (#2027) |

- **Gravedad:** media. **Jira:** [TG-180](https://edua56621636.atlassian.net/browse/TG-180).
- **Observed** on driver 1.8.1 source, base `97b084b7`, 07:49 UTC. In jsdom the timer advanced from 04:59 to 05:30. Six simulated reads at the same ride version left the action hidden. A newer version immediately revealed it.
- **Expected:** show the action at five minutes of waiting by the server clock. The server still decides whether the no-show is verified.
- **Retest:** [two synthetic clock probes](../superpowers/plans/2026-12-18-tg12-driver-cancellation.md#tg-180-reproduction). Record a stationary pickup on Android and iOS. GPS and parent updates can change the delay. Device checks are pending.

## Before round A · Shared input · TG-11 (2026-12-18)

[**TG-272**](https://edua56621636.atlassian.net/browse/TG-272) · Medium.
An invalid entry replaces the visible example but TextInput still receives
the old accessibility hint. Reproduced with synthetic plate values in the
driver screen harness. The default now follows the visible message until
recovery. Explicit caller hints still win. See the [test plan](../superpowers/plans/2026-12-18-tg11-shared-input.md).
Check VoiceOver and TalkBack with spoken hints enabled on a device.

[**TG-315**](https://edua56621636.atlassian.net/browse/TG-315) · Medium. On
Android a field with an example never said its name: TalkBack read
"Triciclo Eléctrico. Editar casilla" for Modelo, and "Suzuki. Editar casilla"
once filled. Each field is now linked to its visible label, which TalkBack reads
last: ["… El modelo es obligatorio de Modelo"](../superpowers/plans/2026-12-18-tg315-talkback.png).
Heard on an Android 14 emulator with TalkBack 14.2, empty, filled and with an
error. A field with no visible label (the login phone) still says only its
example. VoiceOver is pending; iOS ignores the link.

## Before round A · Rider guest selector · TG-10 (2026-12-20)

| ID | App | Where | Observation | Status |
|---|---|---|---|---|
| [TG-426](https://edua56621636.atlassian.net/browse/TG-426) | Rider | Who is riding | Only the text color identifies the selected button | Fixed (#2057) |

- **Severity** Low. The native selected state still reaches the button.
- **Reproduction** Rider 1.8.1, master `757db753`, 16:19 UTC. Both buttons showed a one-unit border in light and dark themes. Eight local jsdom checks failed, then passed with a thicker selected border.
- **Retest** Check [grayscale and large text on both devices](../superpowers/plans/2026-12-20-tg10-native-guest-selection.md#tg-426-reproduction-and-evidence). No device or real booking was used.

## Before round A · Guest pickup labels · TG-12 and TG-15 (2026-12-18)

| ID | App | Dónde | Qué pasa | Estado |
|---|---|---|---|---|
| TG-189 | Driver and admin | Guest ride contacts and ride details | The requester label shows “pidi?” instead of “pidió” | arreglado (#1557) |

- **Gravedad:** menor. **Jira:** [TG-189](https://edua56621636.atlassian.net/browse/TG-189).
- **Expected:** “Llamar a quien viaja” and “Llamar a quien pidió el viaje” are distinct on the driver screen. The panel labels the requester “Quien pidió el viaje”.
- **Local reproduction** at 09:36 and 09:37 UTC (driver 1.8.1 and admin, jsdom, base `97b084b7`). The independent Spanish assertions failed in both screens. With the accent restored, the driver case and both guest detail cases passed. [Steps and limits](../superpowers/plans/2026-12-18-tg12-guest-call-label.md).
- **Still to verify** after integration. Open a QA ride for another person in Spanish, compare the two call labels on a phone and the requester heading in the panel, and record both screens without contact details. No call is needed.

## Before round A · Web Help and rider parity · TG-18 (2026-12-20)

| Jira | App | Reproduction | Severity | Status |
| --- | --- | --- | --- | --- |
| [TG-434](https://edua56621636.atlassian.net/browse/TG-434) | Web | Open Profile → Help and expand the first question. Unlike Support, it promises a driver within minutes in all three languages. With the fix, no answer of Help or Support says how fast something happens (`helpPromises.test.ts`). | High | arreglado (#2041) |

## Before round A · Rider FAQ search · TG-18 item 10 (2026-12-18)

[**TG-266**](https://edua56621636.atlassian.net/browse/TG-266) · Medium.
In the passenger app, searching without diacritics drops matching
answers in Spanish and Portuguese. Both accented controls and English
passed. See the [reproduction and pending plan](../superpowers/plans/2026-12-18-tg18-help-search.md).
**Status: fixed** (2026-12-18). The FAQ filter folds accents and case on the
query, question and answer separately with `stripAccents`, as the web does
([plan](../superpowers/plans/2026-12-18-tg266-rider-faq-controls.md)). The six
accent variants now run in every test run. Phone keyboard checks are pending.

## Before round A · Lost items in web Help · TG-18 item 10 (2026-12-20)

[**TG-439**](https://edua56621636.atlassian.net/browse/TG-439) · Medium.
Open Profile → Help after signing in and expand the lost item question.
The answer assumes a ride always has a report button. Riders without it
need the ticket path. With the fix, the answer names both: the report button
when the ride shows it, and Profile → Support → New ticket when it does not
(`helpLostItem.screen.test.tsx`).
**Status** · en arreglo (`claude/web-account-and-help`). Checked in Chromium;
phone verification pending.

## Before round A · Driver lost items · TG-12, item 9 (2026-12-18)

| ID | App | Dónde | Qué pasa | Estado |
|---|---|---|---|---|
| [TG-202](https://edua56621636.atlassian.net/browse/TG-202) | Driver | Trip history → Lost items | A failed detail read displays the same message as an empty list | arreglado (#1912) |
| [TG-203](https://edua56621636.atlassian.net/browse/TG-203) | Driver | Trip history → Lost items | A report closed before the driver responded still offers both answers | arreglado (#1912) |

- **Severity** Medium for both. Repeated twice against driver 1.8.1 on `90262412` at 11:45 UTC using synthetic HTTP and jsdom.
- **TG-202** Compare an HTTP 503 with a successful empty response. Only the latter should display “No hay objetos reportados”.
- **TG-203** Open a closed report with `driver_found` null. “Lo encontré” and “No lo encontré” should be absent as they are for a closed report with a negative answer. Keep both actions for a pending report.
- [Test output](../superpowers/plans/2026-12-18-tg12-lost-item-reads.png) and [reproduction](../superpowers/plans/2026-12-18-tg12-lost-item-reads.md#reproduce-the-two-failures). No response submitted. Network recovery, navigation and recordings on Android and iOS remain pending.

## Before round A · Driver daily goal · TG-12, item 10 (2026-12-18)

| ID | App | Dónde | Qué pasa | Estado |
|---|---|---|---|---|
| TG-302 | Driver | Earnings → Today → Change goal | Invalid text silently changes a personal goal or closes the editor | arreglado (#1707) |

- **Gravedad:** media. **Jira:** [TG-302](https://edua56621636.atlassian.net/browse/TG-302). Branch `codex/tg-12-daily-goal-validation`.
- **Observed:** set a goal of 750 CUP and save `-50`, `12,5` or `1e3`. The saved values are 50, 125 and 13 respectively. Zero and 1000000 close the editor.
- **Expected:** keep 750, show the permitted range, and allow correction or cancellation. This preference never changes the driver's actual earnings.
- **Retest:** [synthetic storage comparison and device checks](../superpowers/plans/2026-12-18-tg12-daily-goal.md). Physical keyboards and screen readers remain unverified.

## Before round A · Rider welcome tour · TG-115 (2026-12-20)

[**TG-440**](https://edua56621636.atlassian.net/browse/TG-440) · High. At large text sizes a short screen could hide both Skip and Next, blocking entry. Rider 1.8.1, 17:19 UTC. The inset scroll area passed all 24 synthetic layout cases, up from 8 on 757db753. [Screenshots and steps](../superpowers/plans/2026-12-20-tg115-tour-m28.md). Retest large type, gestures and both exits on Android and iOS.

## Before round A · Driver vehicle field hints · TG-12, item 13 (2026-12-18)

[**TG-276**](https://edua56621636.atlassian.net/browse/TG-276) · Medium. Add and Edit vehicle showed validation messages for make, model, year, color and passenger capacity without an accessible hint on their inputs. The form now passes the same localized errors to those fields. [Test and device steps](../superpowers/plans/2026-12-18-tg12-vehicle-field-errors.md) · [Native prop comparison](../superpowers/plans/2026-12-18-tg12-vehicle-field-errors.png). Driver 1.8.1, Linux jsdom at 21:05 UTC. Pending TalkBack and VoiceOver checks.

## Before round A · Driver notification settings · TG-12, item 13 (2026-12-18)

| ID | App | Dónde | Qué pasa | Estado |
|---|---|---|---|---|
| TG-188 | Driver | Settings, promotions and offers | A late failed save reverses a newer confirmed choice on screen and in local storage | arreglado (#1889) |

- **Gravedad:** media. **Jira:** [TG-188](https://edua56621636.atlassian.net/browse/TG-188).
- **Expected:** preserve the last successful choice. A single failed change should still restore the previous value.
- **Automated reproduction only** (09:24 UTC, driver 1.8.1, base `97b084b7`). With notifications allowed, toggle off, on and off. Hold the first response until the other two succeed, then return 503. The switch and the device preference turn on. Reversing the starting state also reproduces the error.
- **Repeat locally** with the [six controls and two separate probes](../superpowers/plans/2026-12-18-tg12-notification-order.md#tg-188-reproduction). The rider implementation has its own issue, TG-181.
- **Still to verify** on Android and iOS with a QA account. Record the switch before and after the delayed error, then reopen settings and check what persisted. No push notification was sent or observed.

## Before round A · Driver reviews · TG-12, item 13 (2026-12-18)

Driver profile → Mis reseñas, `f2cdfe01` at 13:49 UTC. Two jsdom runs with synthetic HTTP produced the same five failures and four passing controls. [Steps and probes](../superpowers/plans/2026-12-18-tg12-driver-review-refresh.md) · [Recorded output](../superpowers/plans/2026-12-18-tg12-driver-review-refresh.png). Device verification pending.

| Issue | Severity | Reproduction | Expected | Status |
| --- | --- | --- | --- | --- |
| [TG-217](https://edua56621636.atlassian.net/browse/TG-217) | Medium | Hold the first focus read until two newer comments appear. A late list, failure or summary replaces the current comments, screen or count. | Keep the latest successful result and ignore obsolete responses. | Fixed in #1604; retry feedback and summary order in the follow-up PR |
| [TG-218](https://edua56621636.atlassian.net/browse/TG-218) | Medium | After a 503, return with a working connection. The error persists. In a separate run, Retry restores two comments with a total of one. | Clear the old error and reload both list and total. | Fixed in #1604 |

## Before round A · Driver referrals · TG-12, item 13 (2026-12-18)

| ID | App | Dónde | Qué pasa | Estado |
|---|---|---|---|---|
| TG-195 | Driver | Profile → Referrals | A zero base advertises 500 and the driver welcome override is ignored | arreglado (#2071) |
| TG-196 | Driver | Profile → Referrals | Returning after a failed request leaves Share disabled and the code missing | arreglado (#1938) |

- **[TG-195](https://edua56621636.atlassian.net/browse/TG-195), gravedad media.** Set the base to zero with driver rewards of 0 and 950. Both cases promise 500 for a passenger. Then use a base reward of 720 with a driver welcome amount of 325. A general welcome amount of 0 hides the note and 125 displays 125. Expect no invented 500 and a welcome note for 325. These are display observations only.
- **[TG-196](https://edua56621636.atlassian.net/browse/TG-196), gravedad media.** Return 503 on the code request, restore a valid response and refocus. The mounted screen makes no new request. A fresh mount shows the code. Expect recovery on return.
- **Evidence** from driver 1.8.1 source at 97b084b7, 10:18 UTC, with [five extra probes](../superpowers/plans/2026-12-18-tg12-driver-referrals.md#reproduction-for-tg-195-and-tg-196) in jsdom. No invitations, payments or live accounts. Android and iOS captures are pending. For the passenger app see TG-191 and TG-192.

## Before round A · Driver performance summary · TG-12, item 13 (2026-12-18)

| ID | App | Dónde | Qué pasa | Estado |
|---|---|---|---|---|
| [TG-267](https://edua56621636.atlassian.net/browse/TG-267) | Driver | Profile → Mi desempeño | A failed initial read reports no data and has no retry control. | Fixed on the branch of draft PR #1660, not merged, medium |
| [TG-268](https://edua56621636.atlassian.net/browse/TG-268) | Driver | Profile → Mi desempeño | A late result replaces fresh numbers and restores a stale cancellation warning. | Fixed on the branch of draft PR #1660, not merged, medium |

[Reproduction and proposed correction](../superpowers/plans/2026-12-18-tg12-driver-performance-reads.md) · [Captured DOM text](../superpowers/plans/2026-12-18-tg12-driver-performance-reads.png). Two runs with simulated service results on driver 1.8.1 at `fa0d993e`. Device verification and plan review are pending.

- **Correction (2026-12-18, branch of draft PR #1660, commit 44ca0b1).** The screen keeps one read state owned by the current profile. A failed first read says the summary could not load and offers Reintentar; "Sin datos disponibles" appears only after the service answered without a summary. Only the newest read writes the screen, and a profile change or unmount discards pending reads. 14 regressions in `apps/driver/src/screens/__tests__/driverPerformanceReads.screen.test.tsx` (8 red on `4965319`, all green after). **Retest on device:** open Mi desempeño without connection, then with connection and tap Reintentar; switch the network while returning to the screen twice. Android and iOS still pending.

## Before round A · Driver documents · TG-12, item 13 (2026-12-18)

| ID | App | Dónde | Qué pasa | Estado |
|---|---|---|---|---|
| TG-173 | Driver | Profile → Documents | One registration hides another vehicle's rejection and the correction omits the vehicle ID | arreglado (#2027) |

- **Gravedad:** media. **Jira:** [TG-173](https://edua56621636.atlassian.net/browse/TG-173).
- **Observed** on driver 1.8.1 source, base `97b084b7`, 06:38 UTC. With two synthetic registrations, only the newest appeared. Replacing the rejected file called the upload spy without a vehicle ID. No file was uploaded.
- **Expected:** keep the rejection visible and associate the correction with its vehicle.
- **Retest:** [two-vehicle probes](../superpowers/plans/2026-12-18-tg12-vehicle-documents.md#tg-173-reproduction). Device recording and verification of the saved association are pending.

## Before round A · Driver devices · TG-12, item 13 (2026-12-18)

| ID | App | Where | Reproduction | Status |
|---|---|---|---|---|
| [TG-241](https://edua56621636.atlassian.net/browse/TG-241) | Driver | Profile → Devices | The mounted list keeps an old device on return, even if the next read would be empty. | Fixed (#1635) |

- **Medium**. Driver 1.8.1, `373eda8d`, 16:30 UTC. Simulated screen events and synthetic rows only.
- **Observed**. One GET after initial render and return, both on focus and foreground. The old row remains visible. Reopening after unmount starts another GET.
- **Expected**. Refresh on return and show the latest list. Repeat on a QA device before considering this verified on Android or iOS.
- [Reproduction](../superpowers/plans/2026-12-18-tg12-driver-device-reads.md) · [Vitest capture](../superpowers/plans/2026-12-18-tg12-driver-device-reads.png).
- **Fix**. The screen reads on focus and on return to the foreground (`useRefreshOnFocus`). Only the newest read changes the list, and a failed refresh keeps the rows on screen with the error above them. The probes are now regressions in `driverDeviceReads.screen.test.tsx`. Retest on a QA phone with 2.0.0.
## Before round A · Driver About · TG-12, item 13 (2026-12-19)

| ID | App | Where | Reproduction | Status |
|---|---|---|---|---|
| [TG-342](https://edua56621636.atlassian.net/browse/TG-342) | Driver | Profile → About | Open with a saved dark theme. The description between the version and the links has 2.52 to 1 contrast on white. | Fixed (#1753; the driver app is always light since TG-358) |

- **Low severity.** Driver 1.8.1 at `6f4e9bf2`, 04:46 UTC. [Synthetic screen measurements and steps](../superpowers/plans/2026-12-19-tg342-driver-about-contrast.md).
- **Retest.** On Android and iPhone with a saved dark preference, check the paragraph on its navy card. Repeat with the default light theme on both light and dark phones. Require at least 4.5 to 1 and verify the links still open. Capture each result.

## Before round A · Driver profile blog · TG-12, item 13 (2026-12-18)

Driver 1.8.1, base `cc2c5d23`, synthetic reads at 16:08 UTC.
[Before and after, tests and device follow-up](../superpowers/plans/2026-12-18-tg12-driver-blog-reads.md#results).

| Jira | Trigger | Observed | Expected | Status |
| --- | --- | --- | --- | --- |
| [TG-231](https://edua56621636.atlassian.net/browse/TG-231) | Fail the first read or a refresh | Empty blog or silent failure | Offer retry and keep confirmed posts | Failed refresh verified on Android (TG-43); failed first read pending |
| [TG-232](https://edua56621636.atlassian.net/browse/TG-232) | Deliver an old result last or return to the screen | An outdated article replaces or outlives the latest list | Refresh on focus and use only the latest response | Fixed (#1629; device pending) |

### [TG-411](https://edua56621636.atlassian.net/browse/TG-411) · Partially translated driver articles

- **Medium severity.** Driver 1.8.1 at `f60c0ff7`. A post with a blank English title showed
  only its date and summary, and an open article with no English body went empty when the
  app changed to English. Spanish and Portuguese had the same gap with English-only fields.
- **Fixed.** Each field falls back to the other language on its own.
- **Retest.** Publish a test post with one field empty in one language. In Perfil → Acerca de →
  Blog, open it in Spanish, English and Portuguese: the title and the body are never blank.

## Before round A · Mobile 404 recovery · TG-12 and TG-13 (2026-12-19)

| ID | App | Where | Reproduction | Status |
|---|---|---|---|---|
| [TG-347](https://edua56621636.atlassian.net/browse/TG-347) | Rider and driver | Missing route | Open an unmatched local route. The only home link has no minimum touch height. In light mode its rider contrast is 3.33 to 1. | Verified on Android (TG-43), both apps in Spanish; iPhone pending |

- **Low severity.** Both apps at 1.8.1 on `513b6b3a`, 05:25 UTC. [Screen checks, measured colors and device steps](../superpowers/plans/2026-12-19-tg347-not-found-links.md).
- **Retest.** On Android and iPhone check a 44 point minimum, translated link names, normal text contrast of at least 4.5 to 1 and a working return to Home. Capture the result with normal and enlarged text.

## Before round A · Driver home · TG-12, case 5 (2026-12-18)

- **Automated reproduction only** (jsdom, driver 1.8.1, base `97b084b7`). The home screen showed “Llevas 6.0h manejando” and “0 viajes” together. The work session starts when the driver goes online, including time waiting for offers. It does not measure driving.
- **Repeat locally** with `pnpm --filter @tricigo/driver test homeOfflineSheet`. The fake backend returns an online shift with no trips. At 5 h 59 min there is no reminder. At 6 h and 10 h the reminders show full hours online in Spanish, English and Portuguese. Starting a break hides the warning.
- **Still to check on a device** with a QA driver waiting for offers. Capture the home sheet at both thresholds and after pressing “Tomar descanso”. Record the build, device and timestamps in TG-12.

## Before round A · Driver vehicle photo status · TG-12, item 13 (2026-12-18)

| ID | App | Dónde | Qué pasa | Estado |
|---|---|---|---|---|
| TG-292 | Driver | Add vehicle and Edit vehicle | Failed uploads show a success check alongside the error and the photo button exposes no error value | arreglado (#1695) |

- **Gravedad:** media. **Jira:** [TG-292](https://edua56621636.atlassian.net/browse/TG-292). Branch `codex/tg-12-vehicle-photo-status`.
- **Reproduce:** select a photo and simulate a failed upload with its local URI retained. Inspect the icon and button value. Retry, then replace the uploaded photo.
- **Expected:** expose the error and show an alert icon after failure. Reserve the success check for a confirmed upload.
- **Evidence:** [synthetic comparison in three locales](../superpowers/plans/2026-12-18-tg12-photo-status.md). Device speech and real uploads remain unverified.

## Before round A · Driver filtered CSV · TG-12 items 10 and 14 (2026-12-18)

| ID | App | Dónde | Qué pasa | Estado |
|---|---|---|---|---|
| TG-312 | Driver | Mis viajes | CSV still exports a completed trip while the canceled filter is pending or has failed | arreglado (#1727) |

- **Gravedad** Media. [TG-312](https://edua56621636.atlassian.net/browse/TG-312) · driver 1.8.1, synthetic screen on `0665fa4c`, 23:52 UTC.
- **Reproduce** Load completed trips, select Cancelado, then export during the next read and again after a 503. The old row reaches the mock writer each time. Export should require results for the selected filter.
- **Evidence** [Screen, intercepted rows and replay steps](../superpowers/plans/2026-12-18-tg12-filter-export.md). Product fix, independent review and device checks pending.

## Notas de la ronda 3 (2026-11-20)

No son bugs todavía. Quedan anotadas para decidir.

- **"TC" y "TRC":** el saldo dice "54,649 TC" y las tarifas "5,456 TRC". Es la misma moneda.
- **El número de no leídas** está en la pestaña Inicio ("47"), no en la campana. Las cancelaciones de prueba lo hicieron subir.
- **"Viajes recurrentes"** en Perfil lleva a "Coming soon": el flag `recurring_rides_enabled` no tiene fila y vale `false`.
- **Mis viajes:** los viajes cancelados muestran la tarifa estimada, aunque no se cobraron.
- **Entorno:** después de un `adb reboot`, con `-memory 2048`, la app dio "TriciGo no responde" (casi 1 GB en swap). `adb shell am kill-all` lo destrabó. No es de la app.

## Notas de la ronda 4 (2026-11-20)

No son bugs todavía. Quedan anotadas para decidir.

- **Tasa de respaldo vieja:** si un viaje no tiene `exchange_rate_usd_cup`, Mis viajes y el detalle calculan los dólares con `DEFAULT_EXCHANGE_RATE = 520` (`packages/utils/src/currency.ts:13`), y la tasa real es 945. La misma tarifa de 5,456 TRC salió "≈ $5.77" en un viaje y "≈ $10.49" en otro. En 60 días solo 3 viajes no tienen tasa, y los 3 los sembraron sesiones de QA por SQL. `index.tsx:1568` usa 300 de respaldo.
- **Moneda en el desglose:** el detalle de un viaje pagado con TriciCoin dice "Tarifa del viaje 5,456 CUP" y "Tarifa final 5,456 TRC". Se suma a la nota de "TC" y "TRC" de la ronda 3.
- **Mayúsculas a la inglesa:** "Contactos de Confianza", "Centro de Seguridad", "Compartir Mi Viaje", "Reportar Problema de Seguridad", "Consejos de Seguridad", "Servicios de Emergencia", "Agregar Contacto". En español va solo la primera en mayúscula. "Recibirán automáticamente un link" podría ser "enlace".
- **Botones repetidos:** con la lista vacía, "Lugares guardados" muestra dos "Agregar lugar" y "Contactos de Confianza" dos "Agregar Contacto".
- **Emergencias:** el Centro de Seguridad ofrece solo "Llamar al 106" (policía). En Cuba la ambulancia es el 104 y los bomberos el 105.
- **Lector de pantalla:** en una fila de zona, el aviso "Zona amplia — te pediremos ajustar el pin" no forma parte de la etiqueta de la fila.
- **Un cierre de la app:** al abrirla en inglés, la app se cerró una vez con `SIGSEGV` en `facebook::react::MountingCoordinator::pullTransaction` (hilo `mqt_v_js`). No se repitió al volver a abrirla. Si aparece en Sentry de producción, es de React Native y no de esta pantalla.
- **Entorno:**
  - Otra sesión corría `pnpm list -r --depth Infinity` (2,8 GB) sobre `node_modules`, y el watcher de Metro no terminó de arrancar en 4 minutos dos veces seguidas ("Failed to start watch mode"). Se levantó con `CI=1` en el `.env` de la worktree, que apaga el watcher; para una ronda no hacen falta recargas.
  - Otra sesión usó el mismo emulador para la app del conductor (Metro en 8082) y cambió el GPS a São Paulo: el clima del inicio pasó a "25° · São Paulo". Si dos sesiones prueban a la vez, conviene repartirse el emulador. La app del conductor quedó "no responde" en segundo plano (`Input dispatching timed out`).
  - `type` sin un campo con foco abrió otra vez Ajustes por el atajo del dev client. Esperar `mInputShown=true` antes de escribir.

## Notas de la ronda 5 (2026-11-21)

No son bugs todavía. Quedan anotadas para decidir.

- **Primera ronda en un teléfono real:** Samsung SM-E166P, Android 16, 360 dp, con el dev client del 27/06 y Metro en modo producción desde master `957c8a47`. Se conectó por depuración inalámbrica (cómo armarlo: `docs/qa/guia-rondas.md`).
- **Etiquetas con comas:** muchas filas tienen una etiqueta de accesibilidad que empieza o termina con ", ", porque incluye el glifo vacío del ícono (", Reportar Problema de Seguridad, Reporta un problema con un viaje, ").
- **Fechas viejas:** "Hace 186d" en Recientes. Se leería mejor "Hace 6 meses".
- **Regalo:** el campo de teléfono tiene como etiqueta el texto de ejemplo "+53XXXXXXXX".
- **Precio por km:** el resumen de Mensajería dice "719 CUP por km" junto a una tarifa en TRC. Se suma a la nota de "TC" y "TRC" de la ronda 3.
- **Botón de Mensajería:** dice "Solicitar viaje Mensajería"; para un envío se leería mejor "Solicitar envío".
- **No probado:**
  - **Enviar el regalo:** ninguna cuenta de prueba se puede elegir como destinataria (QA tiene números de EE. UU. y ningún código).
  - **Dividir la tarifa:** por lo mismo.
  - **Viaje programado:** la app del pasajero no tiene cómo elegir la hora (`setScheduledAt` no lo llama ninguna pantalla; solo la web tiene "Programar viaje"), como corresponde a una función que todavía no se lanzó.
  - **Cancelar dentro de los 2 minutos tras aceptar:** la captura de pantalla por Wi-Fi tardó 3 min y medio, y cancelar más tarde le habría bajado la calificación a María. El viaje lo canceló QA Moto.
- **Calificar al chofer:** 4 estrellas al chofer del viaje de otra sesión. Funcionó ("¡Gracias por tu calificación!").
- **Entorno:**
  - **Ubicación de prueba:** en este Samsung, `cmd location providers add-test-provider` dura 2 segundos y el sistema la quita, aun con `appops … mock_location allow`. Para poner el GPS en La Habana hace falta una app de ubicación falsa, elegida en Opciones de desarrollador.
  - **La conexión por Wi-Fi se cae** cuando el teléfono se apaga, cuando otra sesión reinicia el servidor de adb (pasó dos veces) y por momentos sin causa clara. Se reconecta con `adb connect <ip>:<puerto>`, y después hay que repetir `adb reverse`.
  - **El bloqueo de pantalla:** "Pantalla siempre encendida" solo funciona con el teléfono cargando. Si no, se apaga y se bloquea, y desbloquearlo lo tiene que hacer una persona.
  - **Metro se detiene** cuando se cierra la última pestaña del navegador del panel de la app de escritorio. El teléfono sigue con el paquete que tiene en memoria hasta que Android cierra la app.
  - **`uiautomator dump` no responde** en la pantalla del viaje con chofer (el mapa se mueve). Ahí hace falta una captura, y por Wi-Fi tarda varios minutos.

## Notas de la ronda 6 (2026-11-22)

No son bugs todavía. Quedan anotadas para decidir.

- **Dónde:** Samsung SM-E166P por depuración inalámbrica, dev client del 27/06, Metro en modo producción con el código de master `a7e90c05`, y María. No incluye #1250 (`a09dfcf3`, el chofer termina el viaje desde el rastro GPS), que cambió la pantalla del viaje del pasajero. El GPS real estaba en Foz do Iguaçu, y la recogida se puso a mano en El Capitolio. No hubo emulador: el disco tenía 0,92 GB libres.
- **Aislamiento de las cuentas de prueba (00685):** con 6 choferes reales en línea, las ofertas de los viajes de María solo le llegaron a QA Moto.
- **Siguen abiertos:** R2-06 ("Viaje compartido · Dejar de compartir" sin haber compartido nada) y R2-09 (46,253 TC valen $48.18 en el inicio y ≈ $48.71 en la billetera).
- **Notificaciones:** con la app al frente, cada evento sale dos veces, el push y la local: "Viaje iniciado" sale dos veces con casi el mismo texto, y la local "¡Tu conductor llegó!" no tiene texto. El mensaje del chat llega en el canal `rides`. Es lo que R5-09 dejó para decidir.
- **Chat:** las respuestas rápidas "5 minutos más", "Ya salgo" y "Espera un momento" siguen saliendo con el viaje en curso.
- **Parada:** la confirmación dice "+402 CUP" (lo demás está en TRC) y "El total final se calcula según la ruta real", pero se cobró el estimado más la parada: 3,542 (`strict_parity_applied`).
- **Pasajeros:** los botones "−" y "+" tienen como etiqueta el mismo signo.
- **Notas anteriores que siguen:** el viaje cancelado muestra "3,140 TRC" en Mis viajes (ronda 3), y "Lugares guardados" vacío tiene dos "Agregar lugar" (ronda 4).
- **Cancelación:** se canceló a los 171 s de aceptado. Era la primera tardía del día: la hoja dijo "Sin penalización" y el servidor guardó el evento sin calificación (la gracia). No se llegó a probar dentro de los 120 s. Otra cancelación tardía de María antes de 24 h le bajaría la calificación, y es la cuenta de los revisores de las tiendas.
- **No probado:** R2-08 (cortar internet corta también la depuración por Wi-Fi), R3-07, un envío completo (sale un SMS al destinatario) y la app del conductor (ninguna cuenta de prueba de chofer puede iniciar sesión).
- **Entorno:**
  - Por Wi-Fi, una captura con `screencap` + `pull` tardó 0,2 s (en la ronda 5, 3 min y medio). `uiautomator dump` sigue fallando en "Buscando conductor" y en el viaje con chofer, y ahí se trabajó con capturas.
  - El botón "Tools" del dev client tapa "Centrar en mi ubicación"; tocarlo abre el menú del dev client.
  - A mitad de la ronda, Eduardo instaló TriciGo Conductor 1.8.0 desde Play en el mismo teléfono.

## Notas de la ronda 7 (2026-11-22)

No son bugs todavía. Quedan anotadas para decidir.

- **Dónde:** emulador `tricigo-test` (Android 14, 360 dp), dev client del pasajero instalado el 16/11, Metro en modo producción con el código de master `48d487f9` (#1257 y #1250), y María. QA Moto hizo de chofer por SQL.
- **#1250 (el chofer termina el viaje desde el rastro GPS), en la pantalla del pasajero:**
  - **Viaje con TriciCoin en curso (`dce7f65d`):** con el chofer en el destino, `driver_finish_ride` respondió `awaiting_rider`. Llegó el push "¿Llegaste a tu destino? · Tu chofer dice que el viaje terminó. Abre la app y confírmalo." en el canal `rides`, y apareció la tarjeta "¿Llegaste a tu destino? · QA Moto dice que el viaje terminó. Si confirmas, se cobran 1,923 CUP." con "Sí, llegué" y "No, todavía no", debajo de la barra de Mensaje, Llamar y Seguridad. "No, todavía no" mostró "Le avisamos a tu chofer", la tarjeta se fue y el servidor guardó `rejected`. Después QA Moto terminó el viaje por el camino normal.
  - **Viaje con TriciCoin trabado en "En camino" (`8de0d270`):** con rastro en la recogida y en el destino, la tarjeta apareció sobre "Tu conductor está en camino". "Sí, llegué" guardó `finish_confirmed_at`, la siguiente llamada del chofer lo cobró (`driver_trail_rider_confirmed`, 1,533 de la billetera) y la pantalla pasó de "En camino" a "Viaje completado · Pagado con TriciCoin".
  - **Viaje en efectivo en "Aceptado" (`8baa55e6`):** el chofer lo terminó sin preguntar (`driver_trail`) y María vio "Viaje completado · 1,533 CUP · Pagado en efectivo".
  - **Sin internet:** el pedido del primer viaje llegó mientras el emulador estaba sin HTTPS (R2-08). La tarjeta se vio después de volver la conexión; las capturas de los primeros 30 s no mostraban esa parte de la pantalla, así que no se midió cuánto tardó.
- **Para decidir, de #1250:**
  - La tarjeta dice "se cobran 1,923 CUP" en un viaje pagado con TriciCoin, y el resto de la pantalla dice TRC. Se suma a la nota de "TC" y "TRC" de la ronda 3.
  - En 360 dp, "No, todavía no" se parte en dos líneas.
- **Hora de llegada vieja:** con la posición del chofer desactualizada (sale el aviso "Posición desactualizada"), "Llegas ~3:05 p. m." siguió igual a las 3:15 p. m. `formatArrivalTime` suma los minutos a la hora del momento en que se dibuja la pantalla, y sin posiciones nuevas nada la vuelve a dibujar. Con el chofer mandando posiciones no se ve.
- **Chat cerrado:** encima de "El chat se cerró al terminar el viaje." sigue "Empieza la conversación · Toca una respuesta rápida o escribe abajo".
- **Notificaciones:**
  - El push del servidor al terminar dice "Pago: $1.533 CUP", con "$" y punto de miles; la app escribe "1,533 CUP".
  - La notificación local "Viaje completado" sale sin texto, como la local "¡Tu conductor llegó!" de la ronda 6.
- **Mapa:** los nombres de los lugares del mapa salen en inglés ("Museum of the Revolution").
- **No probado:**
  - **Cancelar dentro de los 120 s después de que el chofer acepta:** entre la aceptación por SQL y el paso siguiente en la app pasaron 4 min y medio (la demora entre llamadas de la sesión). No se tocó nada en la app y el viaje (`28abac88`) lo canceló QA Moto. María no tiene ningún evento de cancelación nuevo.
  - Un envío completo (sale un SMS real al destinatario) y la app del conductor (ninguna cuenta de prueba de chofer puede iniciar sesión).
- **Entorno:**
  - El primer Metro murió a los 8 min con "Failed to start watch mode"; con `CI=1` en el `.env` arrancó enseguida. Armar el paquete de producción tardó 7 min.
  - `adb shell input text` con una frase entera llega desordenada al buscador ("reparto bahia" quedó "repraot abiha"). Letra por letra, con 0,4 s entre letras, llega bien.
  - Con la app abierta en el mismo segundo que el `geo fix`, la recogida tomó la posición anterior (Foz do Iguaçu). Volviendo al inicio unos segundos después, tomó la nueva.
  - Otra sesión ("Ronda 8") usó el mismo emulador al mismo tiempo: agregó un `adb reverse tcp:8083`, y el idioma guardado de la app del pasajero pasó a `en` y volvió a `es`. Antes de creerle a un resultado raro, mirar `adb reverse --list` y `tricigo_language`.
  - Con el Samsung conectado por otra sesión, `adb -e` y `adb_ui.py` sin `ANDROID_SERIAL=emulator-5554` fallan con "more than one device/emulator".

## Notas de la ronda 8 (2026-11-22)

No son bugs todavía. Quedan anotadas para decidir.

- **Dónde:**
  - **Dispositivo:** emulador `tricigo-test` (360×800 dp), dev client del 27/06 y María.
  - **Código:** Metro en modo producción en el puerto 8083, con el código de master `48d487f9`.
  - **Cómo:** fue exploratoria, y la ronda 7 volvía a probar #1257 al mismo tiempo. Hubo poco emulador, así que se recorrió primero el código y después se confirmó en pantalla.
- **Candidatos sin reproducir** (vistos en el código, sin confirmar en el emulador):
  - **Bandeja de notificaciones:** tocar una notificación con `ride_id` abre el detalle del viaje (`apps/client/app/notifications/index.tsx:176`). Tocar el mismo aviso en la barra del teléfono abre el inicio, donde está el viaje activo (`useNotifications.ts:194`). Con "¿Llegaste a tu destino?" (00697), desde la bandeja se llega a una pantalla sin los botones para responder.
  - **Detalle del viaje:** "Método de pago" muestra TriciCoin en un viaje mixto (`apps/client/app/ride/[id].tsx:421`; solo distingue efectivo de TriciCoin). La duración real de un viaje terminado lleva la etiqueta "Tiempo estimado" (`ride.eta`); el lector de pantalla la anuncia como "Duración".
  - **Lugares guardados:** una segunda "Casa" no reemplaza a la primera: el buscador sigue usando la primera (`resolveFixedPlaces`, `packages/utils/src/savedPlaces.ts`).
  - **Recargar:** "25,50" se lee como 25 (`parseFloat`): con el teclado en español, la coma decimal se pierde.
- **Textos y detalles:**
  - **Billetera, "ESTE MES · VIAJES 4":** solo cuenta los viajes pagados con TriciCoin. María tenía 6 viajes completados en noviembre, 2 en efectivo.
  - **Recargar:** "Acreditas 19,300 TriciCoin (≈ 19,300 CUP …)" repite el mismo número.
  - **Regalo:** el campo del monto tiene como etiqueta el texto de ejemplo "0", igual que el de teléfono en la ronda 5.
  - **Mismo código en dos pantallas:** Regalo ("Tu código para recibir regalos") y Referidos ("Tu código de referido") muestran el mismo código, con nombres distintos.
  - **Referidos:** un código que no existe muestra "Ha ocurrido un error · Código de referido inválido". Es un dato mal escrito, no un error de la app.
  - **Nombre de Ajustes:** el menú del Perfil dice "Configuración" (pt "Configurações") y la pantalla se titula "Ajustes".
  - **Saldo en dólares:** el inicio y la billetera muestran el mismo valor ($45.02 y, más tarde, $41.43). Coincide con R2-09, verificado en la ronda 7.
- **Viaje con QA Moto** (`5f7ffc10`, Moto del Capitolio al Hotel Nacional con parada en Coppelia, TriciCoin, 2.974 TRC):
  - **Aislamiento:** la única oferta fue para QA Moto.
  - **Avisos repetidos:** con la app al frente llegó una sola notificación por evento: "Conductor asignado", "Viaje iniciado", "Llegaste a tu destino" y "Viaje completado", todas en `rides`. La que aparece sin título ni texto es el resumen de grupo que arma Android (`tag=ranker_group`), no un aviso de la app. Puede ser lo que la ronda 6 vio como "¡Tu conductor llegó!" sin texto.
  - **"Llegando a destino · Estás a ~2 minutos de tu destino"** llegó junto con "Llegaste a tu destino", porque QA Moto saltó al destino con un solo cambio de posición. Es de la prueba, no de la app.
  - **Siguen bien:** "Llegas ~9:34 p. m." en hora de Cuba (R6-05), la hoja de la parada se cierra al confirmar (R6-07), "Viaje completado" muestra "Parada 1 · Coppelia" (R6-08) y no aparece "Viaje compartido" (R2-06).
  - **"Posición desactualizada"** aparece cuando el chofer no manda posición por unos minutos.
- **No probado:**
  - **Bandeja de notificaciones:** la burbuja "Tools" del dev client tapa la campana del inicio y abre el menú del dev client.
  - **Lugares guardados y Notificaciones:** no se recorrieron en inglés ni en portugués.
  - **Ayuda en portugués.**
- **Para próximas pruebas de Regalo:** QA Pasajero tiene el código `969481CCFE`, creado con `get_or_create_referral_code()` actuando como esa cuenta. Con él se llega hasta el monto. No se envió ningún regalo.
- **Entorno:**
  - **Emulador compartido:** dos sesiones lo usaron a la vez sin saberlo, porque una app abierta desde otro Metro no se distingue en `dump`. Antes de tocarlo, mirar `adb reverse --list`, los `uiautomator.Launcher` recientes en `logcat` y si María tiene un viaje activo. Una ronda que maneja un viaje usa capturas y no `uiautomator`, así que "nadie hizo `dump` hace 5 minutos" no prueba que el emulador esté libre.
  - **Servidor de adb trabado:** quedó colgado (`adb devices` sin respuesta) con un Samsung `offline` por USB y otro por Wi-Fi. `adb kill-server` también se colgó; se cerró el proceso a la fuerza y se arrancó de nuevo, y eso desconecta el teléfono por Wi-Fi. Con dos dispositivos, todo comando necesita `-s emulator-5554` o `ANDROID_SERIAL`, también `adb_ui.py`.
  - **Metro:** no arrancó el watcher ("Failed to start watch mode") y se levantó con `CI=1`. Se sacó al terminar.
  - **Disco:** C llegó a 80 MB libres durante la ronda. `%TEMP%\metro-cache` (398 MB) no se puede borrar con un Metro abierto. Al cerrar el emulador y Metro quedaron 4,7 GB libres.
  - **Emulador con 2 GB:** a pedido de la sesión de costos de Eduardo se arrancó con `-memory 2048`. A mitad del viaje se colgó: `adb shell echo` no respondía en 30 s y Windows marcaba qemu como `Responding: False`, aunque `adb devices` lo seguía listando. Se cerró y se arrancó de nuevo (45 s), y al abrir la app en frío apareció "TriciGo no responde" (con "Esperar" siguió bien). La sesión de María y el viaje en curso sobrevivieron al reinicio.
  - **Para saber si el emulador sigue vivo:** una vez `Get-Process qemu-system-x86_64, emulator` no devolvió nada con el emulador corriendo, sin causa clara. `Get-CimInstance Win32_Process -Filter "Name='qemu-system-x86_64.exe'"` sí lo mostró.
- **Visto al probar los arreglos (2026-11-23, emulador, código de #1269 antes del merge), sin anotar como bug todavía:**
  - **Detalle de un viaje cancelado pagado con TriciCoin:** "Ride fare 1,533 CUP" en el desglose y "Estimated fare 1,533 TRC" debajo. Es la misma mezcla de monedas que R8-09, en otra pantalla.
  - **Disco:** el disco de datos del emulador (`userdata-qemu.img.qcow2`, en la carpeta del AVD `tricigo-test`) pesa 4,1 GB; con él, C quedó en 2,1 GB libres al apagar el emulador.
  - **`adb emu kill` se colgó;** se cerraron a la fuerza los procesos `qemu-system-x86_64` y `emulator`, sin tocar el servidor de adb (tiene el Samsung de otra sesión).

## Notas de la ronda 9 (2026-11-23)

No son bugs todavía. Quedan anotadas para decidir.

- **Dónde:**
  - **Dispositivo:** Pixel 6a (Android 17, unos 376 dp), por USB.
  - **Código:** la app de Play 1.8.0 (versionCode 40) con la OTA de producción `01a2065d` (master `34e6130b`), no el dev client: la conexión de esa PC no alcanzaba para bajarlo. Las causas se comprobaron después en master `fcb31041`.
  - **Cuentas:** una pasajera de prueba (`is_test`, SMS apagados, sin contactos de confianza) y QA Auto. QA Moto estaba en un viaje de la ronda 8.
- **Funcionó:**
  - **Moto Deportiva:** la tarjeta sale en gris ("Exclusiva · No disponible ahora") y tocarla no la elige. "Avísame" crea la fila en `moto_deportiva_waitlist` y cambia a "Te avisaremos". La suscripción sigue después de reiniciar la app, y en inglés también funciona. Al final se quitó la suscripción.
  - **Envío:** con el formulario vacío, "Solicitar envío" sigue deshabilitado (R5-11). El SMS al destinatario salió solo al número de ficción (`sms_log`, `delivery_recipient_notify`, `sent`). Se cobró el estimado: 4.120 en efectivo, 618 de comisión.
  - **Regalo por código:** 200 TC a QA Pasajero. Se devolvió por SQL con `send_gift`, y llegó el push "Recibiste un regalo".
  - **Cancelar a los 110 s de que QA Auto aceptó** (`b5dddd43`): la hoja mostró "Sin penalización", y el servidor respondió `is_grace: true`, sin fila en `cancellation_rating_events`.
- **No probado en la app:** objetos perdidos y disputas, apagados en producción. Se probaron por SQL, como la pasajera, dentro de un bloque que se deshizo:
  - el objeto perdido quedó `reported`, con un push para el chofer;
  - la disputa nació `open` y `normal`, con la contraparte puesta por el servidor, y el viaje pasó a `disputed`.
- **Para decidir:**
  - **Objetos perdidos y disputas:** si se encienden (R9-08). Hoy, abrir una disputa no avisa a la contraparte.
  - **Números de otros países** al invitar a dividir y al regalar por teléfono (R9-01, R5-01). El teléfono del destinatario de un envío acepta cualquiera.
  - **SMS al destinatario de un envío de prueba:** `notify_delivery_recipient_on_accept` no mira `is_test`, así que un envío de prueba con un número real le escribe a esa persona.
  - **Un chofer QA de carga fijo:** los tres tienen `accepts_cargo = false`, y el despacho de envíos lo exige. Para la ronda se habilitó en QA Auto por SQL y después se revirtió.
  - **Precio de madrugada:** el triciclo cuesta más que el auto en un viaje corto (5,250 contra 4,120 CUP por 0,5 km) y dice "Económico". Sale de la configuración de 00501.
  - **"Te avisaremos"** en Moto Deportiva quita la suscripción con un toque, sin preguntar ni avisar.
  - **"7833 CUP por km"** sale sin separador de miles al lado de "4,120 CUP", y en un viaje a tarifa mínima el número no dice nada útil.
- **Textos y detalles:**
  - Con el chofer en la recogida, el título y el recuadro dicen "Tu conductor llegó" dos veces, y en el mapa sigue la burbuja "2 min".
  - Los avisos locales "¡Tu conductor llegó!" y "Viaje completado" salen sin texto (R5-09 y las notas de la ronda 8).
  - El push final del viaje dividido dice "Pago: $4.120 CUP" y no menciona la parte en efectivo (R8-10).
  - **Regalo:** el campo del mensaje tiene como etiqueta su ejemplo ("¡Feliz cumple!"), como el del monto (ronda 8).
  - **Mis viajes:** un viaje cancelado del 15 de julio muestra "Detectando dirección..." como recogida (dato anterior a 00546).
  - **Buscador:** "Parque Nacional Caguanes" sale dos veces, a 2,3 y a 13,6 km. Los dos puntos están a más de 11 km uno del otro, así que no es el caso de R7-02, pero se ve igual.
- **Entorno:**
  - **Sin dev client:** con la app de Play, la primera vez corría un paquete viejo que ya tenía en memoria ("Envío · Delivery", "Buscar cerca" en 6 + 2). Hubo que cerrarla a la fuerza y abrirla otra vez para que cargara la OTA, y se descartó lo visto antes. Para la próxima: `am force-stop app.tricigo.client`, abrirla y confirmar con un texto nuevo (el envío dice "Mensajería · Paquetes").
  - **Envío completo sin la app del chofer:**
    1. Habilitar la carga en el vehículo del chofer QA (`accepts_cargo`, `max_cargo_weight_kg`, `accepted_cargo_categories`) y revertirla al final.
    2. Pedir el envío con un teléfono de ficción para el destinatario.
    3. Como el chofer: `accept_ride_v2`, `update_ride_status_v2` hasta `arrived_at_destination` y `validate_delivery_otp` con el código que muestra la app.
    4. Poner `delivery_photo_url` por SQL (la sube `upload-delivery-photo` con la sesión del chofer, que no hay) y llamar a `complete_ride_and_pay`.
  - **QA Auto quedó 11 minutos sin latido** entre dos pruebas: puede que el cron lo haya sacado de línea.
  - **"Depuración inalámbrica" no aparecía** en el Pixel, así que fue por USB.
- **Datos de prueba que quedaron:** el envío `3d80b6a7` (completado, efectivo, con una `delivery_photo_url` de prueba), el viaje dividido `845c7811` (completado, `mixed`) y `b5dddd43` (cancelado sin marca). QA Pasajero tiene una billetera `customer_cash` en 0 y un asiento de 0 por el viaje dividido. No quedó ningún viaje abierto.

## Automated findings awaiting a device round

### TG-301 · Trip history options lack a checked state

- **Status** Fix proposed. Rider and driver 1.8.1, master `1f02fec4`, 2026-12-18 at 23:01 UTC. React Native Web and jsdom only.
- **Severity** Medium. The filters work visually, but radio controls lack the checked state used by assistive technology.
- **Jira** [TG-301](https://edua56621636.atlassian.net/browse/TG-301), related to TG-11, TG-12 and TG-13.
- **Observed** Open the status options or reopen a selected service. All three status controls and the chosen service lack `aria-checked` in both themes.
- **Expected** The active option is checked and the others are unchecked. Clearing one choice preserves the other filters.
- **Retest** Run the [automated checks and pending device steps](../superpowers/plans/2026-12-18-tg11-history-radio.md#device-follow-up) on both apps.

### TG-170 · Driver or plate missing after an interrupted secondary read

- **Status** Open. TG-13 item 15, rider 1.8.1 on master `97b084b7`, 2026-12-18 at 05:28 UTC. Local screen harness only. No device round number assigned.
- **Severity** Medium. The trip remains usable but the passenger loses important vehicle identification.
- **Jira** TG-170, related to TG-13.
- **Observed** With an in-progress ride and only the first vehicle read failing, the driver name reappeared without the plate. When only the party profile read failed, the entire card was missing. Each failed read was attempted once during 11 active-ride lookups.
- **Expected** When connectivity returns and the same driver and vehicle are still assigned, recover the missing details.
- **Retest** Use the [local reproduction](../superpowers/plans/2026-12-18-tg13-ride-recovery-qa.md#tg-170--reproducing-partial-driver-data-loss) first. On a test device, reopen an assigned test ride under intermittent connectivity, restore connectivity, and verify the driver and plate without restarting. Add the device round ID and capture when confirmed.

### TG-260 and TG-261 · Rider mobile shared ride route

- **Status** Open. TG-13 item 6, rider 1.8.1 on `fa0d993e`, 2026-12-18 20:24 UTC. Isolated Expo screen, synthetic HTTP. Device confirmation pending.
- **Severity** Low for both. The current public sharing action opens the web route. Confirm whether the older mobile route remains supported.
- [TG-260](https://edua56621636.atlassian.net/browse/TG-260). Return HTTP 503 on lookup. The screen reports an expired or invalid link. A temporary failure should offer recovery.
- [TG-261](https://edua56621636.atlassian.net/browse/TG-261). After an empty result, change the parameter and hold the next read. The old missing message stays visible instead of loading.
- [Reproduction and boundaries](../superpowers/plans/2026-12-18-tg13-mobile-share-route.md) · [Vitest output](../superpowers/plans/2026-12-18-tg13-mobile-share-route.png).

### TG-171 · Trusted contacts still show an error after a successful focus refresh

- **Status** Open. TG-13 item 6, rider on master `97b084b7`, 2026-12-18. Local screen harness only, pending device confirmation.
- **Severity** Low. A manual retry restores the contacts.
- **Observed** Fail the initial list reads, restore connectivity and return to the screen. The focus request succeeds but the error remains. Retry fetches the same data and displays the list.
- **Expected** A successful refresh should restore the list without another tap.
- **Retest** Follow the [reproduction and control](../superpowers/plans/2026-12-18-tg13-trusted-contacts.md#tg-171--a-successful-focus-read-leaves-the-previous-error-visible), then repeat with a test account on Android and iOS. No trip or SOS is needed.

### TG-175 · Editing a legacy saved place removes the Home or Work shortcut

- **Status** Open. TG-13 item 3, rider on master `97b084b7`, 2026-12-18. Local screen tests, pending Android and iOS.
- **Severity** Medium. The address stays saved, but its shortcut disappears.
- **Observed** Load a place named Casa or Trabajo with no kind. Change only its note, save, then open the search panel with the saved data. The editor sends `kind: 'other'`. The panel offers to add the shortcut again. The same edit preserves an explicit home or work kind.
- **Expected** A note edit preserves the original slot, including the first matching legacy place when duplicates exist.
- **Retest** Use the [legacy fixtures and explicit-kind controls](../superpowers/plans/2026-12-18-tg13-saved-locations.md#reproduction-for-tg-175--editing-a-legacy-place-clears-its-shortcut). Confirm on a test device that the correct shortcut survives a reload.

### TG-176 · The saved-place address picker offers to open the editor again

- **Status** Open. TG-13 item 3, rider on master `97b084b7`, 2026-12-18. Local screen test with a simulated router, pending Android and iOS.
- **Severity** Low. A redundant navigation request was observed. Loss of draft data has not been established.
- **Observed** Start adding Home with Work already saved. Enter a note and focus the address field. Pressing “Agregar Trabajo” requests the same editor with `kind=work`.
- **Expected** The address picker inside the editor offers address choices without links back to the editor. The trip search still offers Home and Work.
- **Retest** Follow the [picker reproduction](../superpowers/plans/2026-12-18-tg13-saved-locations.md#reproduction-for-tg-176--the-address-picker-links-to-its-own-editor) and repeat on a device with each slot already filled in turn.

### TG-290 · A previous saved map pin can replace the latest choice

- **Status** Fix proposed. TG-13 item 3, rider 1.8.1, Expo web client on master `5e2bf3d3`, 2026-12-18. Pending browser retest.
- **Severity** Medium. The form can show an earlier point after the rider has moved the marker.
- **Jira** TG-290, related to TG-13.
- **Observed** Click A and B before either response. Return B then A. The map sends both to the form, ending with A. A pending response can also arrive after selection ends.
- **Expected** Only the most recent marker in the active selection can reach the form.
- **Retest** Run the [five map checks](../superpowers/plans/2026-12-18-tg13-saved-map-taps.md#tg-290-reproduction). Synthetic HTTP replies exercise both orders, reopening, unmounting and one normal selection.

### TG-310 · The rider's language row omits the current language from its accessibility metadata

- **Status** In review. TG-13 item 12, rider 1.8.1 on master `0665fa4c`, 2026-12-18 at 23:52 UTC. Simulated native props only.
- **Severity** Low. The selected language and explanation remain visible on screen.
- **Jira** [TG-310](https://edua56621636.atlassian.net/browse/TG-310), related to TG-13.
- **Observed** Profile → Settings displays the language but the button supplied only its name. No visible value or subtitle reached the corresponding native fields.
- **Expected** Keep the name, visible value and explanation separate. Omit values replaced by a custom control.
- **Retest** Follow the [three-language check](../superpowers/plans/2026-12-18-tg13-profile-row-language.md#tg-310-reproduction) and verify on TalkBack and VoiceOver.

### TG-179 · A late language update overwrites the latest choice in the rider profile

- **Status** Open. TG-13 item 12, rider on master `97b084b7`, 2026-12-18. Local screen test with synthetic HTTP responses, pending Android and iOS.
- **Severity** Medium. The rider profile in memory disagrees with the language shown and saved locally.
- **Jira** TG-179, related to TG-13.
- **Observed** Pick English, then Portuguese. Return the Portuguese profile first and the English profile last. Settings and local storage stay in Portuguese, while the in-memory profile reverts to English. The stored server value is unknown.
- **Expected** The profile and local language should agree on the last choice after both requests settle.
- **Retest** Follow the [response ordering reproduction](../superpowers/plans/2026-12-18-tg13-settings-language.md#reproduction-for-tg-179--stale-profile-after-rapid-language-changes). On a test device, repeat both response orders and verify the profile and language after a restart.

### TG-264 · A trailing page request can supersede the inbox reload

- **Status** Open. TG-13, rider 1.8.1, base `fa0d993e`, 2026-12-18 20:24 UTC. Vitest, jsdom and synthetic notices. Physical Android and iOS checks pending.
- **Severity** Medium. A rider can refresh again after scrolling stops.
- **Jira** [TG-264](https://edua56621636.atlassian.net/browse/TG-264).
- **Observed** With 20 notices, start refreshing or return to the screen and trigger the end of the list before another render. The previous page appends 20 more notices and the two new notices never appear.
- **Expected** The first page replaces the previous list. No old page may take precedence during that read.
- **Retest** [Both event orders](../superpowers/plans/2026-12-18-tg264-notification-pagination.md) · [Diagnostic capture](../superpowers/plans/2026-12-18-tg264-notification-pagination.png).

### TG-181 · A late failed request reverses a newer push category choice

- **Status** Open. TG-13 item 12, rider on master `97b084b7`, 2026-12-18 at 08:05 UTC. Simulated HTTP and device storage. Android and iOS pending.
- **Severity** Medium. The wrong local preference controls whether a promotion is displayed on the phone.
- **Jira** TG-181, related to TG-13.
- **Observed** Toggle promotions three times. Settle the last two requests successfully, then reject the first. The switch and storage both flip back to the initial value. Both starting states reproduce the issue.
- **Expected** An earlier failure must leave the last confirmed choice in effect. A single failed write must still restore the previous state.
- **Retest** Use the [delayed failure probe](../superpowers/plans/2026-12-18-tg13-notification-categories.md). Check stored state after reopening the screen and compare with the account in an authorized device round.

### TG-323 · The rider's browser cannot display the legal fallback

- **Status** Fix proposed in `codex/tg-13-rider-legal-web-c19`. TG-13 item 12, rider Expo web 1.8.1 on `d9899c48`, 2026-12-19 at 03:07 UTC. Before device QA.
- **Severity** Medium. Both public pages remain reachable by entering their addresses manually.
- **Jira** [TG-323](https://edua56621636.atlassian.net/browse/TG-323), related to TG-13.
- **Observed** After a CMS failure, Profile → About embeds Terms or Privacy in a frame. The public pages prohibit framing. No retry action appears.
- **Expected** Offer the corresponding document as a link and let the rider repeat the CMS read.
- **Retest** Run the [browser fallback checks](../superpowers/plans/2026-12-19-tg323-rider-legal-web.md#retest). The native WebView follows a different path.

### TG-228 · Retry abandons the web fallback

- **Status** Fix proposed in `codex/tg-13-rider-legal-reads`. TG-13 item 12, rider 1.8.1 on master `cc2c5d23`, 2026-12-18 at 16:09 UTC. Terms and Privacy screen tests, pending Android and iOS.
- **Severity** Medium. A temporary failure can block access to a readable document until the screen is reopened.
- **Jira** [TG-228](https://edua56621636.atlassian.net/browse/TG-228), related to TG-13.
- **Observed** The CMS returned no row. After the native browser failed and the rider tapped Retry, the next CMS read failed too. The screen kept showing the error without reopening the browser.
- **Expected** Retry should offer the matching fallback again after checking the CMS. An obsolete browser callback should have no effect.
- **Retest** Run the [document checks](../superpowers/plans/2026-12-18-tg13-rider-legal-reads.md#tg-228--retry-abandons-the-web-fallback) and trigger connection and HTTP failures separately on both routes.

### TG-229 · A blank translation hides readable content

- **Status** Fix proposed in `codex/tg-13-rider-legal-reads`. TG-13 item 12, rider 1.8.1 on master `cc2c5d23`, 2026-12-18 at 16:09 UTC. Terms and Privacy screen tests, pending Android and iOS.
- **Severity** Medium. The screen can be blank even when another translation is available.
- **Jira** [TG-229](https://edua56621636.atlassian.net/browse/TG-229), related to TG-13.
- **Observed** A synthetic English body with spaces masked readable Spanish text. With both bodies blank, the screen showed the CMS title alone.
- **Expected** Use readable text from the alternate language if present. Otherwise load the matching web page.
- **Retest** Run the [document checks](../superpowers/plans/2026-12-18-tg13-rider-legal-reads.md#tg-229--a-blank-translation-hides-readable-content) and check both language combinations on a test device.

### TG-230 · Returning leaves an earlier version on screen

- **Status** Fix proposed in `codex/tg-13-rider-legal-reads`. TG-13 item 12, rider 1.8.1 on master `cc2c5d23`, 2026-12-18 at 16:09 UTC. Terms and Privacy screen tests, pending Android and iOS.
- **Severity** Medium. Riders may keep reading an earlier document after an update.
- **Jira** [TG-230](https://edua56621636.atlassian.net/browse/TG-230), related to TG-13.
- **Observed** Opening each route and returning twice while it stayed mounted produced one CMS read in total.
- **Expected** Refresh on return, keeping the current paragraphs visible while waiting. Only the newest result should update the screen.
- **Retest** Run the [document checks](../superpowers/plans/2026-12-18-tg13-rider-legal-reads.md#tg-230--returning-leaves-an-earlier-version-on-screen) and repeat after backgrounding the app and check for scroll jumps.

### TG-183 · Dispute validation messages switch to Spanish

- **Status** Open. TG-13 item 7, rider on master `97b084b7`, 2026-12-18. Screen harness only, pending Android and iOS.
- **Severity** Low. The rider can correct the description but may not understand the limit.
- **Jira** TG-183, related to TG-13.
- **Observed** Select English or Portuguese, choose the wrong route reason and submit 9 or 2,001 characters. All four alerts explain the length limit in Spanish. No dispute is submitted.
- **Expected** The explanation uses the selected language and the applicable length limit.
- **Retest** Run the [localized validation checks](../superpowers/plans/2026-12-18-tg13-rider-report-forms.md#tg-183--dispute-validation-switches-to-spanish), then check both limits and corrected descriptions in each language on a test device.

### TG-269 · A previous city's weather stays visible

- **Status** Local fix proposed. TG-13 rider 1.8.1 on master `fa0d993e`, 2026-12-18 at 20:28 UTC. Simulated weather and positions, pending Android and iOS.
- **Severity** Medium. A stale location can continue supplying the displayed weather.
- **Jira** [TG-269](https://edua56621636.atlassian.net/browse/TG-269), related to TG-13.
- **Observed** A distant position or no position retained the previous city. Refocus did not revalidate expired observations.
- **Expected** Hide unrelated readings, clear loading on location loss and check the cache on return.
- **Retest** Run the [location checks](../superpowers/plans/2026-12-18-tg13-rider-weather.md#tg-269--a-previous-citys-reading-stays-visible) and verify the chip and accessible label on a test build.

### TG-270 · Missing weather temperatures become zero

- **Status** Local fix proposed. TG-13 rider 1.8.1 on master `fa0d993e`, 2026-12-18 at 20:28 UTC. Simulated weather and storage, pending Android and iOS.
- **Severity** Medium. Invalid temperatures can be displayed and cached as real observations.
- **Jira** [TG-270](https://edua56621636.atlassian.net/browse/TG-270), related to TG-13.
- **Observed** Missing or invalid temperatures yielded 0 °C. A value beginning with digits followed by letters yielded the digits alone.
- **Expected** Skip invalid observations, preserve a genuine zero and recover from a cached null.
- **Retest** Run the [temperature checks](../superpowers/plans/2026-12-18-tg13-rider-weather.md#tg-270--missing-temperatures-become-zero) on controlled data.

### TG-184 · The dispute form requests an upload before validating the description

- **Status** Open. TG-13 item 7, rider on master `97b084b7`, 2026-12-18. Screen harness with a simulated uploader, pending Android and iOS.
- **Severity** Medium. Invalid text can trigger unnecessary evidence transfers on a slow connection.
- **Jira** TG-184, related to TG-13.
- **Observed** Attach a synthetic photo and submit nine characters. The form calls the upload helper before displaying a length warning. Correcting the draft and resubmitting calls the helper again. Only the corrected dispute reaches the simulated insert endpoint. No file was transferred.
- **Expected** The invalid draft stays editable without requesting an upload. Submitting the corrected draft requests one upload.
- **Retest** Follow the [upload order probe](../superpowers/plans/2026-12-18-tg13-rider-report-forms.md#tg-184--dispute-evidence-upload-requested-before-validation) and verify both length boundaries with a simulated uploader.

### TG-239 · Operator changes while the app is away

- **Status** Fix proposed in `codex/tg-13-rider-operator-phone`. TG-13 items 5 and 12, rider 1.8.1 on master `373eda8d`, 2026-12-18 at 16:31 UTC. Synthetic subscriber tests, pending Android and iOS.
- **Severity** Medium. The rider can still see a previous support contact after a change of shift.
- **Jira** [TG-239](https://edua56621636.atlassian.net/browse/TG-239), related to TG-13.
- **Observed** A subscriber that stayed mounted retained operator A on refocus and after resuming the app, even when the next response would return B or no operator.
- **Expected** Read the public contact on return. Use the new operator or clear a confirmed absence. Keep the cache available offline.
- **Retest** Run the [shift change checks](../superpowers/plans/2026-12-18-tg13-support-phone.md#tg-239--operator-changes-while-the-app-is-away) and compare the first contact before and after a simulated handover.

### TG-240 · A previous screen rolls back the cache

- **Status** Fix proposed in `codex/tg-13-rider-operator-phone`. TG-13 items 5 and 12, rider 1.8.1 on master `373eda8d`, 2026-12-18 at 16:31 UTC. Synthetic subscriber tests, pending Android and iOS.
- **Severity** Medium. Reopening offline can restore an earlier operator or lose the latest contact.
- **Jira** [TG-240](https://edua56621636.atlassian.net/browse/TG-240), related to TG-13.
- **Observed** After a newer screen cached B, an older screen's delayed response stored A or deleted B. A delayed local write could also replace B.
- **Expected** The latest public lookup should determine both the visible contact and the final cached number.
- **Retest** Run the [delayed response and write checks](../superpowers/plans/2026-12-18-tg13-support-phone.md#tg-240--a-previous-screen-rolls-back-the-cache) and verify the cached number after an offline reopen.

### TG-191 · Zero referral amounts still show positive offers

- **Status** Open. TG-13 item 10, rider on master `97b084b7`, 2026-12-18. Synthetic screen tests, pending Android and iOS.
- **Severity** Medium. The screen can promise an amount that the configuration has disabled.
- **Jira** TG-191, related to TG-13.
- **Observed** With both values set to zero on first load, the offer says 500 TriciCoin. After refreshing from 750 and 125 to zero, the history updates but both original amounts stay visible. No payment was tested.
- **Expected** Explicit zero should remove the positive promise and the disabled welcome note.
- **Retest** Run the [zero amount probes](../superpowers/plans/2026-12-18-tg13-rider-referrals.md#tg-191--zero-amounts-leave-a-positive-offer-visible) on a fresh screen and after focus with simulated configuration.

### TG-253 · Recents · Overlapping writes

- **Status** Local fix proposed. TG-13 item 3, rider 1.8.1 on master `fa0d993e`, 2026-12-18 at 20:23 UTC. In-memory service tests, pending Android and iOS.
- **Severity** Medium. Recent pickup and drop-off entries can lose their notes.
- **Jira** [TG-253](https://edua56621636.atlassian.net/browse/TG-253), related to TG-13.
- **Observed** Two concurrent saves for distant locations left only the second address. An earlier repair could also erase a newer addition.
- **Expected** Apply service operations in order and retain the ten latest distinct locations.
- **Retest** Run the [recent-address checks](../superpowers/plans/2026-12-18-tg13-rider-recent-addresses.md#tg-253--overlapping-writes) and confirm on a test build.

### TG-254 · Recents · Neighboring doors

- **Status** Local fix proposed. TG-13 item 3, rider 1.8.1 on master `fa0d993e`, 2026-12-18 at 20:23 UTC. In-memory service tests, pending Android and iOS.
- **Severity** Medium. A rider loses a distinct location and its associated note.
- **Jira** [TG-254](https://edua56621636.atlassian.net/browse/TG-254), related to TG-13.
- **Observed** Two different house numbers eleven metres apart became a single entry.
- **Expected** Require both matching cleaned text and nearby coordinates before replacing a prior location.
- **Retest** Run the [recent-address checks](../superpowers/plans/2026-12-18-tg13-rider-recent-addresses.md#tg-254--neighboring-doors) and confirm on a test build.

### TG-258 · Recents · Failed local read

- **Status** Local fix proposed. TG-13 item 3, rider 1.8.1 on master `fa0d993e`, 2026-12-18 at 20:23 UTC. In-memory service tests, pending Android and iOS.
- **Severity** Medium. A temporary storage failure can wipe the existing recent list.
- **Jira** [TG-258](https://edua56621636.atlassian.net/browse/TG-258), related to TG-13.
- **Observed** Saving B after a read failure persisted B alone and dropped A.
- **Expected** Skip the write when the prior list is unavailable.
- **Retest** Run the [recent-address checks](../superpowers/plans/2026-12-18-tg13-rider-recent-addresses.md#tg-258--failed-local-read) and confirm on a test build.

### TG-303 · Rider offline notice offers an empty button

- **Status** Automated fix verified in `8f561268`. TG-13 item 15, client 1.8.1 on master `08c1c3e0`, 2026-12-18 at 23:03 UTC. Device round pending.
- **Severity** Low. The offline message remains readable, but keyboard and screen reader users encounter an unusable control.
- **Observed** The empty notice rendered a focusable button. With synthetic rows, React Native Web omitted the expanded state and a new batch inherited the open list.
- **Expected** Announce the offline text without offering an empty action. Only pending rows get a disclosure button. Reset it when the last row leaves.
- **Retest** See [five queue states and native checks](../superpowers/plans/2026-12-18-tg13-offline-disclosure.md#tg-303-reproduction-and-evidence). Four failures before the fix, five passes after it. TalkBack and VoiceOver remain unverified.

### TG-192 · Referral loading error remains after a successful focus refresh

- **Status** Open. TG-13 item 10, rider on master `97b084b7`, 2026-12-18. Synthetic screen test, pending Android and iOS.
- **Severity** Low. Manual retry restores the screen.
- **Jira** TG-192, related to TG-13.
- **Observed** Fail the personal code read on mount. Return to the screen with a successful response. The error remains until the rider taps retry.
- **Expected** The automatic refresh should display the code and history as soon as the requests succeed.
- **Retest** Follow the [focus and manual retry comparison](../superpowers/plans/2026-12-18-tg13-rider-referrals.md#tg-192--a-successful-focus-refresh-leaves-the-error-visible) before retesting on a device.

### TG-278 · Distinct cross streets disappear from the rider search

- **Status** Fix proposed. TG-13 item 3, rider 1.8.1 on master `435897fa`, 2026-12-18. Synthetic screen tests, pending Android and iOS.
- **Severity** Medium. The rider cannot choose another suggested street.
- **Jira** TG-278, related to TG-13.
- **Observed** “Infanta e/” shows only Reina. “Infanta e/ Reina y” shows only Carlos III. Both lists lose Zanja.
- **Expected** Keep distinct choices in order and resolve a point only after the complete block is selected.
- **Retest** Run the [selector and screen cases](../superpowers/plans/2026-12-18-tg13-cross-street-choices.md#reproduction-and-results). Five checks failed before the selector fix and passed after it.

### TG-281 · A trailing space counts as a street name

- **Status** Fix proposed. TG-13 item 3, rider 1.8.1 on master `435897fa`, 2026-12-18. Synthetic tests, pending Android and iOS.
- **Severity** Medium. A common way of typing an address interrupts suggestions.
- **Jira** TG-281, related to TG-13.
- **Observed** Add a space after “Infanta e/” and the list goes empty. Two spaces after “y” can make a block look complete with an empty second street.
- **Expected** Keep waiting for the missing street when the rider types spaces.
- **Retest** Run the [parser and screen cases](../superpowers/plans/2026-12-18-tg13-cross-street-choices.md#reproduction-and-results). Four parser checks and one screen check failed before trimming and passed after it.

### TG-282 · Unresolved cross streets show a distance of zero

- **Status** Open. TG-13 item 3, rider 1.8.1 on master `435897fa`, 2026-12-18. Synthetic location, pending Android and iOS.
- **Severity** Low. Unknown distances look like a point at the rider’s location.
- **Jira** TG-282, related to TG-13.
- **Observed** “Infanta e/ Reina” displays “0 m” before any point is available.
- **Expected** Show distance only for a resolved point. Keep a genuine zero visible.
- **Retest** Use the [separate display probe](../superpowers/plans/2026-12-18-tg13-cross-street-choices.md#separate-display-issue). The selector and parser fixes leave this open.

### TG-193 · Follow-up read failures reopen an accepted referral

- **Status** Open. TG-13 item 10, rider on master `97b084b7`, 2026-12-18. Simulated RPC and read responses, pending Android and iOS.
- **Severity** Medium. The rider can see contradictory feedback and submit the same code again.
- **Jira** TG-193, related to TG-13.
- **Observed** After the RPC returns an ID, a failed status lookup restores the Apply button despite a success notice. If the initial row lookup fails instead, the screen shows an error and allows another attempt. The simulated retry reports that a code was already used. Focus then restores the accepted state.
- **Expected** Preserve the confirmed result or reconcile it through a read without another submission.
- **Retest** Run both [follow-up read probes](../superpowers/plans/2026-12-18-tg13-rider-referrals.md#tg-193--failed-reads-after-a-successful-application) separately. No duplicate award was tested or observed.

### TG-243 and TG-244 · Rider blocked list after returning or refreshing

- **Status** Open. TG-13 item 12, rider 1.8.1 on `373eda8d`, 2026-12-18 at 16:31 UTC. Medium severity for each. Synthetic HTTP, pending Android and iOS.
- [TG-243](https://edua56621636.atlassian.net/browse/TG-243). Return to the mounted screen or foreground the app after a list change. Only one read runs in total. Both events should request the current list.
- [TG-244](https://edua56621636.atlassian.net/browse/TG-244). Refresh before the initial load finishes. After an empty refresh, an older row or error replaces the empty state. The latest refresh should win. Check whether a phone allows this gesture during loading.
- [Four reproducible probes](../superpowers/plans/2026-12-18-tg13-blocked-reads.md) · [Vitest output](../superpowers/plans/2026-12-18-tg13-blocked-reads.png). No block or unblock action.

### TG-198 · An older device list response can hide a newer refresh

- **Status** Open. TG-13 item 12, rider on master `97b084b7`, 2026-12-18. Read-only synthetic screen tests, pending Android and iOS.
- **Severity** Medium. Riders can see a stale device list or an obsolete error.
- **Jira** TG-198, related to TG-13.
- **Observed** Start two focus reads. Return the newer tablet list, then the older phone list or a 503. The phone or error replaces the tablet. An older failure arriving before the newer success also leaves the error visible.
- **Expected** The most recent refresh determines the displayed list or error. A failure of the most recent read should still offer Retry.
- **Retest** Run the [response ordering probe](../superpowers/plans/2026-12-18-tg13-rider-devices.md#tg-198--overlapping-device-reads-can-hide-a-newer-list). Compare all four sequences with simulated data. No device management action is needed.

### TG-226 · Blog shows an empty feed when the first read fails

- **Status** Fix proposed in `codex/tg-13-rider-blog-read`. TG-13 item 12, rider 1.8.1 on master `87c81bfd`, 2026-12-18. Local screen tests, pending Android and iOS.
- **Severity** Medium. Riders cannot tell whether the feed loaded and cannot retry a failed page directly.
- **Jira** [TG-226](https://edua56621636.atlassian.net/browse/TG-226), related to TG-13.
- **Observed** A 503 on opening Profile → Blog shows “No hay publicaciones aún”. A failed next page or refresh offers no retry action.
- **Expected** Show an error and retry the failed page while retaining loaded articles. A successful empty first page should still show the empty feed.
- **Retest** Run the [failed read checks](../superpowers/plans/2026-12-18-tg13-rider-blog.md#tg-226--a-failed-read-looks-empty) and repeat on a device under intermittent connectivity.

### TG-409 · A partially translated post loses its title or body

- **Status** Fix proposed. TG-13 item 12, rider Profile → Blog, 2026-12-20. Synthetic HTTP and rendered screen on `52b8b410`. Android and iOS pending.
- **Severity** Medium. Published content cannot be identified or read in the selected language even though another version is available.
- **Jira** [TG-409](https://edua56621636.atlassian.net/browse/TG-409), related to TG-13.
- **Observed** Open a Spanish post with empty English fields in English, or change languages while reading. The title or body disappears.
- **Expected** Use the other readable version of each blank field and prefer any translation that becomes available on refresh.
- **Retest** Run [the language and refresh checks](../superpowers/plans/2026-12-20-tg13-blog-languages.md) and repeat with a partially translated fixture on both platforms.

### TG-227 · An old Blog page can appear after a newer refresh

- **Status** Fix proposed in `codex/tg-13-rider-blog-read`. TG-13 item 12, rider 1.8.1 on master `87c81bfd`, 2026-12-18. Local screen tests, pending Android and iOS.
- **Severity** Medium. Riders see repeated or stale articles even after refreshing.
- **Jira** [TG-227](https://edua56621636.atlassian.net/browse/TG-227), related to TG-13.
- **Observed** Two end events requested offset 10 twice. A delayed page appended old rows after a newer refresh. A shifted page boundary also repeated an article.
- **Expected** Request the next page once, keep only new IDs and ignore responses superseded by a refresh.
- **Retest** Run the [page ordering checks](../superpowers/plans/2026-12-18-tg13-rider-blog.md#tg-227--an-obsolete-or-repeated-page-changes-the-list) and verify focus with two pages loaded on a device.

### TG-200 · An older startup read overrides the theme selected in Profile

- **Status** Fix proposed in [#1582](https://github.com/AgenciaSeniors/TriciGo/pull/1582). TG-13 item 12, rider 1.8.1 on master `e98aee66`, 2026-12-18 at 10:57 UTC. Simulated storage timing, pending Android and iOS.
- **Severity** Low. The visible selection and the saved appearance disagree.
- **Jira** [TG-200](https://edua56621636.atlassian.net/browse/TG-200), related to TG-13.
- **Observed** Hold the initial dark preference read. Choose light in Profile and verify that it is saved. Complete the earlier read. The selector switches to dark while storage still contains light.
- **Expected** The newer choice stays selected. With no intervening choice, the saved mode should be restored.
- **Retest** Run the [delayed preference probe](../superpowers/plans/2026-12-18-tg13-profile-appearance.md#tg-200--a-delayed-restore-can-replace-a-newer-profile-choice). On a test device, establish whether Profile can become interactive before the preference read finishes.
