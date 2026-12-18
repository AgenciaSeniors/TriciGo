# TG-32 — Local help coverage check

Scope: the local half of delivery 1 (Jira design of December 6). Keep the PR gate, CI,
CMS, terms and existing team documentation unchanged. A later PR can wire this command
into CI once its rules have been reviewed against current branches.

1. Inventory Expo routes and Next App Router pages across all four apps. Record features,
   their audiences, switches and screens, plus individually justified exceptions. Keep
   existing gaps explicit in a pending list. Document one feature end to end.
2. Write failing Node tests with small Git repositories. Include new pages, missing docs,
   bad references, tuteo, role-specific articles, optional translations and attempts to
   grow the pending list or assign a new screen to an old undocumented feature.
3. Implement a dependency-free CLI using the existing Git helpers. Compare the local tree
   to the merge base, including untracked routes. Share the existing Spanish copy detector.
   Require technical notes and Spanish help per audience. List missing translations.
4. Run the checker on this checkout, run its tests and existing copy tests, verify the
   review map and report remaining work in Jira. No production data or publication.
