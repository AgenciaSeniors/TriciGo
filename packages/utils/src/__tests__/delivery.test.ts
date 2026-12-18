import { describe, it, expect } from 'vitest';
import {
  isCargoRide,
  isDeliveryForCargoOnly,
  deliveryVehicleToSlug,
  isPackageCompatible,
  deliveryVehicleOptions,
  DELIVERY_VEHICLE_TYPES,
  BICYCLE_MAX_WEIGHT_KG,
  type VehicleCargoCapabilities,
} from '../delivery';

// The driver's active-trip badge asked `service_type === 'triciclo_cargo'`,
// which is never the service type of a mensajería order: those are stored with
// the chosen VEHICLE's slug plus ride_mode='cargo'. So the badge never appeared,
// while the delivery details card rendered right above it from the correct
// check. These cases pin the shape that actually reaches both surfaces.
describe('isCargoRide', () => {
  it('recognises a delivery by ride_mode, whatever vehicle carries it', () => {
    for (const service_type of ['moto_standard', 'triciclo_basico', 'auto_standard', 'auto_confort']) {
      expect(isCargoRide({ service_type, ride_mode: 'cargo' })).toBe(true);
    }
  });

  it('still recognises the cargo-only tricycle service slug', () => {
    expect(isCargoRide({ service_type: 'triciclo_cargo', ride_mode: 'passenger' })).toBe(true);
  });

  it('does not mistake a passenger ride for a delivery', () => {
    expect(isCargoRide({ service_type: 'moto_standard', ride_mode: 'passenger' })).toBe(false);
    expect(isCargoRide({ service_type: 'triciclo_basico', ride_mode: 'passenger' })).toBe(false);
  });

  it('is the exact check the old badge got wrong', () => {
    // A real mensajería order, as production stores it.
    const delivery = { service_type: 'moto_standard', ride_mode: 'cargo' };
    expect(delivery.service_type === 'triciclo_cargo').toBe(false); // what the badge asked
    expect(isCargoRide(delivery)).toBe(true); // what it should have asked
  });

  it('survives a missing or partial ride without throwing', () => {
    expect(isCargoRide(null)).toBe(false);
    expect(isCargoRide(undefined)).toBe(false);
    expect(isCargoRide({})).toBe(false);
    expect(isCargoRide({ ride_mode: null, service_type: null })).toBe(false);
  });
});

describe('deliveryVehicleToSlug', () => {
  it('maps every vehicle to the slug its delivery is priced and matched with', () => {
    expect(deliveryVehicleToSlug('moto')).toBe('moto_standard');
    expect(deliveryVehicleToSlug('triciclo')).toBe('triciclo_basico');
    expect(deliveryVehicleToSlug('auto')).toBe('auto_standard');
    // confort prices at confort rates, and since 00650 dispatch offers it
    // only to confort drivers.
    expect(deliveryVehicleToSlug('confort')).toBe('auto_confort');
    expect(deliveryVehicleToSlug('bicicleta')).toBe('bicicleta_envio');
  });

  it('never yields the mensajeria pseudo-slug, which no ride is stored with', () => {
    for (const v of ['moto', 'triciclo', 'auto', 'confort', 'bicicleta'] as const) {
      expect(deliveryVehicleToSlug(v)).not.toBe('mensajeria');
    }
  });
});

// get_cargo_vehicle_caps returns, per vehicle type, the largest limit any
// active cargo vehicle declares, the union of their categories and how many
// there are. A vehicle with no limit for a dimension is skipped by dispatch
// (find_best_drivers: `v.max_cargo_weight_kg IS NOT NULL AND ... >= weight`),
// so a type where no vehicle declares the limit cannot take a package that
// states it.
function caps(type: VehicleCargoCapabilities['type'], over: Partial<VehicleCargoCapabilities> = {}): VehicleCargoCapabilities {
  return {
    type,
    maxWeightKg: 20,
    maxLengthCm: 60,
    maxWidthCm: 40,
    maxHeightCm: 40,
    acceptedCategories: ['documentos', 'comida', 'paquete_pequeno'],
    availableCount: 3,
    ...over,
  };
}

