# TG-13 item 12 — Recovering the rider's Blog in Profile

## Plan

Start at `87c81bfd`. Both Profile menus open the [native blog](../../../apps/client/app/profile/blog.tsx). The [published-post reader](../../../packages/api/src/services/blog.service.ts) throws on a failed request and returns an array on success. The screen currently logs errors and can present an unavailable list as an empty one.

1. Reproduce the first-read failure and compare it with a successful empty read. Capture simulated GET parameters and visible results. Check the next page, refresh and retry paths while retaining articles already shown.
2. Register confirmed findings under TG-13. Keep any fix local to this screen. Reuse the existing translated load error, retry action and list components. An older page must not override a newer refresh. A failed page must be retried at the same offset.
3. Verify against the original screen and the changed screen. Run the full rider suite, types, lint, translation parity and the PR gate. Retest on a device separately.

The screen, service and test paths classify outside the sensitive review areas. Only fictional posts and intercepted responses are in scope. No publishing, account operation, service change, live request, header redesign, content or translation edits.
