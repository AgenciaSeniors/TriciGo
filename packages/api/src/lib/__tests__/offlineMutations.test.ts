import { describe, it, expect, vi } from 'vitest';

// Mock the service modules so registering handlers has no real side effects.
const completeRide = vi.fn(async () => ({ final_fare_cup: 1000 }));
const cancelRide = vi.fn(async () => {});
vi.mock('../../services/driver.service', () => ({ driverService: { completeRide } }));
vi.mock('../../services/ride.service', () => ({ rideService: { cancelRide } }));
vi.mock('../../services/review.service', () => ({ reviewService: { submitReview: vi.fn() } }));
vi.mock('../../services/incident.service', () => ({ incidentService: { createSOSReport: vi.fn() } }));
vi.mock('../../services/support.service', () => ({ supportService: { createTicket: vi.fn() } }));

function createMockStorage() {
  const store = new Map<string, string>();
  return {
    getAllKeys: vi.fn(async () => [...store.keys()]),
    getItem: vi.fn(async (key: string) => store.get(key) ?? null),
    setItem: vi.fn(async (key: string, value: string) => { store.set(key, value); }),
    removeItem: vi.fn(async (key: string) => { store.delete(key); }),
    _store: store,
  };
}

async function loadFresh() {
  vi.resetModules();
  const queue = await import('../offlineQueue');
  const mutations = await import('../offlineMutations');
  return { queue, mutations };
}

describe('offlineMutations', () => {
  // The driver app closes trips on its own (pendingRideClose.ts). A charge must not wait here.
  it('never charges a trip', async () => {
    const { queue, mutations } = await loadFresh();
    await queue.initOfflineQueue(createMockStorage());
    mutations.registerAllOfflineMutations();
    await expect(queue.executeOrQueue('ride.complete', { rideId: 'r1' })).rejects.toThrow('No handler registered');
    expect(completeRide).not.toHaveBeenCalled();
  });
});
