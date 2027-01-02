// ============================================================
// TG-84: "Dividir tarifa", the requester's sheet (FareSplitSheet).
//
// Seen in the 2026-12-06 test (1,701 TRC triciclo ride split with one guest):
// - A number with a typo got "Usuario no encontrado". The sheet now checks it
//   with the rule the lookup uses (contactPhoneSchema: a Cuban mobile, or E.164
//   from abroad) and says what is wrong before asking the server. An account
//   from abroad can still be invited (review B1).
// - "Quitar" stayed on the guest with the trip under way, although
//   withdraw_split_invite (00620) refuses it once the trip starts. The sheet
//   now offers it only where that function allows it.
// - The requester read "Tu parte ~850" and the guest only "50 %": the guest's
//   851 was nowhere. Each guest row now shows its amount, worked out like
//   complete_ride_and_pay does (splitAmountTrc).
//
// The sheet, the ride store and rideService are real; the backend is the fake
// one, over HTTP.
// ============================================================

import { beforeEach, describe, expect, it } from 'vitest';
import { Alert } from 'react-native';
import {
  getButton,
  getField,
  getByText,
  press,
  queryAllButtons,
  renderScreen,
  screenText,
  typeInto,
  waitFor,
} from '@tricigo/screen-test/dom';
import {
  emptyRestResponse,
  installFakeSupabase,
  json,
  restRowsResponse,
  type FakeSupabase,
} from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';
import { formatCUP } from '@tricigo/utils';
import { useAuthStore } from '@/stores/auth.store';
import { useRideStore } from '@/stores/ride.store';
import { FareSplitSheet } from '@/components/FareSplitSheet';

const REQUESTER = {
  id: '11111111-1111-4111-8111-111111111111',
  phone: '+5350000001',
  full_name: 'QA Registro Pasajero',
  role: 'customer',
  is_active: true,
} as const;

const GUEST_ID = '44444444-4444-4444-8444-444444444444';
const RIDE_ID = '33333333-3333-4333-8333-333333333333';
const FARE_TRC = 1701;

const GUEST_SPLIT = {
  id: '55555555-5555-4555-8555-555555555555',
  ride_id: RIDE_ID,
  user_id: GUEST_ID,
  share_pct: 50,
  amount_trc: null,
  payment_status: 'pending',
  invited_by: REQUESTER.id,
  accepted_at: '2026-12-06T21:05:00Z',
  paid_at: null,
  created_at: '2026-12-06T21:00:00Z',
};

let backend: FakeSupabase;

function findUserCalls() {
  return backend.requests.filter((r) => r.path.startsWith('/rest/v1/rpc/find_user_by_phone'));
}

function rideIn(status: string) {
  useRideStore.setState({
    activeRide: {
      id: RIDE_ID,
      customer_id: REQUESTER.id,
      status,
      payment_method: 'tricicoin',
      is_split: true,
      estimated_fare_trc: FARE_TRC,
      estimated_fare_cup: FARE_TRC,
    } as never,
    splits: [{ ...GUEST_SPLIT, user_name: 'QA Pasajero' }] as never,
  });
}

async function openSheet() {
  await renderScreen(FareSplitSheet, {
    visible: true,
    onClose: () => {},
    rideId: RIDE_ID,
    estimatedFareTrc: FARE_TRC,
  });
  await waitFor(() => getByText('QA Pasajero'));
}

beforeEach(async () => {
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  backend.onPath('/rest/v1/rpc/', () => json(null));
  backend.onPath('/rest/v1/ride_splits', (req) => restRowsResponse(req, [GUEST_SPLIT]));
  backend.onPath('/rest/v1/rpc/get_public_display_names', () =>
    json([{ user_id: GUEST_ID, full_name: 'QA Pasajero', avatar_url: null }]),
  );
  backend.onPath('/rest/v1/rpc/find_user_by_phone', () => json([]));
  useRideStore.getState().resetAll();
  useAuthStore.getState().setUser(REQUESTER as never);
  await backend.signIn(REQUESTER);
});

