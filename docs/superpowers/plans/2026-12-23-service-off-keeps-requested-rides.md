# Turning a service type off keeps the rides already requested

Found by the review of [#2084](https://github.com/AgenciaSeniors/TriciGo/pull/2084), whose question in
the panel had to warn that those rides cannot be accepted or charged.

## What production does today (read-only, 2026-12-23)

| Function | With the service off |
| --- | --- |
| `complete_ride_and_pay` | raises: the ride stays in progress, not charged |
| `accept_ride_v2`, `admin_assign_ride_to_driver` | `service_config_missing` |
| `_waypoint_pricing` | no per-km rate: adding, removing or marking one stop prices every stop of the ride at 0 |
| `_write_ride_estimate_snapshot` | writes no price contract (a request that crosses the switch) |
| INSERT on `rides` | accepted: only the quote of the apps reads `is_active` |

Read, and right as they are:

| Function | Why it stays |
| --- | --- |
| `_ride_service_change_error` | support picks a new type for the ride: the type has to be on |
| `preview_stops_surcharge` | a quote, before the ride exists |
| `tg_rides_validate_estimated_fare` | only on INSERT, after the new trigger |
| `_wait_charge_for`, `_ride_type_label`, `tg_rides_validate_promo_discount` | never filtered by `is_active` |

`rides.service_type` references `service_type_configs(slug)` with `ON DELETE RESTRICT`, so the row of an
existing ride is always there.

## Change

1. Migration 00816: one BEFORE INSERT trigger that refuses a new ride of a service that is off, and one
   line in each of the five functions, patched on the live body behind its md5.
2. `createRide` shows the server's sentence for `service_type_inactive`, and the local estimate of a stop
   (used when the server's preview fails) reads the rate of the ride's service, on or off.
3. The question of the panel, its help and `docs/features/panel-pricing.md` say what the server does.

The trigger is separate from `tg_rides_validate_estimated_fare` because #2082 (00813) rewrites that body.

## Order

#2061, #2084, then: apply 00816, merge this, OTA of the rider app. Before 00816 is applied the text of the
panel would promise something the server does not do. The apps already installed work with 00816: they
never offer a service that is off, and a request that crosses the switch shows a less clear error.

## Abuse

Asking for a service that is off (a direct POST with a made-up fare) was accepted until now and is refused.
Ignoring `is_active` when charging gives nobody a new price: the fare is still the estimate snapshot, with
its floor and ceiling, and only its driver or support can complete the ride.
