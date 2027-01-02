# TG-32 · Panel operations

Reservation 12500 covers ten pending panel topics in the inventory
from #1560. This is internal documentation. Keep roles, settings, data,
runtime, CMS and the registry branch untouched.

1. Compare registered routes and audiences with the actual role rules,
   current pages and services. Note the differences between roles and
   the limits of the current screens.
2. On a throwaway copy with #1692 and #1698, retire just the ten IDs and
   verify the missing files are detected.
3. Prepare role-specific Spanish, English and Portuguese articles. Keep
   the English technical notes in plans until the registry is available.
4. Check the resulting headers, role routes, translations, related tests
   and combined inventory. Never run a live operation for a help article.

## Extension under reservation 12505

The initial ten topics reduced the rehearsal to 17 pending entries.
Apply the same checks to the remaining eight panel topics. Account for
restricted detail pages, read-only views and super-admin actions. Treat
sign-in as an entry flow. Keep all checks offline.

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