describe('fare split sheet: inviting a number (TG-84)', () => {
  it('a number that cannot be a phone is refused before searching, saying how to write it', async () => {
    rideIn('accepted');
    await openSheet();

    await typeInto(getField('+53 55555555'), '12345');
    await press(getButton('Invitar'));

    expect(Alert.alert).toHaveBeenCalledWith('', tr('ride.split_phone_invalid', { ns: 'rider' }));
    expect(Alert.alert).not.toHaveBeenCalledWith('', tr('ride.split_user_not_found', { ns: 'rider' }));
    expect(findUserCalls()).toHaveLength(0);
  });

  it('an account from abroad is searched and invited, as the lookup allows (review B1)', async () => {
    backend.onPath('/rest/v1/rpc/find_user_by_phone', () =>
      json([{ id: '66666666-6666-4666-8666-666666666666', full_name: 'QA Exterior', phone: '+12025550123' }]),
    );
    backend.onPath('/rest/v1/rides', (req) => restRowsResponse(req, [{ payment_method: 'tricicoin', is_split: true }]));
    rideIn('accepted');
    await openSheet();

    await typeInto(getField('+53 55555555'), '+1 202 555 0123');
    await press(getButton('Invitar'));

    await waitFor(() => expect(
      backend.requests.filter((r) => r.method === 'POST' && r.path.startsWith('/rest/v1/ride_splits')),
    ).toHaveLength(1));
    expect(findUserCalls()).toHaveLength(1);
    expect(findUserCalls()[0]!.body).toMatchObject({ p_phone: '+12025550123' });
    expect(Alert.alert).not.toHaveBeenCalledWith('', tr('ride.split_phone_invalid', { ns: 'rider' }));
  });

  it('a Cuban number without an account is still "Usuario no encontrado", after searching', async () => {
    rideIn('accepted');
    await openSheet();

    await typeInto(getField('+53 55555555'), '55 123 456');
    await press(getButton('Invitar'));

    await waitFor(() => expect(Alert.alert).toHaveBeenCalledWith('', tr('ride.split_user_not_found', { ns: 'rider' })));
    expect(findUserCalls()).toHaveLength(1);
    expect(findUserCalls()[0]!.body).toMatchObject({ p_phone: '+5355123456' });
  });
});

describe('fare split sheet: "Quitar" (TG-84)', () => {
  it('is not offered once the trip is under way', async () => {
    rideIn('in_progress');
    await openSheet();

    expect(queryAllButtons('Quitar')).toHaveLength(0);
  });

  it('is offered before pickup, also for an accepted guest', async () => {
    rideIn('driver_en_route');
    await openSheet();

    expect(getButton('Quitar')).toBeTruthy();
  });
});

describe('fare split sheet: each part in CUP (TG-84)', () => {
  it('shows the guest their amount separately from the status, as the server charges it', async () => {
    rideIn('accepted');
    await openSheet();

    // complete_ride_and_pay: ROUND(1701 × 50 / 100) = 851 for the guest, the rest (850) for the requester.
    expect(screenText()).toContain('Aceptado');
    expect(screenText()).toContain('~851 CUP');
    expect(screenText()).toContain('850 CUP');
  });
});

// Codex, first round on #1474: an amount of another person must never read as the requester's.
it('no part is said until a read of the splits lands: the guest already accepted half (TG-109)', async () => {
  let answer!: () => void;
  const answered = new Promise<void>((resolve) => { answer = resolve; });
  backend.onPath('/rest/v1/ride_splits', async (req) => { await answered; return restRowsResponse(req, [GUEST_SPLIT]); });
  rideIn('accepted');
  useRideStore.setState({ splits: [] });
  await renderScreen(FareSplitSheet, { visible: true, onClose: () => {}, rideId: RIDE_ID, estimatedFareTrc: FARE_TRC });
  const label = tr('ride.split_estimated_share', { ns: 'rider' });
  await waitFor(() => expect(screenText()).toContain(`${label}—`));
  expect(screenText()).not.toContain(`${label}~${formatCUP(FARE_TRC)}`);
  answer();
  await waitFor(() => expect(screenText()).toContain(`${label}~${formatCUP(850)}`));
});