describe('isPackageCompatible', () => {
  it('accepts a package inside every limit', () => {
    expect(isPackageCompatible({ weightKg: 5, lengthCm: 30, category: 'comida' }, caps('moto'))).toEqual({ compatible: true });
  });

  it('names the first limit the package passes', () => {
    expect(isPackageCompatible({ weightKg: 25 }, caps('moto')).reason).toBe('exceeds_weight');
    expect(isPackageCompatible({ lengthCm: 61 }, caps('moto')).reason).toBe('exceeds_length');
    expect(isPackageCompatible({ widthCm: 41 }, caps('moto')).reason).toBe('exceeds_width');
    expect(isPackageCompatible({ heightCm: 41 }, caps('moto')).reason).toBe('exceeds_height');
    expect(isPackageCompatible({ category: 'fragil' }, caps('moto')).reason).toBe('category_not_accepted');
  });

  it('treats a limit no vehicle declares as one the package cannot meet, like dispatch', () => {
    expect(isPackageCompatible({ weightKg: 1 }, caps('moto', { maxWeightKg: null })).reason).toBe('exceeds_weight');
    expect(isPackageCompatible({ lengthCm: 1 }, caps('moto', { maxLengthCm: null })).reason).toBe('exceeds_length');
    expect(isPackageCompatible({ widthCm: 1 }, caps('moto', { maxWidthCm: null })).reason).toBe('exceeds_width');
    expect(isPackageCompatible({ heightCm: 1 }, caps('moto', { maxHeightCm: null })).reason).toBe('exceeds_height');
    expect(isPackageCompatible({ category: 'comida' }, caps('moto', { acceptedCategories: [] })).reason).toBe('category_not_accepted');
  });

  it('ignores a limit the package does not state', () => {
    const none = caps('moto', { maxWeightKg: null, maxLengthCm: null, maxWidthCm: null, maxHeightCm: null, acceptedCategories: [] });
    expect(isPackageCompatible({}, none)).toEqual({ compatible: true });
  });

  it('blocks a type with no cargo vehicles', () => {
    expect(isPackageCompatible({}, caps('moto', { availableCount: 0 })).reason).toBe('no_vehicles_available');
  });
});

