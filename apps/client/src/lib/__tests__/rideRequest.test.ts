import { describe, expect, it } from 'vitest';
import {
  buildRideRequest,
  confirmRequest,
  stillConfirmed,
  type RideRequestBuilder,
  type RideRequestState,
} from '../rideRequest';

// TG-355 round 7: the request a tap confirmed is compared as a whole value.
// Every round of review found one more input left out of a hand-made list
// (fare, discounts, shared-ride terms, the vehicle). These tests prove the
// comparison covers every field of the request, including one added later.

const state = (over: Partial<RideRequestState['draft']> = {}, top: Partial<RideRequestState> = {}): RideRequestState => ({
  draft: {
    serviceType: 'triciclo_basico',
    paymentMethod: 'cash',
    pickup: { address: 'Prado e/ Dragones y San José', location: { latitude: 23.1352, longitude: -82.3597 } },
    dropoff: { address: 'Hotel Nacional', location: { latitude: 23.1436, longitude: -82.3815 } },
    waypoints: [],
    scheduledAt: null,
    corporateAccountId: null,
    insuranceSelected: false,
    ridePreferences: {},
    shareRide: true,
    passengerCount: 1,
    walletRatio: 0.5,
    guest: null,
    delivery: {
      packageDescription: '', recipientName: '', recipientPhone: '', estimatedWeightKg: '',
      specialInstructions: '', packageCategory: null, packageLengthCm: '', packageWidthCm: '', packageHeightCm: '',
      clientAccompanies: false, deliveryVehicleType: 'moto',
    },
    ...over,
  },
  fareEstimate: { estimated_fare_cup: 1250, estimated_fare_trc: 1250, estimated_distance_m: 4900, estimated_duration_s: 1080 },
  promoResult: null,
  partnerDiscount: null,
  shareTerms: { pctPerSeat: 7, capacity: 4 },
  motoReplacement: null,
  guestRidesEnabled: false,
  ...top,
}) as unknown as RideRequestState;

describe('the confirmed ride request', () => {
  it('a field added to the request later is covered without touching the helper', () => {
    // A future input the request does not send today...
    const futureInput = (s: RideRequestState) => (s.draft as { futureInput?: string }).futureInput ?? null;
    const before = state();
    const after = state({ futureInput: 'other' } as never);
    expect(stillConfirmed(after, confirmRequest(before))).toBe(true);
    // ...becomes a field of the request: the same helper now tells them apart.
    const withNewField: RideRequestBuilder = (s) => ({ ...buildRideRequest(s)!, future_field: futureInput(s) });
    const kept = confirmRequest(before, withNewField);
    expect(stillConfirmed(before, kept, withNewField)).toBe(true);
    expect(stillConfirmed(after, kept, withNewField)).toBe(false);
  });

  it('every field of the request is compared', () => {
    const s = state();
    const base = buildRideRequest(s)! as unknown as Record<string, unknown>;
    const kept = confirmRequest(s);
    const keys = Object.keys(base);
    expect(keys.length).toBeGreaterThan(20);
    for (const key of keys) {
      const changed: RideRequestBuilder = () => ({ ...base, [key]: `changed:${String(base[key])}` });
      expect(stillConfirmed(s, kept, changed), key).toBe(false);
    }
  });

  it('a vehicle with the same price is a different request (R7-B2)', () => {
    const kept = confirmRequest(state());
    expect(stillConfirmed(state({ serviceType: 'auto_standard' }), kept)).toBe(false);
  });

  it('changed shared-ride terms change the confirmed price (R7-B1)', () => {
    const kept = confirmRequest(state());
    expect(stillConfirmed(state({}, { shareTerms: null }), kept)).toBe(false);
    expect(stillConfirmed(state({}, { shareTerms: { pctPerSeat: 0, capacity: 4 } }), kept)).toBe(false);
    // Terms the price does not use (sharing off) are no change.
    const off = confirmRequest(state({ shareRide: false }));
    expect(stillConfirmed(state({ shareRide: false }, { shareTerms: null }), off)).toBe(true);
  });

  it('the same state confirms itself, whatever the key order', () => {
    const s = state();
    const reordered = { ...s, draft: Object.fromEntries(Object.entries(s.draft).reverse()) } as RideRequestState;
    expect(stillConfirmed(reordered, confirmRequest(s))).toBe(true);
  });

  it('a placeholder pickup that resolves on the same point is no change', () => {
    const tapped = state({ pickup: { address: 'Detectando dirección...', location: { latitude: 23.1352, longitude: -82.3597 } } });
    const kept = confirmRequest(tapped);
    expect(stillConfirmed(state(), kept)).toBe(true);
    const moved = state({ pickup: { address: 'Prado', location: { latitude: 23.12, longitude: -82.36 } } });
    expect(stillConfirmed(moved, kept)).toBe(false);
  });

  it('the payment method and the discounts are part of the request', () => {
    const kept = confirmRequest(state());
    expect(stillConfirmed(state({ paymentMethod: 'tricicoin' }), kept)).toBe(false);
    expect(stillConfirmed(state({}, { promoResult: { valid: true, promotionId: 'p', discountAmount: 200 } as never }), kept)).toBe(false);
    expect(stillConfirmed(state({}, { partnerDiscount: { found: true, discount_cup: 50 } as never }), kept)).toBe(false);
  });
});
