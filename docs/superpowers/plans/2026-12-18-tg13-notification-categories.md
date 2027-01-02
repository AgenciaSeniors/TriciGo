# TG-13 — Rider notification categories

Exercise the existing Settings screen with simulated permissions, storage
and HTTP. Do not send notifications, register devices or modify the application.

1. Reuse the existing labeled switches and fake account. For each rider
   category, check that toggling one changes the matching device key and
   sends only the corresponding preference and timestamp to the correct row.
2. Delay the initial account read to verify that local values appear first.
   Check both a later successful sync and a late response after a tap.
3. Simulate a rejected write and check the switch and the stored value
   together. Keep a second category as a control.
4. Use a disposable regression copy and the unchanged app to establish
   sensitivity. Run the full suite, types, lint and locale checks.
   Real delivery and device settings remain outside the screen harness.

## Separate reproduction for TG-181

In a disposable copy, insert the following case at the end of the new
`rider notification categories` block in `settings.screen.test.tsx`.
It uses the same storage, switches and fake HTTP handlers as the passing
suite. Run the same command below with that temporary file.

```tsx
  it.each([true, false])('keeps the last successful promotion choice after a stale rejection from %s', async initial => {
    let fail!: (r: Response) => void;
    const old = new Promise<Response>(resolve => { fail = resolve; });
    backend.onPath(read, () => json({ ...allOn, promotions: initial }));
    backend.onPath(update, req => writes().length === 1 ? old : json(Object.assign({}, allOn, req.body)));
    await renderScreen(SettingsScreen);
    for (const next of [!initial, initial, !initial]) {
      await toggle(control('promos'));
      expect(control('promos').checked).toBe(next);
      expect(await stored('promos')).toBe(String(next));
    }
    expect(writes().map(w => (w.body as { promotions: boolean }).promotions)).toEqual([!initial, initial, !initial]);
    await act(async () => fail(json({ message: 'Unavailable' }, { status: 503 })));
    await flush();
    expect([control('promos').checked, await stored('promos')]).toEqual([!initial, String(!initial)]);
  });
```

Run `pnpm --filter @tricigo/client exec vitest run settings.screen -t 'rider notification categories'`.
Seven cases passed. Both additional cases reached the last assertion and
failed. An earlier rejection overwrote a later successful promotion choice
on screen and in local storage, in both directions. No delivery or persisted
database state was observed.

### Correction pending independent review

The generation guard discards a stale read. It does not order two writes.
The catch block in `handleCategoryToggle` inverts its original value even
if the rider has since changed the same category again. Track the most
recent intent and last confirmed value per category. Serialize saves for
a given category across remounts, keep unrelated switches independent and
ensure a failure cannot undo a newer choice. Require both directions of
the rapid sequence above, single-write rollback, consecutive failures and
a delayed read. The route imports sensitive services. Access review of the
plan is pending, and no runtime code was changed.

## Local verification

All seven new cases failed on an isolated copy with these regressions
combined: ignored stored values, no stale-read guard, inverted local writes
and no switch rollback. The unmodified app passed all 30 checks in
`settings.screen` and `settingsLanguage.screen`. Type checking and locale
checks passed. Lint reported 63 existing warnings and no errors.

The full client suite passed 1,912 tests in 192 files with three workers.
