# Web y app del pasajero: qué tiene cada una

> Revisada el 2026-12-23 contra `master` (`7eba0610`), mirando las rutas y las llamadas de `apps/web` y `apps/client`. Reemplaza la versión anterior, que mezclaba listas de mayo y junio: marcaba como pendientes cosas hechas hace meses, como retiradas cosas que hoy existen detrás de un interruptor (disputas, objetos perdidos, viajes recurrentes) y como "por delante" a la web en cosas que la app ya tiene.

La regla es que la web (tricigo.com) y la app del pasajero hagan lo mismo; cada una con su diseño. Casi toda la lógica vive en `packages/api` y `packages/utils`, así que las dos llaman a los mismos servicios. Cuando cambies algo del pasajero, revisa las dos (`CLAUDE.md`, § «Checklist de paridad cross-app»).

**Cómo se comprobó:** por cada función se buscó en las dos apps la pantalla y la llamada al servicio o la función del servidor. No se probó cada pantalla a mano. Donde algo depende de un interruptor, la tabla dice su valor en producción al 2026-12-23. Unos están en `feature_flags` y otros en `platform_config`.

## TG-18 rider parity

Checked the rider app and web code on 2026-12-23 at `master` `7eba0610`. Nine features have an implementation on both platforms (1, 3–5, 7–10 and 12). Two were added on 2027-01-01: Web Push ([plan](superpowers/plans/2026-12-20-tg18-web-push.md)), which waits for its keys, and fleet management (11, [plan](superpowers/plans/2026-12-19-tg18-web-fleet.md)). Trip insurance is excluded.

| # | Capability | What the code does | Remaining work or verification |
|---|---|---|---|
| 1 | Block and report | Web [driver actions](../apps/web/src/components/DriverSafetyActions.tsx) offer both actions in chat and ride details. The app offers both in chat and blocking in ride details. Both list blocked users under `/profile/blocked-users`. | Check reporting, unblocking and whether dispatch excludes a blocked driver from new requests. |
| 2 | Web Push | [Web settings](../apps/web/src/app/profile/settings/page.tsx) has a switch for this browser (`WebPushGroup`). [send-push](../supabase/functions/send-push/index.ts) writes to the browsers next to the phones, with the same categories. Off until `00878` is applied and the VAPID keys are loaded ([runbook](runbooks/web-push.md)). | With the keys loaded, get a test notice with every tab closed on desktop Chrome, Android Chrome and an iPhone with the site on its home screen. Repeat after signing out and after another account signs in. |
| 3 | Share a delivery | `DeliveryShareButton` and `RideActiveView` combine the tracking link and four-digit code. Web uses the browser share sheet or copies the message, once per tap (`useShareAction`). Canceling neither copies nor marks the delivery as shared, and the page says so when the browser blocks both ways. | Check it on a physical device, also after restoring the permission. |
| 4 | Notification preferences | Both settings screens use `notificationService` for ride updates, chat messages, payment updates and promotions. [Web settings](../apps/web/src/app/profile/settings/page.tsx) save one category at a time. | Check each switch after reload and verify that a failed save restores the previous value. These switches do not grant browser permission or consent to marketing email. |
| 5 | Gift QR | The [web scanner](../apps/web/src/app/wallet/gift/scan/page.tsx) accepts rider, driver and web gift links. It uses the browser detector or a local decoder. The app uses `GiftQrScanner`. | Keep full page loads into and out of the camera route. Test all three link formats, unrelated codes, denied permission, retry and camera release on a physical device. |
| 6 | Trip insurance | Excluded from 2.0.0. The app keeps the selector code inside `ReviewingView`, a booking step nothing opens: turning the switch on would not show it. | Keep `trip_insurance_enabled` off. Do not add a web selector or enable charges. |
| 7 | Revoke tracking links | [Web sharing](../apps/web/src/hooks/useTripShare.ts) and the app use `rideService.revokeShareToken`. Web guards against late reads and listens for changes in other tabs. The [shared page](../apps/web/src/app/track/share/[token]/page.tsx) drops the trip, the driver and the delivery photo as soon as a read says the link is gone, whatever order the reads arrive in. | Open the link on another device, revoke it and share again: the new link works and the old one does not. |
| 8 | Safety and support | [Web Safety](../apps/web/src/app/profile/safety/page.tsx) opens `/support` with `ride_issue` and the active ride when available. The form checks ownership. App Safety opens Help with the same category and a safety subject. | Check the ticket category and linked ride in QA. Confirm signed-out WhatsApp and email destinations without sending a message. |
| 9 | Route traveled | Both ride detail maps use `buildRideDetailRoute` for recorded GPS points. Web keeps the planned route if the trail is unavailable. | Test trips with and without GPS data. Switch rides while a read is pending. The previous trail must disappear. |
| 10 | FAQ search | [Web Help](../apps/web/src/app/profile/help/page.tsx) has nine questions and [public Support](../apps/web/src/app/support/SupportHelp.tsx) has twelve. Both search [questions and answers](../apps/web/src/lib/support-faq.ts) without requiring accents, including prices and promo codes. [Rider Help](../apps/client/app/profile/help.tsx) has ten questions including the same two topics. | On a signed-out browser, search for the price, try a query with no results, then find the promo code without reloading. Check that the answer distinguishes **Aplicar** after an estimate from an eligible automatic signup code. Check shared links, language changes and lost-item guidance on devices. |
| 11 | Fleet management | `/profile/fleet`, from the profile menu: the request, its state and that of each driver, adding, inviting again, the licence photo, editing, and leaving a fleet. Same [service](../packages/api/src/services/fleet.service.ts) and rules (`@tricigo/utils/fleet`) as the app's `profile/fleet`, `profile/add-fleet-driver` and `profile/edit-fleet`. | Integrated round of TG-14: a real photo from Chrome Android and Safari iPhone. |
| 12 | Driver count and email consent | Web (`useRideOfferStats`, `RideStatusCard`) and app read `getRideOfferStats` and use the [shared search rules](../packages/utils/src/searchWait.ts): the larger of pending offers and active reviewers, never zero, and help from 45 seconds only while online with no driver reviewing. Web `MarketingConsentPrompt` and app `MarketingConsentSheet` ask about email campaigns. Both settings screens use `authService.setMarketingOptIn`. | Check reconnects and consent persistence on a physical device. |

