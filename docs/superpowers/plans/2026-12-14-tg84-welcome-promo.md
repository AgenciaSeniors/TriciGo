# TG-84 · Welcome promo in native rider booking

## Goal

Prefill the welcome code shown on native rider home for the rider's first trip and validate it using the existing booking action. Keep the applied-code confirmation in view next to the request price, including when the rider applies a code manually.

## Implementation

1. In `apps/client/app/(tabs)/index.tsx`, share the existing native home promotions feed and completed-trip lookup with the booking flow through `NativeHomeScreen`. The candidate is the first entry in the same list rendered by `IdleView`, provided it has a code. Use a successful empty result from the existing one-row `getRideHistoryFiltered` request for the rider with status `completed`. Keep an unresolved or failed lookup distinct from empty, scope the result to the signed-in rider, and refresh when home returns after a ride. Keep the same lookup and existing return card behavior. Match the current completed-status gate in the promo validator.
2. Prefill only in a native passenger booking paid by the rider, once eligibility is known and the field is empty. Preserve codes entered by the rider or provided by a link, signup promotion, or canceled ride. When signup eligibility is still loading, let that existing lookup settle before giving priority to the home code. Track whether the rider edited the field or the home code was rejected for the current booking. Keep that state above `SelectingView` so opening the map picker cannot reset it. Reset it at the start of a new booking.
3. Reuse `useRideActions.validatePromo` from `apps/client/src/hooks/useRide.ts` once the selected fare is ready. Carry the home-prefill source into that action, including its estimate refresh path. A definitive rejection clears the home code without rendering an error. Clear only if the response still belongs to the current code, quote, and booking. A result superseded by an edit cannot clear the rider's input. Keep the established signup, carried-code, and manual paths and the same server discount response.
4. Move the existing applied-code line from the scrollable fare card to the native booking footer near the pinned request price. Preserve the current translation and amount formatting. Leave manual validation errors by the input.
5. Add cases to `apps/client/src/screens/__tests__/bookingSheetTg106.screen.test.tsx` using the real screen and fake HTTP backend. Render the home promo, open the booking, and check the input and validation request. Cover a different marketing code, rejection, removal during the same booking, and a rider with a completed ride. Check that the applied-code line appears in the fixed footer before the request control. Also cover an edit while validation is in flight.

## Acceptance and risks

- The first quote with a published welcome code and no completed rides requests validation once. An edited code takes precedence even if the home lookups resolve late.
- Invalid or expired automatic codes leave an empty field and no visible error. Explicit manual validation still reports a rejection.
- Home promo eligibility is a UI gate. The existing server RPC validates the code and the server checks the discount again at booking. Repeated preview requests cannot claim the promotion.
- The feed is a snapshot from home. A code removed or expired after it was displayed may be rejected by the existing validator.
- The fixed footer keeps the confirmation visible while the form scrolls. The jsdom check proves placement outside the scrollable form. Layout on an iOS simulator requires a separate visual check.

## Verification commands for the reviewer

From the worktree root:

```powershell
rg -n 'getActivePromotions|getRideHistoryFiltered|fare-promo-line|BookingRequestButton' 'apps/client/app/(tabs)/index.tsx' apps/client/src/hooks/useHomePromo.ts
rg -n 'validatePromo|isStale|refreshEstimate' apps/client/src/hooks/useRide.ts
node node_modules/typescript/bin/tsc --noEmit -p apps/client
```

From `apps/client`:

```powershell
node ../../node_modules/vitest/vitest.mjs run src/screens/__tests__/bookingSheetTg106.screen.test.tsx
```

Run the new regression cases with the implementation and with the screen and hook at `origin/master`, retaining the updated test file in both runs.

## Plan review

Reviewed by Claude (cross-plan tg84-welcome-promo-plan): approved with one change (first home promo, no hard-coded code).

Type checking passed on the baseline. The baseline screen test could not load Vite's config because the Windows sandbox returned `spawn EPERM`.
