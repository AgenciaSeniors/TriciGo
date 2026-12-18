# TG-13 item 7 — Rating tags on the rider completion screen

1. Render the completed ride with a fictional rider and assigned driver.
   Use the actual review service against the in-memory HTTP fixture. Keep
   location, device services, sessions and messages out of the test.
2. With categorized ratings off, choose a low or high rating, confirm the
   choices are absent, and check both the star submission and subsequent
   tag writes. Repeat with the switch on, using a visible choice and a
   deliberate deselection. Test the three/four-star boundary.
3. Confirm a missing selection cannot silently produce a tag. If it does,
   report a separate defect with runnable reproduction cases. Keep only
   the passing baseline in the ordinary suite. Application changes to
   the live trip need a separate plan and independent review.

## TG-177 findings and proposed fix for independent review

When the categories switch is off, `apps/client/src/components/RideCompleteView.tsx`
hides the controls but still preselects the first tag when the star category
changes. The submit handler passes the selection to `reviewService.submitReview`.
The service in `packages/api/src/services/review.service.ts` saves the rating,
resolves the tag keys to IDs and attempts to insert the associations. The
mobile ride details form has a separate submission path.

On the simulated catalogue, three stars sent the dirty vehicle tag and four
sent the clean vehicle tag. The actual keys depend on catalogue order.
The category switch was forced in the harness. No live setting, stored review
or device rendering was checked. The response IDs are synthetic.

### Verification commands for the reviewer

From the repository root after installing the locked dependencies:

```sh
pnpm --filter @tricigo/client test ratingTags.screen
pnpm --filter @tricigo/client check-types
rg -n 'categorizedRatingsEnabled|setSelectedTags|tags: selectedTags' apps/client/src/components/RideCompleteView.tsx
rg -n 'validParams.tags|review_tags' packages/api/src/services/review.service.ts
```

The committed three tests exercise the enabled control. With a deliberate
omission of the simulated taps, all three fail on the corresponding HTTP
bodies. With the taps restored, all three pass.

In a disposable checkout append these two cases to
`apps/client/src/screens/__tests__/ratingTags.screen.test.tsx`, then run
the same targeted command. The current behavior fails both final assertions.
The ordinary suite omits these cases until an application change is reviewed.

```tsx
it.each([3, 4])('does not submit hidden tags for %i stars', async stars => {
  flags.categories = false;
  await renderScreen(RideCompleteView);
  await rate(stars);
  expect(screenText()).not.toContain(label('rating_tags_title'));
  expect(checkbox('dirty_vehicle')).toBeNull();
  expect(checkbox('clean_vehicle')).toBeNull();
  expect(await submit(stars)).toEqual([]);
});
```

### Proposed scope and acceptance

1. Keep the fix local to the completion screen. When categories are off,
   clear hidden selections and omit tags at submission, including on a
   switch change after the star selection. Preserve a user's deliberate
   deselection while categories stay on. Do not change the review service,
   the visible defaults for enabled categories or the driver flow.
2. Check a delayed catalogue response. A selection must correspond to a
   visible option in the current category. No stale or hidden tag may be
   submitted. Keep the correct star count, comment and driver user ID.
3. Promote both failing cases to the suite. Add switch and late-response
   coverage. Run the client suite, types and lint. Verify both switch states
   and a second attempt after an interrupted submission on a test device.
4. Review access and dispatch before implementation and review the final
   change independently. No runtime fix is included in this QA pass.
