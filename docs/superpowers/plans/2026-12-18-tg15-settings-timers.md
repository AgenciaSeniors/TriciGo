# TG-15 — Keep settings save timers inside their screen test

[CI job 155017006508](https://github.com/AgenciaSeniors/TriciGo/actions/runs/50260295830/job/155017006508)
on 9953229a reported all 787 panel tests passing, then one uncaught
`ReferenceError: window is not defined`. The three-second saved-row
callback in platform-config ran after jsdom closed in settingsSafety.

1. Check the row feedback immediately after an existing synthetic save,
   just before the timeout and at expiry. Use the screen harness clock.
2. Scope fake timeouts to the platform configuration group. React teardown
   and timer restoration stay with the existing web harness. No production
   code, configuration, provider values or error handling changes.
3. Verify the timing assertion catches early and late expiration. Rerun the
   affected file, admin suite, types, lint, translation checks and PR gate.
   Distinguish timer isolation in tests from runtime cleanup on navigation.

## Evidence

The new timing assertion first failed without a mocked clock. With scoped
timeouts the focused run passed 37 tests. In separate copies, shortening
the interval lost the confirmation too soon and lengthening it left the
confirmation visible at expiry. The original interval passed all 35 tests
in the settings file. The full admin run passed 800 tests in 53 files,
with no uncaught teardown errors. Type checking and i18n passed. Lint
reported 16 existing warnings and zero errors. The change exercises the
existing 3,000 ms delay without changing runtime navigation or cleanup.
