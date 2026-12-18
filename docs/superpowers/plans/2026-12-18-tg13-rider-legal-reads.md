# TG-13 item 12 — Reading Terms and Privacy from the rider's Profile

## Plan

Start at `cc2c5d23`. The two native routes read the matching bilingual row using [cmsService.getContent](../../../packages/api/src/services/cms.service.ts). Each has its own last-resort WebView for an unavailable row. The retry handler requests CMS content again but the previous WebView failure flag survives.

1. Mount each route with fictional CMS responses and a local WebView stand-in. Check the selected slug, native content, missing and unusable rows, both native failure callbacks, retry and recovery. Revisit the screen after a content update. Delay an older response and finish it after the new one.
2. Record confirmed failures in Jira and in the device-round log. If reproduced, give the two identical flows one rider-only document reader. Keep the existing URLs, text keys, native layout, source order and article paragraphs. Each new attempt must be able to use the fallback again. Only the latest read may change the displayed document.
3. Repeat the screen checks, run the full rider suite, types, lint, locale parity and PR gate. Record separate device retest instructions for the real WebView.

Review preflight covered the routes, component, hooks, service and tests. None touch a sensitive area. No live URLs, CMS writes, edited legal copy, consent flow, account handling, web app changes or native dependencies are in scope.
