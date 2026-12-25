# TG-14 · Updating a trusted contact on the web

## Goal and limits

Test item 8 on `/profile/trusted-contacts`. Existing form tests cover a bad
phone number and the delete dialog. They do not exercise either switch after
a failed update. With two synthetic rows, a change to one contact must leave
the other contact and the independent switch unchanged.

Only a screen test and this plan are in scope. Use the real page and service
with intercepted HTTP. Do not edit the page, API, policies, mobile app or
contact data. No actual alerts, shares, messages or calls to a provider.
These checks do not establish server authorization or real-device behavior.

## Checks

1. Reject the first PATCH to the second row for each setting. Check the
   selected ID and one-field payload. Verify the error and unchanged switches.
2. Accept the same change on retry. Check both rows, the independent setting,
   the visible error and the two recorded writes.
3. In disposable copies only, substitute an incorrect contact ID and a
   swallowed error. Each should break the new assertions. Recheck the
   unchanged product, the adjacent forms and the profile suite.
4. Run a separate local browser check of the component with synthetic
   dependencies. Keep its results distinct from the full site and devices.

## Verification commands for the reviewer

Run from `apps/web` with workspace dependencies installed.

```sh
../../node_modules/.bin/vitest run --maxWorkers=1 trustedContactUpdates webForms profileTruth
../../node_modules/.bin/tsc --noEmit --incremental false
```
