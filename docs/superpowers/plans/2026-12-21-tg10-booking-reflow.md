# TG-10 · Keep guest validation readable at twice the default text size

## Goal and boundaries

At 320 CSS pixels, the mobile booking page should let a requester read the
entire guest validation message and request action without horizontal
panning. This is separate from keyboard focus being hidden **behind** the bar
(#2003), a stale warning after a change of passenger (#1910) and the error
boundary font (#1911).

Start from the normal booking page with a synthetic cash fare, promo entry,
guest mode available and a mock backend. Do not use a live booking or
activate the feature remotely. Cover the requester too, since the promo row
is shared. Keep the current price, calculation, eligibility, labels, focus
order and validation behavior.

## Reproduction

In Chrome responsive mode set a mobile viewport of 320 × 568 with scale
factor 1. Use the page viewport meta tag and wait for Montserrat to load.
Open the local booking fixture. Set the root font to 100% and then 200%
in the style inspector. At each size compare the width with the requester
selected, then choose another passenger and submit blank guest details
to show the name warning. Repeat in ES, EN and PT. Check that there were
no ride requests. Run this read-only measurement in the local fixture.

```js
const bar = document.querySelector('.booking-cta-fixed');
const root = document.documentElement;
const right = node => node?.getBoundingClientRect().right;
console.table({
  viewport: root.clientWidth,
  document: root.scrollWidth,
  bar: right(bar),
  warning: right(bar.querySelector('[role="alert"]')),
  action: right(bar.querySelector('button')),
});
```

Inspect the promo row directly above the passenger choice. The text input
has a flex share but keeps its automatic minimum size. The adjacent action
does not wrap. At enlarged font sizes their combined minimum exceeds the
available width. The fixed bar then stretches beyond the visible area. As
a diagnostic, hide only the promo row in the inspector and remeasure.
Restore it and check for independent overflows from the service choices.
Never hide the promo or clip the page to make the test pass.

## Plan for review

1. In apps/web/src/app/book/page.tsx, identify the promo row, field and
   action with scoped booking styles. In apps/web/src/app/globals.css let
   the input shrink, wrap the row when necessary and keep the full action
   label available, including the pending and remove variants. Inspect the
   service price and duration independently in ES before declaring success.
2. Recheck the height of the warning and action together at 320 × 568.
   Narrowing a bar can make it taller. If they leave too little room for
   the focused field, allow the request block to flow in the document in
   that constrained layout. Only one request button may be reachable.
3. Extend apps/web/src/screens/__tests__/bookRideRequested.screen.test.tsx
   to cover the visible warning, unchanged promo interactions and zero
   guest requests with invalid fields. Run browser measurements separately.
   DOM emulation cannot establish a visual pass.
4. Do not change any request payload, fare logic, promo validation, data
   access, scheduling, feature flag or dispatch state. The page is shared
   with #1910. Recheck that plan and all outstanding changes before editing.

## Acceptance

- At 320, 360, 390 and 768 CSS pixels, both font sizes and all three
  languages, the document fits the viewport. The promo, price, warning
  and action remain readable. Any local service scroller stays operable.
- Tab and Shift+Tab keep both options and fields above the bar or in view
  with the action in flow. Repeat with forced colors and reduced motion.
  Opening the keyboard and dismissing it on a real device is a separate test.
- Test personal and guest bookings, including promo apply, remove and a
  pending response with local doubles. Compare desktop at 1366 × 850.
  The bill and number of intercepted requests must remain unchanged.

## Verification commands for the reviewer

```sh
printf '%s\n' apps/web/src/app/book/page.tsx apps/web/src/app/globals.css | node scripts/review-areas.mjs --stdin
git grep -n -E 'Promo code|promo_question|booking-cta-fixed|guestRide|GuestRideForm' -- apps/web/src/app/book/page.tsx
cd apps/web
../../node_modules/.bin/vitest run --no-cache --maxWorkers=1 bookRideRequested guestRideChoice
```

The protected page needs an independent plan review for access, dispatch
and money before implementation. No product change is part of this plan.

## Measurements on master

Chrome 159.0.8154.108 for macOS, mobile emulation on 757db753. The local
fixture mounted the page and navigation with Montserrat, synthetic fare
data and map and router doubles. The numbers are CSS pixels. The right
edge of the fixed bar matched the document width. The two booking types
had the same document width even before validation.

| Locale | Document at 100% | Document at 200% | Right edge of alert and action at 200% | Document at 200% excluding the promo row |
| --- | ---: | ---: | ---: | ---: |
| ES | 320 | 508 | 476 | 338 |
| EN | 320 | 492 | 460 | 320 |
| PT | 320 | 508 | 476 | 320 |

In Spanish, the additional 18 px correspond to the service price and
duration. Removing the promo row in the inspector was a control only.
No external traffic or booking attempts were recorded. The two existing
test files passed 15 cases on the same revision. They do not cover reflow.

| 100% on master | 200% on master |
| --- | --- |
| ![Full warning and fare](./tg10-reflow-100.png) | ![Right edge of warning and fare clipped](./tg10-reflow-200.png) |

## Plan review

Work ID `tg10-booking-reflow-mac-plan`. Pending. The weekly Claude
limit was reached on the preceding TG-10 review. No verdict or round
was recorded for this plan.
