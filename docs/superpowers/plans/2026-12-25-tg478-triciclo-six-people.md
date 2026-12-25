# TG-478: a triciclo takes up to 6 people, and a ride goes only to vehicles with seats for everyone

Decided by Eduardo on 2026-12-25: a triciclo carries up to 6, and a ride is offered only to triciclos
where the group fits. The rest of the passenger count (saving it, showing it to the driver, the
button that is off) was already in this pull request.

## What was wrong

- The app said 3 seats for every triciclo, `service_type_configs.max_passengers` said 4, and most
  drivers write 6 or more in their vehicle.
- No function compared `rides.passenger_count` with `vehicles.capacity`, so a bigger number in the
  app alone would send a group of 6 to a triciclo of 4.
- `max_passengers` was also the number of seats of the "Compartir viaje" discount. Raising it to 6
  would have raised the discount from at most 21 % to at most 35 %.

## Server (00861)

| Question | Answer |
|---|---|
| How many travel | `_ride_people(ride)`: `passenger_count`, or the seats of a shared ride when an installed app sends only those; at least 1 |
| One person | Fits in any vehicle, as before, also when the seats are not written |
| A group and a vehicle with 0 seats | It does not get the ride: nobody knows that they fit |
| Deliveries | The number of people does not count; category, weight and size do, as before |
| Where it is asked | `_chosen_vehicle_carries`, which support's offer, assignment, list of drivers and a ride given back to its driver already ask. `dispatch_ride` and the "Conéctate" push now ask it too |
| The limit of a round | `dispatch_ride` applies it after the filters, so small vehicles nearby do not use it up |
| The shared discount | Its own setting, `shared_ride_seats`, that starts at 4. Same discount as before |
| Support's change of vehicle | `max_passengers` of the triciclo is 6 |

`find_best_drivers` keeps its signature: a new argument needs a `DROP`. Its only caller filters.
`accept_ride_v2` is not touched: an offer that is already out was made to a vehicle that fits.

## Apps, web and panel

- Rider app: `SERVICE_SEATS.triciclo_basico` is 6. A car the rider tapped for 5 or 6 says "En auto
  caben 4 personas". Without a tap, the triciclo is chosen for them.
- "Compartir viaje" is offered up to 3 people (4 seats, one free). With more it is hidden, and one
  that was on goes off. Before, turning it on lowered the count to 3 without a word.
- `getShareRideTerms` (app and web) reads `shared_ride_seats`; without it, 4, like the server.
- Panel: the setting has its name and help, and `vehicle_cannot_carry` speaks of people too.
- The web asks the same in its own pull request (#2140).

## Order

1. 00855 (#2160) before 00861, or 00855 has to accept the body that 00861 leaves in `dispatch_ride`.
2. 00861 right before the merge.
3. The merge deploys the web and the panel; the apps go in 2.0.0.

Between 2 and 3 the web still reads `max_passengers` for the preview of the shared discount.
Between a merge and a later 00861, a group of 5 or 6 could get a triciclo that is too small.

## Checks

`supabase/tests/00861/run.sh` fails without the migration and passes with it (applied twice, over
00855, pasted from Windows, with an unknown body, with wrong grants).
