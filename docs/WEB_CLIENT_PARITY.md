# Web y app del pasajero: qué tiene cada una

> Revisada el 2026-12-12 contra `origin/master`, mirando las rutas y las llamadas de `apps/web` y `apps/client`. Reemplaza la versión anterior, que mezclaba listas de mayo y junio: marcaba como pendientes cosas hechas hace meses, como retiradas cosas que hoy existen detrás de un interruptor (disputas, objetos perdidos, viajes recurrentes) y como "por delante" a la web en cosas que la app ya tiene.

La regla es que la web (tricigo.com) y la app del pasajero hagan lo mismo; cada una con su diseño. Casi toda la lógica vive en `packages/api` y `packages/utils`, así que las dos llaman a los mismos servicios. Cuando cambies algo del pasajero, revisa las dos (`CLAUDE.md`, § «Checklist de paridad cross-app»).

**Cómo se comprobó:** por cada función se buscó en las dos apps la pantalla y la llamada al servicio o la función del servidor. No se probó cada pantalla a mano. Donde algo depende de un interruptor de `feature_flags`, el valor en producción no se pudo ver desde acá: queda como «sin verificar».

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
| «Pedir ayuda» a soporte mientras busca | `SupportHelpCard` | `SupportHelpButton` |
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
| Viajes recurrentes | `recurring_rides_enabled` | Con el interruptor apagado, las dos esconden la entrada del menú |
| Calificación con etiquetas | `categorized_ratings_enabled` | |
| Preferencias de viaje | `ride_preferences_enabled` | Ver la diferencia de abajo |

## Diferencias que existen hoy

| Función | Web | App | Comentario |
|---|---|---|---|
| Programar un viaje | Casilla «Programar viaje» en `/book`, solo con `scheduled_rides_enabled` (TG-132) | No hay forma de programar: `setScheduledAt` del store no lo llama ninguna pantalla | Antes de prender el interruptor, revisar lo pendiente en `CLAUDE.md`, § «Viajes programados y recurrentes en la web» |
| Preferencias de viaje en el menú del perfil | La entrada está siempre; con el interruptor apagado la página dice «Próximamente» | La entrada aparece solo con el interruptor prendido, desde el inicio | Para decidir si la web también esconde la entrada |
| Flotas (dueño de flota) | No hay | `profile/fleet`, `profile/add-fleet-driver`, `profile/edit-fleet` | Solo app |
| Consentimiento de correos de marketing | No hay pantalla | `MarketingConsentSheet` | Solo app |
| Aviso de cookies y analítica | `CookieConsent` (PostHog solo con «Aceptar») | No aplica | Solo web |
| Lista de comprobantes de recarga | `/wallet/receipts` | Botón «Comprobante» en cada movimiento | Mismo dato, otra forma |
| Recarga para otra persona (diáspora) | `/recargar` | No hay | Solo web |
| Notificaciones push | No hay. Web Push se descartó en junio de 2026 por decisión de producto | Push nativo | No volver a marcarlo como pendiente salvo que producto lo pida |
| Blog | `/blog` | `profile/blog` | Las dos lo muestran; sin verificar que lean los mismos posts |

## Cómo mantener este documento

- Si agregas o quitas una función del pasajero, actualiza la fila que corresponde en el mismo PR.
- Comprueba con el código, no de memoria: busca la pantalla y la llamada en las dos apps.
- No vuelvas a escribir historia de PRs acá. Para eso están los PRs y los planes de `docs/superpowers/plans/`.