This source audit does not verify device behavior or TG-14 acceptance. Record results for desktop Chrome, Android Chrome and iPhone Safari separately, identifying emulators, simulators and physical devices.

## Iguales en las dos

| Función | Web | App |
|---|---|---|
| Login por teléfono con código, Google y Apple; completar perfil; confirmar teléfono | `/login`, `/complete-profile`, `/verify-phone` | `(auth)/` |
| Pedir un viaje: tipos de vehículo, tarifa, paradas, promo, código de origen, pago en efectivo, TriciCoin o mixto | `/book` | `(tabs)/index.tsx` |
| Viaje compartido en triciclo con descuento por asiento | `/book` | inicio |
| Moto Deportiva y «Avísame» | `/book` | inicio |
| Envíos (paquete, destinatario, código y foto de entrega) | `/book`, `/track/[id]` | inicio, `RideActiveView` |
| Seguir el viaje: conductor en el mapa, llegada, barra de progreso, avisos de señal | `/track/[id]` | `RideActiveView` |
| Cuánto se paga y cómo (efectivo, saldo, mixto o empresa), de la búsqueda al cierre: con «~» hasta que el servidor cobra (TG-109) | `RidePaymentLine` en `/track/[id]`, solo para el pasajero | `RidePaymentLine` en `RideActiveView` y `RideCompleteView` |
| «Pedir ayuda» a soporte mientras busca | `SupportHelpCard` | `SupportHelpButton` |
| Propuesta de soporte para cambiar el tipo de vehículo | `/track/[id]` | `ServiceProposalCard` |
| Confirmar que el viaje terminó cuando el conductor lo pide (00697) | `/track/[id]` | `RideFinishConfirmCard` |
| Cancelar con aviso de reputación (sin cobro) | `CancelRideDialog` | `CancelRideSheet` |
| Compartir el viaje y «Dejar de compartir» | `/track/[id]` | `RideActiveView` |
| Chat con el conductor, con no leídos | `/chat/[rideId]`, `useUnreadChatCount` | `chat/[rideId]`, `RideActiveView` |
| SOS y contactos de confianza | `/track/[id]`, `/profile/safety`, `/profile/trusted-contacts` | `SafetySheet`, `profile/safety`, `profile/trusted-contacts` |
| Dividir la tarifa (invitar, aceptar, rechazar) | `/track/[id]`, banner en `/book` | `FareSplitSheet`, `SplitInviteCard` |
| Calificar al conductor | `RateDriverCard` en `/track/[id]` y `/rides/[id]` | `RideCompleteView` al terminar, `RateDriverCard` en `ride/[id]` |
| Historial, detalle de viajes y exportar a CSV | `/rides`, `/rides/[id]` | `(tabs)/rides.tsx`, `ride/[id]` |
| Billetera: saldo, movimientos, recarga con NETOPIA | `/wallet` | `(tabs)/wallet.tsx` |
| Regalos: enviar, mi código y QR, escanear el QR de otro | `/wallet/gift`, `/wallet/gift/scan`, `/gift/[code]` | `wallet/gift`, `GiftQrScanner`, `gift/[code]` |
| Referidos y promos por enlace | `/profile/referral`, `/refer/[code]`, `/promo/[code]` | `profile/referral`, `refer/[code]`, `promo/[code]` |
| Lugares guardados, dispositivos, usuarios bloqueados | `/profile/saved-locations`, `/profile/devices`, `/profile/blocked-users` | `profile/saved-locations`, `profile/devices`, `profile/blocked-users` |
| Cuenta de empresa: solicitud, empleados, políticas, saldo y recarga, facturación y reportes | `/profile/corporate`, y la solicitud pública `/empresas/registro` | `profile/corporate` |
| Flota de conductores: solicitud, conductores, foto de la licencia, editar y salir | `/profile/fleet`, en el menú del perfil | `profile/fleet`, `profile/add-fleet-driver`, `profile/edit-fleet`, desde Corporativo |
| Soporte: ayuda, tickets y su conversación | `/support`, `/support/[ticketId]`, `/profile/help` | `profile/help`, `profile/ticket-detail` |
| Notificaciones dentro de la app | `/notifications`, siempre en el menú | `notifications/`; la campana sale con `notification_center_enabled` (prendido) |
| Confirmar el correo | Aviso en `/profile` y `/profile/edit`; el enlace abre `/auth/email-confirmed` | `EmailConfirmRow` en el perfil |
| Eliminar la cuenta | `/account/delete` | `profile/settings` |
| Idioma, tema, SMS del viaje y correos de novedades | `/profile/settings` | `profile/settings`; el tema, en el perfil |
| Contestar si el conductor ya llegó (00783) | `ArrivalRequestCard` en `/track/[id]` | `ArrivalRequestCard` en `RideActiveView` |
| Agregar una parada durante el viaje | `/track/[id]` | `RideActiveView` |
| Notas para el conductor en la recogida y el destino | `/book` | hoja de pedir |
| Aviso de sin conexión | `WebOfflineBanner` | `OfflineBanner` |
| Nivel (bronce a diamante) | `/profile` | perfil |

