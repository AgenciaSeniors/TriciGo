// ============================================================
// TG-91: a rider on a Wi-Fi without internet taps "Solicitar viaje".
//
// createRide used to ask GoTrue for the user over the network
// (auth.getUser()). Offline that comes back empty, createRide threw AuthError
// (401) and the rider read "Sesión expirada. Inicia sesión de nuevo." The
// caller now comes from the local session, and a renewal that cannot reach the
// server is a network error.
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
  exchangeRateService: { getUsdCupRate: vi.fn().mockResolvedValue(300) },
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
  it('reads the user from the local session, without asking GoTrue', async () => {
    mockGetSession.mockResolvedValue({ data: { session: { user: { id: RIDER_ID } } }, error: null });
    await expect(requireCallerId()).resolves.toBe(RIDER_ID);
    expect(mockGetUser).not.toHaveBeenCalled();
  });

  it('a renewal that could not reach the server is a network error, not an expired session', async () => {
    mockGetSession.mockResolvedValue({ data: { session: null }, error: retryableFetchError() });
    const err = await requireCallerId().catch((e: unknown) => e);
    expect(err).toBeInstanceOf(NetworkError);
    expect(getErrorMessage(err)).toBe('Sin conexión a internet. Verifica tu red e intenta de nuevo.');
  });

  it('a rejected network call inside getSession is a network error too', async () => {
    mockGetSession.mockRejectedValue(new TypeError('Network request failed'));
    await expect(requireCallerId()).rejects.toBeInstanceOf(NetworkError);
  });

  it('no session at all is still an auth error', async () => {
    mockGetSession.mockResolvedValue({ data: { session: null }, error: null });
    const err = await requireCallerId().catch((e: unknown) => e);
    expect(err).toBeInstanceOf(AuthError);
    expect(getErrorMessage(err)).toBe('Sesión expirada. Inicia sesión de nuevo.');
  });

  it('a refresh token the server refused is an auth error', async () => {
    mockGetSession.mockResolvedValue({
      data: { session: null },
      error: Object.assign(new Error('Invalid Refresh Token'), { name: 'AuthApiError', status: 400 }),
    });
    await expect(requireCallerId()).rejects.toBeInstanceOf(AuthError);
  });

  it('currentCallerId never throws', async () => {
    mockGetSession.mockResolvedValue({ data: { session: null }, error: retryableFetchError() });
    await expect(currentCallerId()).resolves.toBeNull();
  });
});

describe('rideService.createRide offline (TG-91)', () => {
  it('with a session in memory it creates the ride for that rider and never calls getUser', async () => {
    mockGetSession.mockResolvedValue({ data: { session: { user: { id: RIDER_ID } } }, error: null });
    mockInsertSingle.mockResolvedValue({ data: { id: 'ride-1', customer_id: RIDER_ID, status: 'searching' }, error: null });

    await rideService.createRide(PARAMS);

    expect(mockGetUser).not.toHaveBeenCalled();
    const insertCall = (mockSupabase.from.mock.results[0]!.value as { insert: ReturnType<typeof vi.fn> }).insert.mock.calls[0]![0];
    expect(insertCall).toMatchObject({ customer_id: RIDER_ID, status: 'searching' });
  });

  it('without internet the rider reads "Sin conexión", not "Sesión expirada"', async () => {
    mockGetSession.mockResolvedValue({ data: { session: null }, error: retryableFetchError() });

    const err = await rideService.createRide(PARAMS).catch((e: unknown) => e);

    expect(err).toBeInstanceOf(NetworkError);
    expect(getErrorMessage(err)).not.toContain('Sesión expirada');
    expect(getErrorMessage(err)).toContain('Sin conexión');
    expect(mockInsertSingle).not.toHaveBeenCalled();
  });

  it('an insert that never reaches the server is "Sin conexión", not a raw English message', async () => {
    mockGetSession.mockResolvedValue({ data: { session: { user: { id: RIDER_ID } } }, error: null });
    // What postgrest-js resolves with when fetch itself fails.
    mockInsertSingle.mockResolvedValue({
      data: null,
      error: { message: 'TypeError: Network request failed', details: '', hint: '', code: '' },
    });

    const err = await rideService.createRide(PARAMS).catch((e: unknown) => e);

    expect(err).toBeInstanceOf(NetworkError);
    expect(getErrorMessage(err)).toBe('Sin conexión a internet. Verifica tu red e intenta de nuevo.');
  });

  it('a server refusal keeps its own message', async () => {
    mockGetSession.mockResolvedValue({ data: { session: { user: { id: RIDER_ID } } }, error: null });
    mockInsertSingle.mockResolvedValue({
      data: null,
      error: { message: 'new row violates row-level security policy', details: '', hint: '', code: '42501' },
    });

    const err = await rideService.createRide(PARAMS).catch((e: unknown) => e);
    expect(err).not.toBeInstanceOf(NetworkError);
  });
});
