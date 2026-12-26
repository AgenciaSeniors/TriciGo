# Help coverage (TG-32)

Run `node scripts/check-docs.mjs` from the repository root with `origin/master` fetched.
Use `node scripts/check-docs.mjs --base <ref>` for a different target. The check compares the
working tree, including untracked files, with the Git merge base of that ref and
HEAD. A shallow clone needs both histories through their common ancestor.
Run `node --test scripts/check-docs.test.mjs` for self-contained Git fixtures. Exit 1 indicates coverage
problems and exit 2 means the check could not run.

This is the local check. The pnpm aliases (`check:docs` and `test:docs`), CI, the PR description rule, publication and CMS rendering
are separate follow-ups. Nothing in this directory changes permissions or live settings.

## Adding a feature

1. In [registry.json](registry.json), add an entry under `features` with an English
   lowercase, hyphenated ID. Use [saved-locations](saved-locations.md) as an example.
   - `state` is `on`, `off` or `flag`. This describes availability in code.
     Record relevant switch keys in `flags`. An entry marked `flag` needs at least
     one key. Check actual values separately before making availability claims.
   - `screens` lists exact repository paths. A shared screen can serve multiple
     features. Register every Expo route and Next App Router page. Expo layouts,
     router infrastructure, API handlers and private Next folders are skipped.
     For a redirect or development screen, use `exceptions` with a reason instead.
   - `articles` maps each audience to a Spanish `topic/article` slug. Audiences
     are `pasajero`, `conductor`, `panel/admin`, `panel/operador` and
     `panel/marketing`. Use the admin guide to explain super-admin-only actions
     and label those explicitly. Verify each role against `adminPanelAccess.ts`
     and the page before writing. The checker verifies the declared audiences.
     Reviewers still need to check that the text matches the current permissions.
2. Write `docs/features/<id>.md` in English. Include the rules, migrations and
   configuration relevant to this feature.
3. For each audience add `docs/help/<audience>/<topic>/<article>.es.md`.
   Copy the [sample header](../help/pasajero/perfil/lugares.es.md). Put JSON
   between two lines containing `---`. Include `title`, `date` (YYYY-MM-DD),
   `audience` and `features`. Optional `screens` are exact repository paths.
   References in these fields are checked. Use neutral Cuban Spanish and tú.
   The checker uses the same voseo detector as the app tests.
4. English and Portuguese versions use the same stem and header format with
   `.en.md` and `.pt.md`, and the same structure as the Spanish one. The guide
   test below requires the three languages. Check all files into Git before
   opening the PR.

## Guide test

`packages/utils/src/__tests__/helpGuides.test.ts` runs in CI with
`pnpm --filter @tricigo/utils test`. It fails if a guide names in bold a button
or title that is not in the locale files its reader sees, if a language is
missing or has another structure, if a link goes nowhere or to another
audience, or if [the index](../help/README.md) is out of date. Write the exact
text of a button or title in bold, and any other quote without bold. A label
that lives only in the code goes in `IN_THE_CODE` of the test, with its file.

The test writes the index. After adding, renaming or retitling a guide, run:

```sh
pnpm --filter @tricigo/utils exec vitest run helpGuides -u
```

`packages/utils/src/__tests__/storeListings.test.ts` checks the store texts:
length limits and the languages of each listing.

## Existing gaps

[pending.json](pending.json) lists features missing help or technical notes at
rollout. Remove the ID once all required files exist. The list can only shrink.
A previously pending feature cannot take on an undocumented new screen.
Adding an audience to that feature requires its Spanish guide, even if other
audiences still lack theirs. When a
screen moves, update its references and supply any missing documentation.

The first comparison against a branch without an inventory allows only existing
screen paths into pending. Subsequent comparisons check each pending feature ID
and its screens against the base inventory. A feature added within an existing
screen still requires the author to update the registry during review.