## Detrás de un interruptor

Valor en producción al 2026-12-23. Los de `feature_flags` se cambian en Ajustes → Feature flags; los de `platform_config`, en Ajustes → Configuración de plataforma. Los dos piden super admin.

| Función | Interruptor | En producción | Notas |
|---|---|---|---|
| Disputa de un viaje | `formal_disputes_enabled` | Prendido | Web `/rides/[id]/dispute`, app `ride/dispute/[rideId]` |
| Objeto perdido | `lost_and_found_enabled` | Prendido | Web `/rides/[id]/lost-item`, app `ride/lost-item/[rideId]` |
| Viajes programados | `scheduled_rides_enabled` | Prendido | Web: `ScheduleRideField` en `/book`. App: `ScheduleRideRow` en la hoja de pedir. Las dos mandan `scheduled_at` |
| Preferencias de viaje | `ride_preferences_enabled` | Prendido | Ver la diferencia de abajo |
| Campana de notificaciones | `notification_center_enabled` | Prendido | Solo lo lee la app |
| Recarga para otra persona (diáspora) | `diaspora_recharge_enabled` | Prendido | Solo web |
| Recarga con tarjeta | `netopia_enabled`, `stripe_enabled` (`platform_config`) | NETOPIA prendido, Stripe apagado | Los lee el servidor |
| Viajes recurrentes | `recurring_rides_enabled` | Apagado | Las dos esconden la entrada del menú |
| «Sube tu oferta» (TG-34) | `fare_raise_enabled` (`platform_config`) | Apagado | `FareRaiseCard` en las dos, mientras busca |
| Viaje para otra persona | `guest_rides_enabled` (`platform_config`) | Apagado | `GuestRideForm` en `/book` y en la hoja de pedir. El servidor lo rechaza además mientras exista la restricción `rides_guest_booking_rollout` (00769) |
| Envío en bicicleta | `bicicleta_public` (`platform_config`) | Apagado | En las dos; apagado, lo ven solo cuentas de prueba |
| Seguro de viaje | `trip_insurance_enabled` | Apagado | Solo hay código en la app, en un paso que nada abre |
| Calificación con etiquetas | `categorized_ratings_enabled` | Sin verificar | Web: `RateDriverCard`. App: `RideCompleteView` |
| Tarjeta de Moto Deportiva | `moto_deportiva_card_visible` (`platform_config`) | Prendido | En las dos |

