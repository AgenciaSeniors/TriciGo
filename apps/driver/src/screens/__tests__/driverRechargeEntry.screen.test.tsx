// TG-120 D25. Entering the destination can recover an earlier payment.
// Only an explicit action in the driver app should ever start a new one.
import { Alert, Linking } from 'react-native';
import Toast from 'react-native-toast-message';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { paymentService } from '@tricigo/api/services/payment';
import { flush, getButton, getByText, getField, isDisabled, press, renderScreen, screenText, waitFor } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase, json, restRowsResponse } from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';
import { loadPendingRecharge, savePendingRecharge } from '@/lib/pendingRecharge';
import { useAuthStore } from '@/stores/auth.store';
import { useDriverStore } from '@/stores/driver.store';
import RechargeScreen from '../../../app/wallet/recharge';

const checkout = vi.hoisted(() => ({ present: vi.fn(), prewarm: vi.fn(), checkoutElement: null }));
vi.mock('@/components/NetopiaCheckout', () => ({
  useNetopiaCheckout: () => checkout,
  PaymentLoadingOverlay: () => null,
}));

const userId = 'd0000000-0000-4000-8000-000000000001';
const intentId = 'a0000000-0000-4000-8000-000000000002';

afterEach(() => {
  vi.restoreAllMocks();
  checkout.present.mockClear();
  checkout.prewarm.mockClear();
});

describe('TG-120 driver recharge entry', () => {
  it.each(['none', 'pending', 'completed'])('opens without paying when the previous intent is %s', async (status) => {
    const backend = installFakeSupabase();
    backend.onPath('/rest/v1/', emptyRestResponse);
    backend.onPath('/rest/v1/payment_intents', (req) =>
      restRowsResponse(req, [{ id: intentId, status, amount_cup: 10000 }]),
    );
    await backend.signIn({ id: userId });
    useAuthStore.setState({ user: { id: userId, role: 'driver' } as never, isAuthenticated: true });
    useDriverStore.setState({
      profile: { id: 'driver-tg120', user_id: userId, status: 'approved', is_financially_eligible: false } as never,
    });
    if (status !== 'none') await savePendingRecharge(intentId);
    const create = vi.spyOn(paymentService, 'createRechargeIntent').mockRejectedValue(new Error('Unexpected payment'));

    await renderScreen(RechargeScreen);
    await flush();

    expect(getField(tr('wallet.custom_amount_usd', { ns: 'driver' })).value).toBe('');
    expect(isDisabled(getButton(tr('wallet.pay_with_card', { ns: 'driver' })))).toBe(true);
    expect(create).not.toHaveBeenCalled();
    expect(checkout.prewarm).not.toHaveBeenCalled();
    expect(checkout.present).not.toHaveBeenCalled();

    const reads = backend.requests.filter((r) => r.path.startsWith('/rest/v1/payment_intents'));
    expect(reads).toHaveLength(status === 'none' ? 0 : 1);
    for (const read of reads) {
      expect(read.method).toBe('GET');
      expect(new URLSearchParams(read.path.split('?')[1]).get('id')).toBe(`eq.${intentId}`);
    }
    expect(await loadPendingRecharge()).toBe(status === 'pending' ? intentId : null);
  });

  it('says where to go when the page for paying from abroad does not open', async () => {
    const backend = installFakeSupabase();
    backend.onPath('/rest/v1/', emptyRestResponse);
    backend.onPath('/rest/v1/feature_flags', (req) => restRowsResponse(req, [{ value: true }]));
    await backend.signIn({ id: userId });
    useAuthStore.setState({ user: { id: userId, role: 'driver', phone: '+5350000002' } as never, isAuthenticated: true });
    const open = vi.spyOn(Linking, 'openURL').mockRejectedValue(new Error('no browser'));
    await renderScreen(RechargeScreen);
    await waitFor(() => getByText(tr('wallet.recharge_cuba_link')));
    await press(getByText(tr('wallet.recharge_cuba_link')));
    await flush();
    expect(open).toHaveBeenCalledWith('https://tricigo.com/recargar');
    expect(Toast.show).toHaveBeenLastCalledWith(expect.objectContaining({ type: 'error', text1: tr('wallet.recharge_page_open_failed') }));
    expect(screenText()).toContain('tricigo.com/recargar');
  });

  // TG-35: in person goes through support.
  async function openWithSupport(role: 'driver' | 'admin') {
    const backend = installFakeSupabase();
    backend.onPath('/rest/v1/', emptyRestResponse);
    backend.onPath('/rest/v1/feature_flags', (req) => restRowsResponse(req, [{ value: true }]));
    backend.onPath('/rest/v1/rpc/get_support_contact', () => json({ phone: '+5350000099' }));
    await backend.signIn({ id: userId });
    useAuthStore.setState({ user: { id: userId, role, phone: '+5350000002' } as never, isAuthenticated: true });
    await renderScreen(RechargeScreen);
    await waitFor(() => getByText(tr('wallet.recharge_in_person')));
    await flush();
  }

  it.each(['driver', 'admin'] as const)('a %s can ask support to top up in person, with the message written', async (role) => {
    const open = vi.spyOn(Linking, 'openURL').mockResolvedValue(true);
    await openWithSupport(role);
    await press(getByText(tr('wallet.recharge_support_link')));
    await flush();
    expect(open).toHaveBeenCalledTimes(1);
    expect(open).toHaveBeenCalledWith(
      `https://wa.me/5350000099?text=${encodeURIComponent(tr('wallet.recharge_in_person_message_driver'))}`);
  });

  it('calls support when nothing opens WhatsApp, and shows the number when it cannot call', async () => {
    const open = vi.spyOn(Linking, 'openURL').mockRejectedValue(new Error('nothing opens it'));
    await openWithSupport('driver');
    vi.mocked(Alert.alert).mockClear();
    await press(getByText(tr('wallet.recharge_support_link')));
    await flush();
    expect(open).toHaveBeenLastCalledWith('tel:+5350000099');
    expect(Alert.alert).toHaveBeenCalledWith(tr('wallet.recharge_support_link'), '+53 5000 0099');
  });
});
