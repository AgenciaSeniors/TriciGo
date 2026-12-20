# TG-395 — Keep the pickup time in place during shared tricycle repricing

## Goal and scope

After the rider changes the day, keep the scheduling switch, day and time above any transient passenger controls. Preserve the selected passenger count and the existing server-driven fare calculation. The issue is in the native booking sheet of `apps/client/app/(tabs)/index.tsx`. The only other planned edit is a regression in `apps/client/src/screens/__tests__/scheduleRide.screen.test.tsx`.

Do not change the fare calculation, dispatch, eligibility, availability, guest booking, service defaults, backend, translations, web or the schedule picker. This document changes no runtime behavior.

## Investigation and acceptance

Reproduce a day change with sharing on and off, holding the synthetic tricycle configuration response and releasing it. Compare the ordinary passenger selector's position relative to the schedule before, during and after the refresh. Check the selected day, seat count and sharing after recovery, with no ride insert. Verify reachability and geometry separately on Android and iOS.

## Plan review

Work id `tg-395-shared-schedule-c27-plan`. Pending. The client home route and service dependencies require access, dispatch and money review before implementation. The opposite-model runner is unavailable in this environment. No round or verdict exists.

## Cause and proposed change

On `52b8b410` the ordinary passenger row appears above `ScheduleRideRow` unless delivery is selected or the shared tricycle has a positive fare. The nested shared seat control lives below the schedule, inside the fare area. When the date changes the estimate disappears. The ordinary row returns above the time until the new estimate arrives. The existing schedule test only compares the schedule with the fare box, so that assertion passes throughout.

Keep the scheduling row above **both** passenger controls. Move only the existing scheduling JSX above the ordinary selector, retaining its flag and handlers. Do not keep a stale estimate, change the seat limit or alter either selector's conditions. Changing visual order also changes reading order. Check that a non-sharing rider can still find the passenger control directly after the time and that disabling scheduling leaves the previous layout intact. A phone check must still rule out independent movement from sheet resizing or scrolling.

Before editing the screen, add a test to the existing schedule suite with a held response. Assert that no ordinary selector precedes the schedule in any phase, that sharing-off still has one available, and that the nested seat control returns for sharing-on. Cover failure and retry, a second date change overtaking the first, switching services and the schedule flag off. Keep the existing assertions for Havana wall time, fare and the disabled booking action during a pending estimate. Do not send a real ride.

## Verification commands for the reviewer

Run from the repository root with workspace dependencies installed.

```sh
rg -n 'Passenger count selector|ScheduleRideRow|selectedEstimate && !tooClose|shareMaxOccupied' 'apps/client/app/(tabs)/index.tsx'
cd apps/client
../../node_modules/.bin/vitest run --maxWorkers=1 --no-cache scheduleRide.screen.test.tsx scheduleClock.screen.test.tsx bookingSheetTg106.screen.test.tsx
```

On the base, 71 tests in these three files passed. To isolate the missing case, use a disposable checkout. Append the following diagnostic to a **copy** of the existing schedule test next to it, with the filename `tg395probe.screen.test.tsx`. It uses its fake HTTP, date picker and Spanish UI helpers. Run `../../node_modules/.bin/vitest run --maxWorkers=1 --no-cache tg395probe -t TG-395` from `apps/client`. Discard the copy afterwards.

```tsx
it.each([true, false])('TG-395 shared=%s', async (shared) => {
  await openBookingSheet();
  await waitFor(() => expect(toggle()).not.toBeNull());
  await press(toggle()!);
  const sharing = () => document.querySelector('[role="switch"][aria-label="Compartir viaje"]') as HTMLElement;
  await waitFor(() => expect(sharing()).not.toBeNull());
  if (shared) await press(sharing());
  await waitFor(() => expect(useRideStore.getState().draft.shareRide).toBe(shared));
  const before = useRideStore.getState().draft.passengerCount;
  function above() {
    return Array.from(document.querySelectorAll('*')).some(
      (el) => el.textContent === 'Pasajeros' && !!(el.compareDocumentPosition(toggle()!) & Node.DOCUMENT_POSITION_FOLLOWING),
    );
  }
  const seen = [above()];
  let release!: () => void;
  const held = new Promise<void>((done) => { release = done; });
  let blocked = false;
  backend.onPath('/rest/v1/service_type_configs', async (req) => {
    if (!req.path.includes('slug=eq.triciclo_basico')) return restRowsResponse(req, []);
    blocked = true;
    await held;
    return restRowsResponse(req, [CONFIG]);
  });
  try {
    await press(getButton(/^Día:/));
    await pickWallClock(year, month, day, 12, 0);
    await waitFor(() => expect(blocked).toBe(true));
    expect(screenText()).not.toContain('Tarifa estimada');
    seen.push(above());
  } finally {
    await act(async () => { release(); });
  }
  await waitFor(() => getByText('Tarifa estimada'));
  seen.push(above());
  const draft = useRideStore.getState().draft;
  expect(scheduleToField(draft.scheduledAt!).slice(0, 10)).toBe(DAY);
  expect(draft.passengerCount).toBe(before);
  expect(draft.shareRide).toBe(shared);
  expect(inserts()).toHaveLength(0);
  expect(seen).toEqual([seen[0], seen[0], seen[0]]);
}, 30000);
```

The ordinary row is detected by the Spanish `Pasajeros` label before the schedule switch in document order. With sharing on the stability assertion failed with `[false, true, false]` instead of `[false, false, false]`. The sharing-off control passed. Both preserved the day, count and sharing and made zero ride inserts. This detects an inserted row in the render tree, not a coordinate change on a physical screen.

## Device verification after approval and implementation

On Android at 360 dp and on iOS, use a synthetic fare backend. Record the screen coordinates of the switch and the day and time controls before a second day selection, while the fare is pending, after success and on retry. The next tap on the time must keep targeting the time. Repeat with larger text and a non-shared ride. Check that only the appropriate count control is offered, the selected count survives, and the requested day and price correspond. Stop before submitting.
