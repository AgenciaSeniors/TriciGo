# TG-13 — Refreshing the rider's public support contact

## Plan

Start at `373eda8d`. [The support design](../specs/2026-11-07-support-ride-owner-design.md) specifies that the latest server answer wins, including a known absence, and a failed request falls back to the last cached contact. The [rider hook](../../../apps/client/src/hooks/useSupportPhone.ts) currently reads once per mount. Its cleanup prevents a late React update, but the shared cache is written inside [resolveSupportPhone](../../../packages/utils/src/supportContact.ts) before the hook checks for cancellation.

1. Render a small subscriber with the real hook and [public contact reader](../../../packages/api/src/services/support-contact.service.ts). Simulate a shift change while the app is away. Check focus, foreground, no operator and offline recovery.
2. Delay an older response while a newer screen opens. Check the rendered number and persisted cache independently, including an offline reopen. Exercise reversed response order and slow local storage.
3. Record confirmed defects in Jira. Keep the fix in the rider hook, preserve the public contract and use the repository focus helper. Repeat the targeted checks, run the rider suite with one worker, check types, lint, translations and the PR gate.

The hook, imported public service and utilities classified outside the sensitive review areas. Use fictional numbers, in-memory storage and intercepted requests only. No changes to configured fallback numbers, private support, buttons, active rides, services, driver screens or server state. No external messaging or calls.
