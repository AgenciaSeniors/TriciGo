# TG-15 · Passenger segments and CSV export

Section 3 covers the panel's segment lists and download. Service tests already
cover paging in isolation. Use the real Segments page, services, translations
and CSV writer. Stub HTTP and the browser's download boundary only, with invented
passenger and city data. Keep campaigns and the visual redesign outside this work.

## Plan

1. Verify the six named groups use their own counts and request the right segment
   even after a province has been selected. Check the empty list and export button.
2. Change province or group with an earlier request in flight. Verify stale rows
   cannot replace the current list and clearing the selection disables export.
3. Open a later table page and export a complete province across the 1,000-row
   boundary. Inspect the actual CSV bytes, column order, special characters,
   missing fields and all three marketing consent labels. Check the filter on
   every page and verify the download has no internal IDs.
4. Fail a later export page. Check for a useful error, no partial download and
   a retry from the first page. Check a refused list request and recovery.
5. Compare the same tests in two isolated archives of master, introducing
   deliberate regressions in one only. Run the full panel suite, type checking,
   lint, i18n and review area checks. Document independent findings separately.

## Limits

Only screen tests and QA documentation change. No live database, real accounts,
campaign actions or external files are involved. The server decides membership,
email eligibility and permissions. Those checks and actual device downloads
remain outside the scope of these local tests.

## Separate finding · TG-178

On the untouched panel at `97b084b7`, a missing segment RPC shows a generic
server error. Section 00707 in `CLAUDE.md` describes a specific message for this
case. In `packages/api/src/services/campaign.service.ts`, the service turns
`PGRST202` into `SEGMENTS_UNAVAILABLE` with status 503. The page calls
`getErrorMessage` from `packages/utils/src/errors.ts`, which replaces messages
for statuses of 500 or higher.

To reproduce in a disposable checkout, save the following as
`apps/admin/src/screens/__tests__/tg15Missing.screen.test.tsx` and run
`pnpm --filter @tricigo/admin exec vitest run tg15Missing.screen`.

```tsx
import { expect, it } from 'vitest';
import { renderScreen, screenText } from '@tricigo/screen-test/dom';
import { installFakeSupabase, json } from '@tricigo/screen-test/fakeSupabase';
import Segments from '@/app/segments/page';
import { AdminToastProvider } from '@/components/ui/AdminToast';

it('shows the segment-specific message when the RPC is unavailable', async () => {
  const backend = installFakeSupabase();
  backend.onPath('/rest/v1/cities', () => json([]));
  backend.onPath('/rest/v1/rpc/admin_segment_counts', () =>
    json({ code: 'PGRST202', message: 'Function not available' }, { status: 404 }));
  await renderScreen(() => <AdminToastProvider><Segments /></AdminToastProvider>);
  expect(screenText()).toContain('Los segmentos todavía no están disponibles. Intenta de nuevo más tarde.');
});
```

The isolated run failed one assertion. The following are the relevant messages.

```text
Expected: Los segmentos todavía no están disponibles. Intenta de nuevo más tarde.
Received: Error del servidor. Intenta más tarde.
```

The synthetic response does not indicate an outage on any deployment. This
reproduction stays outside the passing suite. The runtime change is pending.

## Evidence for the new suite

Run `pnpm --filter @tricigo/admin exec vitest run segmentExport.screen`.
All 12 cases passed in an archive of `97b084b7` with the new test added.
The identical test file failed all 12 cases in a second archive with these
deliberate regressions applied together.

| Cases | Deliberate regressions |
| ---: | --- |
| 6 | Retain a selected province when opening any named group. |
| 3 | Accept late province counts and lists after switching or clearing the selection. |
| 1 | Replace the list refusal with a generic error. |
| 2 | Drop the province during download and enable the export button while busy. |

The success case starts on table page two, reads both export pages and inspects
the in-memory CSV for 1,001 synthetic passengers. The failure case rejects the
second page, observes no file and repeats both requests on retry.

On the branch all 12 cases passed. The full panel suite passed 776 tests in 51
files with `pnpm --filter @tricigo/admin exec vitest run --maxWorkers=2`.
Admin type checking and `pnpm check:i18n` passed. Admin lint reported zero
errors and 16 warnings in unchanged files.


The branch passed 776 tests across 51 files with two workers. Type checking
and translation checks passed. Lint reported 16 existing warnings and no errors.
