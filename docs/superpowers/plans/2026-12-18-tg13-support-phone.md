# TG-13 — Refreshing the rider's public support contact

## Plan

Start at `373eda8d`. [The support design](../specs/2026-11-07-support-ride-owner-design.md) specifies that the latest server answer wins, including a known absence, and a failed request falls back to the last cached contact. The [rider hook](../../../apps/client/src/hooks/useSupportPhone.ts) currently reads once per mount. Its cleanup prevents a late React update, but the shared cache is written inside [resolveSupportPhone](../../../packages/utils/src/supportContact.ts) before the hook checks for cancellation.

1. Render a small subscriber with the real hook and [public contact reader](../../../packages/api/src/services/support-contact.service.ts). Simulate a shift change while the app is away. Check focus, foreground, no operator and offline recovery.
2. Delay an older response while a newer screen opens. Check the rendered number and persisted cache independently, including an offline reopen. Exercise reversed response order and slow local storage.
3. Record confirmed defects in Jira. Keep the fix in the rider hook, preserve the public contract and use the repository focus helper. Repeat the targeted checks, run the rider suite with one worker, check types, lint, translations and the PR gate.

The hook, imported public service and utilities classified outside the sensitive review areas. Use fictional numbers, in-memory storage and intercepted requests only. No changes to configured fallback numbers, private support, buttons, active rides, services, driver screens or server state. No external messaging or calls.

## Local reproduction

The [subscriber tests](../../../apps/client/src/screens/__tests__/supportPhoneRefresh.screen.test.tsx) exercise the public hook with the real contact reader. The fake backend returns fictional numbers for `/rest/v1/rpc/get_support_contact`. Android is simulated under jsdom, with in-memory storage and a controlled AppState event. The test subscriber renders the selected number and loading state. No WhatsApp or ticket action runs.

```sh
pnpm --filter @tricigo/client exec vitest run --maxWorkers=1 supportPhoneRefresh.screen
```

At `ba23a4c7` the original hook failed six of eight cases. The existing cache preview and delayed cache read protections passed. The fix passed all eight. A ninth test also passed with two mounted subscribers receiving a single foreground lookup when storage rejects the write.

### TG-239 — Operator changes while the app is away

1. Return operator A on mount. Change the fake response to B and refocus the screen. The original subscriber still shows A. Expect B on screen and in storage, including after another refresh fails offline.
2. Return A, background the app and confirm no new request starts. Resume with a response explicitly reporting no operator. The original subscriber retains A. Expect the hook to return null and remove the cached number. Existing consumers can then use their configured list.

### TG-240 — A previous screen rolls back the cache

1. Hold the first lookup, unmount its reader and mount a second reader. Return B for the second lookup. Resolve the first request with A or null. The original cache changes from B to A or becomes empty. Expect B, including when reopening offline.
2. Hold a write for A after its lookup has already finished. Let a later request receive B. Release the first write. B must be the final cached number.
3. Keep both subscribers mounted. Deliver a delayed removal after a newer answer. Verify the new number in both views and in storage.

## Fix and device checks

The rider hook shares results because all subscribers read the same public contact and storage key. Focus and foreground trigger fresh reads. Concurrent foreground callbacks in the same turn share one lookup. A superseded read cannot start a storage update. If an earlier write has already started, the next update waits for it before applying the latest result. The configured list and the ride-specific contact priority are unchanged.

On a controlled Android and iOS test build, use a test endpoint and fictional contacts. Return from another screen, then background and resume through a simulated shift change. Verify the first operator shown in Support, then reopen offline. Repeat with an explicit empty response and with no connectivity. Record the device, build, time, screenshots and QA round ID. Leave all external contact links untouched.
