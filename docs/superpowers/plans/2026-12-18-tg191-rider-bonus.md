# TG-191 · Respect zero referral amounts on the rider profile

[Issue TG-191](https://edua56621636.atlassian.net/browse/TG-191) ·
[original reproduction](https://github.com/AgenciaSeniors/TriciGo/blob/f4b976e7870c500a237011c172cc54114380b2cb/docs/superpowers/plans/2026-12-18-tg13-rider-referrals.md#tg-191--zero-amounts-leave-a-positive-offer-visible).

## Scope

Prepare a display-only correction in the rider's Profile → Referrals.
An explicit zero must invalidate an advertised positive amount, including
on a focus refresh. Check the initial placeholder, the two independent
keys, a response arriving late, sharing and the confirmation message.
Keep actual rewards, eligibility and application of a code on the server.
Review the plan for money and access before implementation.

## Investigation

Run the existing referral controls on master and the two previously
recorded failure cases from #1562 in a disposable copy. Use synthetic
read results for loading, zero, missing and failed reads, check the text
at each step, and intercept share and confirmation locally. Compare with
the migration history before specifying what the screen can safely say.

## Baseline findings on 97b084b7

The two amounts have different audiences. The inviter sees the base reward.
The rider using a code sees the optional welcome reward. A valid invitation
and a successful application do not establish eligibility for a payment.

- `apps/client/app/profile/referral.tsx:49–76` starts at 500 and zero,
  turns read failures into null, uses parseInt and only stores positive
  values. The skeleton hides the code but leaves the 500 offer visible.
  An older refresh can still set the amounts after a newer one has finished.
- Lines 105–107 and 126 send unconditional promises to the share sheet
  and the success toast. Lines 212–225 show the two offers. Historical
  rows at line 157 use their own amounts and must stay independent.
- `packages/api/src/services/wallet.service.ts:517–525` returns a string
  for a present value (including "0"), null for a missing or null value
  and throws on read failure. The current catch loses this distinction.
- `packages/api/src/services/referral.service.ts` defines the 500/0
  defaults. Migration 00666 accepts zero and rejects fractional or
  out-of-range writes. A zero on a driver override means inheritance.
  Neither driver override is a rider key.
- For the rider's first eligible ride, inspect migration 00477 lines
  87–94 and 141–145 together. A nonpositive converted base returns before
  the welcome leg. The 00483 and 00615 driver changes are separate.
  The 00631 and 00658 checks further constrain eligibility. Do not infer
  a guaranteed reward from a positive setting. This is repository evidence,
  not a query of the deployed functions.

## Proposed change after approval

1. In the rider profile keep one display snapshot for the two amounts.
   Start with no offer. Reuse the two existing getConfigValue reads, with
   separate handling of rejected and fulfilled requests. Treat a successful
   null as the documented default for that field. Validate a complete
   nonnegative integer up to 2147483647. Reject blank strings, partial
   numbers, negative values, fractions, nonfinite and oversized amounts.
   Do not use a truthiness fallback or parseInt on a prefix. No extra
   client queries, privileged reads or changes to the shared parser.
2. Invalidate the previous amount snapshot when a fresh read starts.
   Associate the result with the current rider and request generation.
   Only the latest generation of this mounted rider may install the pair,
   including when reads overlap on mount, refocus, foreground, manual
   refresh or post-application refresh. Invalidate on identity change and
   unmount. A failed read must not restore an earlier offer. Keep the
   amount guard separate from code application, history and their errors.
   Coordinate any future whole-screen ordering change with TG-192/193.
3. Keep sharing and copying a valid code available without promising
   money. Show the existing formatted inviter hint only for a confirmed
   positive base. Show the existing welcome hint only to an eligible
   screen (no applied code) with positive base and welcome values.
   With unknown or disabled base, suppress both offers pending review
   of the mixed case below. With a positive base and failed welcome read,
   keep only the inviter hint. Preserve the existing TriciCoin formatter
   and each historical amount, status and date.
4. Use neutral, rider-specific copy in the share payload and success
   confirmation when the welcome offer cannot be established. Preserve
   the exact code and https://tricigo.com/refer/{{code}} destination.
   A neutral confirmation only establishes that the code was accepted.
   Keep the existing positive case covered. Do not mutate shared strings
   used by driver, deferred links or `apps/client/app/refer/[code].tsx`.
   Add any necessary keys only to the three common.json catalogs under
   `packages/i18n/src/locales/{es,en,pt}` and check parity. Check that
   any pending submit cannot reuse the pre-refresh welcome promise.
5. Promote the reproductions to screen assertions after approval. Coordinate
   with #1562 before selecting the file. If its helper has landed, extend
   `apps/client/src/screens/__tests__/riderReferralFlow.screen.test.tsx`.
   Otherwise use a separate focused amount test with local fixtures on
   master. Do not cherry-pick unrelated QA work or amend another machine's PR.

### Acceptance cases

| Reader result | Expected rider-facing behavior |
| --- | --- |
| Loading or base read rejected | No speculative reward. Continue to show the code when available. |
| Successful empty results | Use 500 for a missing base and zero for missing welcome. |
| 0 or "0" for both | No 500, stale number, reward promise in the invitation or promise in the confirmation. |
| 750 / 125 → 650 / 0 | Update the inviter hint to 650 and remove only the welcome offer. |
| 750 / 125 → 0 / 0 → 600 / 90 | Clear both and then show the new pair. Preserve independent history. |
| 0 / 125 | No base offer. Proposed conservative behavior is to withhold the welcome promise as well. |
| Older 825 / 100 completes after current 0 / 0 | Neither old figure reappears. Repeat with an earlier failure and after remount. |
| Invalid data or transport failure | Keep unknown distinct from zero and from a successful absence. Do not retain the prior amount. |
| Share and apply | Assert exact localized payload, one link, one submission and the appropriate toast in es/en/pt. Dismissed sharing sends nothing. |

### Limits and review questions

- Confirm the intended wording when base is zero and welcome is positive.
  The current rider trigger returns early. Any decision to pay welcome
  independently belongs to Eduardo and a separate backend proposal.
- Check whether the edge cases of an absent row, a null value and a failed
  read need different copy. The existing service cannot distinguish an
  absent row from a JSON null. The proposal follows the existing defaults
  only for a successful read. Avoid presenting an amount on failure.
- The changes cannot grant a bonus. Self-referral, duplicate attempts,
  eligibility, identity checks and ledger idempotency remain server-owned.
  Do not change the apply RPC, wallets, permissions, history, driver display
  (TG-195), panel behavior (TG-190) or any database function. No native
  dependency or build change is expected. Confirm this against the final diff.
- On Android and iOS with approved test fixtures, verify reopening, changing
  language, losing connectivity and background → foreground. Inspect the
  share preview and dismiss it. Check history with a previously earned
  bonus. Automated fixtures do not validate the device, payout or network.

## Verification commands for the reviewer

From the plan worktree with workspace dependencies installed, the following
files and tests exist on the base. The screen probes are separate.

```sh
sed -n '49,84p;100,138p;205,229p' apps/client/app/profile/referral.tsx
sed -n '517,525p' packages/api/src/services/wallet.service.ts
sed -n '75,124p' packages/api/src/services/referral.service.ts
sed -n '87,94p;140,146p' supabase/migrations/00477_referral_welcome_bonus.sql
git grep -n 'trg_referral_reward_on_complete' -- supabase/migrations
git grep -n 'referral_share_message\|referral_success_message' -- apps/client apps/driver
pnpm --filter @tricigo/client exec vitest run referralDates.screen referralLinkToast.screen referralErrorText.test --maxWorkers=2
pnpm check:i18n
```

Eight tests passed in three files in a disposable archive of the base.
The additional investigation used the seven passing screen cases from
[#1562 at f4b976e7](https://github.com/AgenciaSeniors/TriciGo/blob/f4b976e7870c500a237011c172cc54114380b2cb/apps/client/src/screens/__tests__/riderReferralFlow.screen.test.tsx).
The combined run had 14 failing assertions and ten passing cases. These
are observations about the unchanged application and proposed behavior.
The count includes multiple variants of one defect.

To reproduce in a disposable checkout, copy that file into the same
directory as `tg191Readout.screen.test.tsx`. Append the following
investigation cases and run
`pnpm --filter @tricigo/client exec vitest run tg191Readout.screen --reporter=verbose`.
The share spy returns dismissal, and the application response is synthetic.
The existing harness initializes only simulated HTTP. No real invitation
or balance is needed.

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

import { Share } from 'react-native';

it('does not advertise 500 while the rider code is pending', async () => {
  let done!: (r: Response) => void;
  const waiting = new Promise<Response>(resolve => { done = resolve; });
  backend.onPath(codePath, async () => (await waiting).clone());
  serveAmounts(0, 0);
  await renderScreen(ReferralScreen);
  const loadingCopy = screenText();
  await act(async () => done(json(myCode)));
  await waitFor(() => getByText(myCode));
  expect(loadingCopy).not.toContain(tr('profile.referral_share_help', { bonus: '500 TriciCoin' }));
});

it.each(['es','en','pt'])('does not promise the recipient a disabled welcome bonus in a %s invitation', async language => {
  const { i18n } = await import('@tricigo/i18n');
  await i18n.changeLanguage(language);
  const spy = vi.spyOn(Share, 'share').mockResolvedValue({ action: Share.dismissedAction });
  try {
    serveAmounts(0, 0);
    await open();
    await press(getButton(i18n.t('common:profile.referral_share')));
    const message = spy.mock.calls[0]![0].message!;
    expect(message).toContain('https://tricigo.com/refer/' + myCode);
    expect(message).not.toMatch(/bono|bonus|bônus/i);
  } finally {
    spy.mockRestore();
    await i18n.changeLanguage('es');
  }
});

it('confirms an application without promising a disabled welcome bonus', async () => {
  serveAmounts(0, 0);
  await open();
  backend.onPath(applyPath, () => { applied = true; return json(incoming.id); });
  await typeInto(getField(placeholder), friendCode);
  await press(getButton(send));
  await waitFor(() => getByText(accepted));
  expect(applications()).toHaveLength(1);
  const toast = vi.mocked(Toast.show).mock.calls.at(-1)![0]!;
  expect(toast.type).toBe('success');
  expect(toast.text2).not.toMatch(/bono|bonus|bônus/i);
});

it.each([0, '0'])('keeps an explicit zero distinct from a missing value (%j)', async value => {
  backend.onPath('/rest/v1/platform_config', req => restRowsResponse(req, [{value}]));
  await open();
  expect(screenText()).not.toContain(tr('profile.referral_share_help', { bonus: '500 TriciCoin' }));
});

it('keeps the default for an absent base key after a successful empty read', async () => {
  backend.onPath('/rest/v1/platform_config', req => restRowsResponse(req, []));
  await open();
  expect(screenText()).toContain(tr('profile.referral_share_help', { bonus: '500 TriciCoin' }));
});

it('does not restore an old bonus when the previous refresh finishes last', async () => {
  await open();
  let finish!: (response: Response) => void;
  const pending = new Promise<Response>(resolve => { finish = resolve; });
  backend.onPath(codePath, async () => (await pending).clone());
  serveAmounts(825, 100);
  await refresh();
  backend.onPath(codePath, () => json(myCode));
  serveAmounts(0, 0);
  await refresh();
  await act(async () => finish(json('OLDVALUE')));
  await flush();
  expect(screenText()).not.toContain(tr('profile.referral_share_help', { bonus: '825 TriciCoin' }));
});

it('shows a new positive reward after zero', async () => {
  serveAmounts(0, 0);
  await open();
  serveAmounts(600, 90);
  await refresh();
  expect(screenText()).toContain(tr('profile.referral_share_help', { bonus: '600 TriciCoin' }));
  expect(screenText()).toContain(tr('profile.referral_welcome_bonus_note_rider', { bonus: '90 TriciCoin' }));
});

it('does not advertise the previous reward after an unsuccessful config read', async () => {
  await open();
  backend.onPath('/rest/v1/platform_config', failed);
  invitations = history;
  await refresh();
  expect(screenText()).toContain(tr('profile.referral_history'));
  expect(screenText()).not.toContain(tr('profile.referral_share_help', { bonus: '750 TriciCoin' }));
});

it('does not keep the old welcome amount alone after a refresh', async () => {
  await open();
  serveAmounts(650, 0);
  await refresh();
  expect(screenText()).toContain(tr('profile.referral_share_help', { bonus: '650 TriciCoin' }));
  expect(screenText()).not.toContain(tr('profile.referral_welcome_bonus_note_rider', { bonus: '125 TriciCoin' }));
});

it('does not guarantee welcome credit when the rider base is disabled', async () => {
  serveAmounts(0, 125);
  await open();
  expect(screenText()).not.toContain(tr('profile.referral_welcome_bonus_note_rider', { bonus: '125 TriciCoin' }));
});

it('keeps the inviter amount when the optional welcome amount is off', async () => {
  serveAmounts(750, 0);
  await open();
  expect(screenText()).toContain(tr('profile.referral_share_help', { bonus: '750 TriciCoin' }));
  expect(screenText()).not.toContain(tr('profile.referral_welcome_bonus_note_rider', { bonus: '125 TriciCoin' }));
  expect(applications()).toHaveLength(0);
});

it('does not reuse a previous amount after the base key is removed', async () => {
  await open();
  backend.onPath('/rest/v1/platform_config', req => restRowsResponse(req, []));
  invitations = history;
  await refresh();
  expect(screenText()).toContain(tr('profile.referral_history'));
  expect(screenText()).toContain(tr('profile.referral_share_help', { bonus: '500 TriciCoin' }));
});
```

After approval, run the promoted cases red against the original component
and green against the change. Rerun the client suite, lint, type checking,
translation parity and the applicable reviewer agents. The implementation
needs separate code review by the opposite model before it can be released.

## Plan review

Work ID `tg191-rider-bonus-plan`. Pending independent money and access review.
No verdict was issued. The personal cross-review runner and Claude Code
are unavailable in this environment. No implementation has begun.

To resume, check Jira and this branch for a current reservation first.
On a machine with the personal runner installed, prepare a short note
outside the worktree with the observations and review questions above.
Use the same work ID and follow the repository cross-plan skill.

```sh
node scripts/cross-review-tricigo.mjs runner --caller codex
node scripts/cross-review-tricigo.mjs context --caller codex --kind plan \
  --work-id tg191-rider-bonus-plan --areas money,access \
  --plan-file docs/superpowers/plans/2026-12-18-tg191-rider-bonus.md \
  --note ../tg191-note.md --out ../tg191-context.md
```

Run the printed start and wait commands, record the actual verdict and
address any findings before proceeding.
