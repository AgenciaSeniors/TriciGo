# TG-32 · Rider help for the 2.0.0 insurance decision

## Scope

The [decision on TG-18 point 6](https://edua56621636.atlassian.net/browse/TG-18?focusedCommentId=14010)
excludes the insurance selector from 2.0.0 and keeps the feature off. Align
the Spanish, English and Portuguese rider help articles with that decision.
Remove instructions to use a missing switch. Keep the distinction between
the displayed fare and proof of coverage. Give the existing support path.
Make no claims about policy terms, existing coverage, cost or activation.

Only the three local articles change. PR #1931 owns the separate registry
and technical note changes. No app screen, flag, CMS entry, contract, legal
text, ledger or deployed content changes in this PR.

## Verification commands for the reviewer

Run from the repository root.

```sh
node scripts/check-docs.mjs
node --test scripts/check-docs.test.mjs
git grep -n 'profile.support' -- 'apps/client/app/(tabs)/profile.tsx'
git grep -n '2.0.0' -- 'docs/help/pasajero/viajes/seguro.*.md'
```

Read each article. Check the version, the absence of steps to activate
insurance, the caution about the fare and the path to support. Compare
the path labels with the three rider and common locale files. The
original articles all fail the version and support-path checks. The
reader-facing change still needs editorial review and publication.
