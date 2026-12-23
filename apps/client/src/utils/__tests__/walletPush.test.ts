import { describe, expect, it } from 'vitest';
import { walletNotificationRoute } from '../walletPush';

// TG-122: a gift opens on the movement it announces, whatever came after it.
describe('walletNotificationRoute', () => {
  it('opens a gift by its transfer, as a new visit each time', () => {
    const data = { type: 'wallet_credit', transfer_id: 'a0000000-0000-4000-8000-000000000001' };
    expect(walletNotificationRoute(data, 7)).toBe('/(tabs)/wallet?gift=a0000000-0000-4000-8000-000000000001&opened=7');
    expect(walletNotificationRoute({ transfer_id: 'a&b=c' }, 7)).toBe('/(tabs)/wallet?gift=a%26b%3Dc&opened=7');
  });

  it.each([[{ type: 'wallet_credit' }], [{ transfer_id: '' }], [{ transfer_id: 5 }], [null], [undefined]])('opens the tab for %j', (data) => {
    expect(walletNotificationRoute(data)).toBe('/(tabs)/wallet');
  });
});
