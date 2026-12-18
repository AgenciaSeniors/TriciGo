# TG-13, item 12 — Rider language picker

## Scope and plan

Cover the language row in `apps/client/app/profile/settings.tsx` at ffeb6372 with a separate client screen test. The existing settings suite checks the row copy. The startup unit suite checks the language priority rules. This pass connects a rider's selection to the saved value and its subsequent use by `applyStartupLanguage`.

1. Mount the actual Settings screen with a synthetic rider, in-memory device storage and simulated Supabase HTTP. Check the names and selected state of all three choices. Opening the list must leave the current language intact. Picking the current value must avoid writes.
2. Exercise Spanish to English, English to Portuguese and Portuguese to Spanish. Check the translated row, the local key, the profile request and the updated rider. Unmount, change the in-memory language, then apply the stored value with a different device language and render again.
3. Hold a profile write and simulate an HTTP error. Check that the local choice works independently of the server. Probe rapid consecutive choices separately for response ordering.
4. Verify the tests catch deliberate regressions in a disposable client copy. Run the unmodified client suite, type checks, lint and translation checks. Record independent findings for follow-up.

The route and its auth and notification dependencies fall under access review. The notification hook also imports ride services covered by dispatch review. Only this plan and a screen test are in scope. Neither path triggers a sensitive area. No services, runtime, permissions, design or production data will change. The harness exercises the startup helper with stored data and does not perform a native cold launch.
