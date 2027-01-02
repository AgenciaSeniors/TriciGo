# TG-32: one documentation PR instead of 22 drafts

**Goal.** Codex left 22 documentation drafts, most of them over the same files. This branch leaves one PR whose every sentence was read against `master` on 2026-12-23.

**Limits.** No review area is touched, so the PR can be merged as soon as it is read. Legal texts and store declarations keep their meaning: what is wrong in them is listed in the PR for Eduardo.

## Steps

1. Bring each draft with `git cherry-pick -x`, keeping its author. #2011 comes too, because it is stacked on #1475. #1955 does not: it changed what is declared to Google.
2. Write the tests before correcting the texts, and see them fail on `master`:
   - `packages/utils/src/__tests__/helpGuides.test.ts` (labels, languages, structure, links, tú, index).
   - `packages/utils/src/__tests__/storeListings.test.ts` (lengths and languages of the store texts).
3. Read each guide against the screens, services and migrations it describes. Correct it or remove the sentence.
4. Read the team documents and the feature notes the same way.
5. Write `docs/help/README.md`, the index, from the test. Let `scripts/check-docs.mjs` accept that one file.

## Rules the guides follow

- Bold is the exact text of a button or title in the reader's language. The panel exists only in Spanish, so its guides quote it in Spanish in the three languages.
- Inside one audience a subject is explained once and the other guides link to it. Two audiences can have similar guides, because each reader sees only their own.
- The guide of a feature that is switched off opens with "Por ahora", says what to do meanwhile and gives no date.
