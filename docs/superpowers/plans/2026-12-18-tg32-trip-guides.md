# TG-32 · Rider and driver guides

Reservation 12505. Document the remaining registered app and web journeys
for each audience and locale. Check the actual routes, flags, actions,
service calls and error states. Keep the instructions specific to the
audience. Explain how to find legal documents without drafting terms.
Do not modify any runtime, contract, external system or registry.

Use a disposable copy with the proposed panel and top-up guides. Expect
missing-file diagnostics before adding the articles and technical notes.
Check the final headers, screen coverage, flags, role-specific differences
and inventory. Keep the guides internal until editorial review.

## Inventory handoff

Use a disposable checkout with the #1560 registry and the intended article
branches. For each new file matching `2026-12-18-tg32-<id>-note.md`
in this branch, check that the ID is pending and the destination does not
exist. Move the note to `docs/features/<id>.md`. Remove only that ID from
`docs/features/pending.json`. If a topic has already landed, compare both
copies before changing anything. Do not replace the pending list wholesale.

Run `node scripts/check-docs.mjs --base HEAD` and
`node --test --test-concurrency=1 scripts/check-docs.test.mjs`.
In the combined rehearsal at 3464d859 with both top-up and panel insights
guides, enabling the last 17 entries before copying the files reported
52 missing paths. With all four article branches and their notes in place,
the inventory had 228 screens, 87 topics, no pending topics and 9 exceptions.
Separate checks verified the audience, languages and route coverage of all
195 new articles. These checks do not certify translations or live behavior.
The content still needs editorial review. No CMS publication is included.

## Follow-up at db1d03bc · reservation 12556

PR #1632 consolidated the driver document readers after these guides
were written. PR #1689 added a regression fixture for an interrupted
company request. Check the terms and privacy readers against both
translations, retry and focus changes. Compare all three localized
account instructions with the duplicate replay and successful controls.
Update only the guides and technical notes. Do not change legal language,
the application, the registry branch or the company service.
