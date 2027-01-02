# TG-32 · Read the panel without confusing different metrics

Scope reserved in comment 12481. Use the pending list and screen map from
#1560 (3464d859) as the integration target. Keep this branch independent
of that registry. No changes to the application, roles, data or CMS.

1. Check access for each role, filters, calculation, periods and missing
   data against the current pages and the services they call.
2. Remove just panel-dashboard, panel-metrics and panel-competitors in a
   disposable inventory and expect missing notes and articles.
3. Write guides matching each declared role in Spanish, English and
   Portuguese. Provide an English technical note per topic. Keep the notes
   in plans while the inventory is pending.
4. Check all languages, role-specific screens and the registry in a scratch
   copy, including an omitted-file control. Do not publish any content.

## Validation and inventory handoff

Use the registry from 3464d859 in a disposable copy. Removing the three
feature IDs from docs/features/pending.json initially reported nine
missing files. After adding the articles and technical notes the output
of node scripts/check-docs.mjs --base HEAD was

    228 screens, 87 features, 33 pending, 9 exceptions

The baseline had 36 pending. A separate check matched the headers of
18 articles to their audience, route list and feature, and detected a
deliberately omitted Portuguese translation. A local synthetic screen
probe passed seven cases, covering four panel roles and the price
comparison filters in three languages. It did not access live data.

Once the registry and this branch are integrated, move the three
2026-12-18-tg32-panel-*-note.md files from docs/superpowers/plans to
docs/features using their feature IDs as filenames. For instance,
the dashboard note becomes docs/features/panel-dashboard.md. Remove
only panel-dashboard, panel-competitors and panel-metrics from pending.json.
Repeat the check with the current inventory. Other guides may also
have arrived. The articles are internal drafts pending editorial review.

## Related panel guides · reservation 12494

Complete the four pending guides for team membership, gifts, partners
and notifications. Check the page, role guards, actual action labels and
permissions before drafting each article. Do not change business logic,
send notifications, change roles or perform financial operations. Verify
the four topics separately against the inventory and alongside the other
guide branches. The same note handoff procedure applies to these topics.

## Combined rehearsal

In a disposable copy of #1560 at 3464d859 with the two top-up guides
from #1692 and the first three topics above, 31 entries remained pending.
Enabling the four additional topics without the files produced nine
missing-file diagnostics. After copying the articles and placing the
notes under docs/features, the inventory passed with 27 entries pending.
The registry still covers 228 screens and 87 features with 9 exceptions.

Move the notes for panel-partners, panel-gifts, panel-team and
panel-notifications in the same way as the first three. Remove only the
corresponding pending entries. All 33 panel article headers agreed with
the expected audience and screens in the rehearsal. Four role checks
and three synthetic comparison screens passed. No operational action
was exercised on a real account.
