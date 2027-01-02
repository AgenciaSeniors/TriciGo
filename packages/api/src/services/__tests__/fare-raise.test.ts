import { describe, it, expect, vi, beforeEach } from 'vitest';

const rpc = vi.fn();
const inFn = vi.fn();
vi.mock('../../client', () => ({
  getSupabaseClient: () => ({
    rpc: (...a: unknown[]) => rpc(...a),
    from: () => ({ select: () => ({ in: (...a: unknown[]) => inFn(...a) }) }),
  }),
}));

import { fareRaiseService, FARE_RAISE_UNAVAILABLE } from '../fare-raise.service';
import { AppError } from '../../errors';

beforeEach(() => { rpc.mockReset(); inFn.mockReset(); });

describe('fareRaiseService.raise', () => {
  it('calls the RPC and maps the result', async () => {
    rpc.mockResolvedValue({ data: { status: 'raised', fare_cup: 3190, raise_pct: 10, raise_cup: 290, offers_notified: 3 }, error: null });
    await expect(fareRaiseService.raise('r1', 10, 2900)).resolves.toEqual({ fareCup: 3190, raisePct: 10, raiseCup: 290, offersNotified: 3 });
    expect(rpc).toHaveBeenCalledWith('raise_ride_fare', { p_ride_id: 'r1', p_step_pct: 10, p_expected_fare_cup: 2900 });
  });
  it('throws an AppError with the server code on a refusal', async () => {
    rpc.mockResolvedValue({ data: { error: 'fare_changed' }, error: null });
    await expect(fareRaiseService.raise('r1', 10, 2900)).rejects.toMatchObject({ code: 'fare_changed', statusCode: 409 });
  });
  it('throws FARE_RAISE_UNAVAILABLE when the RPC is not deployed', async () => {
    rpc.mockResolvedValue({ data: null, error: { code: 'PGRST202', message: 'Could not find the function' } });
    const err = await fareRaiseService.raise('r1', 10, 2900).catch((e) => e);
    expect(err).toBeInstanceOf(AppError);
    expect(err.code).toBe(FARE_RAISE_UNAVAILABLE);
  });
});

describe('fareRaiseService.getConfig', () => {
  it('reads the five keys and falls back to the defaults', async () => {
    inFn.mockResolvedValue({ data: [
      { key: 'fare_raise_enabled', value: true },
      { key: 'fare_raise_steps_pct', value: [10, 20] },
      { key: 'fare_raise_max_pct', value: 40 },
    ], error: null });
    await expect(fareRaiseService.getConfig()).resolves.toEqual({
      enabled: true, stepsPct: [10, 20], maxPct: 40, afterS: 45, minIntervalS: 30,
    });
  });
  it('is off when the keys cannot be read', async () => {
    inFn.mockResolvedValue({ data: null, error: { message: 'boom' } });
    await expect(fareRaiseService.getConfig()).resolves.toMatchObject({ enabled: false });
  });
  it('accepts the flag and the steps saved as text by the admin panel', async () => {
    inFn.mockResolvedValue({ data: [
      { key: 'fare_raise_enabled', value: 'true' },
      { key: 'fare_raise_steps_pct', value: '10, 20, 30' },
      { key: 'fare_raise_max_pct', value: '50' },
    ], error: null });
    await expect(fareRaiseService.getConfig()).resolves.toMatchObject({ enabled: true, stepsPct: [10, 20, 30], maxPct: 50 });
  });
  it('caps the raise at 100 %, like the server', async () => {
    inFn.mockResolvedValue({ data: [
      { key: 'fare_raise_enabled', value: true },
      { key: 'fare_raise_steps_pct', value: [10, 20, 30] },
      { key: 'fare_raise_max_pct', value: 150 },
    ], error: null });
    await expect(fareRaiseService.getConfig()).resolves.toMatchObject({ maxPct: 100 });
  });
  it('is off when the steps cannot be read, since the server would refuse every step', async () => {
    inFn.mockResolvedValue({ data: [
      { key: 'fare_raise_enabled', value: true },
      { key: 'fare_raise_steps_pct', value: '10, veinte' },
    ], error: null });
    await expect(fareRaiseService.getConfig()).resolves.toMatchObject({ enabled: false });
    inFn.mockResolvedValue({ data: [{ key: 'fare_raise_enabled', value: true }], error: null });
    await expect(fareRaiseService.getConfig()).resolves.toMatchObject({ enabled: false });
  });
});
