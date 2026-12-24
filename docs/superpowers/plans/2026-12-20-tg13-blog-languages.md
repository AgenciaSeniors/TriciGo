# TG-13 item 12 — Read a partially translated article in the passenger profile

## Goal

A published entry with a readable title, summary or body should remain readable in Profile → Blog even if the preferred version of that field is empty. The panel starts English fields as empty strings and the blog service returns both languages. Follow the existing rider Terms and Privacy preference for a nonblank translation. Keep Spanish as the first choice for Portuguese because the post schema has no Portuguese fields.

## Scope and risk

- Touch only the rider Blog display in `apps/client/app/profile/blog.tsx`, its screen suite and the QA record. Keep the original post so a change of language can resolve each field again.
- Preserve valid content including internal line breaks. Do not invent a translation when both fields are absent. A bilingual post may have a title in the selected language and a body only in the other. Each available translation should be used.
- No changes to pagination, navigation, refresh order, article publication or the server. Driver Profile and the home feed render separately. Their behavior is outside this passenger profile test.
- The route, Blog service, focus hook and shared UI do not map to a protected review area.

## Checks

1. With synthetic HTTP reads only, prove a missing English title and body cause an unreadable post. Check the reverse direction in Spanish and the Spanish preference in Portuguese. Exercise a change of language with the sheet open and a later translation on refocus.
2. Use a single selection rule in the list and detail, then rerun those same cases. Confirm that pagination, cancellation on dismissal, failed reads and late responses still behave as before.
3. Run the passenger type check, targeted lint, locale parity, the PR gate and checks for overlapping QA log changes. Verify the list and reader on Android and iOS separately before closing device QA.

## Reproduction and outcome for TG-409

In a disposable checkout at `52b8b410`, run the expanded screen file against the previous route. Four new cases failed while the prior fourteen passed. A Spanish-only title disappeared in English. An English-only title disappeared in both Spanish and Portuguese. Switching to English while reading a partially translated article hid the existing summary and body. The updated route passed the same four cases, including selection of a new translation on refocus.

```sh
node scripts/check-i18n-parity.mjs
node_modules/.bin/eslint --config tools/lint-rules.config.mjs apps/client/app/profile/blog.tsx apps/client/src/screens/__tests__/riderBlogReads.screen.test.tsx
cd apps/client
../../node_modules/.bin/vitest run --no-cache --maxWorkers=1 riderBlogReads riderLegalReads profileRowAccessibility
../../node_modules/.bin/tsc --noEmit --incremental false
```

This does not verify an actual article, screen layout, focus behavior on a phone, or platform-specific accessibility announcements.
