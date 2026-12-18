# TG-179 · Language and email consent on the rider profile

## Follow-up to the review of #1573

Start from f9456756. Extend the [current rider language harness](../../../apps/client/src/screens/__tests__/settingsLanguage.screen.test.tsx)
with synthetic profile replies. Exercise the real Settings screen,
auth store and service. Check the visible switch, the current profile,
local language and the exact fields in each update. Do not modify
the Settings implementation shared with TG-181, category preferences,
any backend, or the original plan branch.

1. Control both sequences with ordered confirmations. Cover opting
   in and opting out. Confirm an unsuccessful update cannot roll back
   an unrelated successful choice. Break the controls in a disposable
   checkout, then rerun the unchanged implementation.
2. Hold the first successful reply until after the second. Separate
   request order from delivery order. Record the switch state before
   and after the late language reply. Reverse the operations to examine
   the remaining risk from other full-profile responses. Include a
   navigation away and back.
3. Document regression tests for the future fix and the open decision
   about a rejected final language write. Run focused and full client
   suites, type checks, lint, translations and the PR gate.

The route and profile services map to access. The notification hook
also imports a dispatch service. No ride, push, mail or category action
is part of this check. Device validation and server persistence remain open.

## What the two successful saves showed

This [master test file](https://github.com/AgenciaSeniors/TriciGo/blob/f94567567bccb0df7272f2f8ac2271570d600967/apps/client/src/screens/__tests__/settingsLanguage.screen.test.tsx)
is the starting point for the four additional controls. The test double
applies both writes in request order, snapshots the whole row after
each write, then delivers the first reply last. Start in Spanish.
Check both directions of the email switch and both navigation paths
(stay in Settings or reopen it between actions).

| Delayed reply | Second action | Result after the late reply | Cases |
| --- | --- | --- | --- |
| English | Turn email off | Switch and profile show on | 2/2 |
| English | Turn email on | Switch and profile show off | 2/2 |
| Turn email off | Choose English | Profile says Spanish, email stays off | 2/2 |
| Turn email on | Choose English | Profile says Spanish, email stays on | 2/2 |

All eight runs kept English in the picker, i18n and simulated storage.
The fake service retained both choices in all eight. The switch can
therefore misrepresent a successful opt-out. This does not establish a
change in server consent or mail delivery. The same failures occurred
with a separate test process for each case.

The ordered controls pass. So do the controls that reject an older
language request after a successful email save. Changing the source of
consent from settings to signup in a disposable copy broke four tests.
Restoring the old profile on language failure broke two. Discarding
the confirmed email response broke four.

## Implementation handoff for #1573

- **R1.** At `apps/client/app/profile/settings.tsx:167-168`, apply only
  the confirmed `preferred_language` to the latest profile. Check the
  active session, rider ID and most recent language intent at completion.
  Preserve every unrelated field, including a newer name or email choice.
  Keep language saves ordered per signed-in rider across remounts as
  proposed in [#1573](https://github.com/AgenciaSeniors/TriciGo/pull/1573).
- **R2.** At lines 273-274 the email callback can restore an old language
  in exactly the same way. Merge only the acknowledged consent fields
  (`marketing_opt_in`, `marketing_opt_in_at`, `marketing_opt_in_source`)
  present in the response for the same session and rider. Preserve
  explicit false and null values. Guard a newer choice against a late
  result. Check other full-profile writers separately. A guard around
  the language callback alone still leaves four failures here.
- **R3.** Keep the branch for #1573 intact. Coordinate its integration
  with TG-181 before touching the shared screen. Recheck the imported
  services and obtain independent access review for the expanded change.
- **R4.** In a separate probe, English succeeded and Portuguese failed
  with HTTP 503. Simulated startup and a Settings remount kept Portuguese
  locally, English on the in-memory profile and exactly two requests.
  Eduardo still needs to decide whether returning to Settings should
  retry a failed final choice. No automatic retry policy is asserted.

Before shipping, repeat with a sign-out and account change during a save,
rapid language changes and genuine Android and iOS relaunches. Check the
saved test profile separately in an authorized test environment.

## Reproducing the eight failing cases

In a disposable copy of this branch, append the following block to
`apps/client/src/screens/__tests__/settingsLanguage.screen.test.tsx`.
From `apps/client`, run
`../../node_modules/.bin/vitest run --maxWorkers=1 settingsLanguage.screen`.
The unchanged screen passes nine controls and fails these eight cases.
Promote them into the suite with the fix. If independent writes become
serialized, release the first response before expecting a second request
and keep the final state assertions.

```tsx
describe('TG-179 confirmed profile fields during delayed saves', () => {
  for (const remount of [false, true]) {
    for (const first of ['language', 'email'] as const) {
      it.each([true, false])(`preserves consent %s and English with late ${first}, remount=${remount}`, async optIn => {
        const initial = { ...rider, marketing_opt_in: !optIn };
        useAuthStore.getState().setUser(initial);
        let release!: () => void;
        const delayed = new Promise<void>(resolve => { release = resolve; });
        let current = initial;
        let patchCount = 0;
        backend.onPath(users, async req => {
          if (req.method !== 'PATCH') return json({ sms_notifications_enabled: false });
          // Capture each committed row before delaying its response.
          const committed = Object.assign({}, current, req.body);
          current = committed;
          if (++patchCount === 1) await delayed;
          return json(committed);
        });

        const screen = await renderScreen(SettingsScreen);
        const languageFirst = first === 'language';
        await (languageFirst ? chooseEnglish() : changeEmailConsent());
        expect(patchCount).toBe(1);
        if (remount) {
          await screen.unmount();
          await renderScreen(SettingsScreen);
        }
        await (languageFirst ? changeEmailConsent() : chooseEnglish());
        expect(patchCount).toBe(2);
        await expectLocalChoice(en);
        // Only the second operation is confirmed at this point.
        if (languageFirst) {
          expect(emailSwitch().checked).toBe(optIn);
          expect(useAuthStore.getState().user?.marketing_opt_in).toBe(optIn);
        } else {
          expect(useAuthStore.getState().user?.preferred_language).toBe('en');
        }

        await act(async () => release());
        await flush();
        await expectLocalChoice(en);
        expect(current).toMatchObject({ marketing_opt_in: optIn, preferred_language: 'en' });
        expect.soft(emailSwitch().checked).toBe(optIn);
        expect.soft(useAuthStore.getState().user).toMatchObject({
          marketing_opt_in: optIn, preferred_language: 'en',
        });
      });
    }
  }
});
```
