# TG-12 item 13 — driver promotion preferences

1. Check the driver settings screen independently of the rider issue TG-181.
   Keep phone permission granted. Use local storage, a fake HTTP client and
   the real screen. Exercise only the promotions category.
2. Check both starting values, the request body and the persisted value.
   Verify rollback after one failed write. Check a late initial read. Run
   the controls against a disposable copy with the wrong column and
   another with rollback removed before accepting them.
3. Separately hold the response to the first of three changes. Complete
   the next two successfully before returning the first error. Compare
   the switch and the stored choice before and after the stale response.
4. Report reproducible driver failures in the QA register and Jira. Run
   the driver suite, type checks and targeted lint. No messages, real
   accounts, live database, native permission prompts or runtime changes.

## TG-188 reproduction

Use a disposable copy of the repository with the driver dependencies
installed. In `apps/driver/src/screens/__tests__`, copy
`settings.screen.test.tsx` beside itself as
`settingsPromotionOrder.screen.test.tsx`. Append these two cases to the
copy, outside the other suites:

```tsx
it.each([true, false])('ignores a late failed save after three changes from %s', async (initial) => {
  let finish!: (response: Response) => void;
  const pending = new Promise<Response>(resolve => { finish = resolve; });
  const writes: unknown[] = [];
  backend.onPath(prefRead, () => json({ promotions: initial }));
  backend.onPath(prefWrite, req => {
    writes.push(req.body);
    return writes.length === 1 ? pending : json(req.body);
  });
  await renderScreen(SettingsScreen);
  await expectPromos(initial);
  for (const enabled of [!initial, initial, !initial]) {
    await toggle(promos());
    await expectPromos(enabled);
  }
  expect(writes).toEqual([!initial, initial, !initial].map(promotions =>
    expect.objectContaining({ promotions })));

  await act(async () => { finish(unavailable()); });
  await expectPromos(!initial);
});
```

Run the controls and both probes in that copy:

```sh
pnpm --filter @tricigo/driver exec vitest run settingsPromotionOrder.screen --maxWorkers=1 -t 'promotion notifications|late failed save'
```

At 09:24 UTC on 18 December 2026, the first five controls passed and the two
extra assertions failed. The driver screen and service are unchanged from
master 97b084b7. With the initial setting on, the requests contained false,
true and false. Before releasing the first response the screen was off and
storage contained "false". After the delayed 503 the screen was on and
storage contained "true". Starting off gave the opposite result.

The opening read already checks a generation counter. In
`handleCategoryToggle` a failed save restores the inverse of that request
even after a subsequent choice has succeeded. A fix needs to distinguish
an obsolete error from the only failed save, and account for writes to
different categories. The driver and rider implementations are separate.
Coordinate with TG-181 before changing the driver's settings screen.

The extra probes run outside the ordinary suite. Three disposable changes
to the driver screen broke the controls. Writing the chat column instead
of promotions caused three failures, removing the switch rollback caused
two, and removing the load guards caused one. These checks used jsdom, a
fake HTTP backend and local storage. They do not establish database order
or delivery of notifications.


### Independent changes

Hold a promotion save, then turn chat off successfully. On a 503 for
promotions, restore promotions only. A disposable copy using one global
generation counter for all writes passed the first five controls but
failed this sixth one. An unrelated success cannot decide whether the
original promotion save is obsolete. Use the existing load guard for
reads separately from any future per-category write handling.

The final copy of the documented command on master at 09:27 UTC produced
six passing controls and the same two failing probes. On the proposed
branch the normal settings and notification token suites passed 31/31.
The full driver suite passed all 1467 tests in 162 files. Driver types,
targeted lint and translation parity passed.
