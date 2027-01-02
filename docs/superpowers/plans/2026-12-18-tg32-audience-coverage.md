# TG-32 — coverage for a new audience on a pending feature

The December 6 design requires Spanish for each declared audience. English
and Portuguese remain optional. Existing pending features may keep gaps
from the baseline. Check whether adding an audience to a pending screen
also defers its required Spanish guide.

1. Build a Git fixture with a pending panel feature and an existing admin
   audience. Add the operator audience on the same screen, first without
   Spanish and then with it. Preserve the pre-existing gap for admin.
2. Verify that removing an optional translation reports its new path
   without blocking the author, including when the article slug changes.
3. If a new Spanish gap goes undetected, compare the current audience
   against the baseline feature. Keep the first rollout, removal of
   obsolete roles, and optional language reminders unchanged.
4. Run the fixture suite and both inventory comparisons in isolation and
   again with the current article batch in the existing PR.

No CI wiring, CMS writes or changes to who can access a screen.
