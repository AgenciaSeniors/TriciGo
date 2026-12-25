# TG-355: "Solicitar" asks before sending a car to an old GPS position

## The fault

The rider home reads the position once, when it mounts, with `getLastKnownPositionAsync()` and no
maximum age. That point becomes the pickup. A rider who opened the app at El Capitolio and books from
Miramar an hour later gets a car at El Capitolio, with no warning.

## Decision (Eduardo, 20/12, option A)

When the pickup comes from an old automatic reading, the tap on "Solicitar" opens the map on that
pickup and the rider confirms it. Nothing replaces the pickup by itself.

#1784 tried to refresh the pickup and was closed after eight blocked reviews. Each one found another
race between the GPS, the search, the map and a pending confirmation. This version has no pending
state: the tap either requests the ride or opens the map, and ends there.

## How it works

1. **The pickup knows who wrote it.** `draft.pickup.automatic` is set only by `setAutomaticPickup`,
   which the GPS paths use, "Usar mi ubicación" of the search included: it says "where I am", and
   that stops being true when the rider walks away. `setPickup` (search, pin, drag, saved place, or the same point confirmed on
   the map) writes a pickup without it. The mark travels with the point through `swapPickupDropoff`,
   and stays when only the street or the note changes, or when a Moto Deportiva ride is booked again as
   a normal one.
2. **Later readings live apart**, in `latestPosition`. They never write the pickup. The newer one is
   the one measured later, in whatever order they arrive (`newerReading`).
3. **The tap decides, synchronously** (`pickupNeedsConfirmation`, at the top of `confirmRide`). An
   automatic pickup goes ahead only if the latest position is at most 2 minutes old and at most 150 m
   away. A position that can be off by more than those 150 m says nothing and is not noted, so whoever
   gives the app only an approximate location is asked every time. Otherwise `ConfirmLocationScreen` opens on the pickup.
4. **Confirming** writes a pickup chosen by the rider and goes back to the booking. The fare is asked
   again, and the rider taps "Solicitar" again. **Closing** changes nothing: the next tap asks again.
5. **Whoever has not moved is not asked.** `useLatestPosition` reads the position when the screen gets
   the focus, when the app comes back to the front, and every 45 s while a booking is open. It never
   asks for the permission.

The mark is a yes or no and not a time: every automatic reading is also noted in `latestPosition`,
which keeps the time it was measured.

## Clocks

Many phones in Cuba run an hour ahead. On Android a fix can carry the GPS's time, so a new one would
look an hour old and that rider would be asked every time. Android answers `getCurrentPositionAsync`
with a fix taken at most 3 s before the question, so a new fix whose time falls outside the question
takes the moment of the question. A cached fix dated in the future says nothing about its age and is
not noted.

## Also changed, because the question would be wrong without it

- The prefetched pickup replaced any pickup whose address was only a coordinate. It now replaces only
  one the app wrote: a point confirmed far from any street stays.
- "Centrar en mi ubicación" took the pin to the last position the phone knew, whatever its age. It now
  takes one of the last 2 minutes or a new one, and gives up after 15 s on each.
  When none comes, it says so: with no word, the point that stayed looked like the answer.
- The booking form is mounted again when the map closes, and that dropped an applied promo code. The
  code stays, and is validated again if the fare changed. Only then: a new booking starts without it,
  because the code may be spent in the ride before.
- A code that could not be checked (no connection) said "Código inválido". It says that it could not be
  checked and asks to apply it again.
- Without a map there is no "Confirmar", and "Solicitar" would open the same screen for ever. The text
  there tells the rider to type the pickup in the search, which is never asked about.
- "Finding your address..." was not in the list of texts that are not an address, so in English it could
  be sent as one.

## The four faults of the first review, and what closes each one

Codex blocked the first version (`1014d5ac7`). It is redone on top of #2074, whose map had already
closed part of 2 and 3: the point is asked to the map at the tap, and there is no "Confirmar"
without a map.

1. **"Solicitar" did not hear about the position a button had just read.** Every position is read in
   `latestPosition.ts` (`lastKnownFix`, `newFix`), which notes it, also when it comes after whoever
   asked gave up. `positionReaders.test.ts` reads the code and fails if another file asks the phone.
2. **"Confirmar" with the map moving sent another point.** `useMapRest` knows when the map has
   stopped: 250 ms without a camera change, and no trip the app started still on its way (from before
   its first frame). "Confirmar" waits for that, 3 s at most, and then asks for the point. A position
   that comes after "Confirmar" does not move the map any more.
3. **The old point could be confirmed unseen.** "Confirmar" opens where the finger was tapping
   "Solicitar". For this question it is off until the veil is gone and there is something to judge
   by: the streets, or the address when they do not come.
4. **Opening the map again could leave the discount of another fare.** What the sheet remembered of
   the previous price was lost each time it was built again. The promo result now carries the fare it
   was computed for (`fareCup`). With another fare on screen (`isPromoOutdated`) the sheet checks the
   code again, the button waits, and `confirmRide` refuses to send it. This replaces `promoRefresh.ts`.

## What it covers

- Rides for now, rides for later and packages: same tap, same rule, same sentence. A ride for later
  asks too: an old point is wrong at any hour, and the app cannot know where the rider will be then.
- Not covered: an old reading swapped into the destination.
- Not covered: the list of texts that are not an address in the database (`_ride_address_is_placeholder`,
  00546) still lacks "Finding your address...". It needs a migration.
- The Next.js web app and the Expo web form (`WebHomeScreen`) are unchanged. The Expo web form reads a
  new position when the page loads and does not ask if the tab stays open.
- `ReviewingView` is unreachable (nothing sets the `reviewing` step) and is unchanged.

## Tests

`src/screens/__tests__/oldPickup.screen.test.tsx` runs the home, the store, `useRide` and the
confirmation map against a fake backend and a fake phone, over the stand-in map of #2074. The map
that is still moving is in `confirmLocation.screen.test.tsx`. The rules are also tested alone in
`positionReading.test.ts`, `pickupOrigin.test.ts`, `promoOutdated.test.ts` and `userLocation.test.ts`.

`scheduleRideStaleDraft.screen.test.tsx` moved the automatic pickup 330 m and left the phone behind,
which is now a reason to ask. Its phone moves too.
