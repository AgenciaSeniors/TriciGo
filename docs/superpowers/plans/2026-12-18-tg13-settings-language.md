# TG-13, item 12 — Rider language picker

## Scope and plan

Cover the language row in `apps/client/app/profile/settings.tsx` at ffeb6372 with a separate client screen test. The existing settings suite checks the row copy. The startup unit suite checks the language priority rules. This pass connects a rider's selection to the saved value and its subsequent use by `applyStartupLanguage`.

1. Mount the actual Settings screen with a synthetic rider, in-memory device storage and simulated Supabase HTTP. Check the names and selected state of all three choices. Opening the list must leave the current language intact. Picking the current value must avoid writes.
2. Exercise Spanish to English, English to Portuguese and Portuguese to Spanish. Check the translated row, the local key, the profile request and the updated rider. Unmount, change the in-memory language, then apply the stored value with a different device language and render again.
3. Hold a profile write and simulate an HTTP error. Check that the local choice works independently of the server. Probe rapid consecutive choices separately for response ordering.
4. Verify the tests catch deliberate regressions in a disposable client copy. Run the unmodified client suite, type checks, lint and translation checks. Record independent findings for follow-up.

The route and its auth and notification dependencies fall under access review. The notification hook also imports ride services covered by dispatch review. Only this plan and a screen test are in scope. Neither path triggers a sensitive area. No services, runtime, permissions, design or production data will change. The harness exercises the startup helper with stored data and does not perform a native cold launch.

## Reproduction for TG-179 — stale profile after rapid language changes

On master `97b084b7` with the QA branch at `ffeb6372`, a rider starting in Spanish picks English and then Portuguese. Hold the first successful response until the second has updated the rider profile. The language row, i18n and `tricigo_language` remain Portuguese. The in-memory rider profile reverts to English. This exercise only controls HTTP response order. It cannot establish which value a real database retains.

In `apps/client/app/profile/settings.tsx`, `selectLanguage` calls `setUser(updated)` for every successful response. The earlier choice can therefore replace the later one. The correction plan awaits review under TG-179. The acceptance check is that the current rider's final choice survives either response order. Confirm actual server state independently during a controlled device retest.

In a disposable checkout containing the companion test, append this case to `apps/client/src/screens/__tests__/settingsLanguage.screen.test.tsx`. It uses the file's synthetic rider, fake HTTP setup and screen helpers. Leave the shipped tests unchanged.

```tsx
it('preserves the latest language when the earlier request returns last', async () => {
  let finish!: (response: Response) => void;
  const pending = new Promise<Response>(resolve => { finish = resolve; });
  backend.onPath(users, req => {
    if (req.method === 'GET') return json({ sms_notifications_enabled: false });
    if (writes().length === 1) return pending;
    return json(Object.assign({}, rider, req.body));
  });
  await renderScreen(SettingsScreen);
  await press(getButton(es.row));
  await press(option(en));
  await expectLocalChoice(en);
  await press(getButton(en.row));
  await press(option(pt));
  await expectLocalChoice(pt);
  expect(writes().map(req => req.body)).toEqual([{ preferred_language: 'en' }, { preferred_language: 'pt' }]);
  await waitFor(() => expect(useAuthStore.getState().user?.preferred_language).toBe('pt'));
  await act(async () => finish(json({ ...rider, preferred_language: 'en' })));
  await flush();
  await expectLocalChoice(pt);
  expect(useAuthStore.getState().user?.preferred_language).toBe('pt');
});
```

Run `pnpm --filter @tricigo/client exec vitest run --maxWorkers=2 settingsLanguage.screen`. The five baseline cases pass. The added case fails only at the final profile assertion.

```text
Expected: "pt"
Received: "en"
```

## Validation

- In a disposable copy, removing the same-language early return and changing the storage key to `tricigo_language_broken` failed all five cases. A second copy with the guard removed and the prior language in the PATCH payload failed four cases.
- With the original runtime, `pnpm --filter @tricigo/client exec vitest run --maxWorkers=2 settingsLanguage.screen settings.screen i18nStartup.test` passed all 29 tests across three files.
- The selected option is checked via its visible checkmark in the screen harness. Native screen reader announcements and a cold launch on Android and iOS still require device testing.
- Full client suite, `pnpm --filter @tricigo/client exec vitest run --maxWorkers=2`, passed 1,905 tests across 192 files. Client `check-types` and repository `check:i18n` passed. Client lint reported 63 warnings elsewhere and zero errors.
- The new finding was recorded in `docs/qa/bugs-rondas.md` under automated findings. The review classifier reported no sensitive area for the test, plan or findings log.
