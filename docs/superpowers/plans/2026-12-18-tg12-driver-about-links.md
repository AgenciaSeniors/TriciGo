# TG-12 · Driver About links with no Expo manifest

Test the driver About screen on fa0d993e. The existing profile test checks
the Spanish version string with a manifest. This scope adds an absent
manifest and locale changes while the screen stays mounted.

1. Verify that the screen shows a dash for the unavailable version and
   the localized driver name. Preserve the current version when present
   in the existing profile checks.
2. Change the active locale and check the accessible controls for terms,
   privacy, blog and back in Spanish, English and Portuguese. Record the
   exact navigation calls without opening the targets or any network.
3. In this disposable worktree, temporarily substitute a made-up version
   and redirect the privacy row to the terms destination. Demonstrate
   that the new tests fail separately, then restore the source and run
   related tests. The actual Expo navigation stack and screen reader need
   a device pass.

## Result

The six added cases passed. Each negative control caused three failures
and preserved three unrelated checks. The version control substituted
`1.0.0` for the missing manifest fallback. The destination control sent
the privacy button to `/profile/terms`. Both changes were restored.

The driver About, profile promises, dark headers and locale-key suites
passed all 35 checks with one worker. The app type check, scoped lint and
catalog parity passed. No runtime defect was observed in this scope.
