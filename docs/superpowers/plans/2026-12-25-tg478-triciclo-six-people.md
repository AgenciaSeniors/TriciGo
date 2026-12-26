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
| Support's change of vehicle | `max_passengers` of the triciclo is 6. The people of a shared ride move to `passenger_count`, because the change clears its seats |

`find_best_drivers` keeps its signature: a new argument needs a `DROP`. Its only caller filters.

**The vehicle can change after the offer** (Codex, R1): 00745 lets a driver lower his seats online. The
vehicle is asked again where 00781 asks the mode again: `rides_driver_mode_check`, at the write that
gives the ride (accepting, support's assignment, a ride given back), and `ride_offers_withdraw_check`,
at the write of an offer. `accept_ride_v2` is not touched, and accepting twice says what it says today.
A new trigger of `vehicles` takes back the offers that no longer fit, so the driver reads that the offer
is gone and the next round does not wait. It runs after the lock of the profile, so it skips an offer
somebody holds instead of waiting for it: accepting takes them in the other order.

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
2. Merge this pull request and wait for the web deploy.
3. 00861.
4. Only then what lets a rider say 4 to 6 people: the web of #2140, an OTA from master and the apps
   of 2.0.0.

Not 00861 before the merge: the web that is live reads the seats of the shared discount from
`max_passengers`. With 6 there and the server counting 4, it would show 6,500 for a triciclo that is
charged 7,900. The new web reads `shared_ride_seats`, and while the key is missing it counts 4, which
is what the server counts before and after.
Until 00861 nothing sends more than 3 people: the live web stops at 3 and the apps have no update.

A tab of the web opened before the deploy already read 4 and keeps it.

To go back: `max_passengers` = 4 first (the old trigger reads it), then the old bodies and the
trigger `vehicles_withdraw_offers`, then delete the `shared_ride_seats` row.

## Known and accepted

- A driver who lowers the seats after taking the ride keeps it, as before (00745 allows it).
- A client that lies can say 6 people and one seat taken, and get the shared discount of one seat.
  It is the amount a lying client gets today.
- Support's list of vehicles for a shared ride booked in an app without the count can show one that
  is too small; the server answers `too_many_passengers`.
- A new triciclo starts with 3 seats in the driver app until its driver writes the real number.

## Checks

`supabase/tests/00861/run.sh` fails without the migration and passes with it (applied twice, over
00855, pasted from Windows, with an unknown body, with wrong grants, with a trigger of 00781 off).
`vehicle-change.sql` has the case of Codex and seven races between two sessions.