describe('deliveryVehicleOptions', () => {
  it('lists the four delivery vehicles in the order both pickers show', () => {
    expect(DELIVERY_VEHICLE_TYPES).toEqual(['moto', 'triciclo', 'auto', 'confort']);
    expect(deliveryVehicleOptions([], {}).map((o) => o.type)).toEqual(['moto', 'triciclo', 'auto', 'confort']);
  });

  it('blocks nothing while the capabilities are unknown (loading, or the read failed)', () => {
    // A failed read is not "no vehicle can carry it": the rider app used to
    // grey out all four for the rest of the session after one failed request.
    const options = deliveryVehicleOptions(null, { weightKg: 500, category: 'fragil' });
    expect(options.every((o) => o.compatibility.compatible)).toBe(true);
  });

  it('blocks a vehicle type that has no cargo vehicles in a loaded list', () => {
    const options = deliveryVehicleOptions([caps('moto'), caps('auto')], {});
    expect(options.find((o) => o.type === 'triciclo')!.compatibility).toEqual({ compatible: false, reason: 'no_vehicles_available' });
    expect(options.find((o) => o.type === 'moto')!.compatibility.compatible).toBe(true);
  });

  it('checks every stated limit against each type', () => {
    const options = deliveryVehicleOptions(
      [caps('moto', { maxWidthCm: 30 }), caps('triciclo', { maxWidthCm: 120 }), caps('auto'), caps('confort')],
      { weightKg: 4, widthCm: 50, category: 'paquete_pequeno' },
    );
    expect(options.map((o) => [o.type, o.compatibility.reason ?? 'ok'])).toEqual([
      ['moto', 'exceeds_width'],
      ['triciclo', 'ok'],
      ['auto', 'exceeds_width'],
      ['confort', 'exceeds_width'],
    ]);
  });

  // Dispatch offers an Auto delivery (auto_standard) to auto and confort drivers,
  // and a Confort one (auto_confort) only to confort (_vehicle_types_for_service,
  // 00669). The picker has to answer for the same pool, or it blocks an option the
  // server would serve and pushes the rider to the dearer Confort.
  it('offers Auto when only a Confort can carry the package', () => {
    const options = deliveryVehicleOptions(
      [caps('auto', { maxWeightKg: 20 }), caps('confort', { maxWeightKg: 300 })],
      { weightKg: 30 },
    );
    expect(options.find((o) => o.type === 'auto')!.compatibility).toEqual({ compatible: true });
    expect(options.find((o) => o.type === 'confort')!.compatibility).toEqual({ compatible: true });
  });

  it('offers Auto when there is no auto vehicle but a Confort fits', () => {
    const options = deliveryVehicleOptions([caps('confort')], { weightKg: 5 });
    expect(options.find((o) => o.type === 'auto')!.compatibility).toEqual({ compatible: true });
  });

  it('keeps Confort to Confort vehicles: a big Auto does not open it', () => {
    const options = deliveryVehicleOptions(
      [caps('auto', { maxWeightKg: 300 }), caps('confort', { maxWeightKg: 20 })],
      { weightKg: 30 },
    );
    expect(options.find((o) => o.type === 'auto')!.compatibility).toEqual({ compatible: true });
    expect(options.find((o) => o.type === 'confort')!.compatibility).toEqual({ compatible: false, reason: 'exceeds_weight' });
  });

  it('blocks Auto when neither pool vehicle fits, naming the Auto limit first', () => {
    const options = deliveryVehicleOptions(
      [caps('auto', { maxWeightKg: 20 }), caps('confort', { maxWeightKg: 25, maxLengthCm: 10 })],
      { weightKg: 30, lengthCm: 50 },
    );
    expect(options.find((o) => o.type === 'auto')!.compatibility).toEqual({ compatible: false, reason: 'exceeds_weight' });
  });

  it('names the Confort limit when there is no auto vehicle and the Confort does not fit', () => {
    const options = deliveryVehicleOptions([caps('confort', { maxWeightKg: 20 })], { weightKg: 30 });
    expect(options.find((o) => o.type === 'auto')!.compatibility).toEqual({ compatible: false, reason: 'exceeds_weight' });
  });

  // TG-4: the bicycle opens to test accounts first (platform_config.bicicleta_public).
  it('adds the bicycle only when asked to', () => {
    expect(deliveryVehicleOptions(null, {}).some((o) => o.type === 'bicicleta')).toBe(false);
    expect(deliveryVehicleOptions(null, {}, { includeBicycle: true }).map((o) => o.type)).toEqual([
      'bicicleta',
      ...DELIVERY_VEHICLE_TYPES,
    ]);
  });

  it('holds a bicycle to 15 kg, also while the capabilities are unknown', () => {
    expect(BICYCLE_MAX_WEIGHT_KG).toBe(15);
    const bicycle = (weightKg: number, list: VehicleCargoCapabilities[] | null) =>
      deliveryVehicleOptions(list, { weightKg }, { includeBicycle: true }).find((o) => o.type === 'bicicleta')!.compatibility;
    const declared = [caps('bicicleta', { maxWeightKg: 40 })];
    for (const list of [null, declared]) {
      expect(bicycle(15, list)).toEqual({ compatible: true });
      expect(bicycle(15.1, list)).toEqual({ compatible: false, reason: 'exceeds_weight' });
    }
  });

  it('asks for the weight before it offers a bicycle', () => {
    for (const list of [null, [caps('bicicleta', { maxWeightKg: 15 })]]) {
      expect(deliveryVehicleOptions(list, {}, { includeBicycle: true })[0]!.compatibility)
        .toEqual({ compatible: false, reason: 'weight_required' });
    }
  });

  it('keeps a bicycle delivery to bicycles', () => {
    const options = deliveryVehicleOptions([caps('moto')], { weightKg: 2 }, { includeBicycle: true });
    expect(options.find((o) => o.type === 'bicicleta')!.compatibility).toEqual({ compatible: false, reason: 'no_vehicles_available' });
  });

  it('does not lend vehicles to moto or triciclo', () => {
    const options = deliveryVehicleOptions(
      [caps('moto', { maxWeightKg: 5 }), caps('auto', { maxWeightKg: 300 }), caps('confort', { maxWeightKg: 300 })],
      { weightKg: 30 },
    );
    expect(options.find((o) => o.type === 'moto')!.compatibility).toEqual({ compatible: false, reason: 'exceeds_weight' });
    expect(options.find((o) => o.type === 'triciclo')!.compatibility).toEqual({ compatible: false, reason: 'no_vehicles_available' });
  });
});

// TG-4 (Codex review of #1551, R03): the offers a "Solo mensajería" driver keeps, as the server
// decides them (00781, _ride_refused_by_mode).
describe('isDeliveryForCargoOnly', () => {
  it('keeps a delivery and a mensajería order', () => {
    expect(isDeliveryForCargoOnly({ ride_mode: 'cargo', service_type: 'moto_standard' })).toBe(true);
    expect(isDeliveryForCargoOnly({ ride_mode: 'passenger', service_type: 'mensajeria' })).toBe(true);
  });
  it('drops a ride, also a triciclo_cargo one the server took back', () => {
    expect(isDeliveryForCargoOnly({ ride_mode: 'passenger', service_type: 'triciclo_cargo' })).toBe(false);
    expect(isDeliveryForCargoOnly({ ride_mode: 'passenger', service_type: 'auto_standard' })).toBe(false);
    expect(isDeliveryForCargoOnly(null)).toBe(false);
  });
});
