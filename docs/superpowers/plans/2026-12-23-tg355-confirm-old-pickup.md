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

1. **A choice proves its booking.** Every draft has its own `bookingId`, which travels with it when
   paused and resumed. `setPickup` and `setDropoff` write `chosenFor: bookingId` on the selected point.
   A choice counts only when the two ids match. A point without that proof, including one read from a
   ride or written by GPS (also "Usar mi ubicación"), needs a recent nearby position or confirmation.
   Swapping the endpoints carries the proof with each point; changing a street or note preserves it.
2. **Later readings live apart**, in `latestPosition`. They never write the pickup. The newer one is
   the one asked for later, in whatever order they arrive (`newerReading`).
3. **The tap decides, synchronously** (`pickupNeedsConfirmation`, at the top of `confirmRide`). A pickup
   without a choice for this booking goes ahead only if the latest position is surely at most 2 minutes old and at most
   150 m away. A position that can be off by more than those 150 m says nothing and is not noted, so whoever
   gives the app only an approximate location is asked every time. Otherwise `ConfirmLocationScreen` opens on the pickup.
4. **Confirming** writes a pickup chosen by the rider and goes back to the booking. The fare is asked
   again, and the rider taps "Solicitar" again. **Closing** changes nothing: the next tap asks again.
5. **Whoever has not moved is not asked.** `useLatestPosition` asks the phone when the screen gets
   the focus, when the app comes back to the front, when a booking opens and every 45 s while it is
   open. It never asks for the permission. A rider who taps before the phone answers the question of the
   booking is asked, if the home had been open for more than two minutes.

A choice is not a timestamp. In `onSend`, before the ride write, the draft takes a new `bookingId`:
choices at both endpoints are spent together, even if the response is lost and the points are swapped
before the ride reappears. Repeated `onSend` calls for schema fallbacks consume it only once.
A recovered write of the same confirmation also calls `onSend`, so another confirmation cannot survive that ride;
the caller consumes only the draft that was submitted, also while paused, never a different one opened
while it awaited recovery. Recovering a different earlier pickup never gives it the current pickup's proof.
Nothing gives a spent choice back, not even a refusal: the next "Solicitar" asks once more. Giving it back was
tried and removed (Codex, twelfth review): a refusal without a reason (401, 408, 429) can hide an earlier copy
that was saved, and a late refusal belonged to another request. There is no endpoint request list or cleanup when a ride
appears, closes, is canceled or is rated. Every position the app asks for is still noted separately in
`latestPosition`, which keeps the moment of the question.

The position shared with the driver of another ride arrives without a question, so its age is unknown: it never
says where the rider is, but away from the known one it drops it and asks the phone again (`noteUnaskedFix`).

## Clocks

No date says how old a position is. The hour of a phone changes, by hand or by the network, and a
position of 59 minutes ago looked new when it went back one (Codex, second review). Many phones in Cuba
also run an hour ahead of the GPS, whose time a fix can carry.

- **The age is counted from 5 s before the question** (`MEASURED_BEFORE_MS`), with `performance.now()`,
  the uptime of the phone. Both phones can answer with a position measured before they were asked, and
  this is the most that either gives: so an answer counts for 115 s after the question. Android makes sure
  by its own uptime that it is at most 3 s, with the two accuracies that `newFix` takes;
  `latestPosition.test.ts` reads the installed expo-location and fails if that changes.
- **On an iPhone, an answer counts only against what the phone had at that same question** (Codex, ninth and
  tenth reviews). iOS can answer with the one it had stored, and only a date tells its age: with the hour set
  back by that very age, one of an hour ago is dated now. So `askNow` reads what the iPhone has stored, for each
  question, and an answer counts only when it is newer than that and dated from 5 s before the question to its
  answer. When the phone does not say what it has, nothing it answers counts, and the map opens: one known
  from an earlier question does not do, because another app can have measured one in between. An iPhone that
  measures is not asked: its answer is newer than the stored one from the first question.
- **"Centrar en mi ubicación" does not need that proof** (Codex, tenth review): it only moves a map. It takes what
  the phone answers unless its own date says that it is old. With one stored from the future, after the hour
  went back, it had said for up to an hour that there was no position.
- To look at on an iPhone: how often it answers with the stored one a rider who comes back to the app and
  taps "Solicitar" at once.
- On an iPhone, a measurement the app already knew (it remembers its date) keeps the age of the first time,
  by the uptime: the hour going back does not make it young, and one from before the app left the front is
  not new. One that was not new when it was first seen is old for good, also if the hour changes seconds
  later (Codex, fourth review).
- **The position the phone had stored never answers the question.** It brings only a date. It still
  writes the first pickup, which is asked about unless a new position says the rider is there.
