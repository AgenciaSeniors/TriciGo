// ============================================================
// TG-91: a rider on a Wi-Fi without internet taps "Solicitar viaje".
//
// createRide asks GoTrue for the user (auth.getUser()). Offline that came
// back empty, createRide threw AuthError (401) and the rider read "Sesión
// expirada. Inicia sesión de nuevo." It still asks GoTrue (the only in-app
// check that the session was not revoked), but a call that never got an
// answer is now a network error, not an expired session.
// ============================================================

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { getErrorMessage } from '@tricigo/utils';

const mockGetUser = vi.fn();
const mockGetSession = vi.fn();
const mockInsertSingle = vi.fn();
const mockSupabase = {
  auth: { getUser: mockGetUser, getSession: mockGetSession },
  from: vi.fn(() => ({
    insert: vi.fn(() => ({ select: vi.fn(() => ({ single: mockInsertSingle })) })),
  })),
  rpc: vi.fn(),
};

vi.mock('../../client', () => ({ getSupabaseClient: () => mockSupabase }));
vi.mock('../exchange-rate.service', () => ({
  exchangeRateService: { getUsdCupRate: vi.fn().mockResolvedValue(300), getConfirmedUsdCupRate: vi.fn().mockResolvedValue(970) },
}));

import { rideService } from '../ride.service';
import { currentCallerId, requireCallerId } from '../_caller';
import { AuthError, NetworkError } from '../../errors';

const RIDER_ID = '11111111-1111-4111-8111-111111111111';

const PARAMS = {
  service_type: 'triciclo_basico' as const,
  payment_method: 'cash' as const,
  pickup_latitude: 23.1352,
  pickup_longitude: -82.3597,
  pickup_address: 'Capitolio',
  dropoff_latitude: 23.1436,
  dropoff_longitude: -82.3815,
  dropoff_address: 'Hotel Nacional',
  estimated_fare_cup: 1250,
};

/** What auth-js returns when a token renewal never reaches the server. */
function retryableFetchError() {
  return Object.assign(new Error('Network request failed'), { name: 'AuthRetryableFetchError', status: 0 });
}

beforeEach(() => {
  vi.clearAllMocks();
  // Offline: anything that would go to GoTrue fails like a dead network.
  mockGetUser.mockResolvedValue({ data: { user: null }, error: retryableFetchError() });
});

describe('requireCallerId', () => {
  it('asks GoTrue and returns the confirmed user', async () => {
    mockGetUser.mockResolvedValue({ data: { user: { id: RIDER_ID } }, error: null });
    await expect(requireCallerId()).resolves.toBe(RIDER_ID);
    expect(mockGetUser).toHaveBeenCalledTimes(1);
  });

  it('GoTrue out of reach is a network error, not an expired session', async () => {
    const err = await requireCallerId().catch((e: unknown) => e);
    expect(err).toBeInstanceOf(NetworkError);
    expect(getErrorMessage(err)).toBe('Sin conexión a internet. Verifica tu red e intenta de nuevo.');
  });

  it('a retryable error thrown by getUser is a network error too', async () => {
    mockGetUser.mockRejectedValue(retryableFetchError());
    await expect(requireCallerId()).rejects.toBeInstanceOf(NetworkError);
  });

  it('no session at all is still an auth error', async () => {
    mockGetUser.mockResolvedValue({
      data: { user: null },
      error: Object.assign(new Error('Auth session missing!'), { name: 'AuthSessionMissingError', status: 400 }),
    });
    const err = await requireCallerId().catch((e: unknown) => e);
    expect(err).toBeInstanceOf(AuthError);
    expect(getErrorMessage(err)).toBe('Sesión expirada. Inicia sesión de nuevo.');
  });

  it('a session the server revoked (blocked account) is an auth error, even with a token in memory', async () => {
    // The local session is still there; GoTrue says it no longer exists.
    mockGetSession.mockResolvedValue({ data: { session: { user: { id: RIDER_ID } } }, error: null });
    mockGetUser.mockResolvedValue({
      data: { user: null },
      error: Object.assign(new Error('Session from session_id claim in JWT does not exist'), { name: 'AuthSessionMissingError', status: 403 }),
    });
    await expect(requireCallerId()).rejects.toBeInstanceOf(AuthError);
  });

  it('an unexpected error is not hidden as "no internet"', async () => {
    mockGetUser.mockRejectedValue(new TypeError('storage adapter broke'));
    const err = await requireCallerId().catch((e: unknown) => e);
    expect(err).not.toBeInstanceOf(NetworkError);
    expect(err).toBeInstanceOf(TypeError);
  });

  it('currentCallerId reads the session in memory and never throws', async () => {
    mockGetSession.mockResolvedValue({ data: { session: { user: { id: RIDER_ID } } }, error: null });
    await expect(currentCallerId()).resolves.toBe(RIDER_ID);
    mockGetSession.mockRejectedValue(retryableFetchError());
    await expect(currentCallerId()).resolves.toBeNull();
  });
});

