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
