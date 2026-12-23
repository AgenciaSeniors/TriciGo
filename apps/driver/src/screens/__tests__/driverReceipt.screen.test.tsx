import { beforeEach, describe, expect, it, vi } from 'vitest';
import Toast from 'react-native-toast-message';
import { flush, getButton, isDisabled, press, renderScreen, screenText, waitFor } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase, json, restRowsResponse, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { setSearchParams } from '@tricigo/screen-test/expo-router';
import { useDriverRideStore } from '@/stores/ride.store';
import { useDriverStore } from '@/stores/driver.store';
import TripDetailScreen from '../../../app/trip/[id]';
import { TripCompleteView } from '@/components/trip/TripCompleteView';

vi.mock('@/hooks/useDriverRide', () => ({ useDriverRideActions: () => ({ clearCompletedTrip: vi.fn() }) }));
vi.mock('@/components/RideMapView', () => ({ RideMapView: () => null }));
vi.mock('@/components/RiderRatingSheet', () => ({ RiderRatingSheet: () => null }));
vi.mock('@/components/ExcessDistanceSheet', () => ({ ExcessDistanceSheet: () => null }));

const USER = '10000000-0000-4000-8000-000000000001';
const RIDE_ID = '20000000-0000-4000-8000-000000000001';
const RIDE = {
  id: RIDE_ID, customer_id: '30000000-0000-4000-8000-000000000001', status: 'completed',
  service_type: 'triciclo_basico', payment_method: 'cash', ride_mode: 'passenger',
  final_fare_cup: 2400, estimated_fare_cup: 2400, tip_amount: 100,
  actual_distance_m: 5000, actual_duration_s: 900, pickup_address: 'Capitolio', dropoff_address: 'Vedado',
  created_at: '2026-12-12T12:00:00Z', completed_at: '2026-12-12T12:15:00Z',
};
const LABEL = 'Enviar comprobante por correo';
let backend: FakeSupabase;
let bodies: unknown[];

beforeEach(async () => {
  bodies = [];
  backend = installFakeSupabase();
  await backend.signIn({ id: USER });
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  backend.onPath('/rest/v1/rpc/', () => json(null));
  backend.onPath('/rest/v1/rides', (req) => restRowsResponse(req, [RIDE]));
  backend.onPath('/rest/v1/ride_pricing_snapshots', (req) => restRowsResponse(req, [{ commission_rate: 0.15, commission_amount: 360 }]));
  backend.onFunction('send-ride-receipt', (req) => {
    bodies.push(req.body);
    return json({ sent: true });
  });
  setSearchParams({ id: RIDE_ID });
  useDriverStore.setState({ profile: { user_id: USER } as never });
  useDriverRideStore.setState({ activeTrip: RIDE as never });
});

describe('driver receipt email', { timeout: 30_000 }, () => {
  for (const [name, Screen] of [['trip detail', TripDetailScreen], ['trip complete', TripCompleteView]] as const) {
    describe(name, () => {
      it('requests the driver receipt and shows success after it was sent', async () => {
        await renderScreen(Screen);
        await press(await waitFor(() => getButton(LABEL)));
        expect(bodies).toEqual([{ ride_id: RIDE_ID, role: 'driver', locale: 'es' }]);
        expect(Toast.show).toHaveBeenCalledWith(expect.objectContaining({ type: 'success', text1: 'Te enviamos el comprobante a tu correo.' }));
        if (name === 'trip complete') {
          const pdf = getButton('Descargar recibo');
          expect(pdf.parentElement).toBe(getButton(LABEL).parentElement);
          expect(pdf.compareDocumentPosition(getButton(LABEL)) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
        }
      });

      it.each([
        [409, 'no_proven_email', 'Confirma tu correo para recibir el comprobante. Puedes hacerlo desde Perfil; si necesitas agregarlo, entra en Editar perfil.'],
        [429, 'rate_limited', 'Espera un rato y vuelve a intentarlo.'],
        [502, 'send_failed', 'No se pudo enviar el comprobante. Prueba de nuevo en un momento.'],
      ])('shows the reason for %s %s', async (status, error, message) => {
        backend.onFunction('send-ride-receipt', () => json({ sent: false, error }, { status }));
        await renderScreen(Screen);
        await press(await waitFor(() => getButton(LABEL)));
        expect(Toast.show).toHaveBeenCalledWith(expect.objectContaining({ type: 'error', text1: message }));
        expect(Toast.show).not.toHaveBeenCalledWith(expect.objectContaining({ type: 'success' }));
        expect(isDisabled(getButton(LABEL))).toBe(false);
      });

      it('disables sending while the request is pending', async () => {
        let release!: () => void;
        const pending = new Promise<void>((resolve) => { release = resolve; });
        backend.onFunction('send-ride-receipt', async () => { await pending; return json({ sent: true }); });
        await renderScreen(Screen);
        const button = await waitFor(() => getButton(LABEL));
        // Keep HTTP pending while observing the loading state and the disabled button.
        await press(button);
        try {
          await waitFor(() => expect(screenText()).toContain('Enviando comprobante…'));
          expect(isDisabled(getButton('Enviando comprobante…'))).toBe(true);
          expect(Toast.show).not.toHaveBeenCalled();
        } finally {
          release();
          await flush();
        }
      });
    });
  }

  it('does not offer a receipt for a canceled trip', async () => {
    backend.onPath('/rest/v1/rides', (req) => restRowsResponse(req, [{ ...RIDE, status: 'canceled' }]));
    await renderScreen(TripDetailScreen);
    await waitFor(() => expect(screenText()).toContain('Detalle del viaje'));
    expect(screenText()).not.toContain(LABEL);
  });
});
