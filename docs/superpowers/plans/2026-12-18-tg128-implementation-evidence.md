# TG-128 implementation evidence

PR #1547, branch `claude/tg128-legal-blog-21sm71`. Commits before this file: `fa04a110` (web) and
`5ad6029f` (text proposals).

## Review round 1 fixes

The Codex round-1 review blocked the PR with B1 (P1) and R1 to R8. What changed, and the commands run in
a clean session (`corepack enable && pnpm install --frozen-lockfile`).

### What changed

| Finding | Fix | Where |
|---|---|---|
| B1 | An ordered list stores the number the CMS wrote before each item (`numbers`) and every `<li>` gets `value`: 1, 3, 5 and 1, 1, 2 show as written. Steps written one per paragraph still join into one list when the next number follows the last one. | `lib/textBlocks.ts`, `components/TextBlocksView.tsx` |
| R1 | `looksLikeHtml` reads as HTML every tag `sanitize.ts` keeps except `<br>` (`HTML_TAG_NAMES`, kept equal to `ALLOWED_TAGS` by a test) and any entity the browser decodes. Plain text with `<` and `>` and unknown tags stays plain. | `lib/textBlocks.ts`, `lib/sanitize.ts` (export only) |
| R2 | The search reads `visibleText(body)`: HTML loses comments, the elements DOMPurify drops with their content (script, style, template…), inline tags without a space (so `Trici<strong>Coin</strong>` is one word), block tags with a space, and entities are decoded. Plain text keeps `<` and `>` and drops only `<br />` and `**`. | `lib/textBlocks.ts`, `lib/blogPagination.ts` |
| R3 | `getPublishedPostListServer(signal, withBody)` selects `body_es` only when `blogSearchNeedsBody(query)`. `/blog`, `/blog?page=2` and a blank search read the lean list. | `lib/blog-server.ts`, `app/blog/page.tsx`, `middleware.ts` |
| R4 | A new share attempt clears the previous state first. | `components/BlogShareButton.tsx` |
| R5 | Section 7: the share link shows the ride live only while it is active; after it ends the page shows no map or route, only the delivery photo of a completed delivery while the token is valid. | proposals doc |
| R6 | Section 9: the 10-minute cleanup does not apply while support helps (help request, owner opened, pending support offer; 1800 s, 00628 and 00738). | proposals doc |
| R7 | Section 9: the apology coupon is conditional (`not_eligible`, `no_phone`, `already_given`, `no_coupon`). | proposals doc |
| R8 | Section 10: 00279 replaces the 00275 Cuba sentence in Spanish and English with Romanian law; production `cms_content` still has to be confirmed (es, en, pt). | proposals doc |

### Red run on 5ad6029 (tests written before the fix)

```
npx vitest run src/__tests__/tg128ReviewRound1.test.tsx      # in apps/web
Tests  11 failed | 6 passed (17)
  B1: [1,2] instead of [1,3]; [1,2,3] instead of [1,3,5]; [1,2,3,4] instead of [1,1,2,2]; [4,5,6] instead of [4,5,7]
  R1: looksLikeHtml('Costo: <u>sin cargo</u>') false; <u> rendered as &lt;u&gt;
  R2: 'como pedir', 'tricicoin', 'tarifa' found nothing; 'invisible' found the post
  R4: status still "No pudimos copiar el enlace" after a successful share

npx vitest run src/__tests__/blogMiddleware.test.ts src/__tests__/blogPagination.test.tsx
Tests  3 failed | 53 passed (56)
  R3: the middleware and the page asked for body_es without a search
```

The 6 tests of the new file that passed on 5ad6029 guard behavior the review asked to keep (steps in
separate paragraphs, plain text stays plain, two blocks do not join, share success without copying,
cancel does not copy, copy fallback). The R3 test "reads the bodies for a search" passed too: the old code
always read them. The tag-list test was added after the red run and cannot pass on 5ad6029
(`HTML_TAG_NAMES` and the `ALLOWED_TAGS` export did not exist).

### Green run

```
pnpm --filter @tricigo/web exec vitest run
Test Files  119 passed (119)
Tests  1350 passed (1350)

pnpm exec tsc --noEmit -p apps/web
(exit 0)

node --test scripts/review-areas.test.mjs
tests 55, pass 55, fail 0

pnpm --filter @tricigo/web build
✓ Compiled successfully, ✓ Generating static pages (105/105), exit 0
ƒ /blog 375 B 177 kB; ƒ Middleware 188 kB
```

`pnpm review:areas` lists only `money` (`apps/web/src/app/refunds/page.tsx`, already in `fa04a110`). No new
file needs a new entry in `docs/review/areas.json`.

### Not done here

- The production `cms_content` check of section 10 (read-only, needs production access).
- Nothing touched SQL, migrations, production or any external service.
