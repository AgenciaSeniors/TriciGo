// @vitest-environment jsdom
// ============================================================
// The automatic arrival at a stop (DE-2.1) measures only a position it knows.
//
// A stop added during the ride arrives by realtime without numbers (00139). As NaN it
// measured 0 m (haversineDistance answers 0 to a missing number), so the app marked the
// arrival 8 s later with the stop kilometres away, and the server takes it once (00655)
// (TG-78 dispatch review).
// ============================================================
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';

const showToast = vi.hoisted(() => vi.fn());
vi.mock('react-native-toast-message', () => ({ default: { show: showToast } }));
vi.mock('@tricigo/api', () => ({ trackValidationEvent: vi.fn() }));
vi.mock('@tricigo/i18n', () => ({ useTranslation: () => ({ t: (k: string) => k }) }));
vi.mock('@tricigo/utils', async () => import('../../../../../packages/utils/src/geo'));

import { useWaypointProximity } from '../useWaypointProximity';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const DRIVER = { latitude: 23.13, longitude: -82.38 };
// 0.001° of longitude is about 102 m here.
const NEAR = { latitude: 23.13, longitude: -82.3798 };
const FAR = { latitude: 23.13, longitude: -82.36 };

const onAutoArrive = vi.fn();
let near = false;
function Probe({ stop }: { stop: { latitude: number; longitude: number } }) {
  near = useWaypointProximity({
    rideId: 'ride-1',
    status: 'in_progress',
    nextWaypoint: { id: 'wp-1', sort_order: 1, ...stop },
    driverLocation: DRIVER,
    onAutoArrive,
  }).nearWaypoint;
  return null;
}

let root: Root;
const show = (stop: { latitude: number; longitude: number }) =>
  act(async () => { root.render(createElement(Probe, { stop })); });
const wait = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });

beforeEach(() => {
  vi.useFakeTimers();
  onAutoArrive.mockClear();
  showToast.mockClear();
  near = false;
  root = createRoot(document.createElement('div'));
});
afterEach(async () => {
  await act(async () => root.unmount());
  vi.useRealTimers();
});

describe('automatic arrival at a stop', () => {
  it('marks it 8 s after the driver is within 50 m', async () => {
    await show(NEAR);
    expect(near).toBe(true);
    expect(showToast).toHaveBeenCalledTimes(1);
    await wait(8_100);
    expect(onAutoArrive).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['without numbers', { latitude: Number.NaN, longitude: Number.NaN }],
    ['at 0,0', { latitude: 0, longitude: 0 }],
  ])('a stop %s is not near, and is never marked', async (_name, stop) => {
    await show(stop);
    expect(near).toBe(false);
    await wait(10_000);
    expect(showToast).not.toHaveBeenCalled();
    expect(onAutoArrive).not.toHaveBeenCalled();
  });

  it('its position arrives later and is near: marked then, without the driver moving', async () => {
    await show({ latitude: Number.NaN, longitude: Number.NaN });
    await show(NEAR);
    await wait(8_100);
    expect(onAutoArrive).toHaveBeenCalledTimes(1);
  });

  it('its position is corrected to a far one: the arrival under way is called off', async () => {
    await show(NEAR);
    await wait(4_000);
    await show(FAR);
    expect(near).toBe(false);
    await wait(10_000);
    expect(onAutoArrive).not.toHaveBeenCalled();
  });
});
