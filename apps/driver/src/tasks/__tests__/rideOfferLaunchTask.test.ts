import { describe, it, expect, beforeEach, vi } from 'vitest';

// The module defines its task and registers it at import time: capture the
// task body so the tests can run it without the native runtime.
type TaskBody = (arg: { data: unknown; error: unknown }) => Promise<void>;
const captured = vi.hoisted(() => ({ taskBody: null as ((arg: { data: unknown; error: unknown }) => Promise<void>) | null }));
vi.mock('expo-task-manager', () => ({
  defineTask: (_name: string, body: TaskBody) => {
    captured.taskBody = body;
  },
}));
const runTask = (arg: { data: unknown; error: unknown }) => captured.taskBody!(arg);
vi.mock('expo-notifications', () => ({ registerTaskAsync: vi.fn(async () => undefined) }));
vi.mock('react-native', () => ({ Platform: { OS: 'android' } }));

const attempt = vi.fn(async (..._a: unknown[]) => 'foreground');
vi.mock('@/lib/offerLaunch', () => ({ attemptOfferLaunch: (...a: unknown[]) => attempt(...a) }));

// The keepalive answer (00694): the driver on shift, the location permission and the RPC.
const answerKeepalive = vi.fn(async (..._a: unknown[]) => undefined);
vi.mock('@tricigo/api', () => ({
  driverService: { answerKeepalive: (...a: unknown[]) => answerKeepalive(...a) },
}));
const shift = vi.hoisted(() => ({ driverId: 'dp-1' as string | null }));
vi.mock('@/services/locationBackgroundTask', () => ({ readBgTaskDriverId: async () => shift.driverId }));
const loc = vi.hoisted(() => ({
  granted: false,
  last: null as null | { coords: { latitude: number; longitude: number } },
  getCurrentPositionAsync: vi.fn(async () => null),
}));
vi.mock('expo-location', () => ({
  getBackgroundPermissionsAsync: async () => ({ granted: loc.granted }),
  getLastKnownPositionAsync: async () => loc.last,
  getCurrentPositionAsync: loc.getCurrentPositionAsync,
  Accuracy: { Balanced: 3 },
}));

import { extractNotificationType, extractRideId } from '../rideOfferLaunchTask';
import { acquirePosition } from '@/services/currentPosition';
import { __resetSettingsDialogForTests } from '@/services/locationSettingsDialog';

const payload = { type: 'ride_offer_launch', ride_id: 'ride-9', offer_id: 'o1' };

describe('reading the offer push', () => {
  it.each([
    ['keys at the root', payload],
    ['JSON in data.body', { data: { body: JSON.stringify(payload) } }],
    ['JSON in data.dataString', { data: { dataString: JSON.stringify(payload) } }],
    ['nested data', { data: { data: payload } }],
  ])('finds the type and the ride id with %s', (_name, raw) => {
    expect(extractNotificationType(raw)).toBe('ride_offer_launch');
    expect(extractRideId(raw)).toBe('ride-9');
  });

  it.each([
    ['undefined', undefined],
    ['a string', 'ride_offer_launch'],
    ['non-JSON body', { data: { body: 'not json' } }],
    ['no ride id', { type: 'ride_offer_launch' }],
  ])('returns no ride id for %s', (_name, raw) => {
    expect(extractRideId(raw)).toBeUndefined();
  });
});

describe('the launch task', () => {
  beforeEach(() => {
    attempt.mockClear();
  });

  it('hands the offer to attemptOfferLaunch with its ride id', async () => {
    await runTask({ data: { data: { body: JSON.stringify(payload) } }, error: null });
    expect(attempt).toHaveBeenCalledWith('ride-9', 'push');
  });

  it('passes null when the push has no ride id', async () => {
    await runTask({ data: { type: 'ride_offer_launch' }, error: null });
    expect(attempt).toHaveBeenCalledWith(null, 'push');
  });

  it('ignores other pushes and errors', async () => {
    await runTask({ data: { type: 'ride_offer', ride_id: 'ride-9' }, error: null });
    await runTask({ data: payload, error: new Error('x') });
    expect(attempt).not.toHaveBeenCalled();
  });

  it('never throws when the attempt throws', async () => {
    attempt.mockRejectedValueOnce(new Error('boom'));
    await expect(runTask({ data: payload, error: null })).resolves.toBeUndefined();
  });
});

describe('the keepalive nudge (00694)', () => {
  const nudge = { data: { body: JSON.stringify({ type: 'driver_keepalive' }) } };

  beforeEach(() => {
    attempt.mockClear();
    answerKeepalive.mockClear();
    shift.driverId = 'dp-1';
    loc.granted = false;
    loc.last = null;
  });

  it('answers for the driver on shift, without a position when there is no "always" permission', async () => {
    await runTask({ data: nudge, error: null });
    expect(answerKeepalive).toHaveBeenCalledWith('dp-1', null);
    expect(attempt).not.toHaveBeenCalled();
  });

  it('sends the last known position when the permission allows it', async () => {
    loc.granted = true;
    loc.last = { coords: { latitude: 23.1352, longitude: -82.3597 } };
    await runTask({ data: nudge, error: null });
    expect(answerKeepalive).toHaveBeenCalledWith('dp-1', { latitude: 23.1352, longitude: -82.3597 });
  });

  it('leaves the dialog turn for the first foreground call when the task runs first (TG-161)', async () => {
    __resetSettingsDialogForTests();
    loc.getCurrentPositionAsync.mockClear();
    loc.granted = true;

    await runTask({ data: nudge, error: null });
    await acquirePosition({ attempts: 1 });
    await acquirePosition({ attempts: 1 });

    expect(loc.getCurrentPositionAsync.mock.calls).toEqual([
      [{ accuracy: 3, mayShowUserSettingsDialog: false }],
      [{ accuracy: 3, mayShowUserSettingsDialog: true }],
      [{ accuracy: 3, mayShowUserSettingsDialog: false }],
    ]);
  });

  it('does nothing when no driver is on shift on this device', async () => {
    shift.driverId = null;
    await runTask({ data: nudge, error: null });
    expect(answerKeepalive).not.toHaveBeenCalled();
  });

  it('never throws when the answer fails', async () => {
    answerKeepalive.mockRejectedValueOnce(new Error('network'));
    await expect(runTask({ data: nudge, error: null })).resolves.toBeUndefined();
  });
});
