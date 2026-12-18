# TG-13 item 12 — Rider device list reads

## Scope and plan

Exercise only the read side of `apps/client/app/profile/devices.tsx` at `f4b976e7` on the QA branch, based on master `97b084b7`. Leave the existing TG-103 action tests and all runtime files unchanged.

1. Render Devices with a synthetic identity returned by the fake client's user lookup. The real device list service should issue only GET requests against the simulated `user_known_devices` endpoint. Check rider filtering, newest-first ordering, device titles, missing metadata and empty state.
2. Deliver updated lists on focus and foreground. Simulate failed list reads and recovery through retry or focus. The only button the new tests may press is Retry.
3. Hold an older request while completing a newer one. Check the impact of late successes and errors in a disposable copy. Record any reproducible defect outside the passing suite.
4. Run deliberate regressions only in a disposable client copy. Verify the original with focused tests, the full client suite, type checks, lint, translation parity and review classification.

The route and device service classify as access. Notification imports lead to dispatch and money dependencies through the ride service. The new plan and screen test classify outside sensitive areas. The probes use the existing in-memory native stubs and fictional rows. No login, credential, live account, device registration, revocation or sign-out is needed. The tests do not establish native behavior, server permissions or session state.
