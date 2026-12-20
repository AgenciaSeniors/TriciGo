# TG-430 · Share metadata for later blog pages

[TG-14 item 11](https://edua56621636.atlassian.net/browse/TG-14?focusedCommentId=13715) · [TG-430](https://edua56621636.atlassian.net/browse/TG-430?focusedCommentId=13723)

## Reproduction and plan

With 25 synthetic articles and 12 per page, open `/blog?page=2` and `/blog?page=3`. The browser shows the right page. The preview metadata inherited from the layout still identifies page one. The issue occurs in both the original HTML and the loaded document.

1. Test the generated metadata on two numbered pages. Require the existing title and canonical, the same URL for Open Graph and the numbered title for both Open Graph and X.
2. Reuse the site's share metadata helper on numbered index pages. Keep the existing site image and blog description. Leave search results, the first page, individual articles, middleware and site defaults unchanged.
3. Verify the metadata resolved by Next.js and run the blog and sharing tests. Keep published pages and social services outside this check.

## Verification commands for the reviewer

From the repository root with dependencies installed:

```sh
cd apps/web
../../node_modules/.bin/vitest run --no-cache --maxWorkers=1 blogPagination shareMetadata blogRequest blogPostTitle blogPostBody untranslatedText
../../node_modules/.bin/tsc --noEmit --incremental false
```

## Local results · 2026-12-20

- **Baseline.** An isolated copy of a local Next.js 15.5.29 build used 25 synthetic articles. The index, layout, middleware, metadata helper and blog readers matched `757db753`. Chromium 156 and the response HTML agreed on the title, canonical, Open Graph title and URL and X title. Pages two and three returned HTTP 200 with articles 13 and 25 first. Both shared the title and URL of page one. A search on page two stayed outside the index. A request for page four returned 404.
- **Regression.** Both new cases failed on the baseline. The six suites passed all 75 tests after the change. Type checking, ESLint with the repository configuration and translation parity passed.
- **Resolved metadata.** A local check passed the site, blog layout and generated index metadata to Next.js `accumulateMetadata` in order. Before the change the five resolved fields agreed with the response and DOM for `/blog`, `/blog?page=2`, `/blog?page=3` and `/blog?page=2&q=prueba`. After the change the numbered pages each corrected three fields. Page one and search results kept the original values, including `noindex, follow` on search.
- **Remaining check.** Confirm the three fields again in the server response from the next integrated build. The after column below comes from local metadata resolution. No new build, device run or third-party sharing took place.

![Comparison of measured HTML and resolved preview fields on pages two and three](../../qa/tg14/blog-page-share/measurements.png)
