// keepsSavedPlate mirrors when tg_vehicles_client_guard (00745) leaves a saved plate alone: the same
// type, a plate on both sides and the same plate by its key. Only then may "Editar vehículo" keep a
// plate a new vehicle could not get (an auto approved before 00745 with the old form's P123456).
import { describe, expect, it } from 'vitest';
import { isPlateAcceptable, keepsSavedPlate } from '../vehiclePlate';

const LEGACY_AUTO = { type: 'auto', plate: 'P123456', hasPlate: true };

describe('keepsSavedPlate', () => {
  it('keeps the saved plate when type and plate stay, also rewritten with spaces or lowercase', () => {
    expect(keepsSavedPlate('P123456', true, 'auto', LEGACY_AUTO)).toBe(true);
    expect(keepsSavedPlate('p 123-456', true, 'auto', LEGACY_AUTO)).toBe(true);
    // A plate a new vehicle could not get: the form would refuse it without the saved one.
    expect(isPlateAcceptable('P123456', true, 'auto')).toBe(false);
  });

  it('checks a new plate, a new type and a plate added to a vehicle without one', () => {
    expect(keepsSavedPlate('P000000', true, 'auto', LEGACY_AUTO)).toBe(false);
    expect(keepsSavedPlate('P123456', true, 'confort', LEGACY_AUTO)).toBe(false);
    expect(keepsSavedPlate('Sin chapa', true, 'moto', { type: 'moto', plate: 'Sin chapa', hasPlate: false })).toBe(false);
  });

  it('checks every plate when there is no saved vehicle (adding one)', () => {
    expect(keepsSavedPlate('P123456', true, 'auto', null)).toBe(false);
    expect(keepsSavedPlate('P123456', true, 'auto', undefined)).toBe(false);
  });
});
