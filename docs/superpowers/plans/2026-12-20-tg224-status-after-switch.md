# TG-224 · Keep support status changes with their own ticket

[Redesign handoff](https://edua56621636.atlassian.net/browse/TG-224?focusedCommentId=11921) · [Independent continuation](https://edua56621636.atlassian.net/browse/TG-224?focusedCommentId=13792)

**Access and money plan review pending.** The TG-155 implementation named in Jira was unavailable on the remote during this check. Run this against the actual candidate before writing another implementation. The previous [#1618](https://github.com/AgenciaSeniors/TriciGo/pull/1618) checks a late reply while the original ticket stays selected. These cases also change selection, fail the later close or close another ticket.

Use only the **new TG-155 redesign** and its current ticket list, detail and feedback patterns. Run the behavioral checks against that candidate first. Adapt selectors to its accessible labels where necessary. Do not copy an older screen or rebuild the redesign from this baseline.

## Acceptance and proposed scope

1. In `apps/admin/src/app/support/page.tsx`, inspect how the redesign tracks confirmed status changes per ticket. Capture the ticket's revision before sending the reply. A later **confirmed** close or resolution of the same ticket supersedes the earlier status on both the row and detail. Keep the message, draft cleanup, toast and one-send guard independent of the status decision.
2. A failed close, a selection change or a confirmed operation on a different ticket must not invalidate a successful reply. Advancing a counter on every click or keeping one global sequence would break these controls. Keep the existing stale-write refresh and per-ticket draft and history protections. Clear any in-memory bookkeeping with the page.
3. Keep `caseOpsService`, `supportService`, expected-status payloads, capabilities and database policy unchanged. Do not send corrective writes. The tests use a synthetic operator with in-memory HTTP. No live ticket or user data is needed.
4. Run the original selected-ticket probes and the four cases below before accepting the redesign. Extend its own tests after plan approval. Check both selections, duplicate messages and stale responses. Repeat with approved test roles in an isolated environment before closing the issue.

## Verification commands for the reviewer

In a disposable checkout with dependencies, run the passing baseline first. The script copies the existing test helpers to a temporary file, imports only the two baseline regression cases from the pinned QA report, then adds the cases below. It leaves the page, services and original tests untouched.

```bash
set -euo pipefail
plan=docs/superpowers/plans/2026-12-20-tg224-status-after-switch.md
pin=80e67e854bc11b1ffdcdb7f203abdd5759b49e9e
report=docs/superpowers/plans/2026-12-18-tg15-support-status-order.md
tests=apps/admin/src/screens/__tests__
probe="$tests/tg224Order.screen.test.tsx"
git cat-file -e "$pin" 2>/dev/null || git fetch --no-tags origin refs/pull/1618/head
test ! -e "$probe"
run() {
  (cd apps/admin && ../../node_modules/.bin/vitest run --no-cache --maxWorkers=1 "$@")
}
run supportSwitch supportDrafts
(set -C; cat "$tests/supportSwitch.screen.test.tsx" >"$probe")
trap 'rm -f "$probe"' EXIT
append() {
  awk '/^```tsx$/{p=1;next} /^```$/{p=0} p' >>"$probe"
}
git show "$pin:$report" | append
append <"$plan"
run tg224Order -t 'earlier reply returns last|status after switching'
```

```tsx
it.each(['closed', 'resolved', 'other-ticket', 'failed-close'] as const)(
  'status after switching: %s', async mode => {
    const same = mode === 'closed' || mode === 'resolved';
    const late = deferred();
    backend.onPath('/rest/v1/rpc/ops_reply_ticket', () => late.promise);
    backend.onPath('/rest/v1/rpc/ops_update_ticket', () => mode === 'failed-close'
      ? json({ message: 'Unavailable' }, { status: 400 }) : json({ success: true }));
    if (same) {
      backend.onPath('/rest/v1/support_tickets', req => json(
        params(req).get('status') === 'eq.in_progress'
          ? ['A', 'B'].map(id => ({ ...ticket(id), status: 'in_progress' })) : [],
      ));
      panel.role = 'operator';
      await render();
      await press(getButton(label('filter_in_progress')));
      await select('A');
    } else {
      await openFirst('operator');
    }
    const row = (id: string) => getButton(new RegExp('Consulta ' + id)).textContent;
    const original = row('A');
    await typeInto(field(), 'Respuesta tardía para A');
    await press(send());
    await waitFor(() => expect(writes()).toHaveLength(1));
    if (mode === 'other-ticket') await select('B');
    await press(getButton(label(mode === 'resolved' ? 'btn_resolve' : 'btn_close')));
    await waitFor(() => expect(writes()).toHaveLength(2));
    if (mode !== 'failed-close') {
      await waitFor(() => expect(screenText()).toContain(label('toast_status_updated')));
    }
    if (mode !== 'other-ticket') await select('B');
    const confirmed = row('A');
    const other = row('B');
    if (same) expect(confirmed).toContain(tr('status_registry.support.' + mode, { ns: 'admin' }));
    else expect(confirmed).toBe(original);
    await act(async () => late.release(json({
      status: 'in_progress',
      message: { ...message('A', 'Respuesta tardía para A'), id: 'reply', is_admin: true },
    })));
    await waitFor(() => expect(screenText()).toContain(label('toast_sent')));
    expect(heading()).toContain('Consulta B');
    expect(row('B')).toBe(other);
    expect(count('Respuesta tardía para A')).toBe(0);
    expect(writes()).toHaveLength(2);
    if (same) expect(row('A')).toBe(confirmed);
    else expect(row('A')).toContain(tr('status_registry.support.in_progress', { ns: 'admin' }));
  },
);
```

## Local result on `757db753`

The existing supportSwitch and supportDrafts suites passed all 24 checks. Two controls in the six-case probe passed. When closing A failed, the earlier successful reply still advanced A to in progress. Closing B also left the earlier reply free to advance A. A blanket guard that discarded either response would be wrong.

The four remaining checks failed. The two original #1618 cases reverted the status and restored the action. Both new cases with B open reverted row A from closed or resolved to in progress. B remained selected, its status stayed unchanged and the late text did not appear in B. Each case recorded only the two intended calls. No test was run against the unpublished redesign.
