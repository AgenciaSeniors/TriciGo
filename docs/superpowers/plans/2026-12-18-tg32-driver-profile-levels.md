# TG-32 — Driver profiles and account levels

1. Trace the rider's profile links on mobile and web, active contact
   checks, available fields on past rides and the two reporting routes.
2. Check level sources, thresholds, recalculation and panel access by
   role. Include all three panel audiences and distinguish individual
   corrections from changes to the platform thresholds.
3. Retire the two pending IDs and check that the missing notes and
   Spanish guides fail coverage. Add the notes and guides in all three
   languages. Verify paths, role boundaries and localized labels.
4. Run both inventory comparisons, checker fixtures and related local
   screen tests. No publishing, account changes or live data.

## Local results on December 18

The coverage check initially reported two missing technical notes and
six missing Spanish articles. Both the comparison with f1b61b4b and the
one with master passed after adding the notes and all 18 language files.
The inventory now has 56 pending topics. All 15 checker tests passed.
A local comparison matched the 108 highlighted labels to their keys,
using the Spanish controls for the panel in every language.

The related local suites passed 289 cases (44 client, 10 driver, 107 web,
78 admin, 13 API and 37 utilities). An additional temporary jsdom probe
used the panelPeople fixture for an account at the Gold level. It opened
the user detail once per role. Expecting a level selector for all four
failed for marketing. Its read-only component puts the level under
account data and shows only customer ride counts. The corrected check
passed for all four roles. It required no selector for marketing, a
disabled one for operators and admins and an enabled one for super
admins. No real account or server role was used.