describe('rideService.createRide offline (TG-91)', () => {
  it('online it creates the ride for the rider GoTrue confirms', async () => {
    mockGetUser.mockResolvedValue({ data: { user: { id: RIDER_ID } }, error: null });
    mockInsertSingle.mockResolvedValue({ data: { id: 'ride-1', customer_id: RIDER_ID, status: 'searching' }, error: null });

    await rideService.createRide(PARAMS);

    const insertCall = (mockSupabase.from.mock.results[0]!.value as { insert: ReturnType<typeof vi.fn> }).insert.mock.calls[0]![0];
    expect(insertCall).toMatchObject({ customer_id: RIDER_ID, status: 'searching' });
  });

  it('without internet the rider reads "Sin conexión", not "Sesión expirada"', async () => {
    // beforeEach: getUser cannot reach GoTrue.
    const err = await rideService.createRide(PARAMS).catch((e: unknown) => e);

    expect(err).toBeInstanceOf(NetworkError);
    expect(getErrorMessage(err)).not.toContain('Sesión expirada');
    expect(getErrorMessage(err)).toContain('Sin conexión');
    expect(mockInsertSingle).not.toHaveBeenCalled();
  });

  it('an insert that never reaches the server is "Sin conexión", not a raw English message', async () => {
    mockGetUser.mockResolvedValue({ data: { user: { id: RIDER_ID } }, error: null });
    // What postgrest-js resolves with when fetch itself fails.
    mockInsertSingle.mockResolvedValue({
      data: null,
      error: { message: 'TypeError: Network request failed', details: '', hint: '', code: '' },
    });

    const err = await rideService.createRide(PARAMS).catch((e: unknown) => e);

    expect(err).toBeInstanceOf(NetworkError);
    expect(getErrorMessage(err)).toBe('Sin conexión a internet. Verifica tu red e intenta de nuevo.');
  });

  // A delivery is created by create_ride_with_delivery (00733, TG-117), not by the insert above.
  it('a delivery whose request never gets an answer is "Sin conexión" too, and nothing else is sent', async () => {
    mockGetUser.mockResolvedValue({ data: { user: { id: RIDER_ID } }, error: null });
    mockSupabase.rpc.mockResolvedValue({
      data: null,
      error: { message: 'AbortError: This operation was aborted', details: '', hint: '', code: '' },
    });

    const err = await rideService.createRide({
      ...PARAMS,
      service_type: 'moto_standard',
      ride_mode: 'cargo',
      delivery_details: {
        package_description: 'Sobre', recipient_name: 'Ana', recipient_phone: '+5355551234', client_accompanies: false,
      },
    }).catch((e: unknown) => e);

    expect(mockSupabase.rpc.mock.calls.map((c) => c[0])).toEqual(['create_ride_with_delivery']);
    expect(err).toBeInstanceOf(NetworkError);
    expect(getErrorMessage(err)).toBe('Sin conexión a internet. Verifica tu red e intenta de nuevo.');
    // The delivery may exist: the two-request fallback must not create a second one.
    expect(mockInsertSingle).not.toHaveBeenCalled();
  });

  it('a server refusal keeps its own message', async () => {
    mockGetUser.mockResolvedValue({ data: { user: { id: RIDER_ID } }, error: null });
    mockInsertSingle.mockResolvedValue({
      data: null,
      error: { message: 'new row violates row-level security policy', details: '', hint: '', code: '42501' },
    });

    const err = await rideService.createRide(PARAMS).catch((e: unknown) => e);
    expect(err).not.toBeInstanceOf(NetworkError);
  });
});
