# TG-13 item 10 — Rider referral screen

## Scope and plan

Start at `apps/client/app/profile/referral.tsx` on the QA branch at `a4797791`, based on master `97b084b7`. Existing screen coverage checks the Cuba calendar day, a missing code and the deep-link notice. This pass concerns the in-app profile screen only.

1. Exercise the real screen and services against synthetic Supabase HTTP responses. Check the personal code, configurable bonus text, empty history and the status and amount for each invitation. Keep the rider's own history separate from the code they entered.
2. Exercise refusal codes P0001–P0004, correcting an invalid code and applying a code successfully. Confirm that the request sends just the normalized code and that the accepted state survives a refresh. Include the own-code refusal and a second tap while the first call is pending. A simulated refusal tests the UI response only. The server remains responsible for preventing self-referrals and repeat rewards.
3. Fail the initial load, restore connectivity and exercise manual retry. Probe automatic recovery, changing configuration and partial read failures separately. Keep reproducible defects outside the passing suite for review.
4. Introduce regressions only in a disposable copy. Verify the original with focused and full client tests, type checks, lint and translation checks.

The route and its referral and wallet services classify as money. The auth store classifies as access. The new test and plan do not trigger sensitive areas. Only these new files are in scope. No real code, clipboard, share action, payment, configuration change or live account is involved. Tests do not establish database effects or reward eligibility.

## Replaying the findings

Use a disposable checkout with the companion test `apps/client/src/screens/__tests__/riderReferralFlow.screen.test.tsx`. Append the relevant snippet to that file. Run `pnpm --filter @tricigo/client exec vitest run --maxWorkers=2 riderReferralFlow.screen`. The snippets rely on the file's synthetic rider and HTTP fixtures. Running all snippets together produced five failures alongside seven passing baseline cases. The probes stay out of the normal suite until the fixes are reviewed.

## TG-191 — Zero amounts leave a positive offer visible

`set_referral_amounts` in migration 00666 accepts zero. A zero welcome amount turns off the welcome bonus. In `apps/client/app/profile/referral.tsx` lines 68–71, both setters require a strictly positive amount. This preserves the initial 500 TriciCoin offer on a fresh load or the previous offer on a later refresh. The probes verify the text shown to riders. Actual payouts are outside this test.

```tsx
it('does not keep advertising positive amounts after a refresh returns zero', async () => {
  await open();
  const share = tr('profile.referral_share_help', { bonus: '750 TriciCoin' });
  const welcome = tr('profile.referral_welcome_bonus_note_rider', { bonus: '125 TriciCoin' });
  expect(screenText()).toContain(share);
  expect(screenText()).toContain(welcome);
  invitations = history;
  serveAmounts(0, 0);
  await refresh();
  expect(screenText()).toContain(tr('profile.referral_history'));
  expect([share, welcome].filter(note => screenText().includes(note))).toEqual([]);
});

it('does not advertise the fallback amount when the server explicitly returns zero', async () => {
  serveAmounts(0, 0);
  await open();
  expect(screenText()).not.toContain(tr('profile.referral_share_help', { bonus: '500 TriciCoin' }));
});
```

The fresh screen advertised 500 TriciCoin. The refreshed screen picked up new history while continuing to advertise 750 and 125 TriciCoin. Verify that explicit zero is handled separately from a missing value and that no positive amount remains visible.

## TG-192 — A successful focus refresh leaves the error visible

Fail the personal code request during mounting, restore it and trigger focus. `fetchData` in `apps/client/app/profile/referral.tsx` lines 55–76 sets the error on failure. Only the manual retry handler clears it.

```tsx
it('clears a previous loading error after a successful focus refresh', async () => {
  backend.onPath(codePath, failed);
  await renderScreen(ReferralScreen);
  await waitFor(() => getButton(tr('retry')));
  const recovered = vi.fn(() => json(myCode));
  backend.onPath(codePath, recovered);
  await refresh();
  expect(recovered).toHaveBeenCalled();
  const automatic = screenText().includes(myCode);
  if (!automatic) await press(getButton(tr('retry')));
  await waitFor(() => getByText(myCode));
  expect(automatic).toBe(true);
});
```

