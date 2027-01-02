# TG-15 item 7 · Reply confirmation and a newer ticket status

## QA plan

1. Compare the parent of #1592 with the integrated page in an offline
   Chromium context. Use two synthetic tickets, one isolated context
   per role and case, and no real sign-in, API calls or notifications.
2. Check independent submissions to A and B while A is pending. Use
   screen tests with the real service and fake HTTP. Run against the
   previous page, then the integrated one.
3. Start A in progress. Hold its reply response until a subsequent
   close or resolution succeeds. Check both the row and detail. Reverse
   delivery order for a control. Provide a portable failing probe.
4. Leave implementation to the owner of the overlapping TG-155 work.
   Do not edit the support page, the RPCs or the redesign branch.

## Results on 2026-12-18

The draft and history fixes in #1592 are already in master. The open
question for the redesign is whether it keeps those guarantees **and**
prevents a stale reply from undoing a later status change on the same
ticket. The latter is [TG-224](https://edua56621636.atlassian.net/browse/TG-224).
The unpublished branch has not been tested.

| Offline Chromium 156, four simulated roles | Parent f9456756 | Integrated fe8bd99d |
| --- | ---: | ---: |
| Switch A to B with an unsent draft (button or Enter), delayed or failed history, delayed reply or delayed close | 24 failed | 24 passed |
| Type in B after switching, or close A after the reply arrives | 8 passed | 8 passed |
| Close or resolve A before the earlier reply arrives | 8 passed | 8 failed |

Chromium ran the support page with synthetic services in isolated offline
contexts at 1366 × 960. Roles were operator, marketing, admin and super_admin.
The screen tests use real client services with HTTP fixtures. No account,
server state, real delivery, device or deployed environment was verified.

The four new supportDrafts tests start B's send while A is still pending,
finish B first and check both destinations, both histories and a fresh
edit on B. All four fail with the parent page (B still says sending) and
pass on the integrated page. The other support tests remain in place.

## Same-ticket regression

Start A **in progress**. A reply leaves that status unchanged under
migration 00673. A later close can therefore succeed with expected
status in_progress while the client is still waiting for the reply.
Starting from open would introduce a different stale-write case.

1. Hold the response from ops_reply_ticket. Close A or resolve it.
2. Confirm the new state in both the row and the detail.
3. Deliver the earlier reply. The message should appear once and the
   newer status should remain. On fe8bd99d the old status replaces it
   and the action is available again. The two recorded requests include
   no attempt to reopen the ticket.

[Confirmed close](2026-12-18-tg15-support-confirmed.png) ·
[After the earlier reply arrives](2026-12-18-tg15-support-late.png)

In apps/admin/src/app/support/page.tsx on fe8bd99d, line 195 applies the
reply status even after line 224 applied a newer status for that id.
Selection checks protect the conversation but cannot order these writes.

## Portable check for the redesign

Run the supportDrafts and supportSwitch suites against the candidate page.
Retain the per-ticket drafts and submission guard, history retry and ordering,
manual selection over a delayed link, and confirmed message deduplication.
Check the additional same-ticket case below before accepting any replacement
for the status handling. Keep one implementation of the shared behavior.

In a disposable copy with #1592's tests, append the following block to
apps/admin/src/screens/__tests__/supportSwitch.screen.test.tsx and run
`pnpm --filter @tricigo/admin exec vitest run supportSwitch -t "earlier reply returns last"`.
Both cases pass with the parent page and fail with the integrated page.
Run these alongside the cross-ticket cases to avoid trading one failure for
another. Promote the two cases to the suite with the fix.

```tsx
it.each([
  ['closed', 'btn_close'],
  ['resolved', 'btn_resolve'],
] as const)('keeps %s when the earlier reply returns last', async (status, action) => {
  const late = deferred();
  backend.onPath('/rest/v1/support_tickets', req => json(
    params(req).get('status') === 'eq.in_progress' ? [{ ...ticket('A'), status: 'in_progress' }] : [],
  ));
  backend.onPath('/rest/v1/rpc/ops_reply_ticket', () => late.promise);
  backend.onPath('/rest/v1/rpc/ops_update_ticket', () => json({ success: true }));
  panel.role = 'operator';
  await render();
  await press(getButton(label('filter_in_progress')));
  await select('A');
  await typeInto(field(), 'Respuesta pendiente');
  await press(send());
  await waitFor(() => expect(writes()).toHaveLength(1));
  await press(getButton(label(action)));
  await waitFor(() => expect(screenText()).toContain(label('toast_status_updated')));
  expect(writes()).toEqual([
    ['POST', '/rest/v1/rpc/ops_reply_ticket', { p_ticket_id: 'A', p_message: 'Respuesta pendiente' }],
    ['POST', '/rest/v1/rpc/ops_update_ticket', {
      p_ticket_id: 'A', p_status: status, p_expected_status: 'in_progress',
    }],
  ]);
  const row = () => getButton(/Consulta A/).textContent;
  const confirmed = row();
  expect(queryAllButtons(label(action))).toHaveLength(0);
  await act(async () => late.release(json({
    status: 'in_progress',
    message: { ...message('A', 'Respuesta pendiente'), id: 'reply', is_admin: true },
  })));
  await waitFor(() => expect(count('Respuesta pendiente')).toBe(1));
  expect.soft(row()).toBe(confirmed);
  expect(queryAllButtons(label(action))).toHaveLength(0);
  expect(writes()).toHaveLength(2);
});
```
