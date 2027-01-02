# TG-12 — isolate the online-hours checks

The tests for time spent online and the network recovery tests in PR 1539
both change the same imports and append cases at the end of the off-shift
suite. Their native mocks serve different purposes.

1. Check whether the patch for the other test applies without writing it.
   Use master 97b084b7 and the published PR 1539 snapshot 5ad721a3.
2. Give the online-hours tests their own file. Keep the off-shift suite
   identical to master. Run the same three threshold and break tests. Check
   the actual completed-hour count at 9 h 59 and a language change during
   an open session. Use simulated time and a local HTTP fixture.
3. Run the new tests against the original home screen and translations in
   a disposable copy. Check the patch again and run the focused tests,
   driver suite, types, lint and translations on the proposed branch.

No merges, changes to the other branch, runtime changes or real accounts.
A clean patch check alone cannot establish behavior after integration.

## Local results on December 18

The initial check failed at the import near line 12 on 9641f513. The
off-shift file now matches master. The five paths involved in the original
overlap pass this check on the updated TG-12 worktree:

```sh
git diff 97b084b7 5ad721a3 -- apps/driver/src/screens/__tests__/homeOfflineSheet.screen.test.tsx apps/driver/src/components/HomeBottomSheet.tsx 'packages/i18n/src/locales/*/driver.json' | git apply --check -
pnpm --filter @tricigo/driver exec vitest run homeOnlineHours.screen homeOfflineSheet.screen --maxWorkers=2
```

For each comparison, copy just the online-hours test into an isolated
archive of the target revision with its dependencies installed. Run the
second command in that archive. No production code needs to be copied.

| Source | Off-shift suite | Online-hours suite |
|---|---:|---:|
| master 97b084b7 | 6 passed | 4 failed on the old wording |
| PR 1539 at 5ad721a3 | 10 passed | 4 failed on the old wording |
| TG-12 with the wording change | 6 passed | 4 passed |

The first isolated test used the old file's local NetInfo mock, which
lacked configure on the PR 1539 snapshot. The test now uses the existing
screen-test stub. All four cases reach their text assertions in both
archives. The full driver run passed 1461 tests in 162 files. These were
jsdom runs with simulated time and HTTP responses, without a device.
