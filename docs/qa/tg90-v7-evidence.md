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
