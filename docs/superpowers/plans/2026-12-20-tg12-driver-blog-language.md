# TG-12 · Driver blog language checks

Check whether Profile → Blog in the driver app loses translated text when the
publisher leaves one field blank. The driver screen derives each field directly
from the selected language. The rider screen has a separate change in TG-409.

1. Use the driver screen and synthetic published posts. Check a blank title with
   a translated excerpt, a whitespace-only body, and the opposite direction in
   Spanish and Portuguese. Switch languages with the reader open. Refresh the
   post by ID with a newly available translation.
2. If reproduced, choose the preferred nonblank value for each field and fall
   back to the other language. Keep the existing Spanish preference for
   Portuguese. Preserve the original strings, including paragraphs. A post with
   two blank excerpts must not borrow text from the title or body.
3. Run the new tests before and after. Repeat driver blog refresh and stale
   response tests, locale checks, driver type checks, focused lint and PR gate.
   Confirm shared QA entries survive concurrent patches.
4. Keep changes inside the driver blog, its test and QA documentation. Leave
   publication rules, server reads, pagination, ordering and other apps alone.
   On Android and iOS, open a partially translated article, switch languages,
   return and verify the readable fields and the updated translation.

## Results

[TG-411](https://edua56621636.atlassian.net/browse/TG-411) reproduced at
`f60c0ff7` in jsdom. Before the change, all four language cases failed and
the 11 existing blog read cases passed. With per-field fallback, all 24 checks
passed, including the nine translation key checks. This covers changing the
language with the reader open without an extra fetch and showing the new title
in both places after refocusing. There was no device or live backend test.

From `apps/driver`:

```sh
../../node_modules/.bin/vitest run --no-cache --maxWorkers=1 driverBlogTranslations.screen driverBlogReads.screen i18nKeys
```