- **What was known or asked before the app left the front, or while it was away, is forgotten.** The
  uptime of an Android phone stands still while it sleeps, and with the app in front it does not sleep.
  Back in front the phone is asked again. A rider who taps "Solicitar" before it answers is asked.

React Native gives JavaScript no clock that counts while an Android phone sleeps. With one, the last
point would not be needed; it takes native code, and a new build.

## Also changed, because the question would be wrong without it

- The prefetched pickup replaced any pickup whose address was only a coordinate. It now replaces only
  one the app wrote: a point confirmed far from any street stays.
- "Centrar en mi ubicación" took the pin to the last position the phone knew, whatever its age. It now
  takes the one the app asked for in the last 2 minutes or a new one, and gives up after 15 s.
  When none comes, it says so: with no word, the point that stayed looked like the answer.
- The booking form is mounted again when the map closes, and that dropped an applied promo code. See
  "The promo code after the map".
- Without a map there is no "Confirmar", and "Solicitar" would open the same screen for ever. The text
  there tells the rider to type the pickup in the search, which is never asked about. A build without the
  module of the map says it too.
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
   stopped: 500 ms without a camera change, and no trip the app started still on its way (from before
   its first frame). "Confirmar" waits for that, 3 s at most, and then asks for the point. A position
   that comes after "Confirmar" does not move the map any more.
3. **The old point could be confirmed unseen.** "Confirmar" opens where the finger was tapping
   "Solicitar". For this question it is off until the veil is gone and there is something to judge
   by: the streets, or the address or place when they do not come. With neither («Punto en el mapa»), it
   stays off until the streets come, and says to go back and type the pickup (Codex, fourth review).
   Both belong to the point under the pin (20 m) and to this load of the map: moved further, neither counts, the
   address of the new point is asked for when the map stops, and "Confirmar" looks again at where it stopped
   (Codex, fifth review).
   Each load of the map has its own number (`MapStyle.load`), also when a theme comes back: an answer or an event of
   the map before says nothing of the one on screen (Codex, sixth review).
5. **What is sent is what is on screen when it is sent.** A confirmation waits for the map and for the address, and the
   screen can change meanwhile: `isOnScreen` looks again right before sending, for every use of the picker. An address
   is kept with the point it is of (Codex, seventh review). The camera has to be at rest on it too: one on its way
   somewhere else can pass over the same point (Codex, eighth review).
7. **A pickup is chosen for one booking.** Its `chosenFor` must match the draft's `bookingId`.
   `onSend` consumes both endpoint choices before the request, rather than looking for a ride later.
   A paused draft keeps that id. "Cambiar a Moto" proves a pickup chosen for the replaced ride using
   `chosenPickupRides.ts`, recorded with the ride id in `onSend`, before any response can get lost.
8. **A municipality is not an address.** Without a street or a place, «Confirmar» waits for the streets of the map.
6. **"Cambiar a Moto"** makes a new booking of a ride that has been searching for minutes. A pickup the rider chose is
   noted on the phone before the ride write (`chosenPickupRides.ts`): canceling the ride empties the store, and the
   booking on screen can be another one. Without that note, also when the phone does not answer, it asks.
4. **Opening the map again could leave the discount of another fare.** What the sheet remembered of
   the previous price was lost each time it was built again. The promo result now carries the fare it
   was computed for (`fareCup`). With another fare on screen (`isPromoOutdated`) the sheet checks the
   code again, the button waits, and `confirmRide` refuses to send it. This replaces `promoRefresh.ts`.

## The promo code after the map

