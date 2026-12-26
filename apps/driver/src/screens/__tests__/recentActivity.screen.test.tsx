import { describe, expect, it } from 'vitest';
import { getButton, press, renderScreen, screenText } from '@tricigo/screen-test/dom';
import { RecentActivitySection, type TransactionWithAmount } from '@/components/earnings/RecentActivitySection';

// Fixed UTC instants exercise Cuba's date boundary and the extended summer time.
// Removing the hour or using the phone's zone must change what the driver reads.
describe('earnings movement timestamps (TG-111)', () => {
  it.each([
    ['2026-12-06T18:05:00Z', '6 dic, 14:05'],
    ['2026-12-07T02:05:00Z', '6 dic, 22:05'],
    ['2026-01-07T02:05:00Z', '6 ene, 21:05'],
  ])('%s is shown with a date and time in Cuba', async (created_at, expected) => {
    const tx: TransactionWithAmount = {
      id: 'tx-recharge', transaction_id: 'tx-recharge', created_at, kind: 'recharge',
      account_id: 'driver-wallet', account_type: 'tricicoin', net_amount: 371, leg_amounts: [371],
      txn_type: 'recharge', txn_status: 'posted', reference_category: null, ride_id: null,
      payment_intent_id: null, gift_note: null, description: null, gift_reversed: null,
    };
    await renderScreen(RecentActivitySection, {
      transactions: [tx], accountId: 'driver-wallet', loading: false, hasMore: false, onLoadMore: () => {},
    });
    await press(getButton('Movimientos'));

    expect(screenText()).toContain(expected);
    expect(screenText()).toContain('+371 CUP');
  });
});
