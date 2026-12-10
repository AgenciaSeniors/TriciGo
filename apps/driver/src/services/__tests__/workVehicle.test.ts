// ============================================================
// The vehicle the accept broadcast announces (workVehicle.ts) has to be the one
// the server ended up with, also when answers come late, out of order or never
// (cross-review of TG-6: two choices answered in reverse announced the wrong
// vehicle).
// ============================================================

import type { Vehicle } from '@tricigo/types';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { getVehicle } = vi.hoisted(() => ({ getVehicle: vi.fn() }));
vi.mock('@tricigo/api', () => ({ driverService: { getVehicle } }));

import { changeWorkVehicle, getWorkVehicle, loadWorkVehicle } from '../workVehicle';

let n = 0;
let driverId: string;
const vehicle = (id: string) => ({ id, driver_id: driverId }) as Vehicle;
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (err: unknown) => void;
  const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}

beforeEach(() => {
  driverId = `driver-${++n}`;
  getVehicle.mockReset();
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

  it('a choice without an answer: the server may have done it, so it is read again', async () => {
    getVehicle.mockResolvedValueOnce(vehicle('a'));
    await loadWorkVehicle(driverId);
    getVehicle.mockResolvedValueOnce(vehicle('b'));

    await expect(
      changeWorkVehicle(driverId, () => Promise.reject(new TypeError('Network request failed')), () => vehicle('b')),
    ).rejects.toThrow('Network request failed');
    await settle();

    expect(getWorkVehicle(driverId)?.id).toBe('b');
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
