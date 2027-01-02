# TG-13 item 12 — Reading Terms and Privacy from the rider's Profile

## Plan

Start at `cc2c5d23`. The two native routes read the matching bilingual row using [cmsService.getContent](../../../packages/api/src/services/cms.service.ts). Each has its own last-resort WebView for an unavailable row. The retry handler requests CMS content again but the previous WebView failure flag survives.

1. Mount each route with fictional CMS responses and a local WebView stand-in. Check the selected slug, native content, missing and unusable rows, both native failure callbacks, retry and recovery. Revisit the screen after a content update. Delay an older response and finish it after the new one.
2. Record confirmed failures in Jira and in the device-round log. If reproduced, give the two identical flows one rider-only document reader. Keep the existing URLs, text keys, native layout, source order and article paragraphs. Each new attempt must be able to use the fallback again. Only the latest read may change the displayed document.
3. Repeat the screen checks, run the full rider suite, types, lint, locale parity and PR gate. Record separate device retest instructions for the real WebView.

Review preflight covered the routes, component, hooks, service and tests. None touch a sensitive area. No live URLs, CMS writes, edited legal copy, consent flow, account handling, web app changes or native dependencies are in scope.

## Reproduction

Both links are in [Profile → About](../../../apps/client/app/profile/about.tsx). Run the [route tests](../../../apps/client/src/screens/__tests__/riderLegalReads.screen.test.tsx) at `f50ec529` to reproduce against the original screen, then at this branch's tip to verify the fix.

```sh
pnpm --filter @tricigo/client exec vitest run --maxWorkers=2 riderLegalReads.screen
```

Ten failures on the original routes became ten passes with the [shared reader](../../../apps/client/src/components/profile/LegalDocument.tsx). Each route has five cases. The tests render the native branch under jsdom, using the real CMS reader and local responses for `GET /rest/v1/cms_content`. The WebView stand-in renders the selected URL and exposes its two error callbacks. It never loads the URL.

### TG-228 — Retry abandons the web fallback

1. Return no row for the requested slug. Observe the matching fallback URL. Fire the native load error, then repeat with the HTTP error callback.
2. Tap “Reintentar” and return HTTP 503 from the CMS. Before the fix, both routes still displayed “No se pudo cargar el contenido. Verifica tu conexión.” The previous WebView failure flag remained set across attempts.
3. Expect a fresh WebView for the same slug. Send a late error from the first attempt. The second WebView must stay visible.
4. Fail the second attempt and tap Retry. Return valid Spanish content. The CMS title and both paragraphs should replace the fallback.

### TG-229 — A blank translation hides readable content

1. Provide only spaces in English and two paragraphs in Spanish. Open in English. The original screen accepted whitespace as the document and displayed no readable text.
2. Expect the existing alternate translation to render, with no WebView.
3. Supply whitespace in Spanish and an empty string in English. Expect the fallback URL instead of the orphaned CMS title. These fixtures establish client behavior only. They say nothing about the contents of published rows.

### TG-230 — Returning leaves an earlier version on screen

1. Load the first Spanish document. Trigger focus twice and hold the first refresh. The original screen recorded one GET, including the initial load.
2. Expect three GETs. Leave the paragraphs mounted during the pending refresh, then resolve the newer request with updated text.
3. Return HTTP 503 for the older request. Confirm the revised title and body stay together and no fallback appears.

## Device retest

Use a controlled test feed, Android and iOS test builds and synthetic text. Leave production documents untouched.

- Repeat both WebView failures on each route. Restore access to the public fallback while keeping the test CMS unavailable. Confirm Retry really loads the correct page. Restore the CMS and confirm native paragraph rendering.
- Repeat the whitespace cases and check that readable text is available in both orientations.
- Scroll into the second paragraph. Leave and return, then background and resume. Confirm the document updates and that unchanged content does not jump back to the top during the refresh.

Record the build, device, time, screenshots and round ID in the QA log. Native navigation, scroll position and browser networking remain unverified.
