# TG-13 item 9 — Delivery proof in rider history

## Plan

Start at `f2cdfe01`. [R9-05](../../qa/bugs-rondas.md#r9-05--en-un-envío-la-app-le-habla-al-remitente-como-si-viajara-y-no-muestra-la-entrega) calls for proof of delivery in the ride detail. The [existing unit tests](../../../apps/client/src/lib/__tests__/deliveryProof.test.ts) check row formatting and the [preflight guide](../../qa/tg43-rider-preflight.md) keeps a device check open. This pass checks the link between the ride selected in history, the service response and the rendered proof.

1. Open the rider's detail screen with a synthetic completed shipment. Check the ride ID used by the delivery read and the displayed recipient, confirmation time and labeled photo. Check that controls for a delivery in progress stay hidden.
2. Exercise partial evidence, missing details and a failed read. Ensure the route stays readable. Reopen after a failed read and check that proof can appear.
3. Compare completed passenger and canceled cargo rides. Neither should claim a package was handed over. Use fictional fixtures and local responses only.
4. Run the tests against deliberately regressed code in an isolated copy. Run focused and full client tests, types, lint, i18n and the PR gate. Record any distinct application defect separately with a reproduction.

The detail route and its imports classify as access, dispatch and money. The proposed test and this plan classify outside those areas. No runtime changes, live calls, storage, account operations, active trip, fare, booking, rating, driver recovery or device retest are in scope.

## Screen coverage

The [seven tests](../../../apps/client/src/screens/__tests__/rideDeliveryProof.screen.test.tsx) open the native detail with an ID from the test router. The map is a stub. The screen, delivery service, proof card and time formatter run against local HTTP responses. The [read contract](../../../supabase/migrations/00511_delivery_details_role_scoped_read.sql) supplies a row keyed by `p_ride_id`. The fixture includes distinct pickup and delivery photo URLs under `.invalid`. Only the selected image source and its accessible description are checked. No photo is downloaded.

- The full record verifies the recipient and the visible delivery photo. Confirmation at 17:28 UTC on December 10, 2026 displays as 13:28 under the [Cuba time rule](../../../packages/utils/src/date.ts). The trip completion time is deliberately different.
- Partial records keep either the named recipient or the available confirmation and photo. Missing fields do not acquire invented values.
- With no delivery row or a simulated 503, both addresses remain visible. Closing and reopening the detail after the 503 retrieves the proof.
- A canceled shipment with an intended recipient does not claim delivery. A passenger ride makes no delivery request.

In a disposable copy, restore the original between changes and run `pnpm --filter @tricigo/client exec vitest run --maxWorkers=2 rideDeliveryProof.screen` each time.

| Temporary regression | Cases failing out of seven |
| --- | ---: |
| Hide the proof card on every shipment | 4 |
| Show proof for cargo regardless of status | 1 |
| Request delivery details for passenger rides | 1 |
| Display the pickup photo in the proof card | 2 |

## TG-210 reproduction

[Reported in Jira](https://edua56621636.atlassian.net/browse/TG-210) at medium severity. After the first proof read fails, the mounted detail never asks again on focus or reconnection. It keeps both addresses visible and gives no indication that proof is available. Leaving the detail and reopening it works.

The [detail loader](../../../apps/client/app/ride/[id].tsx) reads delivery details in the effect keyed by ride ID. A failed read leaves the proof unset. The refresh callback handles the rating check and missing driver information only. No service change or runtime fix is included. A proposed retest after review should verify a second read for the same shipment and ignore replies for any older ride.

To reproduce on `f2cdfe01` with the test file from this branch, append this probe to a disposable copy of `rideDeliveryProof.screen.test.tsx` and run the same command above.

```tsx
import { act } from 'react';
import NetInfo from '@react-native-community/netinfo';
import { refocusScreens } from '@tricigo/screen-test/expo-router';
import { flush } from '@tricigo/screen-test/dom';

it.each(['focus', 'network'])('recovers a failed proof read on %s without reopening', async event => {
  backend.onPath(detailsPath, () => json({ message: 'Sin conexión' }, { status: 503 }));
  await openDetail();
  expectNoProof();
  expect(detailReads()).toEqual([{ p_ride_id: ride.id }]);
  backend.onPath(detailsPath, () => json([proof]));

  if (event === 'focus') {
    await act(async () => { refocusScreens(); });
  } else {
    const listeners = vi.mocked(NetInfo.addEventListener).mock.calls.map(([listener]) => listener);
    expect(listeners.length).toBeGreaterThan(0);
    for (const isConnected of [false, true]) {
      await act(async () => {
        listeners.forEach(fn => fn({ type: 'wifi', isConnected, isInternetReachable: isConnected } as never));
      });
    }
  }
  await flush();
  expect.soft(detailReads()).toHaveLength(2);
  expect.soft(queryAllByText(recipient)).toHaveLength(1);
});
```

Two independent runs on December 18, 2026 at 12:52–12:53 UTC produced the same result. Both recovery cases failed. The seven controls passed in each run.

```text
focus and network
  detailReads           expected 2, received 1
  visible recipient     expected 1, received 0
close and reopen        passed
```

On a test device, let the ride load but fail only the first delivery read. Restore the response, switch away and back without closing the screen, then repeat with network recovery. Check for the proof of this shipment in both cases. Separately reopen the detail to confirm the workaround. Device rendering, live permissions and notification delivery remain unverified.

## Validation

The focused run passed 35 tests in four files. The full rider suite passed 1,996 tests in 204 files. Type checks and translation parity passed. Client lint reported 63 warnings in other files and no errors.

```sh
pnpm --filter @tricigo/client exec vitest run --maxWorkers=2 rideDeliveryProof.screen deliveryProof.test rideDetail.screen rideDetailOldRide.screen
pnpm --filter @tricigo/client exec vitest run --maxWorkers=2
pnpm --filter @tricigo/client check-types
pnpm --filter @tricigo/client lint
pnpm check:i18n
```
