# TG-13 item 12 — Rider Profile appearance persistence

## Plan

The profile selector, home toggle and system appearance synchronization already have coverage in `settings.screen.test.tsx`, `homeThemeToggle.screen.test.tsx` and `themeSync.screen.test.tsx`. This pass connects the Profile controls to the preference read by a fresh theme store. Work starts from `e98aee66`, after PR #1562.

1. Exercise the Profile radio group across light, dark and automatic choices. Check that the selected control, in-memory mode and saved preference agree. Recreate the store and check the chosen mode on a simulated reopen, including when it matches the phone's current appearance.
2. Cover selecting an already active option and recovering after an unreadable preference. Hold a startup read open separately to check whether an older value can undo a newer Profile choice. Distinguish simulated ordering from the timing of a native launch.
3. Demonstrate that the tests catch deliberate regressions in a disposable client copy. Validate the original with focused and full client tests, type checks, lint, translations and the PR gate.

Only tests and documentation are in scope. Profile imports account and notification code that leads to access, dispatch and money review areas. The proposed test and plan classify outside those areas. No account, network, production data, style, translation or app logic changes are required. No device round is claimed.

## TG-200 — A delayed restore can replace a newer Profile choice

The Profile radio group calls `setThemeMode` when the selected mode changes (`apps/client/app/(tabs)/profile.tsx`, line 480). This updates the store and writes the new mode. The initial read in `apps/client/src/stores/theme.store.ts` lines 18–22 applies any supported stored mode on completion, even after the new choice. Under the order below, Profile shows dark while local storage contains light.

In a disposable checkout, append the following case to `apps/client/src/screens/__tests__/profileAppearancePersistence.screen.test.tsx` and run `pnpm --filter @tricigo/client exec vitest run --maxWorkers=2 profileAppearancePersistence.screen`. It reuses the suite's in-memory storage and actual Profile controls. No backend is needed.

```tsx
it('keeps the newer Profile choice after an older startup read completes', async () => {
  let resolve!: (mode: string) => void;
  const pending = new Promise<string>(done => { resolve = done; });
  const profile = await openProfile(pending);
  expectSelected('system');
  await press(option('light'));
  expectSelected('light');
  expect(await profile.storage.getItem(preference)).toBe('light');

  await act(async () => resolve('dark'));
  expect(await profile.storage.getItem(preference)).toBe('light');
  const checked = option('light').getAttribute('aria-checked');
  expect({ mode: profile.themeStore.getState().mode, checked }).toEqual({ mode: 'light', checked: 'true' });
});
```

Observed in three separate runs. The final assertion concerns the light option.

```text
Expected { mode: 'light', checked: 'true' }
Received { mode: 'dark', checked: 'false' }
```

The five baseline cases passed alongside the failing probe. Without a manual selection, an equally delayed read correctly restored dark. Verify on Android and iOS whether the picker can actually become interactive before that read completes. The harness isolates Profile from the rest of startup and does not measure that timing. A fix should retain the initial restoration when there is no newer choice.

The separate fix in [PR #1582](https://github.com/AgenciaSeniors/TriciGo/pull/1582) reports six passing Profile cases including this probe on `cf0eab8e`. Native timing still needs verification.

## Validation

- In a disposable client copy, omitting the saved mode restoration failed all five cases. Removing only the guard against reselecting the current option failed three cases by writing twice.
- Original runtime, `pnpm --filter @tricigo/client exec vitest run --maxWorkers=2 profileAppearancePersistence.screen settings.screen themeSync.screen homeThemeToggle.screen`, passed all 57 tests across four files.
- Full client suite, `pnpm --filter @tricigo/client exec vitest run --maxWorkers=2`, passed 1,954 tests in 200 files. Client type checks and translation parity passed. Lint reported 63 warnings elsewhere and zero errors.
