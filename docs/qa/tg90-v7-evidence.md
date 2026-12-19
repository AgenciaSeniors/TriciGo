# TG-90 v7: evidence for B2 and B3 (cross-review pr1434, round 2)

Base: 672be195d. The tests were committed first and run against the unchanged code.

## 1. Red on 672be195d

### B3, service (`packages/api`, `createRideLostAnswer.test.ts`)

```
$ cd packages/api && node ../../node_modules/vitest/vitest.mjs run src/services/__tests__/createRideLostAnswer.test.ts --no-cache --maxWorkers=1
 ✓ src/services/__tests__/createRideLostAnswer.test.ts > a scheduled ride when the answer is lost (TG-90 B3) > the retry of one confirmation finds the committed ride: exactly one ride, same id 14ms
 ✓ src/services/__tests__/createRideLostAnswer.test.ts > a scheduled ride when the answer is lost (TG-90 B3) > a lost answer alone is recovered inside the same call 16ms
 ✓ src/services/__tests__/createRideLostAnswer.test.ts > a scheduled ride when the answer is lost (TG-90 B3) > an intentional booking for another time is a new ride 13ms
 × src/services/__tests__/createRideLostAnswer.test.ts > a scheduled ride when the answer is lost (TG-90 B3) > a refreshed fare, then two retries: one ride, with the id of the committed one 22ms
 × src/services/__tests__/createRideLostAnswer.test.ts > a scheduled ride when the answer is lost (TG-90 B3) > a refreshed fare with the read answered returns the committed ride, never "a ride is active" 18ms
 ✓ src/services/__tests__/createRideLostAnswer.test.ts > a scheduled ride when the answer is lost (TG-90 B3) > a refreshed fare after a refused request books one ride, at the refreshed fare 17ms
 × src/services/__tests__/createRideLostAnswer.test.ts > a scheduled ride when the answer is lost (TG-90 B3) > other addresses at the same time, after a lost answer, are another ride 12ms
 ✓ src/services/__tests__/createRideLostAnswer.test.ts > a scheduled ride when the answer is lost (TG-90 B3) > another passenger never takes the pending confirmation 14ms
 ✓ src/services/__tests__/createRideLostAnswer.test.ts > a scheduled ride when the answer is lost (TG-90 B3) > the same time again after the first one was booked and canceled is a new ride 12ms
⎯⎯⎯⎯⎯⎯⎯ Failed Tests 3 ⎯⎯⎯⎯⎯⎯⎯
 FAIL  src/services/__tests__/createRideLostAnswer.test.ts > a scheduled ride when the answer is lost (TG-90 B3) > a refreshed fare, then two retries: one ride, with the id of the committed one
AppError: customer_has_active_ride
Serialized Error: { code: 'CUSTOMER_HAS_ACTIVE_RIDE', statusCode: 409, details: undefined }
 FAIL  src/services/__tests__/createRideLostAnswer.test.ts > a scheduled ride when the answer is lost (TG-90 B3) > a refreshed fare with the read answered returns the committed ride, never "a ride is active"
AppError: customer_has_active_ride
Serialized Error: { code: 'CUSTOMER_HAS_ACTIVE_RIDE', statusCode: 409, details: undefined }
 FAIL  src/services/__tests__/createRideLostAnswer.test.ts > a scheduled ride when the answer is lost (TG-90 B3) > other addresses at the same time, after a lost answer, are another ride
AppError: customer_has_active_ride
Serialized Error: { code: 'CUSTOMER_HAS_ACTIVE_RIDE', statusCode: 409, details: undefined }
      Tests  3 failed | 26 passed (29)
```

### B2, screen (`apps/client`, `scheduleRideStaleDraft.screen.test.tsx`, step `caller check` holds `/auth/v1/user`)

```
$ cd apps/client && node ../../node_modules/vitest/vitest.mjs run src/screens/__tests__/scheduleRideStaleDraft.screen.test.tsx --no-cache --maxWorkers=1 --testTimeout=60000
✓  turning "Programar" on during the tricicoin balance sends nothing 968ms
✓  turning "Programar" on during the mixed balance sends nothing 694ms
✓  turning "Programar" on during the company budget sends nothing 462ms
✓  turning "Programar" on during the addresses sends nothing 593ms
×  turning "Programar" on during the caller check sends nothing 5304ms
✓  turning "Programar" off during the tricicoin balance sends nothing 729ms
✓  turning "Programar" off during the mixed balance sends nothing 668ms
✓  turning "Programar" off during the company budget sends nothing 553ms
✓  turning "Programar" off during the addresses sends nothing 617ms
×  turning "Programar" off during the caller check sends nothing 5415ms
✓  changing the hour during the tricicoin balance sends nothing 614ms
✓  changing the hour during the mixed balance sends nothing 522ms
✓  changing the hour during the company budget sends nothing 575ms
✓  changing the hour during the addresses sends nothing 534ms
×  changing the hour during the caller check sends nothing 5437ms
✓  control: with the schedule unchanged the held tricicoin balance still books 555ms
✓  control: with the schedule unchanged the held caller check still books 364ms
⎯⎯⎯⎯⎯⎯⎯ Failed Tests 3 ⎯⎯⎯⎯⎯⎯⎯
Tests  3 failed | 14 passed (17)

What the toast received in the hour and off cases (the ride was booked with the old schedule):
Received:

  1st vi.fn() call:

  [
-   ObjectContaining {
-     "text2": "Cambiaste la hora del viaje. Revisa y confirma de nuevo.",
+   {
+     "text1": "Viaje programado",
+     "text2": "lun, 21 dic, 3:30 a. m., hora de Cuba. Puedes verlo o cancelarlo en Viajes.",
+     "type": "success",
```

