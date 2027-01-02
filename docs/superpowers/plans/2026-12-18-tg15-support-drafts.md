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

A further operator check isolated status updates after selection. Close A,
open B and then resolve A's pending request. The single mocked POST was
for A, yet the detail of B read closed and lost its Close button while the
tray still showed B open. Append this additional probe to the same copy.
With both blocks the result is four controls passing and eight probes
failing. The earlier capture covers the first seven probes.

```tsx

it('does not change the open ticket when closing the previous one finishes late', async () => {
  const late = deferred();
  backend.onPath('/rest/v1/rpc/ops_update_ticket', () => late.promise);
  await openFirst('operator');
  await press(getButton(label('btn_close')));
  await select('B');
  await act(async () => late.release(json({ success: true })));
  await waitFor(() => expect(screenText()).toContain(label('toast_status_updated')));
  expect(writes()).toEqual([
    ['POST', '/rest/v1/rpc/ops_update_ticket', {
      p_ticket_id: 'A', p_status: 'closed', p_expected_status: 'open',
    }],
  ]);
  expect(screenText()).toContain('Pregunta B');
  expect(isDisabled(getButton(label('btn_close')))).toBe(false);
});
```

## Proposed implementation for independent review

Scope: `apps/admin/src/app/support/page.tsx` and the two support screen
test files. Reuse the existing service and permission checks. Do not
change the RPCs, recipients, money, notifications or database. No draft
should be persisted to browser storage. Keep the change in one PR after
the required plan and implementation reviews.

1. Turn the eight probes into regression tests. Check that the draft and
   history cases fail independently. Include a switch from A to B and
   back to A with two reads of A, where the first returns last. Include
   switching filters, a slower link-selected ticket and the same ticket
   reopened. Keep the existing role checks and the fresh-reply controls.
2. Bind editor state to the selected ticket. Retain unsent text only in
   memory for that ticket during the mounted session. Use the same send
   guard for Enter and the button, pairing the active ticket with its
   own nonempty text. Protect against a second submit while pending.
   On success clear only the submitted draft if it has not changed.
   Preserve the original draft on failure. Keep a newer edit intact.
3. Keep message history scoped to the current selection. Invalidate the
   previous read immediately on every selection, filter change, deselection
   and unmount. Clear the old history and show the selected ticket's
   loading or error state. Check both selection and request order on
   success and failure. Ignore a link lookup if manual selection won.
   An unavailable history must not look like an empty conversation.
   Use existing translated states or add them in all three languages.
4. Capture the originating ticket and selection revision when replying,
   resolving or closing. Reconcile the tray by originating ID and update
   the detail only when still current. A late response must never close,
   clear or append to another thread. If the original ticket was reopened,
   refresh its latest server state without duplicating replies. Confirm
   that stale-action errors cannot dismiss an unrelated selection. Keep
   status checks and error handling on the server unchanged.
5. Run the focused tests and full panel suite. Recheck roles, empty
   drafts, whitespace, double submit, rapid switching and failure recovery
   in an isolated browser with synthetic data. A change in permissions,
   amount fields or the RPC contract is outside scope.

## Verification commands for the reviewer

Use a disposable checkout of this branch. The first command runs the
passing controls. The temporary copy below reproduces both blocks above
against the current page, without touching the original tests.

```sh
pnpm --filter @tricigo/admin exec vitest run supportDrafts.screen supportRoles.screen
tests=apps/admin/src/screens/__tests__
plan=docs/superpowers/plans/2026-12-18-tg15-support-drafts.md
cp "$tests/supportDrafts.screen.test.tsx" "$tests/switchProbe.screen.test.tsx"
awk '/^```tsx$/{copying=1;next} /^```$/{copying=0} copying' "$plan" >> "$tests/switchProbe.screen.test.tsx"
pnpm --filter @tricigo/admin exec vitest run switchProbe.screen
```

## Plan review

Independent review by Claude Code (the plan's author is Codex), 2026-12-18,
against `apps/admin/src/app/support/page.tsx` at master `9b421fa`.

Premises checked against the code, all hold:

- TG-204: the page kept one `reply` string and `handleReply` paired it with
  whatever ticket was selected. The Enter handler called `handleReply`
  while the button was disabled, so Enter could submit twice.
- TG-205: `openTicketDetail` accepted any history result without checking
  the selection, and on failure kept the previous ticket's messages.
  `handleReply` appended to whatever thread was shown.
  `handleStatusChange` compared against the `selected` captured when the
  click happened, so a late close of A changed B's detail. A stale-action
  error deselected whatever ticket was on screen.
- No server, RPC, recipient, permission or money change is needed. The
  RPC payloads in the tests stay identical to master.

Adaptations to the proposal:

- Step 4 asks to refresh a reopened ticket "without duplicating replies".
  The page reads the history again when the same ticket was reopened while
  the reply was pending, and also skips appending a message whose id is
  already shown. The test makes the second read include the reply and
  checks it appears once.
- The existing `support.messages_error` and `support.retry` keys are reused
  for the error state. Only `support.messages_loading` is new (es, en, pt).
- A link-selected ticket is ignored if any selection changed while it was
  loading, not only a manual one.
- The guard against a second submit is per ticket: a slow send for A does
  not block sending B's own draft.

Implementation in `claude/tg204-205-support-switch-n7356e`, tests in
`apps/admin/src/screens/__tests__/supportSwitch.screen.test.tsx`. Against
master 15 of the 18 tests fail; with the change all pass. Three mutations
(history read ignores order, late reply ignores selection, success clears
the draft unconditionally) each fail their own test. The code still needs the cross-review by Codex
before the PR leaves draft.
