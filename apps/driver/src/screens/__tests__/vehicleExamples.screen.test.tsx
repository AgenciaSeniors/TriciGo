import { beforeEach, describe, expect, it } from 'vitest';
import { i18n } from '@tricigo/i18n';
import type { DriverProfile } from '@tricigo/types';
import { getField, press, renderScreen, typeInto, waitFor } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase, restRowsResponse } from '@tricigo/screen-test/fakeSupabase';
import { resetBicycleSupported } from '@/hooks/useBicycleSupported';
import { useDriverStore } from '@/stores/driver.store';
import AddVehicleScreen from '../../../app/profile/add-vehicle';
import EditVehicleScreen from '../../../app/profile/edit-vehicle';
import { useOnboardingStore } from '@/stores/onboarding.store';
import SignupVehicleScreen from '../../../app/onboarding/vehicle-info';

const examples = [
  ['bicicleta', 'Trek', 'Marlin 5'],
  ['moto', 'Yamaha', 'YBR 125'],
  ['auto', 'Lada', '2107'],
  ['confort', 'Toyota', 'Corolla'],
  ['triciclo', 'Bajaj', 'RE'],
] as const;

function fields() {
  return [
    getField(i18n.t('onboarding.vehicle_make', { ns: 'driver' })),
    getField(i18n.t('onboarding.vehicle_model', { ns: 'driver' })),
  ] as const;
}

async function choose(type: typeof examples[number][0]) {
  const name = type === 'confort' ? 'Confort' : i18n.t('onboarding.' + type, { ns: 'driver' });
  await press(await waitFor(() => {
    const radio = document.querySelector<HTMLElement>(`[role="radio"][aria-label="${name}"]`);
    if (!radio) throw new Error(`Missing vehicle type ${name}`);
    return radio;
  }));
}

describe.each([['es', 'Ej.:'], ['en', 'E.g.'], ['pt', 'Ex.:']])('vehicle examples in %s', (lang, prefix) => {
  beforeEach(async () => {
    await i18n.changeLanguage(lang);
    resetBicycleSupported();
    useDriverStore.setState({
      profile: { id: '00000000-0000-4000-8000-0000000000d1', status: 'approved' } as DriverProfile,
      isOnline: false,
    });
    const backend = installFakeSupabase();
    backend.onPath('/rest/v1/', emptyRestResponse);
    backend.onPath('/rest/v1/vehicles', (req) => restRowsResponse(req, [{
      id: '00000000-0000-4000-8000-0000000000a1', type: 'bicicleta', is_active: true,
      make: 'Giant', model: 'Talon', color: 'Red', capacity: 0, year: 0, has_plate: false, plate_number: '',
    }]));
  });

  it('updates both hints on Add without filling or replacing the values', async () => {
    await renderScreen(AddVehicleScreen);
    expect.soft(fields()[1].placeholder).toBe('');
    for (const [type, make, model] of examples) {
      await choose(type);
      expect.soft(fields().map((f) => f.placeholder), type).toEqual([`${prefix} ${make}`, `${prefix} ${model}`]);
      expect(fields().map((f) => f.value)).toEqual(['', '']);
    }
    await typeInto(fields()[0], 'Giant');
    await typeInto(fields()[1], 'Talon');
    await choose('bicicleta');
    expect(fields().map((f) => f.value)).toEqual(['Giant', 'Talon']);
    expect(fields().map((f) => f.placeholder)).toEqual([`${prefix} Trek`, `${prefix} Marlin 5`]);
  });

  it('shows bicycle hints after clearing a saved make and model on Edit', async () => {
    await renderScreen(EditVehicleScreen);
    await waitFor(() => expect(fields().map((f) => f.value)).toEqual(['Giant', 'Talon']));
    for (const field of fields()) await typeInto(field, '');
    expect(fields().map((f) => f.value)).toEqual(['', '']);
    expect(fields().map((f) => f.placeholder)).toEqual([`${prefix} Trek`, `${prefix} Marlin 5`]);
  });

  // TG-396: the signup kept one list for every type.
  it('updates both hints in the signup too, without touching what was typed', async () => {
    useOnboardingStore.getState().reset();
    await renderScreen(SignupVehicleScreen);
    const card = (type: string) => waitFor(() => {
      const found = document.querySelector<HTMLElement>(`[data-testid="vehicle-type-${type}"]`);
      if (!found) throw new Error(`Missing vehicle type ${type}`);
      return found;
    });
    for (const [type, make, model] of examples) {
      await press(await card(type));
      expect.soft(fields().map((f) => f.placeholder), type).toEqual([`${prefix} ${make}`, `${prefix} ${model}`]);
      expect(fields().map((f) => f.value)).toEqual(['', '']);
    }
    await typeInto(fields()[0], 'Giant');
    await press(await card('bicicleta'));
    expect(fields().map((f) => f.value)).toEqual(['Giant', '']);
  });
});
