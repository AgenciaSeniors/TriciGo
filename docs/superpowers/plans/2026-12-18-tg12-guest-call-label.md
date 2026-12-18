# TG-12 item 9 — Spanish guest pickup call labels

1. Use the existing guest pickup screen fixture with two synthetic contacts
   and intercepted calls. Assert both visible labels independently of the
   dictionary, since the previous test got the same typo from both sides.
2. Correct only the Spanish driver requester label. Keep the existing call
   mapping and assignment-loss checks. Do not change contact behavior.
3. Run the screen test, driver suite, type, lint, translation and PR checks.
   Record the result separately from an actual device call.

## Same typo in the panel (TG-15)

The Spanish admin dictionary has the same damaged word in the guest ride
detail. Extend its existing screen fixture with an independent expectation,
verify it fails, then restore the accent in the two dictionaries together.
Keep authorization, trip, charge and phone logic untouched.

## TG-189 evidence

On December 18 the Spanish screen assertions reproduced the broken word
in the label and heading before the locale fix. The driver test intercepted
both phone actions. The panel fixture displayed the guest and the requester
as distinct parties. Neither test used a real account or made a call.

```sh
pnpm --filter @tricigo/driver exec vitest run driverTripDistances.screen -t 'guest pickup on the driver screen'
pnpm --filter @tricigo/admin exec vitest run rideCharge.screen -t 'panel guest ride detail'
```

The driver guest case and the panel guest detail case failed on the two
old strings. After restoring the accent, the driver case and both panel
cases passed, including the panel's disabled-feature check.
