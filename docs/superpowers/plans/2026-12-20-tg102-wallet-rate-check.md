# TG-102 · Reconcile the two displayed wallet rates

## Scope

Compare the passenger wallet balance and an ordinary payment of the
same absolute CUP amount with two distinct valid exchange rates. Check
the iOS and Expo web branches with local fixtures, then repeat with the
same rates and the existing no-rate controls. Preserve the full-balance
semantics from TG-111 and the recorded-rate behavior from TG-167. Do not
modify financial code, payment actions, balances, fees, notification
copy, storage or the source of either rate.

## Observed on 757db753

For an unbacked balance of 2,000 TriciCoin and a payment of the same
size, set the current confirmed rate to 1,000 CUP/USD. A stored migration
rate of 500 produces different USD equivalents in the same native view.

| Simulated platform | Stored rate | Balance subtitle | Payment caption |
| --- | --- | --- | --- |
| iOS and Android | 500 | ≈ $2.00 | ≈ -$4.00 |
| iOS and Android | 1,000 or missing | ≈ $2.00 | ≈ -$2.00 |
| Expo web | 500 | None | ≈ -$4.00 |
| Expo web | 1,000 or missing | None | ≈ -$2.00 |

This is a display inconsistency in [TG-102](https://edua56621636.atlassian.net/browse/TG-102).
The observations do not establish any error in a ledger entry, rate,
payment, or stored balance. The signs and separators are correct under
[D24](https://edua56621636.atlassian.net/browse/TG-102?focusedCommentId=13323).
The probe uses the actual Expo screen with synthetic HTTP in jsdom.
It does not cover a physical device or the separate Next.js wallet.

## Cause and proposed scope for review

In `apps/client/app/(tabs)/wallet.tsx`, the native CUP balance subtitle
uses `walletUsdBreakdown` with the confirmed exchange rate (around line
1472). Both transaction renderers prefer the migration rate (lines 545
and 1321). The Expo web balance card only shows TriciCoin in this
scenario. A positive USD-denominated balance follows another path and
must be covered separately.

The [TG-167 plan](2026-12-14-tg167-confirmed-rate.md) deliberately
kept migration-rate precedence for transaction captions. Its tests
already cover a stored rate without a confirmed rate. TG-102 requests
one rate per screen. Before changing precedence, have the money reviewer
check the following proposal against that existing contract.

1. Scope the change to the native passenger wallet in CUP mode. Use the
   same confirmed display rate for a present-day estimate of an ordinary
   payment as for the whole visible balance. Clearly distinguish a
   recorded transaction value from an estimate. If a historical caption
   must remain tied to the migration rate, suppress the conflicting
   estimate instead of repricing recorded amounts. Resolve this choice
   before changing the screen.
2. Preserve the stored rate fallback for captions when there is no
   confirmed rate. With neither rate, omit USD captions. Do not infer
   a rate from the balance or use a constant. Test refresh, loss of
   connectivity, a stale response after an account change and the first
   render while the rate is pending.
3. Preserve the original TriciCoin amount and sign, the protected share,
   held funds, the unchanged-value text for FX revaluations and positive
   USD-denominated balances. Retain the current layout and design tokens.
   Test these cases on both native branches and keep the Expo web
   controls separate. Verify the equivalent text with a screen reader
   and on a phone before release.
4. Make permanent coverage in
   `apps/client/src/screens/__tests__/confirmedRate.screen.test.tsx`
   match the approved semantics. Leave `packages/utils/src/currency.ts`,
   the rate cache, wallet reads and payment services unchanged. No new
   queries, payment previews, charges, transfers, limits or fees.

## Verification commands for the reviewer

Run the existing tests from the repository root.

```sh
(cd apps/client && pnpm exec vitest run --no-cache --maxWorkers=1 confirmedRate.screen currencyName.screen walletTab.screen)
printf '%s\n' 'apps/client/app/(tabs)/wallet.tsx' packages/utils/src/currency.ts packages/api/src/services/{wallet,exchange-rate,payment}.service.ts | node scripts/review-areas.mjs --stdin
```

For the diagnostic, use a disposable checkout. Append the block below
to a copy of `confirmedRate.screen.test.tsx` named
`tg102Probe.screen.test.tsx` in the same directory. Run
`pnpm --filter @tricigo/client exec vitest run --no-cache --maxWorkers=1 tg102Probe.screen -t "TG-102 same amount"`.
The two native cases with a different stored rate should fail. The four
other native cases and three Expo web controls should pass.

```tsx

it.each([
  ['ios', 500], ['ios', 1000], ['ios', null],
  ['android', 500], ['android', 1000], ['android', null],
  ['web', 500], ['web', 1000], ['web', null],
] as const)('TG-102 same amount on %s with stored %s and confirmed 1000', async (os, stored) => {
  (Platform as { OS: string }).OS = os;
  backend.onPath('/rest/v1/wallet_accounts', req => restRowsResponse(req, [
    { ...account, balance: 2000, unbacked_cup: 2000, migration_rate: stored },
  ]));
  backend.onPath('/rest/v1/rpc/get_my_wallet_transactions', () => json([
    { ...movement, ledger_entries: [{ account_id: ACCOUNT, amount: -2000 }] },
  ]));
  backend.onPath('/rest/v1/exchange_rates', req => restRowsResponse(req, [{ usd_cup_rate: 1000 }]));
  await renderScreen(WalletScreen);
  await waitFor(() => expect(screenText()).toContain('≈ -$'));
  expect(screenText()).toContain('2,000 TriciCoin');
  if (os === 'web') {
    expect(screenText()).not.toContain('≈ $2.00');
    expect(screenText()).toContain(stored === 500 ? '≈ -$4.00' : '≈ -$2.00');
    return;
  }
  await waitFor(() => expect(screenText()).toContain('≈ $2.00'));
  expect(screenText()).toContain('≈ -$2.00');
});
```

The diagnostic reproduced exactly these two failures and seven controls
on the base. The remaining 15 cases in the copied file were excluded by
the test name filter. No failing test was added to CI.
All 48 existing cases across the three suites above passed. Independent
money plan review remains pending. Any implementation needs separate
review before release.