## Diferencias que existen hoy

Para Web Push, ver [TG-18](#tg-18-rider-parity). Los viajes programados están en la tabla de interruptores.

| Función | Web | App | Comentario |
|---|---|---|---|
| Pedir un viaje a cargo de la empresa | Selector «Cobrar a» en `/book` | No se puede: `profile/corporate` muestra y administra la cuenta, pero nada la elige al pedir | Falta en la app |
| Recibo y propina de un viaje ya terminado | `/track/[id]` y `/rides/[id]`, en cualquier momento | Solo en la pantalla del final (`RideCompleteView`) | En la app, quien la cierra ya no los tiene |
| Cancelar con el viaje en curso | Hasta que el conductor llega a la recogida | También durante el viaje | |
| Hablar con el conductor | WhatsApp y chat | Llamada y chat | |
| Método de pago por defecto | Se guarda, pero `/book` empieza con el último usado en ese navegador o con efectivo | Se usa al pedir | Falta en la web |
| Resultado de una recarga con tarjeta | Sigue preguntando después de un rechazo | Se detiene en el primer rechazo | Falta en la app |
| Marcar como de emergencia un contacto ya guardado | Sí | Solo al agregarlo | |
| SOS | Un toque y una confirmación | Mantener presionado 2 segundos | |
| Filtros del historial | Estado, servicio, pago, fechas y «Corporativo» | Estado, servicio y pago | |
| Preferencias de viaje | En el menú del perfil siempre y, con el interruptor prendido, también en `/book`; apagado, la página dice «Próximamente» | Ninguna pantalla abre `profile/ride-preferences`; las ya guardadas sí van con el viaje | Falta una entrada en la app |
| Aviso de cookies y analítica | `CookieConsent` (PostHog solo con «Aceptar») | Sin aviso: PostHog arranca con la app | Solo la web pregunta |
| Lista de comprobantes de recarga | `/wallet/receipts` («Ver recibos») | Botón «Comprobante» en cada recarga que ya tiene su PDF | Mismo dato, otra forma |
| Recarga para otra persona (diáspora) | `/recargar` | No hay; el aviso de pago desde Cuba abre `/recargar` en el navegador | Solo web |
| Blog | `/blog`, en español, con buscador y páginas | `profile/blog`, en español o inglés, sin buscador | Los mismos posts: los publicados de `blog_posts` |

## Cómo mantener este documento

- Si agregas o quitas una función del pasajero, actualiza la fila que corresponde en el mismo PR.
- Comprueba con el código, no de memoria: busca la pantalla y la llamada en las dos apps.
- No vuelvas a escribir historia de PRs acá. Para eso están los PRs y los planes de `docs/superpowers/plans/`.
