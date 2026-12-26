# TG-18 · Shared tracking between successful updates

[Point 7](https://edua56621636.atlassian.net/browse/TG-18?focusedCommentId=13027) · base `82b4c71f`

The previous recipient checks cover full reads with no trip, language changes and terminal responses. This check starts after a valid full read and live position. A failed periodic request and an update without coordinates have different outcomes.

1. Render the existing recipient screen in jsdom with the fake backend, local map double and synthetic ride. Confirm the first live position.
2. Fail one periodic request. The recipient should still see the last route and position. The next good sample should move the marker and advance the step.
3. Return a successful status update without GPS. The step should advance while retaining the last position. The following sample should move the marker.
4. Exercise negative controls in an isolated test run, then repeat the original recipient suites, type checks, lint and translation checks. No network calls, real links or account data.

The imported route and services include dispatch, access and money paths. This work is limited to the screen test and this plan. It changes no application source, API behavior, permissions or ride state. It makes no assertion about revocation timing or empty state responses. Device and integrated checks remain with TG-18.

## Verification

In both cases the first read provided a marker. After a simulated HTTP 503 the badge stayed on the current step. A successful destination update without coordinates advanced the badge and kept the previous position. In both cases the next successful position reached the map. The test advances only interval timers and restores them in a finally block.

A disposable copy of the test returned stale coordinates after the failure and a stale step on the update without GPS. Both controls failed at the expected assertions. The two normal scenarios passed on unchanged application code. Local English and Portuguese variants also passed all four scenarios. The committed test uses the suite's Spanish translation helper.

To repeat from `apps/web`, run `pnpm exec vitest run --maxWorkers=1 trackShareLateAnswer.screen trackShareEnded.screen trackShareLanguage.screen untranslatedText`. The cases use the real API mapping with the screen test backend and a map double. Map rendering itself still needs integrated QA.

All 35 tests across those four suites passed. The web type check, ESLint on the changed screen test and translation parity also passed.