The new handler returned a personal code on focus. The automatic visibility check returned false. Manual retry with the same response displayed the code.

## TG-193 — Failed reads after a successful application

The two cases below return an ID from the simulated `apply_referral_code` RPC, then interrupt different reads. They do not simulate a second successful application or any credit.

1. **Status read fails.** The new row loads by ID and the success notice appears. The following status request filtered by `referee_id` fails. In `packages/api/src/services/referral.service.ts` lines 266–273, `hasBeenReferred` treats missing data as false even on error. The screen replaces the known success at line 128 with this false value at line 67. The probe found one Apply button where it expected none.
2. **Initial row read fails.** The lookup by the newly returned ID fails in `applyReferralCode` lines 171–177. The screen reports an error. A simulated second press repeats the RPC and receives P0003. Focus then retrieves the accepted state. The probe recorded two attempts, an initial error and no accepted state before focus.

```tsx
it('keeps an accepted code when its subsequent status read fails', async () => {
  await open();
  backend.onPath(applyPath, () => json(incoming.id));
  backend.onPath(rowsPath, req => {
    if (req.path.includes('referee_id=eq.')) return failed();
    return restRowsResponse(req, req.path.includes(`id=eq.${incoming.id}`) ? [incoming] : []);
  });
  await typeInto(getField(placeholder), friendCode);
  await press(getButton(send));
  expect(Toast.show).toHaveBeenCalledWith(expect.objectContaining({ type: 'success' }));
  await flush();
  expect(applications()).toEqual([{ p_code: friendCode }]);
  expect(queryAllButtons(send)).toHaveLength(0);
  expect(screenText()).toContain(accepted);
});

it('reconciles an accepted code when only the receipt read fails', async () => {
  await open();
  let attempts = 0;
  backend.onPath(applyPath, () => {
    if (++attempts === 1) return json(incoming.id);
    return json({ code: 'P0003', message: 'Already used' }, { status: 400 });
  });
  backend.onPath(rowsPath, req => {
    if (req.path.includes(`id=eq.${incoming.id}`)) return failed();
    return restRowsResponse(req, req.path.includes('referee_id=eq.') ? [{ id: incoming.id }] : []);
  });
  await typeInto(getField(placeholder), friendCode);
  await press(getButton(send));
  const first = vi.mocked(Toast.show).mock.calls.at(-1)?.[0]?.type;
  if (queryAllButtons(send).length) {
    await press(getButton(send));
    expect(vi.mocked(Toast.show).mock.calls.at(-1)?.[0]?.text2).toBe(tr('profile.referral_error_already_used'));
  }
  const beforeFocus = screenText().includes(accepted);
  await refresh();
  expect(screenText()).toContain(accepted);
  expect({ first, attempts, beforeFocus }).toEqual({ first: 'success', attempts: 1, beforeFocus: true });
});
```

For review, distinguish a rejected application from an unavailable follow-up read. After a successful response the rider should be able to recover the confirmed status without repeating the write. Keep the server authoritative for all eligibility and reward decisions.

## Validation

- In a disposable client copy, removing history, disabling manual retry, substituting an incorrect refusal message and ignoring the incoming referral status failed all seven new tests. Clearing history alone failed the two history checks.
- Original runtime, `pnpm --filter @tricigo/client exec vitest run --maxWorkers=2 riderReferralFlow.screen referralDates.screen referralErrorText.test referralLinkToast.screen`, passed all 15 tests in four files.
- Client `check-types` and repository `check:i18n` passed. Client lint reported zero errors and 63 warnings outside the new test.
- The full client suite, `pnpm --filter @tricigo/client exec vitest run --maxWorkers=2`, passed all 1,924 tests across 194 files.
- The three findings were added to the automated section of `docs/qa/bugs-rondas.md`. The classifier reported no sensitive changes for the new tests, plan or QA log.
