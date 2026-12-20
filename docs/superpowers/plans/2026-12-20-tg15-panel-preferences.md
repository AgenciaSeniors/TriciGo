# TG-15 · Preferences when browser storage fails

## Scope and plan

Exercise the panel's React theme and sidebar providers in isolation, first
with storage blocked, then with reads denied or writes rejected. Confirm
that saved choices take precedence when storage works and that a denied
read falls back to the system theme and an expanded rail. Check that
toggle actions keep working in memory after write failures, including
a subsequent successful write.

Use an offline Chromium fixture with synthetic controls and a React
boundary to make a dropped view visible. Cover public views (theme
provider alone), the sidebar alone to isolate failures and the combined
providers used by the panel. Do not touch sign-in, role checks, the
header, routes, business settings, translations or service calls.

If confirmed, limit recovery to the two visual preference keys. Verify
the regression tests, nearby panel tests, types and the PR checks.

## TG-432

[TG-432](https://edua56621636.atlassian.net/browse/TG-432) was found in
[TG-15 item 13](https://edua56621636.atlassian.net/browse/TG-15?focusedCommentId=13742).
The initial theme script already tolerated blocked storage. React then
read the same key during mount without handling failure. The sidebar
also read its own key during mount and wrote it on collapse. A rejected
read or sidebar write unmounted the provider subtree. A rejected theme
write left an uncaught error after applying the new colors.

The two providers now treat an unavailable preference as missing. A
failed write leaves the chosen state in memory. The next explicit change
tries to save again. The helper accepts only `admin-theme` and
`admin-sidebar-collapsed`. Storage for session data stays separate.

### Offline reproduction

1. Render the controls in `panelPreferences.screen.test.tsx` inside a
   React error boundary. Render the theme provider alone, the sidebar
   provider alone and then both, using only the corresponding controls.
2. In Chromium with network disabled, mount on an opaque origin to
   exercise a denied `window.localStorage` getter. Separately, in a
   local test document make `Storage.getItem` throw `SecurityError`.
3. On a fresh document allow reads and make `Storage.setItem` throw
   `QuotaExceededError`. Toggle the theme and collapse the rail. Inspect
   the theme class and color scheme, both controls and any uncaught
   page errors. Restore writes and verify the next change persists.
4. As a control, save the opposite theme from the system default and
   a collapsed sidebar before mount. Repeat with both system themes.

[Baseline](../../qa/2026-12-20-tg432-panel-pref-before.png) and
[corrected view](../../qa/2026-12-20-tg432-panel-pref-after.png) show
the same isolated provider fixture with the browser denying storage.
The error message comes from the test boundary. No actual account,
authentication flow, device or network call was involved.

### Verification

```sh
(cd apps/admin && pnpm exec vitest run --no-cache --maxWorkers=1 panelPreferences.screen panelHeader.screen panelDataComponents.screen panelLabels.screen panelHome.screen)
(cd apps/admin && pnpm exec tsc --noEmit --incremental false)
node scripts/review-areas.mjs --base origin/master
```

On `757db753`, three of four preference tests failed. Offline Chromium
156 failed 18 of 24 cases. All 12 denied-read cases lost the controls.
In the six quota cases, four lost the sidebar subtree and four emitted
a page error when toggling the theme. These counts overlap in the two
combined cases. All six normal-storage controls passed.

After the fix, all 24 browser cases passed without uncaught errors or
provider unmounts. All 87 tests across the five suites passed, including
the regression test for saving again when storage becomes writable.
Authenticated role and physical phone checks remain pending in TG-15.
