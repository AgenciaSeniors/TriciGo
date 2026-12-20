# TG-17 — Verify the font used by the booking error boundary

[Web redesign, font consistency](https://edua56621636.atlassian.net/browse/TG-17?focusedCommentId=13648)

## Goal and boundaries

Match the booking error heading and message to the locally bundled family on the surrounding page. Preserve the error copy, fallback layout, keyboard order, reload and retry behavior. Stay independent of the earlier [TG-350 action layout fix](2026-12-19-tg350-book-error-actions.md).

This delivery is a plan and baseline measurement only. The future change is limited to the root of `apps/web/src/app/book/error.tsx` and a regression in `apps/web/src/__tests__/bookError.test.tsx`. The boundary imports React and the web translations. Its path is classified as dispatch. The full booking page also calls access and money services. Exclude the page, layout, CSS tokens, font files, tracking screens, application services, logging, routing, native and database behavior. Do not induce a failure on a live booking.

## Plan

1. Measure which font actually supplies the heading glyphs in offline Chromium and compare a control with the inherited web font. Record the font resources used by the fixture.
2. Obtain cross-plan review before implementation. Then add a regression that fails if the error boundary overrides the site's inherited family with an unregistered name. Run against the unchanged component first. Keep the existing TG-350 tests.
3. Let the heading and body inherit the normal page family from globals.css. Do not load additional fonts. Leave the unrelated global error boundary alone because it does not have the same layout.
4. Recheck actual font use, English, Portuguese and Spanish, light and dark mode, enlarged text, wrapping, focus order, one retry per activation and reload in an offline fixture. Repeat with the font request blocked to verify system fallback. Run the web checks and obtain a separate code review on the full range before delivery.

## Plan review

Pending. The opposite-model runner is missing on this cloud machine. No review was completed. Resume with the dispatch checklist and the repository cross-plan procedure after the runner is available.

## Baseline evidence on `f60c0ff7`

The booking boundary at line 31 explicitly requests `Montserrat, system-ui, sans-serif`. The two local faces in `webFonts.ts` are registered under `TriciGo Montserrat`. The body uses `var(--font-montserrat)`. A web font can finish loading and still supply no glyphs to this component. A machine with a separately installed Montserrat may mask the issue.

In Chromium 156 on Linux, render the actual BookError server markup with a synthetic error, a no-op reset and the web locale labels. Load the current globals.css and apply the generated font variable to the document. Clone the heading and paragraph as a sibling control outside the boundary, preserving their text and inline styles. Do not modify the boundary or its styles. Block outbound requests.

For each target, wait for `document.fonts.ready` after layout. Enable the DOM and CSS domains on a local Chrome DevTools Protocol session, get the node with `DOM.querySelector` and inspect `CSS.getPlatformFontsForNode`. Record the family and whether glyphs came from a custom font. A computed font stack alone cannot demonstrate which face supplied the glyphs.

The font-face declarations and variable came from a previous local Next build. The two WOFF2 files matched the current Git blobs byte for byte. Only those font rules were reused. Test 360 × 800 with 16px and 32px roots and 1366 × 768 with a 16px root, in both themes and all three languages. Repeat the 18 combinations with the WOFF2 responses blocked.

| Font availability | Error heading and paragraph | Inherited control heading and paragraph |
| --- | --- | --- |
| Local files available | Noto Sans in 18/18 pairs | Bundled Montserrat in 18/18 pairs |
| Font requests blocked | Noto Sans in 18/18 pairs | Noto Sans in 18/18 pairs |

Chromium reported the variable face as “Montserrat Thin” with `isCustomFont: true`. That name identifies the local font file and does not measure the selected weight. The baseline demonstrates a family mismatch on this fixture. It does not verify a fix or a deployed page.

## Verification commands for the reviewer

```sh
rg -n 'fontFamily|font-family|--font-montserrat' apps/web/src/app/{book/error.tsx,webFonts.ts,globals.css}
printf '%s\n' apps/web/src/app/book/{error,page}.tsx apps/web/src/__tests__/bookError.test.tsx | node scripts/review-areas.mjs --stdin
(cd apps/web && pnpm exec vitest run bookError bookWithoutWebGl)
node scripts/cross-review-tricigo.mjs runner --caller codex
```

The existing two files passed all 14 tests locally. They protect action layout and recovery behavior but do not measure actual rendered fonts. Before accepting a change, repeat the measurement with freshly built assets and check that the error pair and inherited pair both use the bundled family in all 18 available-font cases. The exact fallback family may vary by operating system.
