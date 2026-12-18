# TG-12 item 13 · Driver profile legal documents

1. Check both driver routes against the same synthetic CMS scenarios as
   the passenger work in #1624. Use the real CMS client with fake HTTP.
   Replace the native WebView with a visible URI and controlled error
   callbacks. Do not navigate to real documents.
2. Reproduce read failures, retry, missing translations and returning
   to the screen after a document changes. Check delayed results across
   reads and language changes. Record distinct issues before fixing them.
3. Keep the existing driver presentation, fallback URLs and native
   inset handling. If the bugs reproduce, share the driver read logic
   between these two screens. Leave passenger code and CMS data alone.
4. Run the screen cases, existing bottom edge checks, types, lint and
   broader tests. Distinguish simulated callbacks from device checks.

## Results · 2026-12-18, 16:22 UTC

Driver 1.8.1. Run from the repository root. For the baseline, copy only
`apps/driver/src/screens/__tests__/driverLegalReads.screen.test.tsx`
into a separate checkout of `373eda8d` and run the first command.

```sh
pnpm --filter @tricigo/driver exec vitest run --project screens driverLegalReads
pnpm --filter @tricigo/driver exec vitest run --project screens driverLegalReads bottomEdge
pnpm --filter @tricigo/driver exec vitest run --maxWorkers=3
pnpm --filter @tricigo/driver check-types
pnpm --filter @tricigo/driver lint
node scripts/check-i18n-parity.mjs
```

The screen tests adapt the passenger scenarios from #1624 (`a6541e72`)
and add a language change while the document is open. All 12 failed on
the baseline. The combined run passed 33/33 including existing bottom
edge tests. All 1,658 driver tests passed. Types and i18n passed.
Lint reported 31 warnings in unchanged files and no errors.

![Selected baseline errors and focused test totals in Vitest](2026-12-18-tg12-driver-legal-reads.png)

| Issue | Reproduction on each route | Result after the change |
|---|---|---|
| TG-236 | Open version A, return twice and finish the older request last. The baseline made one request in total. | Three GETs. Keep the text while loading. The latest version survives a late 503. |
| TG-237 | Return no row, simulate a network or HTTP error, retry into a 503 and replay the original browser error. | A fresh fallback survives the old callback. Retry after another error restores both CMS paragraphs. |
| TG-238 | Use blank bodies, a whitespace-only English translation, then change languages on a complete row with the network down. | Open the public page when both bodies are blank. Otherwise use the readable translation. The bilingual row handles a language change without another GET. |

Both routes use the driver focus hook and scope fallback errors to their
own read. The native browser, system insets and screen focus were simulated.
On a QA phone, check the actual pages over slow data, switch applications
and return, then retry after losing connectivity. Check scrolling and
the bottom inset in both themes. The browser iframe was not exercised.
