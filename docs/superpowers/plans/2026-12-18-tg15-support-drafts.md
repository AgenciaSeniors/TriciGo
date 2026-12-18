# TG-15 item 7 · Switching between two support tickets

1. Use the real support page and service with synthetic HTTP and two
   distinct fictional requesters. Check the subject, conversation and
   destination when a reply is started after the switch, for every role.
2. In a disposable test copy start the draft before changing selection.
   Observe the input, send control and intercepted request. Exercise
   delayed or failed message loading independently of draft handling.
3. Compare the passing cases against a temporary regression. Document
   discrepancies with a capture and the exact steps. Run the panel suite,
   types, lint and review checks.

Only test code and QA documentation are in scope. No server access,
messages to users, actual requests, permissions or support logic changes.
The screen calls caseOpsService. Implementation requires an independent
plan review for access and money, then a review of the code.

## Results

[Selected test output](2026-12-18-tg15-support-drafts.png), Linux,
Vitest and jsdom, 2026-12-18 at 11:52 UTC, master `071d86a1`.
HTTP was intercepted in memory. The capture shows the request fields
and detail text, with spacing adjusted. No evidence of real delivery.

The four controls in `supportDrafts.screen.test.tsx` pass for operator,
marketing, admin and super_admin. They select A, then B, start a new reply
in B, compare the single simulated request to B and reopen A. Changing
only the request destination to A in a temporary copy of the page made
all four fail. No active draft crosses a switch in the passing controls.

## TG-204

[High priority, wrong recipient risk](https://edua56621636.atlassian.net/browse/TG-204).
Open A, type without sending and switch to B. Wait for B's question.
The old draft remains and Send is enabled. Selection alone makes no write.
Clicking Send now passes B's ID and the text from A to the fake endpoint.
All four roles reproduced it. The page keeps a single reply string and
pairs it with the selected ticket in handleReply. Keep each draft tied to
its ticket and never allow another ticket to send it. Check both Enter
and the button in a controlled browser round. Until fixed, clear unsent
text before switching and check the recipient before replying.

## TG-205

[Medium priority, stale conversation](https://edua56621636.atlassian.net/browse/TG-205).
With operator, select A and then B. Let A's history arrive last, or return
a 503 for B after reading A. Either sequence leaves A's question under B's
heading. No draft is required. Separately, reply to A and switch to B
before receiving confirmation. The request targets A correctly, but the
confirmation appends the reply to B and changes the detail status while
B still appears open in the tray. These are display observations.

The selection changes before the history request finishes and its result
is accepted without checking the active ticket. A reply completion also
updates whichever detail is visible. Clear old content on selection, ignore
stale reads including A to B to A, and apply reply results only to their
own thread. Verify that B's draft survives completion of A's reply.

## Reproduction for the next review

In a disposable checkout of this branch with dependencies installed,
copy `apps/admin/src/screens/__tests__/supportDrafts.screen.test.tsx` to
`switchProbe.screen.test.tsx` in the same directory and append the block
below. Run `pnpm --filter @tricigo/admin exec vitest run switchProbe.screen`.
Before a fix expect four passing controls and seven failures. Keep the
copy out of the normal suite until the corresponding fixes are reviewed.

```tsx

it.each(roles)('%s does not carry a draft to a different requester', async role => {
  await openFirst(role);
  await typeInto(field(), 'Solo para A');
  await select('B');
  const draft = field().value;
  const enabled = !isDisabled(send());
  expect(writes()).toEqual([]);
  if (enabled) await press(send());
  expect({ draft, enabled, writes: writes() }).toEqual({ draft: '', enabled: false, writes: [] });
});

import { act } from 'react';
import { deferred } from './pagingFixture';

it('keeps the current thread when the first history read finishes last', async () => {
  panel.role = 'operator';
  const late = deferred();
  let started = false;
  backend.onPath('/rest/v1/ticket_messages', req => {
    if (params(req).get('ticket_id') === 'eq.B') return json([message('B')]);
    started = true;
    return late.promise;
  });
  await renderScreen(() => <AdminToastProvider><Support /></AdminToastProvider>);
  await press(await waitFor(() => getButton(/Consulta A/)));
  await waitFor(() => expect(started).toBe(true));
  await select('B');
  await act(async () => late.release(json([message('A')])));
  expect(writes()).toEqual([]);
  expect(screenText()).toContain('Pregunta B');
  expect(screenText()).not.toContain('Pregunta A');
});

it('does not keep the old conversation after a failed history read', async () => {
  await openFirst('operator');
  backend.onPath('/rest/v1/ticket_messages', () => json({ message: 'Fallo local' }, { status: 503 }));
  await press(getButton(/Consulta B/));
  await waitFor(() => expect(screenText()).toContain('Fallo local'));
  expect(writes()).toEqual([]);
  expect(screenText()).not.toContain('Pregunta A');
});

it('does not append a late reply from A to B', async () => {
  const late = deferred();
  backend.onPath('/rest/v1/rpc/ops_reply_ticket', () => late.promise);
  await openFirst('operator');
  await typeInto(field(), 'Respuesta para A');
  await press(send());
  await select('B');
  await act(async () => late.release(json({
    status: 'in_progress',
    message: { id: 'reply', ticket_id: 'A', message: 'Respuesta para A', is_admin: true, created_at: at },
  })));
  await waitFor(() => expect(screenText()).toContain(label('toast_sent')));
  expect(writes()).toEqual([
    ['POST', '/rest/v1/rpc/ops_reply_ticket', { p_ticket_id: 'A', p_message: 'Respuesta para A' }],
  ]);
  expect(screenText()).not.toContain('Respuesta para A');
});
```