The numbered lists of the reviews below tell how this was first solved, with its own marks on the result of the
code. TG-467 (#2149) landed meanwhile with one model for every promo code (`promoEntry`, `promoResultOf`), and this
branch now follows it. Of its own it keeps one rule, `promoToCheckAgain`: when the map closes over the booking
(`keepPromoOverMap`), a code that was taking something off is checked again by itself once there is a price. Until the
answer the whole price is shown with the line of the code waiting, the button waits, and `confirmRide` refuses.
A code nobody accepted, a refused one, one that could not be checked, and one whose discount another vehicle took
away (TG-106) wait for a tap, as in TG-467. After a ride is asked for, its code is not checked by itself again.

## The faults of the second review

Codex blocked `d3b122c49` with four more. Each one has a test that fails without its fix.

1. **A change of the hour made an old position young.** See "Clocks".
2. **"Confirmar" took the end of its 3 s for a stop**, and sent a point on the way. `stopped()` now says
   whether the map stopped. If it did not, nothing is sent and a message says to confirm once it stops.
   A map that keeps saying the same place has stopped (`SAME_PLACE_M`), and one that moves again while it
   answers has not (`isStill`). A map that does not say where it is gets another message, and the button
   comes back.
3. **A code that expired while the map was open still lowered the price.** With the same fare it was not
   checked. The result now carries `recheck`, and the button waits for the answer, as with another fare.
4. **While the new price was checked, the screen took off the discount of the previous fare** (−125 on a
   fare of 500). `promoDiscountOf` gives the discount only of the fare it was computed for: until the
   answer, the whole price.

And without the module of the map, the screen said only "Mapa no disponible".

## The two faults of the third review

Codex blocked `d7f369089` with one, and left a reservation. Each one has a test that fails without its fix.

1. **An answer measured before the question was counted from the question.** Measured 4 s before, and a
   tap 119 s after, it was 123 s old and nothing was asked. See "Clocks".
2. **A code marked to be checked again went on lowering the price** when the fare was the same: −125 CUP
   with the button waiting. `promoDiscountOf` gives nothing with `recheck`. The mark is put when the map
   closes, before the sheet is drawn again. Meanwhile the line of the discount stays, with "…" for an
   amount, and the box of the price keeps the height it had before the map (`KeptRoom`, whose sizes now
   live as long as the booking), so the sheet does not jump when the discount goes or comes back.

The two reviewers of the repository read these fixes and found no P0 to P2. Of what they did find, closed
here, each with its test:

- On an iPhone, the hour moved while the phone answers could make a stored position pass for new. The wait
  is counted by the uptime.
- With several rides on, a booking that starts too close to have a price kept the code of the ride before.
  The sheet forgets it when it opens, unless it comes back from the map.
- A partner place worth less than the code took the line of the discount while the code was checked. The
  whole price is shown until the answer, with the line of the code.
- With another pickup from the map, the box of the price was gone until the new price came. It stays.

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
`positionReading.test.ts`, `latestPosition.test.ts` (what each platform answers), `pickupOrigin.test.ts`,
`promoToCheckAgain.test.ts` and `userLocation.test.ts`.

`scheduleRideStaleDraft.screen.test.tsx` moved the automatic pickup 330 m and left the phone behind,
which is now a reason to ask. Its phone moves too.

## Eleventh review: positive proof of a choice (2026-12-26)

- **B1:** lose the response, swap endpoints before the ride is recovered, close that ride, resume,
  swap again and choose another destination. The second tap opens the pickup map and there is one POST.
  The screen regression uses the real store and request flow. Spending the booking in `onSend` makes
  recovery and closure irrelevant to the choice, whichever endpoint holds it then.
- **B2:** change the theme during the first map load and invoke the old `mapStandIn.finish` function.
  It delivers the native event to the current callback when the native map stays mounted. The picker
  now uses `key={map.load}` (with a map prefix) and starts each new view at the last known pin center.
  Both theme directions leave the veil and button waiting for the new view's own event.
- **B3:** request Moto Deportiva, lose its response, recover the ride by the sent id and switch to Moto.
  A typed pickup goes without the question; a GPS pickup with no recent position opens the map.
  The ride-id note is written before the POST, so losing its response cannot lose the proof.

The existing screen assertions that read `automatic` now check whether the point's `chosenFor`
matches its draft. The store tests that spent a choice by showing a ride now spend it before the write;
showing, closing and pausing rides still exercise the same product behavior. The fallback fixture now
returns the caller's ride id, as the real server does. No existing behavioral expectation was weakened.

## Verification commands for the reviewer

From `apps/client`:

```text
node ../../node_modules/vitest/vitest.mjs run src/screens/__tests__/oldPickup.screen.test.tsx
node ../../node_modules/vitest/vitest.mjs run src/screens/__tests__/confirmLocation.screen.test.tsx
node ../../node_modules/vitest/vitest.mjs run src/stores/__tests__/pickupOrigin.test.ts
node ../../node_modules/vitest/vitest.mjs run src/lib/__tests__/positionReading.test.ts src/lib/__tests__/latestPosition.test.ts
```

From `packages/api`:

```text
node ../../node_modules/vitest/vitest.mjs run src/services/__tests__/createRideLostAnswer.test.ts
```

From the worktree root:

```text
node node_modules/typescript/bin/tsc --noEmit -p apps/client
node node_modules/typescript/bin/tsc --noEmit -p packages/api
git diff --check
```

Local validation: Vitest could not load its config, with `[plugin externalize-deps] Error: spawn EPERM`.
It was not retried. Runtime regressions and red/green mutation checks remain for the orchestra.
Both package type checks and `git diff --check` passed; they do not replace those runtime checks.
The cross-plan/cross-review runner is also left to the orchestra: it requires paths and processes
outside this worktree, which this task forbids. No review verdict is claimed here.
