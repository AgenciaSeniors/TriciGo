// ============================================================
// Driver sign-up with a bicycle (TG-4): no plate, year or seats, up to 15 kg,
// and only the ID card, the selfie and the photo.
// ============================================================

import { beforeEach, describe, expect, it } from 'vitest';
import { router } from 'expo-router';
import { getButton, getByText, getField, press, renderScreen, screenText, typeInto, waitFor } from '@tricigo/screen-test/dom';
import { installFakeSupabase, json } from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';
import { BICYCLE_MAX_WEIGHT_KG, PACKAGE_CATEGORY_LABELS } from '@tricigo/utils';
import { documentsForVehicle, useOnboardingStore } from '@/stores/onboarding.store';
import { resetBicycleSupported } from '@/hooks/useBicycleSupported';
import VehicleInfoScreen from '../../../app/onboarding/vehicle-info';

const d = (key: string, options = {}) => tr(key, { ns: 'driver', ...options });

beforeEach(() => {
  installFakeSupabase().onPath('/rest/v1/', () => json([]));
  useOnboardingStore.getState().reset();
  resetBicycleSupported();
});

async function fillBicycle(weight: string) {
  await renderScreen(VehicleInfoScreen);
  await press(await waitFor(() => getByText(d('onboarding.bicicleta')), 3000));
  await typeInto(getField('Azul'), 'Roja');
  await typeInto(getField(String(BICYCLE_MAX_WEIGHT_KG)), weight);
  await press(getByText(PACKAGE_CATEGORY_LABELS.documentos.es));
  await press(getButton(tr('next')));
}

describe('sign-up with a bicycle', () => {
  it('goes on without plate, year, seats, make or model, and always takes deliveries', async () => {
    await fillBicycle('10');
    expect(router.push).toHaveBeenCalledWith('/onboarding/documents');
    expect(useOnboardingStore.getState().vehicle).toMatchObject({
      type: 'bicicleta',
      service_type_slug: 'bicicleta_envio',
      color: 'Roja',
      // "Sin chapa" (00745, 00782), not an empty plate.
      plate_number: 'Sin chapa',
      has_plate: false,
      year: '',
      capacity: '',
      accepts_cargo: true,
      max_cargo_weight_kg: '10',
    });
  });

  it('does not ask for a plate and says that a bicimoto is a moto', async () => {
    await renderScreen(VehicleInfoScreen);
    await press(await waitFor(() => getByText(d('onboarding.bicicleta')), 3000));
    expect(screenText()).not.toContain(d('onboarding.plate_number'));
    expect(screenText()).toContain(d('onboarding.bicycle_note', { max: BICYCLE_MAX_WEIGHT_KG }));
  });

  it('refuses more than 15 kg', async () => {
    await fillBicycle('16');
    expect(router.push).not.toHaveBeenCalled();
    expect(screenText()).toContain(d('onboarding.error_bicycle_weight', { max: BICYCLE_MAX_WEIGHT_KG }));
  });
});

// Before 00781 the server refuses the vehicle type: the column the app asks about does not exist yet.
function serverWithoutBicycles() {
  const backend = installFakeSupabase();
  backend.onPath('/rest/v1/', () => json([]));
  // The last handler that matches wins.
  backend.onPath('/rest/v1/driver_profiles', (req) =>
    req.path.includes('cargo_only')
      ? json({ code: '42703', message: 'column driver_profiles.cargo_only does not exist' }, { status: 400 })
      : json([]),
  );
}

describe('before the server takes bicycles', () => {
  it('does not offer the bicycle, and keeps the other vehicles', async () => {
    serverWithoutBicycles();
    await renderScreen(VehicleInfoScreen);
    await waitFor(() => expect(screenText()).toContain(d('onboarding.moto')), 3000);
    expect(screenText()).not.toContain(d('onboarding.bicicleta'));
  });

  it('sends a draft that chose the bicycle back to choosing', async () => {
    serverWithoutBicycles();
    const draft = useOnboardingStore.getState().vehicle;
    useOnboardingStore.getState().setVehicle({ ...draft, type: 'bicicleta', service_type_slug: 'bicicleta_envio' });
    await renderScreen(VehicleInfoScreen);
    await waitFor(() => expect(useOnboardingStore.getState().vehicle.type).toBeNull(), 3000);
    expect(useOnboardingStore.getState().vehicle.service_type_slug).toBeUndefined();
  });
});

describe('documentsForVehicle', () => {
  const types = (type: Parameters<typeof documentsForVehicle>[1]) =>
    documentsForVehicle(useOnboardingStore.getState().documents, type).map((doc) => doc.document_type);

  it('asks a bicycle for three documents', () => {
    expect(types('bicicleta')).toEqual(['national_id', 'selfie', 'vehicle_photo']);
  });

  it('keeps the six of the other vehicles, the optional one included', () => {
    expect(types('moto')).toEqual([
      'national_id', 'selfie', 'drivers_license', 'operating_license', 'vehicle_registration', 'vehicle_photo',
    ]);
  });
});
