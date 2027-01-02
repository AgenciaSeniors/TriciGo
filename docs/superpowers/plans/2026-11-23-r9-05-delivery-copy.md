# R9-05: delivery copy and delivery proof for the sender

QA round 9 (`docs/qa/bugs-rondas.md`, R9-05). On a delivery (`rides.ride_mode = 'cargo'`) the passenger app and its notifications talk to the sender as if they were riding ("Llegaste a tu destino", "¡Disfruta el trayecto!", "Viaje completado"), and nothing shows that the package was delivered.

Eduardo's decision (2026-11-23): fix it with delivery copy.

## Scope

Two PRs, because the server push is a migration in the `schema` review area and needs its own rehearsal and cross-review:

1. **App (this PR):** delivery copy in the active ride, the proximity and arrival banners, the local notifications, the end of the ride and Mis viajes; the delivery proof (recipient, code confirmed, photo) at the end and in the ride detail.
2. **Server (next PR):** `notify_ride_status_change` sends delivery copy for a cargo ride, patched in place from the live body (00694, 00697 and 00699 stay).

Delivery copy applies to every cargo ride, also when the sender rides along ("Acompaño el envío"): "Tu paquete va en camino" is true either way, and the app does not need `delivery_details` to pick the copy.

## How

- `apps/client/src/lib/deliveryCopy.ts`: `isDeliveryRide(ride)` and `rideCopyKey(key, isDelivery)`, which swaps a `ride.*` key for its `delivery_trip.*` variant on a delivery. Every caller keeps its `ride.*` key and asks for the variant, so a key without a variant falls back to the ride copy.
- `fireRideStatusEffects`, `useProximityAlert`, `ProximityBanner`, `ArrivalBanner`, `RideActiveView` and `RideCompleteView` use it.
- `DeliveryProofCard`: "Entregado a {{name}}", the time the code was confirmed (server time, Havana) and the photo. In `RideCompleteView` and `app/ride/[id].tsx` once the ride is completed.
- Mis viajes: "Envío" next to the date, and "Entregado" instead of "Completado".

## Copy

| Key (`delivery_trip.*`) | es | en | pt |
|---|---|---|---|
| `in_progress` | Tu paquete va en camino | Your package is on its way | Seu pacote está a caminho |
| `status_in_progress` | Paquete en camino | Package on its way | Pacote a caminho |
| `trip_progress_arrival` | Llega ~{{time}} | Arrives ~{{time}} | Chega ~{{time}} |
| `approaching_destination_title` | Tu paquete está por llegar | Your package is almost there | Seu pacote está chegando |
| `approaching_destination_body` | Llega al destino en unos 2 minutos | It reaches the destination in about 2 minutes | Chega ao destino em cerca de 2 minutos |
| `arrived_at_destination_title` | Tu paquete llegó al destino | Your package reached the destination | Seu pacote chegou ao destino |
| `arrived_at_destination_body` | El conductor está entregando tu paquete | The driver is handing over your package | O motorista está entregando seu pacote |
| `status_arrived_at_destination` | Entregando | Delivering | Entregando |
| `trip_started_notif` | Tu paquete va en camino | Your package is on its way | Seu pacote está a caminho |
| `trip_started_body` | El conductor recogió tu paquete y va al destino. | The driver picked up your package and is heading to the destination. | O motorista pegou seu pacote e está indo ao destino. |
| `trip_completed_notif`, `completed` | Paquete entregado | Package delivered | Pacote entregue |
| `rate_driver_named` | ¿Cómo fue el envío con {{name}}? | How was the delivery with {{name}}? | Como foi a entrega com {{name}}? |
| `rate_driver` | Califica el envío | Rate the delivery | Avalie a entrega |
| `rate_reminder_title` | ¿Cómo fue tu envío? | How was your delivery? | Como foi seu envio? |
| `rate_reminder_body` | Califica al conductor que llevó tu paquete. | Rate the driver who took your package. | Avalie o motorista que levou seu pacote. |
| `proof_title` | Entrega | Delivery | Entrega |
| `delivered_to` | Entregado a {{name}} | Delivered to {{name}} | Entregue a {{name}} |
| `code_confirmed_at` | Código confirmado a las {{time}} | Code confirmed at {{time}} | Código confirmado às {{time}} |
| `photo_label` | Foto de la entrega | Delivery photo | Foto da entrega |
| `list_label` | Envío | Delivery | Envio |
| `list_delivered` | Entregado | Delivered | Entregue |

## Tests (red before the change)

- `deliveryCopy.test.ts`: the swap, the fallback, and every variant key in es, en and pt.
- `rideStatusEffects.test.ts`: a cargo ride gets the delivery titles for `in_progress`, `arrived_at_destination`, `completed` and the rating reminder; a passenger ride keeps its own.
- `proximityMessage.test.ts`: the dropoff proximity notification of a cargo ride uses the delivery copy.

## Check

`pnpm check-types`, vitest of `apps/client` and `packages/i18n`, lint of the touched files, and a delivery on a device with QA Auto by SQL, reading each screen.
