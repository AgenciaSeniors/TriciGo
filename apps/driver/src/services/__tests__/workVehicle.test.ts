// ============================================================
// The vehicle the accept broadcast announces (workVehicle.ts) has to be the one
// the server ended up with, also when answers come late, out of order or never
// (cross-review of TG-6: two choices answered in reverse announced the wrong
// vehicle).
// ============================================================

import type { Vehicle } from '@tricigo/types';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { getVehicle } = vi.hoisted(() => ({ getVehicle: vi.fn() }));
vi.mock('@tricigo/api', async () => ({
  AppError: (await vi.importActual<typeof import('@tricigo/api')>('@tricigo/api')).AppError,
  driverService: { getVehicle },
}));

import { AppError } from '@tricigo/api';
import { changeWorkVehicle, getWorkVehicle, loadWorkVehicle, vehicleToAnnounce } from '../workVehicle';

let n = 0;
let driverId: string;
const vehicle = (id: string) => ({ id, driver_id: driverId }) as Vehicle;
const settle = () => vi.advanceTimersByTimeAsync(0);
const MINUTE = 60_000;
const lost = () => Promise.reject(new TypeError('Network request failed'));

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (err: unknown) => void;
  const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}

beforeEach(() => {
  driverId = `driver-${++n}`;
  getVehicle.mockReset();
  vi.useFakeTimers();
});

afterEach(async () => {
  // A change without an answer in one test does not reach the next one.
  await vi.advanceTimersByTimeAsync(2 * MINUTE);
  const now = Date.now();
  vi.useRealTimers();
  vi.useFakeTimers({ now });
});

describe('workVehicle', () => {
  it('reads it once', async () => {
    getVehicle.mockResolvedValue(vehicle('a'));
    await loadWorkVehicle(driverId);
    await loadWorkVehicle(driverId);
    expect(getVehicle).toHaveBeenCalledTimes(1);
    expect(getWorkVehicle(driverId)?.id).toBe('a');
  });

  it('after a choice it is the chosen one, without reading it again', async () => {
    await changeWorkVehicle(driverId, async () => ({ changed: true }), () => vehicle('b'));
    await settle();
    expect(getWorkVehicle(driverId)?.id).toBe('b');
    expect(getVehicle).not.toHaveBeenCalled();
  });

  it('two choices answered in reverse: it asks the server which one stayed', async () => {
    const b = deferred<void>();
    const c = deferred<void>();
    getVehicle.mockResolvedValue(vehicle('c')); // the server took B and then C
    const first = changeWorkVehicle(driverId, () => b.promise, () => vehicle('b'));
    const second = changeWorkVehicle(driverId, () => c.promise, () => vehicle('c'));

    c.resolve();
    await second;
    expect(getWorkVehicle(driverId)).toBeNull(); // the other one may still change it
    b.resolve();
    await first;
    await settle();

    expect(getWorkVehicle(driverId)?.id).toBe('c');
  });

  it('two choices answered in order: it asks too, since the server may have taken them in reverse', async () => {
    const b = deferred<void>();
    const c = deferred<void>();
    getVehicle.mockResolvedValue(vehicle('b')); // the server took C and then B
    const first = changeWorkVehicle(driverId, () => b.promise, () => vehicle('b'));
    const second = changeWorkVehicle(driverId, () => c.promise, () => vehicle('c'));

    b.resolve();
    await first;
    c.resolve();
    await second;
    await settle();

    expect(getWorkVehicle(driverId)?.id).toBe('b');
  });

  it('a choice without an answer that lands later: the old one, read before, is not kept', async () => {
    getVehicle.mockResolvedValueOnce(vehicle('a'));
    await loadWorkVehicle(driverId);

    await expect(changeWorkVehicle(driverId, lost, () => vehicle('b'))).rejects.toThrow('Network request failed');
    getVehicle.mockResolvedValue(vehicle('a')); // the server has not finished it
    await settle();
    await loadWorkVehicle(driverId);
    expect(getWorkVehicle(driverId)).toBeNull();

    getVehicle.mockResolvedValue(vehicle('b')); // it landed
    await vi.advanceTimersByTimeAsync(MINUTE);
    expect(getWorkVehicle(driverId)?.id).toBe('b');
  });

  it('a new choice while the one without an answer may still land is not taken for the last one', async () => {
    await expect(changeWorkVehicle(driverId, lost, () => vehicle('b'))).rejects.toThrow();
    await changeWorkVehicle(driverId, async () => undefined, () => vehicle('c'));
    expect(getWorkVehicle(driverId)).toBeNull();

    getVehicle.mockResolvedValue(vehicle('b')); // b landed after c
    await vi.advanceTimersByTimeAsync(MINUTE);
    expect(getWorkVehicle(driverId)?.id).toBe('b');
  });

  it.each([
    ['a reason of the server', new AppError('Ese vehículo todavía no está aprobado.', 'VEHICLE_NOT_APPROVED', 400)],
    ['a database error', { code: '57014', message: 'canceling statement due to statement timeout' }],
  ])('refused with %s: nothing is left running, so it is read at once', async (_why, err) => {
    getVehicle.mockResolvedValue(vehicle('a'));
    await expect(changeWorkVehicle(driverId, () => Promise.reject(err), () => vehicle('b'))).rejects.toEqual(err);
    await settle();
    expect(getWorkVehicle(driverId)?.id).toBe('a');
  });

  describe('what the accept announces', () => {
    beforeEach(async () => {
      getVehicle.mockResolvedValueOnce(vehicle('a'));
      await loadWorkVehicle(driverId);
    });

    it('the vehicle the server put on the ride', () => {
      expect(vehicleToAnnounce(driverId, 'a')?.id).toBe('a');
    });

    it('no vehicle when the ride has another one, and the new one is read for the next ride', async () => {
      getVehicle.mockResolvedValueOnce(vehicle('b'));
      expect(vehicleToAnnounce(driverId, 'b')).toBeNull();
      await settle();
      expect(vehicleToAnnounce(driverId, 'b')?.id).toBe('b');
    });

    it('the one at hand while rides carry no vehicle (before 00713)', () => {
      expect(vehicleToAnnounce(driverId, undefined)?.id).toBe('a');
    });
  });

  it('a read that started before a choice does not put the old one back', async () => {
    const read = deferred<Vehicle>();
    getVehicle.mockReturnValueOnce(read.promise);
    const loading = loadWorkVehicle(driverId);
    await changeWorkVehicle(driverId, async () => undefined, () => vehicle('b'));

    read.resolve(vehicle('a'));
    await loading;

    expect(getWorkVehicle(driverId)?.id).toBe('b');
  });

  it('without a connection nothing is announced, and the next check reads it', async () => {
    getVehicle.mockRejectedValueOnce(new TypeError('Network request failed'));
    await changeWorkVehicle(driverId, async () => undefined, () => null);
    await settle();
    expect(getWorkVehicle(driverId)).toBeNull();

    getVehicle.mockResolvedValueOnce(vehicle('a'));
    await loadWorkVehicle(driverId);
    expect(getWorkVehicle(driverId)?.id).toBe('a');
  });
});
