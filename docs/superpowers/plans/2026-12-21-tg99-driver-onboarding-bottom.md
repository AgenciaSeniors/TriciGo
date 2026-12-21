# TG-99: Let the last two driver registration steps scroll to the edge

## Evidence and scope

Documents and Review both pass the bottom edge to the fixed safe area.
In the Android 15 emulator (360 by 800 dp, synthetic driver), both scroll
views end at pixel 1552 of 1600. During a slow drag, the top of the Submit
button at 1547 is clipped after five pixels. At rest after a full scroll,
the buttons are visible.

Change only the scroll layout in `apps/driver/app/onboarding/documents.tsx`
and `review.tsx` with a focused driver screen test. Keep the navigation
header, horizontal safe area and footer. Leave shared Screen, registration,
permissions, document uploads, consent and submission logic unchanged.

## Acceptance and risks

- Keep the top inset with the navigation header. The scroll viewport
  should reach the bottom. Apply the bottom inset once inside the content
  so the final action and account switch remain above system gestures.
- Check both screens with 34, 24 and zero points of bottom inset.
  A fixed number or a duplicate inset must fail the check.
- Compare the same synthetic screens while scrolling and at rest in both
  system appearances. These driver screens intentionally keep dark cards.
  Never submit the form or upload documents.

## Reproduction on master

Use a synthetic driver with a vehicle and all five required document
markers set locally. Do not contact a service. Inspect the scroll view in
Documents, open Review, then drag slowly and finally scroll all the way down.
Measure the scroll bounds separately from the button at the final offset.
With the OS in light and dark mode the screens retain their dark cards.

On base `757db753eb238a9b4182af479222f184b8bc2e11`, both screens reserve
the inset outside the scroll area. The table uses native accessibility
coordinates from offline development clients with a test router, synthetic
header, icon placeholders and stub services.

| Target | Lower edge of both lists | Full screen | Next and Submit at final offset |
| --- | --- | --- | --- |
| iPhone 17 simulator, iOS 27.2, width 402 pt | 840 pt | 874 pt | 709.7 to 765.7 and 716 to 772 pt |
| Android 15 emulator, API 35, width 360 dp, 2 px per dp | 1552 px | 1600 px | 1343 to 1455 and 1304 to 1416 px |

The iOS development overlay covers the top of the test header. Only the
footer is under test. Neither a physical device nor the entire registration
flow was tested. On a local layout prototype both lists reached the full
height above without moving the final button bounds. This PR contains no
prototype code. Repeat these measurements on the reviewed implementation.

## Verification commands for the reviewer

Run on the plan branch. The first command checks the existing edge
configuration and the second identifies the areas of the planned change.

```sh
rg -n 'edges=|className="pt-4"' apps/driver/app/onboarding/{documents,review}.tsx
printf '%s\0' apps/driver/app/onboarding/{documents,review}.tsx | node scripts/review-areas.mjs --stdin
pnpm --filter @tricigo/driver exec vitest run src/screens/__tests__/onboardingDocumentsNext.screen.test.tsx src/screens/__tests__/onboardingDocuments.screen.test.tsx src/screens/__tests__/onboardingDarkButtons.screen.test.tsx
```

For implementation, add the six inset regression cases before the layout
change. Check the outer safe area and total trailing inset independently.
Run the targeted suites again, check driver types and lint both screens.

## Plan review

Pending independent review of access, dispatch and money. The two screens
call existing driver and authentication services. The proposal only moves
padding. Neither these measurements nor the local prototype approve the plan.
Code review is a separate requirement before submitting the implementation.
