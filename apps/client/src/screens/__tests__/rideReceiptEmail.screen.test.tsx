// ============================================================
// "Enviar recibo por email" on the rider's end-of-ride screen (TG-3 D1).
//
// The button called send-email with the rider's session, which send-email
// refuses (401); the error was swallowed and the screen always said "Recibo
// enviado a tu email". It now asks send-ride-receipt and says "sent" only when
// that function answered { sent: true }.
// ============================================================
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import Toast from 'react-native-toast-message';
import { getButton, press, renderScreen, screenText, waitFor } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase, json, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';
import { i18n } from '@tricigo/i18n';
import { setOnlineStatus } from '@tricigo/api';
import { useAuthStore } from '@/stores/auth.store';
import { useRideStore } from '@/stores/ride.store';
import { RideCompleteView } from '@/components/RideCompleteView';

const RIDER = {
  id: '11111111-1111-4111-8111-111111111111',
  phone: '+5350000001',
  full_name: 'Pasajera Prueba',
  role: 'customer',
  level: 'bronce',
  is_active: true,
  email: 'pasajera@example.com',
  avatar_url: null,
} as const;
const RIDE_ID = '33333333-3333-4333-8333-333333333333';
const R = { ns: 'rider' };

let backend: FakeSupabase;

beforeEach(async () => {
  setOnlineStatus(true);
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  backend.onPath('/rest/v1/rpc/', () => json(null));
  // What the old code sent: if anything still calls send-email from the app, it "works" here.
  backend.onFunction('send-email', () => json({ success: true }));
  useRideStore.getState().resetAll();
  useAuthStore.getState().setUser(RIDER as never);
  await backend.signIn(RIDER);
  useRideStore.setState({
    activeRide: {
      id: RIDE_ID, customer_id: RIDER.id, driver_id: '55555555-5555-4555-8555-555555555555', status: 'completed',
      service_type: 'triciclo_basico', payment_method: 'cash', ride_mode: 'passenger',
      estimated_fare_cup: 2000, estimated_fare_trc: 2000, final_fare_cup: 2000, final_fare_trc: 2000,
      discount_amount_cup: 0, pickup_address: 'Capitolio', dropoff_address: 'Hotel Nacional',
      created_at: '2026-12-08T12:00:00Z', completed_at: '2026-12-08T12:20:00Z',
    } as never,
    rideWithDriver: {
      id: RIDE_ID, status: 'completed', driver_user_id: '66666666-6666-4666-8666-666666666666',
      driver_name: 'Conductor Prueba', driver_avatar_url: null, driver_rating: 4.9, driver_total_rides: 10,
      vehicle_make: 'Triciclo', vehicle_model: 'Eléctrico', vehicle_color: 'Rojo', vehicle_plate: 'P000000', vehicle_year: 2024,
    } as never,
  });
});

afterEach(async () => { await i18n.changeLanguage('es'); });

const SENT = () => tr('ride.receipt_emailed', R);

async function pressEmailReceipt(lng = 'es'): Promise<void> {
  await i18n.changeLanguage(lng);
  const say = i18n.getFixedT(lng, 'rider');
  await renderScreen(RideCompleteView);
  await press(await waitFor(() => getButton(say('ride.receipt_and_share'))));
  await press(await waitFor(() => getButton(say('ride.email_receipt'))));
}

function lastToast(): { type?: string; text1?: string; text2?: string } | undefined {
  const calls = vi.mocked(Toast.show).mock.calls;
  return calls[calls.length - 1]?.[0] as { type?: string; text1?: string; text2?: string } | undefined;
}

describe('rider: "Enviar recibo por email" (TG-3)', () => {
  it('says sent when send-ride-receipt sent it, asking for the rider\'s receipt of the ride', async () => {
    backend.onFunction('send-ride-receipt', () => json({ sent: true }));
    await pressEmailReceipt();

    await waitFor(() => expect(screenText()).toContain(SENT()));
    const calls = backend.calls('send-ride-receipt');
    expect(calls).toHaveLength(1);
    expect(calls[0]!.body).toEqual({ ride_id: RIDE_ID, role: 'rider', locale: 'es' });
    expect(backend.calls('send-email')).toHaveLength(0);
  }, 30000);

  it('asks for it in the language of the app (TG-36)', async () => {
    backend.onFunction('send-ride-receipt', () => json({ sent: true }));
    await pressEmailReceipt('pt');
    await waitFor(() => expect(backend.calls('send-ride-receipt')).toHaveLength(1));
    expect(backend.calls('send-ride-receipt')[0]!.body).toMatchObject({ locale: 'pt' });
  }, 30000);

  it('asks to confirm the e-mail when the address is not proven, and never says sent', async () => {
    backend.onFunction('send-ride-receipt', () => json({ sent: false, error: 'no_proven_email' }, { status: 409 }));
    await pressEmailReceipt();

    await waitFor(() => expect(lastToast()?.type).toBe('error'));
    expect(lastToast()?.text2).toBe(tr('ride.receipt_email_no_proven', R));
    expect(screenText()).not.toContain(SENT());
    expect(vi.mocked(Toast.show).mock.calls.some(([o]) => (o as { type?: string }).type === 'success')).toBe(false);
  }, 30000);

  it('says to wait at the limit', async () => {
    backend.onFunction('send-ride-receipt', () => json({ sent: false, error: 'rate_limited' }, { status: 429 }));
    await pressEmailReceipt();

    await waitFor(() => expect(lastToast()?.type).toBe('error'));
    expect(lastToast()?.text2).toBe(tr('ride.receipt_email_rate_limited', R));
    expect(screenText()).not.toContain(SENT());
  }, 30000);

  it('says it was not sent when the function failed, and the button stays', async () => {
    backend.onFunction('send-ride-receipt', () => json({ sent: false, error: 'send_failed' }, { status: 502 }));
    await pressEmailReceipt();

    await waitFor(() => expect(lastToast()?.type).toBe('error'));
    expect(lastToast()?.text1).toBe(tr('ride.receipt_email_failed', R));
    expect(screenText()).not.toContain(SENT());
    expect(getButton(tr('ride.email_receipt', R))).toBeTruthy();
  }, 30000);
});
