# TG-18 · Recover from unavailable browser sharing controls

## Scope

The delivery button passes one translated message with a tracking link and a delivery code to shareOrCopy. The ride page can instead supply a shorter copyText. Both callers rely on an outcome, as does the recipient page. If a browser rejects access while probing a capability, the existing code can reject before either caller receives an outcome. A cancellation from another JavaScript realm can also look like a failed share and copy the message after dismissal.

Change only the browser operation in apps/web/src/lib/rideShare.ts and the existing unit and delivery button tests. Keep browser methods bound to their receiver. Preserve the distinction between a canceled share and an unavailable share. Never read the clipboard after cancellation or success. On an unavailable share, attempt the existing clipboard fallback once. Denied clipboard access returns failed so the existing localized error and retry remain usable.

Do not change the tracking routes, API calls, token generation, revocation, ride state, stored marks, message contents or access rules. The adapter and tests classify outside the protected areas. The routes depend on dispatch, access and money services. Those dependencies remain unchanged.

## Verification commands for the reviewer

Run from the repository root with workspace dependencies.

```sh
printf '%s\n' apps/web/src/lib/rideShare.ts apps/web/src/__tests__/rideShare.test.ts apps/web/src/screens/__tests__/deliveryShareParity.screen.test.tsx | node scripts/review-areas.mjs --stdin
(cd apps/web && ../../node_modules/.bin/vitest run --no-cache --maxWorkers=1 rideShare.test deliveryShareParity.screen)
(cd apps/web && ../../node_modules/.bin/tsc --noEmit --incremental false)
```

First reproduce a thrown capability probe, a clipboard getter that denies access and a dismissed share from another realm. Verify failure, a second attempt, the exact fallback text and an unchanged success callback count. Use only synthetic messages and stubbed browser APIs. Run related tracking suites, the full web suite, lint and locale parity. Device and real share-sheet checks remain separate.
