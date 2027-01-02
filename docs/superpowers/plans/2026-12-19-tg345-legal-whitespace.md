# TG-345 • Read a legal document when a CMS translation is blank

A whitespace-only string passes the current truthiness check but yields
no text blocks. Visitors can see a heading without a document, or even a
blank heading. This affects both /terms and /privacy.

1. Add failing cases in `apps/web/src/__tests__/legalPagesSsr.test.tsx` for
   server HTML, stored language on mount and a browser read after a server miss.
   Test unavailable bodies and titles independently on both routes.
2. In `apps/web/src/lib/useLegalCmsContent.ts`, follow the passenger and driver
   document readers (TG-229 and TG-238). Use the preferred nonblank value,
   otherwise its other CMS language, otherwise let the page render its existing
   built-in fallback. Check whitespace without altering authored strings.
3. Preserve Spanish on the server and initial hydration, English for English
   readers and the existing Spanish preference for Portuguese CMS reads.
   Keep loading, caching, fetch counts and legal wording unchanged.
4. Verify offline with synthetic CMS responses, Chromium, related web suites,
   TypeScript, lint and translation parity. Do not query or edit live documents.

## Reproduction and results

On `513b6b3a`, all eight new assertions failed. Examples included a whitespace
heading after the browser read, a server response without a document and an
English reader losing a Spanish document after hydration. All 61 tests across
the seven selected suites passed after the change.

Offline Chromium at 360 × 740 rendered the actual TermsContent and
PrivacyContent components with the web language module in isolation.
The harness generated initial Spanish markup, set the selected language
and hydrated the same tree. It replaced only the CMS read with a synthetic
response. Run this matrix on each route in Spanish, English and Portuguese.

| Initial row | Synthetic content | Expected result | CMS calls |
| --- | --- | --- | ---: |
| Present | Preferred translation blank | Other translation | 0 |
| Present | Both blank | Built-in sections | 0 |
| Missing | Preferred translation blank on retry | Other translation | 1 |
| Missing | Both blank on retry | Built-in sections | 1 |

The blank fields contained spaces, a tab, a newline and a non-breaking space.
All 24 combinations failed before and passed after. No page errors or hydration
mismatches were observed. The matrix covers raw whitespace, not HTML with
empty tags. It does not establish the state of any live CMS row. Full-site
and physical-device checks are pending.
