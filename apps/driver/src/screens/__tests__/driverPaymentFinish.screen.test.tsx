// ============================================================
// TG-109: "¿Terminaste el viaje?" says who collects and how much. It used to
// show "Precio acordado 2,600 CUP" and "Se cobra el precio acordado, sin
// espera", which never said that on a cash ride the driver collects it, and
// which was wrong about the wait (00697 keeps a wait the driver marked).
// ============================================================

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderScreen, screenText } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';
import { formatCUP, formatTRC } from '@tricigo/utils';
// Master's close path (TG-113) loads connectivity, the close queue and the sheet measurer: the
// same stand-ins as the other trip screen tests.
vi.mock('@react-native-community/netinfo', () => ({ default: {
  configure: vi.fn(), refresh: vi.fn(async () => ({})), addEventListener: vi.fn(() => () => {}), fetch: vi.fn(async () => ({ isConnected: true })),
} }));
vi.mock('react-native-reanimated', () => ({ runOnJS: (fn: unknown) => fn, useSharedValue: (value: unknown) => ({ value }), useAnimatedReaction: vi.fn() }));
vi.mock('@/lib/offerLaunch', () => ({ attemptOfferLaunch: vi.fn() }));
vi.mock('@/services/locationBackgroundTask', () => ({ demoteBgLocationToOnline: vi.fn(async () => {}), stopBgLocationTracking: vi.fn(async () => {}) }));
vi.mock('@/hooks/useRiderLocation', () => ({ useRiderLocation: () => null }));
vi.mock('expo-speech', () => ({ speak: vi.fn(), stop: vi.fn(async () => {}), getAvailableVoicesAsync: vi.fn(async () => []) }));

import { FinishRideSheet } from '@/components/trip/FinishRideSheet';

const D = { ns: 'driver' };

function ride(payment_method: string) {
  return {
    status: 'in_progress',
    payment_method,
    estimated_fare_cup: 2600,
    discount_amount_cup: 0,
    promo_code_id: null,
  };
}

async function confirmSheet(payment_method: string, opts: { phase?: 'confirm' | 'awaiting_rider'; corporate?: boolean } = {}) {
  await renderScreen(() => (
    <FinishRideSheet
      visible
      phase={opts.phase ?? 'confirm'}
      busy={false}
      cashAvailable
      cashAllowed={payment_method === 'tricicoin' || payment_method === 'mixed'}
      fromCancel={false}
      pickupAddress="El Capitolio"
      dropoffAddress="Hotel Nacional"
      fareCup={2600}
      ride={{ ...ride(payment_method), corporate_account_id: opts.corporate ? 'c0000000-0000-0000-0000-000000000001' : null }}
      commissionRate={0.15}
      rideShortCode="33333333"
      onConfirm={() => {}}
      onCollectCash={() => {}}
      onClose={() => {}}
      onCancelAnyway={() => {}}
    />
  ));
}

const cell = (figure: 'cash' | 'commission' | 'net') =>
  document.querySelector<HTMLElement>(`[data-testid="driver-payment-${figure}"]`)?.textContent ?? '';

beforeEach(() => {
  const backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
});

describe('"¿Terminaste el viaje?" says who collects', () => {
  it('a cash ride: you collect it in cash, and the wait you marked counts', async () => {
    await confirmSheet('cash');
    expect(cell('cash')).toBe(`${tr('trip_payment.cash', D).toUpperCase()}~${formatCUP(2600)}`);
    expect(cell('net')).toContain(`~${formatCUP(2210)}`);
    expect(screenText()).not.toContain(tr('trip.finish_confirm_amount', D));
    expect(screenText()).toContain(tr('trip.finish_confirm_note', D));
    expect(tr('trip.finish_confirm_note', D)).not.toContain('sin espera');
    expect(screenText()).not.toContain(tr('trip.finish_confirm_rider_confirms', D));
  });

  it('a TriciCoin ride: nothing in cash, and the rider confirms before it is charged', async () => {
    await confirmSheet('tricicoin');
    expect(cell('net')).toBe(`${tr('trip_payment.net', D).toUpperCase()}~${formatTRC(2210)}`);
    expect(cell('cash')).toBe(`${tr('trip_payment.cash', D)}~${formatCUP(0)}`);
    expect(screenText()).toContain(tr('trip_payment.note_tricicoin', D));
    expect(screenText()).toContain(tr('trip.finish_confirm_rider_confirms', D));
  });

  it('a company ride: the company pays, and the rider confirms', async () => {
    await confirmSheet('corporate');
    expect(screenText()).toContain(tr('trip_payment.note_corporate', D));
    expect(screenText()).toContain(tr('trip.finish_confirm_rider_confirms', D));
  });

  it('a company account paying in cash: the rider confirms too (00697)', async () => {
    await confirmSheet('cash', { corporate: true });
    expect(screenText()).toContain(tr('trip.finish_confirm_rider_confirms', D));
  });

  it('no answer from the rider: the cash button is an estimate, the wait may add to it', async () => {
    await confirmSheet('tricicoin', { phase: 'awaiting_rider' });
    expect(screenText()).toContain(tr('trip.finish_collect_cash', { ...D, amount: `~${formatCUP(2600)}` }));
  });
});
