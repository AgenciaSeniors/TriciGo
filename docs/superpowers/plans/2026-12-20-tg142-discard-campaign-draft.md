# TG-142 · Discard an unsaved campaign safely

## Goal and boundary

[Decision D11](https://edua56621636.atlassian.net/browse/TG-142?focusedCommentId=13317)
settles the [open draft question in #1861](2026-12-20-tg142-picker-qa.md).
An operator closing a changed draft must have a chance to keep it. On
confirmed discard the next campaign starts with the original defaults.
This concerns the form at the top of `/campaigns` only. The row action
to cancel a scheduled campaign calls the server and stays separate.

## Evidence plan

Exercise the existing mass-send screen suite offline. Then use a
disposable copy of its harness to check a hidden schedule and validation
state, plus a delayed response while saving a scheduled campaign. Count
intercepted requests to distinguish form changes from actual submissions.
Use the findings to scope permanent regression tests and the reviewed
implementation. Do not change application behavior, access rules, audience
selection, price eligibility, notification delivery or shared dialogs.

## Observed on f60c0ff7

All source lines below refer to `apps/admin/src/app/campaigns/page.tsx`.

- The top button (488) only toggles visibility. The empty list (694)
  also offers a second **Nueva campaña** button. Closing does not call
  `resetForm` (235–247). Set a past time, try to schedule, then switch
  back to sending immediately. Close the changed form and reopen it.
  No warning appeared. The old name, time and validation error came
  back when switching to scheduled delivery. No create request occurred.
- While a scheduled create is waiting for a reply, only the submit button
  checks `sending` (664). Close, reopen, type a different name, then let
  the first create succeed. Lines 313–315 clear and close the form,
  losing the new draft. The probe recorded exactly one intercepted
  create and zero calls to send-campaign. It did not test a real delivery.

## Proposed implementation and acceptance

1. In the page, define one set of initial values for both reset and the
   changed check. Compare the ten editable fields at lines 115–127,
   including hidden selections. Empty strings, customer, new_users, push
   and send-now are the defaults. Preserve literal user text until
   discard. Returning all values to their defaults should close silently.
   Count neither list refreshes nor validation messages as edits.
2. Make both opening buttons use the same guarded entry. When already
   editing, the empty-list button must never reset a draft. A clean
   close calls `resetForm` and hides the form immediately. For changes,
   open a dedicated `AdminConfirmModal` with a stable cancel callback.
   Add ES/EN/PT copy to the campaigns namespace in
   `packages/i18n/src/locales/{es,en,pt}/admin.json`. Say what will be
   lost and distinguish discard from cancelling a saved campaign.
3. Back, Escape and backdrop keep **all** values and errors. Only explicit
   discard resets all ten fields and errors and closes the editor.
   Return focus to the top button. Do not share the row's `cancelTarget`
   or the recipient confirmation's `confirmOpen`. Back from that second
   dialog must still preserve the draft. Keep only one dialog active.
   Check focus and a refresh in the middle of confirmation.
4. Lock editing, dismissal, both opening buttons and repeat submission
   while a save is pending. Guard the handlers too. Cover the fields
   with a disabled fieldset during creation. Use the existing `sending`
   lifetime through refresh and immediate delivery to avoid reopening
   before the prior operation settles. Do not turn a local discard into
   a server cancellation. A rejected create keeps the original draft.
   A successful create resets once even if later delivery fails. Keep
   the existing warning about checking the list before retrying a send.
5. Add permanent screen cases to
   `apps/admin/src/screens/__tests__/massSends.screen.test.tsx` using
   its fake HTTP and the deferred helper. Exercise each field changed
   alone, all fields together, stale hidden city, hidden date, stale
   validation, rejected create and retry, pending success, double tap,
   and immediate vs scheduled submission. Assert no extra writes,
   recipient count, cancellation RPC or send from closing. Retest
   scheduled row cancellation and a promotion explicitly cleared.
   Verify narrow layout, keyboard operation and focus with synthetic
   data before an authenticated test-only panel round.

Roll back by reverting the page, locale additions and tests together.
No schema change or data repair is required. Never retry a previously
accepted create as a side effect of rollout or rollback.

## Verification commands for the reviewer

Use a disposable checkout at `f60c0ff7` with workspace dependencies and
the migration fixtures installed. Block outbound traffic. Run the
existing suites first. Then generate a **temporary** test from that
revision's fake harness. The last command is expected to fail on the
baseline. Do not commit the generated file or use this diagnostic as a
permanent test. The implementation needs independent positive assertions
for the new dialog and the actual reset after confirmation.

```sh
(cd apps/admin && ../../node_modules/.bin/vitest run --no-cache --maxWorkers=1 campaignPicker.screen massSends.screen riskyActions.screen)
python3 - <<'PY'
from pathlib import Path
p = Path('apps/admin/src/screens/__tests__')
s = (p / 'massSends.screen.test.tsx').read_text()
s = s[:s.index("describe('blog'")] + s[s.index("describe('campaigns'"):]
cut = s.index("  it('counts the audience and saves or sends nothing")
s = s[:cut] + """
  it('D11 clean control closes immediately and never submits', async () => {
    await open(CampaignsPage);
    await press(queryAllButtons('Nueva campaña')[0]!);
    await press(getButton(at('campaigns.cancel')));
    expect(dialog()).toBeNull();
    expect(queryAllButtons(at('campaigns.cancel'))).toHaveLength(0);
    expect(created).toHaveLength(0);
    expect(backend.calls('send-campaign')).toHaveLength(0);
  });

  it('D11 asks before dropping a changed draft with a hidden time', async () => {
    await open(CampaignsPage);
    await fill();
    const toggle = () => checkboxOf(at('campaigns.send_now'));
    const date = () => document.querySelector<HTMLInputElement>('input[type="datetime-local"]')!;
    await press(toggle());
    await typeInto(date(), '2021-06-05T12:00');
    await press(getButton(at('campaigns.schedule_btn')));
    expect(screenText()).toContain(at('campaigns.future_error'));
    await press(toggle());
    expect(date()).toBeNull();
    await press(getButton(at('campaigns.cancel')));
    const warned = !!dialog();
    if (!warned) {
      await press(queryAllButtons('Nueva campaña')[0]!);
      await press(toggle());
      expect(date().value).toBe('2021-06-05T12:00');
      expect(screenText()).toContain(at('campaigns.future_error'));
      expect(getField(at('campaigns.placeholder_name')).value).toBe('Vuelta');
    }
    expect(created).toHaveLength(0);
    expect(backend.calls('send-campaign')).toHaveLength(0);
    expect(warned).toBe(true);
  });

  it('D11 blocks closing the draft while creation is pending', async () => {
    const hold = deferred();
    backend.onPath('/rest/v1/rpc/admin_campaign_audience_count', () => json(57));
    backend.onPath('/rest/v1/campaigns', req => {
      if (req.method !== 'POST') return json([]);
      created.push(req.body);
      return hold.promise;
    });
    await open(CampaignsPage);
    await fill();
    await press(checkboxOf(at('campaigns.send_now')));
    await typeInto(document.querySelector<HTMLInputElement>('input[type="datetime-local"]')!,
      utcIsoToHavanaLocal(inMinutes(60)));
    const schedule = at('campaigns.schedule_btn');
    await press(getButton(schedule));
    await press(Array.from(dialog()!.querySelectorAll('button'))
      .find(b => b.textContent === schedule)!);
    expect(created).toHaveLength(1);
    const close = getButton(at('campaigns.cancel'));
    const locked = isDisabled(close);
    if (!locked) {
      await press(close);
      await press(queryAllButtons('Nueva campaña')[0]!);
      await typeInto(getField(at('campaigns.placeholder_name')), 'Second');
      expect(getField(at('campaigns.placeholder_name')).value).toBe('Second');
    }
    hold.release(json({ id: 'c-1' }, { status: 201 }));
    await waitFor(() => expect(queryAllButtons(at('campaigns.cancel'))).toHaveLength(0));
    await press(queryAllButtons('Nueva campaña')[0]!);
    expect(getField(at('campaigns.placeholder_name')).value).toBe('');
    expect(created).toHaveLength(1);
    expect(backend.calls('send-campaign')).toHaveLength(0);
    expect(locked).toBe(true);
  });
});
"""
s += "import { deferred } from './pagingFixture';\n"
s += "import { waitFor } from '@tricigo/screen-test/dom';\n"
with (p / 'discardProbe.screen.test.tsx').open('x') as f:
    f.write(s)
PY
(cd apps/admin && ../../node_modules/.bin/vitest run --no-cache --maxWorkers=1 discardProbe.screen -t D11)
```

All 50 existing tests passed locally. Clean close passed. The other
two probes reached the final assertions with `warned` and `locked`
both false. The harness supplies a synthetic super-admin role. These
results say nothing about live accounts, policies or delivery.

## Plan review

Pending independent review. The opposite-model runner was unavailable.
The page consumes `usePanelRole`, `useAdminUser` and `TestAccountsNote`
through `panel-read.service.ts` (access). Review those boundaries without
changing roles or account filtering. The code review for part A does
not cover D11. No implementation or review verdict is included.
