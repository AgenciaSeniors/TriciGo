# TG-351 · Keep the recipient notice in the selected language

Pending cross-plan review. Documentation only.

1. Reproduce the language mismatch with the real page, language restoration
   and controlled responses. No network, stored trip or real share link.
2. Isolate presentation timing from delivery and status updates. Check
   incoming replies in both orders. Keep the unavailable and load-error
   meanings separate.
3. Before any implementation, review the regression and rendering change
   against the dispatch checklist and the access and money paths of the
   imported services.

## Offline reproduction

Observed on `29fcd6c8`, Chromium 156.0.8078.79 on Linux. The unavailable
message also failed on `513b6b3a`. The harness mounted
`apps/web/src/app/track/share/[token]/page.tsx` with the actual
`initWebI18n` and the provider's mount effect calling
`restoreSavedWebLanguage`. It replaced navigation, the map, external
services and delivery reads with local stand-ins. No live URLs or accounts.

1. Save a language in the isolated browser context before mounting. Start in
   the server language, Spanish. Use the same synthetic outcome for every
   full ride read in that run, either no ride or a failed request.
2. Defer only the first reply. Let the provider restore the saved language.
   In English and Portuguese, wait until the translated notice appears.
   Finish the earlier request. In the Spanish control, release after mount.
3. Compare the rendered paragraph with the selected language's
   `track.invalid_link` or `track.error_loading` and inspect the home link.
   Repeat without holding the first request.

| Scenario at 360 and 1366 px | No ride | Failed read |
| --- | --- | --- |
| Spanish, either order | 4/4 correct | 4/4 correct |
| English or Portuguese, immediate replies | 4/4 correct | 4/4 correct |
| English or Portuguese, first reply last | 4/4 reverted to Spanish | 4/4 reverted to Spanish |

The localized notice is already visible before the old reply is released.
Afterward the home link still uses the selected language. The map stays
hidden. This isolates a stale translated message even when every read
agrees on the result. It does not establish a change in ride availability.

## Proposed fix after independent review

- In `fetchRide`, both error branches store text translated by the function
  captured at the start of the request. The error paragraph then renders
  that stored text. The home link translates during rendering.
- Add a deterministic screen regression first. Hold the initial request,
  restore English or Portuguese, wait for the correct notice, release the
  pending promise inside React act and check the paragraph and home link
  again. Exercise both outcomes and the Spanish control. Keep the new
  missing-ride checks in #1769 independent.
- Store which notice to show and translate it during render using the two
  existing keys and defaults. Keep the load failure distinct from an empty
  result. Keep the fallback for a missing ride without a notice. Avoid a
  new request, a timer or changes to polling, final ride state, delivery
  photographs, visibility rules or service contracts.
- Re-run both recipient tracking suites, language restoration and web copy
  checks. Repeat the offline matrix with the fix and verify the selected
  language on Chrome for Android and Safari for iPhone. A synthetic desktop
  viewport only checks presentation in Chromium.

The opposite-model runner is unavailable. No UI fix or approval is included.