## 2. The fix

- B2: `createRide` takes `stillConfirmed`, asked right before its first write, after GoTrue and the
  earlier-booking read. `confirmRide` passes `() => !scheduleChanged()`; a changed schedule throws
  `BOOKING_CHANGED` before any INSERT, and the rider reads "Cambiaste la hora del viaje. Revisa y confirma de nuevo."
- B3: the key of a scheduled booking holds the draft without its quote (fare, distance, duration, rates,
  rule, discount, premium). A retry with a refreshed fare is the same confirmation: a saved ride is
  returned with its id, one not saved is sent at the refreshed quote under the same ids. Other
  addresses, payment or passenger are another key, so another ride.

## 3. Green after the fix

```
$ cd packages/api && node ../../node_modules/vitest/vitest.mjs run src/services/__tests__/createRideLostAnswer.test.ts src/services/__tests__/scheduledRides.test.ts --no-cache --maxWorkers=1
stdout | the retry of one confirmation finds the committed ride: exactly one ride, same id
stdout | a lost answer alone is recovered inside the same call
stdout | an intentional booking for another time is a new ride
stdout | an intentional booking for another time is a new ride
stdout | a refreshed fare, then two retries: one ride, with the id of the committed one
stdout | a refreshed fare with the read answered returns the committed ride, never "a ride is active"
stdout | a refreshed fare after a refused request books one ride, at the refreshed fare
stdout | other addresses at the same time, after a lost answer, are another ride
✓ the retry of one confirmation finds the committed ride: exactly one ride, same id 13ms
✓ a lost answer alone is recovered inside the same call 16ms
✓ an intentional booking for another time is a new ride 13ms
✓ a refreshed fare, then two retries: one ride, with the id of the committed one 15ms
✓ a refreshed fare with the read answered returns the committed ride, never "a ride is active" 15ms
✓ a refreshed fare after a refused request books one ride, at the refreshed fare 12ms
✓ other addresses at the same time, after a lost answer, are another ride 15ms
stdout | another passenger never takes the pending confirmation
stdout | the same time again after the first one was booked and canceled is a new ride
stdout | the same time again after the first one was booked and canceled is a new ride
✓ another passenger never takes the pending confirmation 16ms
✓ the same time again after the first one was booked and canceled is a new ride 11ms
Test Files  2 passed (2)
Tests  39 passed (39)

$ cd apps/client && node ../../node_modules/vitest/vitest.mjs run src/screens/__tests__/scheduleRideStaleDraft.screen.test.tsx --no-cache --maxWorkers=1 --testTimeout=60000
✓  turning "Programar" on during the tricicoin balance sends nothing 937ms
✓  turning "Programar" on during the mixed balance sends nothing 661ms
✓  turning "Programar" on during the company budget sends nothing 421ms
✓  turning "Programar" on during the addresses sends nothing 599ms
✓  turning "Programar" on during the caller check sends nothing 333ms
✓  turning "Programar" off during the tricicoin balance sends nothing 654ms
✓  turning "Programar" off during the mixed balance sends nothing 488ms
✓  turning "Programar" off during the company budget sends nothing 644ms
✓  turning "Programar" off during the addresses sends nothing 600ms
✓  turning "Programar" off during the caller check sends nothing 508ms
✓  changing the hour during the tricicoin balance sends nothing 629ms
✓  changing the hour during the mixed balance sends nothing 478ms
✓  changing the hour during the company budget sends nothing 629ms
✓  changing the hour during the addresses sends nothing 449ms
✓  changing the hour during the caller check sends nothing 560ms
✓  control: with the schedule unchanged the held tricicoin balance still books 397ms
✓  control: with the schedule unchanged the held caller check still books 441ms
Test Files  1 passed (1)
Tests  17 passed (17)

$ node node_modules/typescript/bin/tsc --noEmit -p apps/client/tsconfig.json   # exit 0, no output
$ node node_modules/typescript/bin/tsc --noEmit -p packages/api/tsconfig.json   # exit 0, no output

Regression runs:
$ cd packages/api && node ../../node_modules/vitest/vitest.mjs run --no-cache
 Test Files  197 passed (197)
      Tests  3789 passed (3789)
$ cd apps/client && node ../../node_modules/vitest/vitest.mjs run <13 booking and schedule screen tests> --no-cache --testTimeout=60000
 Test Files  13 passed (13)
      Tests  189 passed (189)
```
