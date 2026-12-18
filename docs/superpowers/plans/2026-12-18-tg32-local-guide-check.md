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

## Trip history and support articles

- Check ride-history, messages, lost-items and disputes against current rider,
  driver and web screens, locale labels, services and relevant migrations.
  Treat the two gated features as conditional. Make no claim about live flags.
- Remove these four pending entries and verify that the checker reports the
  missing guides. Add separate rider and driver instructions in es/en/pt and
  English technical notes, then repeat the coverage, fixture and language checks.
- Preserve publication as a separate step. Do not promise a refund or returned
  property and do not use real customer data.

## Booking preferences, other passengers and help

1. Compare the role-specific controls, locale labels, routes and relevant
   service rules for guest-rides, ride-preferences, driver-documents and help.
2. Check the missing files before adding the English technical notes and
   rider/driver articles in es, en and pt. Explain conditional availability
   without promising switch values, response times or document approval.
3. Validate the inventory, article metadata and highlighted labels. Keep
   all publication and live account actions outside this change.

## Deliveries, vehicles, ratings and notifications

1. Remove only these four topics from pending. Capture the missing notes and
   audience articles with the local checker before writing them.
2. Follow the current entry points and labels in the three locales. Distinguish
   the notification list from device delivery, driver feedback from rider
   ratings, and individual vehicle reviews from driver approval. Reflect the
   saved-proof and document correction limitations from TG-172 and TG-173.
3. Verify each role and route against the source. Check highlighted labels,
   run the fixture suite and inventory checks and report any remaining device
   or feature availability questions. Do not publish or send notifications.
