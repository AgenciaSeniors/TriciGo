# TG-330 | Only submit categories the rider picked

[Decision 13098](https://edua56621636.atlassian.net/browse/TG-330?focusedCommentId=13098)
replaces the previous default selection. When categories are enabled,
show the options after a star tap and leave them unchecked. The rollout
switch does not change. This is separate from the [viewport diagnosis](2026-12-19-tg330-rating-viewport.md).

## Reproduction before implementation

1. Render RideCompleteView with a synthetic completed cash ride, local
   feature flag and fake HTTP. Verify the visible checkboxes and inspect
   the review and tag writes separately. No live requests.
2. Cover star-only submissions, a single deliberate non-first choice,
   a change across three and four stars and changes within each group.
   Preserve a manual choice while staying in the same group.
3. Keep the controls in the normal suite. Run the new decision cases
   explicitly until the reviewed change can ship. From apps/client:

```sh
TG330_EXPLICIT=1 pnpm exec vitest run --maxWorkers=1 ratingExplicitChoice.screen
pnpm exec vitest run --maxWorkers=1 ratingExplicitChoice.screen ratingTags.screen ratingTagsHidden.screen rideCompleteRating.screen
```

## Results at 0fd088a5, including #1645

All nine opt-in cases reproduced the issue with the local flag enabled.
Each case showed the two expected options and created exactly one review
for the intended rating and driver. The checked state and tag writes differed
from the decision.

| Rider action | Actual tag writes | Expected |
| --- | --- | --- |
| Pick 1, 2 or 3 stars alone | dirty_vehicle | None |
| Pick 4 or 5 stars alone | clean_vehicle | None |
| Pick only unsafe_driving at 3 | dirty_vehicle and unsafe_driving | unsafe_driving |
| Pick only great_conversation at 4 | clean_vehicle and great_conversation | great_conversation |
| Choose the second option and cross from 3 to 4 or back | First tag in the new group | None |

Both normal controls preserved a deliberate choice on a same-group
change. Omitting that tap in a disposable copy made both controls fail.

## After independent plan review

The completion screen and route involve access, dispatch and money.
Review the current base and overlapping completion screen edits before
implementation. No verdict has been issued for this plan.

- In RideCompleteView, clear selections on a group or flag change. Remove
  automatic selection of the first option. Keep the existing visible-key
  filter from TG-177 at submission and the same-group manual choices.
- Promote the explicit cases to the default suite. Revise the old
  ratingTags and ratingTagsHidden tests that assume a checked first option.
  Select that option deliberately before testing its removal or hiding.
  Preserve late catalogue, flag off/on, positive and negative group,
  comment, review target and retry coverage.
- Do not change the review service, account handling, driver flow, tips,
  pricing, catalogue definitions, production flags or the footer here.
- Run client types, lint, localization checks and the full client suite.
  Confirm on Android and iOS that each group can be seen and reached and
  only deliberate choices are checked. Follow the viewport plan for the
  separate scroll issue. The screen harness cannot verify native geometry.
