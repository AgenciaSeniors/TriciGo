# Turning a service off does not touch the rides already requested (TG-15)

**Goal:** `/settings/service-types` turns a service off (`service_type_configs.is_active = false`). That
has to stop new requests, and nothing else. Today it also freezes every ride of that service.

## What happens today (production bodies, read on 2026-12-23)

| Step of a ride whose service is off | Function | Answer |
|---|---|---|
| The driver charges | `complete_ride_and_pay` | `No active service config for type: …`: the ride stays open, with no fare and no commission |
| A driver accepts | `accept_ride_v2` | `service_config_missing`, although `dispatch_ride` keeps sending the offer |
| Support assigns | `admin_assign_ride_to_driver` | `service_config_missing` |
| The rider adds a stop | `_waypoint_pricing` | the stop is free |
| A **new** request arrives (the price was on the rider's screen) | nothing | the ride is created, offered, and nobody can accept it |

It has not happened as far as the records go: `rpc_attempt_log` (90 days) has no `service_config_missing`,
and the only service off, `triciclo_premium`, has no rides.

## What changes

1. **00814, the four functions** read the service without asking whether it is on. In-place patch of the
   live body behind an md5 guard; nothing else in them moves.
2. **00814, a guard on INSERT** (`rides_service_on`): a new ride of a service that is off is refused for
   everybody, with a sentence for the rider and DETAIL `service_unavailable`. It is what makes (1) safe:
   without it, «off» would mean nothing on the server.
3. **`@tricigo/api`** shows that sentence, and prices a stop of an existing ride also with the service off.

Every other reader of the switch was checked and stays: the ones that quote or create a ride
(`preview_stops_surcharge`, `tg_rides_validate_estimated_fare`, `_write_ride_estimate_snapshot`), the change
of vehicle by support (`_ride_service_change_error`: the *new* service has to be on) and Moto Deportiva's own.
`_wait_charge_for` never asked.

## Order

Independent of the apps: before or after. Installed apps show the refusal as
`createRide failed: Este servicio no está disponible…` until their next release or update.
Applied by hand, with Eduardo's OK. The warning of the panel when a service is turned off
([#2084](https://github.com/AgenciaSeniors/TriciGo/pull/2084)) describes production before 00814 and
changes after it is applied.

## Proof

`supabase/tests/00814/run.sh`: the same ride goes through each step with its service on and off, and both
answers have to be equal, money included.
