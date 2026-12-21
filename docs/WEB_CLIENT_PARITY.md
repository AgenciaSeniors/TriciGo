# Web y app del pasajero: qué tiene cada una

> Revisada el 2026-12-12 contra `origin/master`, mirando las rutas y las llamadas de `apps/web` y `apps/client`. Reemplaza la versión anterior, que mezclaba listas de mayo y junio: marcaba como pendientes cosas hechas hace meses, como retiradas cosas que hoy existen detrás de un interruptor (disputas, objetos perdidos, viajes recurrentes) y como "por delante" a la web en cosas que la app ya tiene.

La regla es que la web (tricigo.com) y la app del pasajero hagan lo mismo; cada una con su diseño. Casi toda la lógica vive en `packages/api` y `packages/utils`, así que las dos llaman a los mismos servicios. Cuando cambies algo del pasajero, revisa las dos (`CLAUDE.md`, § «Checklist de paridad cross-app»).

**Cómo se comprobó:** por cada función se buscó en las dos apps la pantalla y la llamada al servicio o la función del servidor. No se probó cada pantalla a mano. Donde algo depende de un interruptor de `feature_flags`, el valor en producción no se pudo ver desde acá: queda como «sin verificar».

## TG-18 rider parity

Checked the rider app and web code on 2026-12-21 at `master` `757db753`. This section updates the December 12 inventory below. Eight features have an implementation on both platforms (1, 3–5 and 7–10). Web Push and fleet management are in scope but missing from the web. Trip insurance is excluded. Item 12 is partial.

| # | Capability | What the code does | Remaining work or verification |
|---|---|---|---|
| 1 | Block and report | Web [driver actions](../apps/web/src/components/DriverSafetyActions.tsx) offer both actions in chat and ride details. The app offers both in chat and blocking in ride details. Both list blocked users under `/profile/blocked-users`. | Check reporting, unblocking and whether dispatch excludes a blocked driver from new requests. |
| 2 | Web Push | Approved for this release (D27). The web has an inbox and category settings. Only the app registers for Expo push. [send-push](../supabase/functions/send-push/index.ts) returns early with no Expo tokens. | Implement browser opt-in, subscriptions, a service worker and revocation. Cover browser-only users, closed tabs, account changes, denied permission, iOS Home Screen, category filtering and duplicate prevention. Preserve Expo delivery. |
| 3 | Share a delivery | `DeliveryShareButton` and `RideActiveView` combine the tracking link and four-digit code. Web uses the browser share sheet or copies the message. | The cancellation and blocked-clipboard fix is pending integration. Check that canceling neither copies nor marks the delivery as shared. Retry after restoring permission. Two quick taps can copy or confirm twice if the first operation has already completed. |
| 4 | Notification preferences | Both settings screens use `notificationService` for ride updates, chat messages, payment updates and promotions. [Web settings](../apps/web/src/app/profile/settings/page.tsx) save one category at a time. | Check each switch after reload and verify that a failed save restores the previous value. These switches do not grant browser permission or consent to marketing email. |
| 5 | Gift QR | The [web scanner](../apps/web/src/app/wallet/gift/scan/page.tsx) accepts rider, driver and web gift links. It uses the browser detector or a local decoder. The app uses `GiftQrScanner`. | Keep full page loads into and out of the camera route. Test all three link formats, unrelated codes, denied permission, retry and camera release on a physical device. |
| 6 | Trip insurance | Excluded from 2.0.0. The app still has a gated selector. | Keep `trip_insurance_enabled` off. Do not add a web selector or enable charges. |
| 7 | Revoke tracking links | [Web sharing](../apps/web/src/hooks/useTripShare.ts) and the app use `rideService.revokeShareToken`. Web guards against late reads and listens for changes in other tabs. | Open the link on another device, revoke it and check that old responses cannot restore access. Share again and verify the new link works. |
| 8 | Safety and support | [Web Safety](../apps/web/src/app/profile/safety/page.tsx) opens `/support` with `ride_issue` and the active ride when available. The form checks ownership. App Safety opens Help with the same category and a safety subject. | Check the ticket category and linked ride in QA. Confirm signed-out WhatsApp and email destinations without sending a message. |
| 9 | Route traveled | Both ride detail maps use `buildRideDetailRoute` for recorded GPS points. Web keeps the planned route if the trail is unavailable. | Test trips with and without GPS data. Switch rides while a read is pending. The previous trail must disappear. |
| 10 | FAQ search | [Web Help](../apps/web/src/app/profile/help/page.tsx) searches questions and answers without accents. The app also covers price and promo codes (`profile.faq_q2` and `profile.faq_q9`). | The two new web answers are pending integration. Manual codes need **Aplicar** after an estimate. An eligible signup code can validate automatically. Keep the same question open across language changes and check lost-item guidance and empty results in es, en and pt. |
| 11 | Fleet management | Approved for this release. The app has `profile/fleet`, `profile/add-fleet-driver` and `profile/edit-fleet`. Shared [fleet services](../packages/api/src/services/fleet.service.ts) exist. Web corporate accounts do not provide a fleet dashboard. | Add the profile entry and `/profile/fleet` for requests, owner and member views, invitations and editing. Check permissions, request states, retries, stale responses and duplicate submissions. |
| 12 | Driver count and email consent | Web counts drivers present and checks help by time alone. The app also reads `getRideOfferStats`. Web `MarketingConsentPrompt` and app `MarketingConsentSheet` ask about email campaigns. Both settings screens use `authService.setMarketingOptIn`. | Use the [shared search rules](../packages/utils/src/searchWait.ts) on web. Show the larger of pending offers and active reviewers, hide zero and offer help from 45 seconds only while online with no driver reviewing. Check reconnects, late results, ride changes and consent persistence. |

