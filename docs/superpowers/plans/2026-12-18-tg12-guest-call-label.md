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
