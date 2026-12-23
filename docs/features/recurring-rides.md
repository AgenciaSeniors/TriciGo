# Recurring rider routes

The app and web profile menus gate the link on `recurring_rides_enabled`
(00047). Both detail routes gate the controls as well. A direct visit can
still read data, so the switch is not an authorization boundary. No live
flag state or booking availability is assumed.

## Schedule and changes

`CreateRecurringRideSheet` needs a selected pickup, destination and at
least one weekday. `recurringRideService` sends coordinates, ISO days
(Monday 1 through Sunday 7), local departure time, service and payment
method. Editing keeps the endpoints fixed. A paused template keeps its
slot. Both pausing and soft deletion clear the next occurrence. Neither
operation cancels an individual ride already created.

Migration 00655 limits a customer to ten non-deleted templates, validates
days and computes the next occurrence on the server. It also makes
`create_rides_for_recurring` check the flag. Migration 00670 updates the
Cuban clock handling in the trigger and job. The rider app formats the
next occurrence with `cubaTimeZone`. Before considering activation, verify
pricing separately. The migration 00655 notes warn about zero-fare rides
from the job. Saving a template cannot confirm a priced, assigned ride.

Check the disabled menu, a direct visit, no selected weekday, a route
with a paused schedule and a full list. After editing, verify both the
next occurrence and the unchanged endpoints. Use synthetic fixtures only.