This source audit does not verify production flags, device behavior or TG-14 acceptance. Record results for desktop Chrome, Android Chrome and iPhone Safari separately, identifying emulators, simulators and physical devices.

## Iguales en las dos

| Función | Web | App |
|---|---|---|
| Login por teléfono con código, Google y Apple; completar perfil; confirmar teléfono | `/login`, `/complete-profile`, `/verify-phone` | `(auth)/` |
| Pedir un viaje: tipos de vehículo, tarifa, paradas, promo, código de origen, pago en efectivo, TriciCoin o mixto, empresa | `/book` | `(tabs)/index.tsx` |
| Viaje compartido en triciclo con descuento por asiento | `/book` | inicio |
| Moto Deportiva y «Avísame» | `/book` | inicio |
| Envíos (paquete, destinatario, código y foto de entrega) | `/book`, `/track/[id]` | inicio, `RideActiveView` |
| Seguir el viaje: conductor en el mapa, llegada, barra de progreso, avisos de señal | `/track/[id]` | `RideActiveView` |
| «Sube tu oferta» mientras busca (TG-34) | `FareRaiseCard` | `FareRaiseCard` |
| «Pedir ayuda» a soporte mientras busca | `SupportHelpCard` ([TG-18, item 12](#tg-18-rider-parity)) | `SupportHelpButton` |
| Propuesta de soporte para cambiar el tipo de vehículo | `/track/[id]` | `ServiceProposalCard` |
| Confirmar que el viaje terminó cuando el conductor lo pide (00697) | `/track/[id]` | `RideFinishConfirmCard` |
| Cancelar con aviso de reputación (sin cobro) | `CancelRideDialog` | `CancelRideSheet` |
| Compartir el viaje y «Dejar de compartir» | `/track/[id]` | `RideActiveView` |
| Chat con el conductor, con no leídos | `/chat/[rideId]`, `useUnreadChatCount` | `chat/[rideId]`, `RideActiveView` |
| SOS y contactos de confianza | `/track/[id]`, `/profile/safety`, `/profile/trusted-contacts` | `SafetySheet`, `profile/safety`, `profile/trusted-contacts` |
| Dividir la tarifa (invitar, aceptar, rechazar) | `/track/[id]`, banner en `/book` | `FareSplitSheet`, `SplitInviteCard` |
| Calificar al conductor y propina | `RateDriverCard` | `RideCompleteView`, `RateDriverCard` |
| Historial y detalle de viajes, recibo | `/rides`, `/rides/[id]` | `(tabs)/rides.tsx`, `ride/[id]` |
| Billetera: saldo, movimientos, recarga con NETOPIA | `/wallet` | `(tabs)/wallet.tsx` |
| Regalos: enviar, mi código y QR, escanear el QR de otro | `/wallet/gift`, `/wallet/gift/scan`, `/gift/[code]` | `wallet/gift`, `GiftQrScanner`, `gift/[code]` |
| Referidos y promos por enlace | `/profile/referral`, `/refer/[code]`, `/promo/[code]` | `profile/referral`, `refer/[code]`, `promo/[code]` |
| Lugares guardados, contacto de emergencia, dispositivos, usuarios bloqueados | `/profile/*` | `profile/*` |
| Cuenta de empresa (solicitud, empleados) | `/profile/corporate` | `profile/corporate` |
| Soporte: tickets y detalle | `/support`, `/support/[ticketId]` | `support`, `profile/ticket-detail` |
| Notificaciones dentro de la app | `/notifications` | `notifications/` |
| Confirmar el correo | `/profile/edit`, `/auth/email-confirmed` | `EmailConfirmRow` en el perfil |
| Eliminar la cuenta | `/account/delete` | `profile/settings` |

## Detrás de un interruptor en las dos

Valor en producción sin verificar desde acá. Se cambian en el panel (Settings → Feature flags).

| Función | Interruptor | Notas |
|---|---|---|
| Disputa de un viaje | `formal_disputes_enabled` | Web `/rides/[id]/dispute`, app `ride/dispute/[rideId]` |
| Objeto perdido | `lost_and_found_enabled` | Web `/rides/[id]/lost-item`, app `ride/lost-item/[rideId]` |
| Scheduled rides | `scheduled_rides_enabled` | Web `/book` shows `ScheduleRideField`. The rider app shows `ScheduleRideRow` on the home screen. Both submit `scheduled_at`. |
| Viajes recurrentes | `recurring_rides_enabled` | Con el interruptor apagado, las dos esconden la entrada del menú |
| Calificación con etiquetas | `categorized_ratings_enabled` | |
| Preferencias de viaje | `ride_preferences_enabled` | Ver la diferencia de abajo |

## Diferencias que existen hoy

See [TG-18 rider parity](#tg-18-rider-parity) for Web Push, fleet management, driver counts and marketing consent. Scheduled rides are listed with the feature flags above.

| Función | Web | App | Comentario |
|---|---|---|---|
| Preferencias de viaje en el menú del perfil | La entrada está siempre; con el interruptor apagado la página dice «Próximamente» | La entrada aparece solo con el interruptor prendido, desde el inicio | Para decidir si la web también esconde la entrada |
| Aviso de cookies y analítica | `CookieConsent` (PostHog solo con «Aceptar») | No aplica | Solo web |
| Lista de comprobantes de recarga | `/wallet/receipts` | Botón «Comprobante» en cada movimiento | Mismo dato, otra forma |
| Recarga para otra persona (diáspora) | `/recargar` | No hay | Solo web |
| Blog | `/blog` | `profile/blog` | Las dos lo muestran; sin verificar que lean los mismos posts |

## Cómo mantener este documento

- Si agregas o quitas una función del pasajero, actualiza la fila que corresponde en el mismo PR.
- Comprueba con el código, no de memoria: busca la pantalla y la llamada en las dos apps.
- No vuelvas a escribir historia de PRs acá. Para eso están los PRs y los planes de `docs/superpowers/plans/`.
