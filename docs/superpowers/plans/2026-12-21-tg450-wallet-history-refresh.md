# TG-450 · Keep wallet history honest after a failed return

## Scope and acceptance

TG-43 R9-03 on `757db753eb238a9b4182af479222f184b8bc2e11`. A rider opens an empty wallet,
leaves the tab mounted and receives a gift. When only history fails on return, show
the new balance, a movements error and a retry action. Show the empty message only
after a successful empty response. Preserve visible rows and loaded pages during a
quiet refresh. Keep existing first-load, offline and filtered-list behavior.

This is a plan and a disposable reproduction. Obtain independent money plan review
before changing application code and a separate code review before delivery.

## Verification commands for the reviewer

Run from the repository root with dependencies available. The screen test uses fake
HTTP and a synthetic account. No device, payment, server or external account is needed.

```sh
git grep -nE 'takes\(|setLoadFailed|movementsRead|keepLoadedPages' -- 'apps/client/app/(tabs)/wallet.tsx'
(cd apps/client && ../../node_modules/.bin/vitest run --maxWorkers=1 src/screens/__tests__/walletTab.screen.test.tsx)
```

The following command adds a probe to a temporary copy of the existing fixture.
It should fail on the baseline only at the final assertion, after successful recovery.

```sh
(
set -eu
plan=docs/superpowers/plans/2026-12-21-tg450-wallet-history-refresh.md
cd apps/client
dir=src/screens/__tests__
probe=$(mktemp "$dir/tg450.XXXXXX")
mv "$probe" "$probe.screen.test.tsx"
probe="$probe.screen.test.tsx"
trap 'rm -f "$probe"' EXIT
cat "$dir/walletTab.screen.test.tsx" > "$probe"
sed -n '/^```tsx$/,/^```$/p' "../../$plan" | sed '1d;$d' >> "$probe"
../../node_modules/.bin/vitest run --no-cache --maxWorkers=1 "$probe" -t 'R9-03'
)
```

```tsx
import { refocusScreens } from '@tricigo/screen-test/expo-router';
import { logger } from '@tricigo/utils';

it('R9-03 reports a failed return after an empty history and recovers', async () => {
  const history = '/rest/v1/rpc/get_my_wallet_transactions';
  let balance = 0;
  backend.onPath('/rest/v1/wallet_accounts', req => restRowsResponse(req, [{ ...ACCOUNT, balance }]));
  backend.onPath(history, () => json([]));
  await renderScreen(WalletScreen);
  await waitFor(() => expect(screenText()).toContain(EMPTY_HISTORY));
  expect(screenText()).toContain('0 TriciCoin');
  expect(screenText()).not.toContain(MOVEMENTS_FAILED);

  const log = vi.spyOn(logger, 'error');
  balance = 200;
  backend.onPath(history, () => json({ code: '57014', message: 'unavailable' }, { status: 503 }));
  await act(async () => { refocusScreens(); });
  await waitFor(() => expect(log).toHaveBeenCalledWith('Error fetching wallet', expect.anything()));
  await waitFor(() => expect(screenText()).toContain('200 TriciCoin'));
  log.mockRestore();
  const failed = screenText();
  expect(failed).not.toContain(LAST_KNOWN);

  backend.onPath(history, () => json([{
    ...RIDE_PAYMENT, type: 'gift', reference_type: 'wallet_transfer', description: 'Regalo de prueba',
    ledger_entries: [{ account_id: ACCOUNT_ID, amount: 200 }],
  }]));
  await act(async () => { refocusScreens(); });
  await waitFor(() => expect(screenText()).toContain('Regalo de prueba'));
  expect(screenText()).not.toContain(EMPTY_HISTORY);
  expect(screenText()).not.toContain(MOVEMENTS_FAILED);
  expect({
    falseEmpty: failed.includes(EMPTY_HISTORY),
    failure: failed.includes(MOVEMENTS_FAILED),
    retry: failed.includes('Reintentar'),
  }).toEqual({ falseEmpty: false, failure: true, retry: true });
}, 30000);
```


## Evidence and diagnosis

All 25 existing wallet tab cases passed. The probe reached the final comparison with `falseEmpty=true`, `failure=false` and
`retry=false`. A real successful empty read preceded the 503. The balance changed from
0 to 200 without the stale-balance label. On the next focus the gift appeared. This
reproduces the report on a mounted screen in jsdom with fake HTTP. It is distinct
from opening offline (TG-150) and from excluding ledger rows (TG-122).

In `apps/client/app/(tabs)/wallet.tsx`, look at the rider tab below line 740.
The balance is accepted before the movements request. On failure the catch sets
`loadFailed` and keeps an accepted live balance. The empty renderer requires
`loadFailed && !movementsRead`. Once the first empty read succeeds, that test stays
false for this rider. Clearing `movementsRead` on every failure would also change the
gate for loading more pages. Simply removing the check would expose stale failures,
because the catch is guarded by account generation but does not order the error flag
against a newer successful history response.

## Implementation after plan review

1. In `apps/client/src/screens/__tests__/walletTab.screen.test.tsx` promote the probe
   to a regression. Assert the accessible retry button and use it to recover. Retain
   refocus recovery as a separate case. Use deferred responses to test both completion
   orders. Test the UI outcome independently of the diagnostic log spy.
2. In the rider tab of `apps/client/app/(tabs)/wallet.tsx` separate history freshness
   from the ever-loaded pagination flag. Record the outcome only for the current
   account generation and a relevant full history read. Track outcome ordering
   separately from the successful data sequence. A newer failure cannot discard
   useful older rows. An older empty success cannot certify freshness after a newer
   failure. A late error cannot replace a newer successful empty state. Reset on
   account change. A partial page, a skipped replacement that covers fewer pages,
   or a receipt error cannot certify or invalidate a complete history.
3. When the unfiltered list is empty and its refresh failed, reuse the existing
   localized movements failure and retry action. Preserve a confirmed empty
   history, the filter clear action, visible rows, offline balance fallback and
   reconnect behavior. A balance-only success does not clear the history warning.
   Keep the existing retry path and test its request count. Leave the legacy view,
   shared services, translations, account creation and checkout unchanged.

## Risks and exit checks

- Run the existing suite and the new cases on the fixed branch. Check the initial
  offline state, first movements failure, successful empty refresh, gift, failure
  followed by success, overlapping focus and foreground events in both orders,
  reconnect, pagination, account switch and filtering. A failure on an old account
  must never surface on a new account. Verify types and lint for the two files.
- Abuse case. Repeated taps on retry must never create a credit, send a gift or
  start a payment. Spy on the existing service in the screen test. Check that
  refresh only follows the existing account setup and read path. Do not add writes,
  alter ledger data or infer a movement from the balance.
- Repeat R9-03 on iOS and Android with a synthetic fixture and a local failure for
  history only. Check both focus and foreground, retry, the balance label and
  restored rows with large text and screen readers. Record the model, OS and SHA.
  The screen probe does not cover native behavior or a physical phone.
- Rerun the area classifier on planned paths and request an independent code review
  of the exact change. Reconcile other pending wallet work before testing together.
  A green documentation build does not close the defect.
