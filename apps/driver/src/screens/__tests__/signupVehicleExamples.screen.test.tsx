// ============================================================
// Driver sign-up (TG-396): the make and model hints are the example of the chosen
// vehicle, the same ones as in "Agregar vehículo" (TG-368). They were one list for
// every type, so a cyclist read "Yamaha" and "YBR 125". A hint is only a hint: it
// never fills, clears or gets saved as the driver's make or model.
// ============================================================

import { act } from 'react';
import { beforeEach, describe, expect, it } from 'vitest';
import { router } from 'expo-router';
import { i18n } from '@tricigo/i18n';
import type { ServiceTypeSlug, VehicleType } from '@tricigo/types';
import { BICYCLE_MAX_WEIGHT_KG, PACKAGE_CATEGORY_LABELS } from '@tricigo/utils';
import { getButton, getByText, getField, press, renderScreen, typeInto, waitFor } from '@tricigo/screen-test/dom';
import { installFakeSupabase, json, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';
import { resetBicycleSupported } from '@/hooks/useBicycleSupported';
import { useOnboardingStore } from '@/stores/onboarding.store';
import VehicleInfoScreen from '../../../app/onboarding/vehicle-info';

const EXAMPLES: Array<[VehicleType, string, string]> = [
  ['bicicleta', 'Trek', 'Marlin 5'],
  ['triciclo', 'Bajaj', 'RE'],
  ['moto', 'Yamaha', 'YBR 125'],
  ['auto', 'Lada', '2107'],
  ['confort', 'Toyota', 'Corolla'],
];

/** `profile.vehicle_example` in each language, written out: the text the driver reads. */
const LANGUAGES = [['es', 'Ej.:'], ['en', 'E.g.'], ['pt', 'Ex.:']] as const;

const driverText = (key: string, options = {}) => String(i18n.t(key, { ns: 'driver', ...options }));

/** The make and model inputs, by the label the driver sees. */
const fields = () => [
  getField(driverText('onboarding.vehicle_make')),
  getField(driverText('onboarding.vehicle_model')),
] as const;
const hints = () => fields().map((field) => field.placeholder);
const values = () => fields().map((field) => field.value);

/** Every hint on the form, for "that example is nowhere". */
const allHints = () => Array.from(document.querySelectorAll('input'), (input) => input.placeholder);

const card = (type: VehicleType) => waitFor(() => {
  const found = document.querySelector<HTMLElement>(`[data-testid="vehicle-type-${type}"]`);
  if (!found) throw new Error(`Missing vehicle type ${type}`);
  return found;
});
const choose = async (type: VehicleType) => press(await card(type));

let backend: FakeSupabase;

beforeEach(() => {
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', () => json([]));
  backend.onPath('/rest/v1/rpc/bicycles_supported', () => json(true));
  useOnboardingStore.getState().reset();
  resetBicycleSupported();
});

describe.each(LANGUAGES)('sign-up hints in %s', (language, prefix) => {
  beforeEach(async () => {
    await i18n.changeLanguage(language);
  });

  it('follow the chosen type on the same screen, and leave both fields empty', async () => {
    await renderScreen(VehicleInfoScreen);

    for (const [type, make, model] of EXAMPLES) {
      await choose(type);
      expect.soft(hints(), type).toEqual([`${prefix} ${make}`, `${prefix} ${model}`]);
      expect(values(), type).toEqual(['', '']);
    }
  });

  it('keep what was typed when the type changes, and show the new example once it is cleared', async () => {
    await renderScreen(VehicleInfoScreen);
    await choose('moto');
    await typeInto(fields()[0], 'Giant');
    await typeInto(fields()[1], 'Talon');

    await choose('bicicleta');
    expect(values()).toEqual(['Giant', 'Talon']);

    for (const field of fields()) await typeInto(field, '');
    expect(values()).toEqual(['', '']);
    expect(hints()).toEqual([`${prefix} Trek`, `${prefix} Marlin 5`]);
  });

  // The form asks for the details only after a type is chosen, so the only way to read the
  // generic hints here is a draft whose service has no card on this screen.
  it('are the generic ones while no type is known', async () => {
    useOnboardingStore.getState().setVehicle({ service_type_slug: 'mensajeria' });
    await renderScreen(VehicleInfoScreen);

    expect(hints()).toEqual([
      driverText('onboarding.vehicle_make_placeholder'),
      driverText('onboarding.vehicle_model_placeholder'),
    ]);
  });
});

it('asks for no make or model before a type is chosen', async () => {
  await renderScreen(VehicleInfoScreen);
  await card('moto');

  expect(allHints()).toEqual([]);
});

it('follows the app language while the form is open', async () => {
  await renderScreen(VehicleInfoScreen);
  await choose('auto');
  expect(hints()).toEqual(['Ej.: Lada', 'Ej.: 2107']);

  await act(async () => { await i18n.changeLanguage('pt'); });

  expect(hints()).toEqual(['Ex.: Lada', 'Ex.: 2107']);
});

describe('a restored draft', () => {
  const COMFORT_DRAFTS: Array<[string, { type: VehicleType; service_type_slug?: ServiceTypeSlug }]> = [
    ['with its service', { type: 'confort', service_type_slug: 'auto_confort' }],
    ['from before the service was kept', { type: 'confort' }],
  ];

  it.each(COMFORT_DRAFTS)('of a Comfort %s shows the Comfort examples', async (_name, draft) => {
    useOnboardingStore.getState().setVehicle(draft);
    await renderScreen(VehicleInfoScreen);

    expect(hints()).toEqual(['Ej.: Toyota', 'Ej.: Corolla']);
    expect(values()).toEqual(['', '']);

    // The stored draft still says Comfort until "Siguiente": the hints are of the card just pressed.
    await choose('auto');
    expect(useOnboardingStore.getState().vehicle.type).toBe('confort');
    expect(hints()).toEqual(['Ej.: Lada', 'Ej.: 2107']);
  });

  it('of a bicycle the server does not take leaves no bicycle hint behind', async () => {
    backend.onPath('/rest/v1/rpc/bicycles_supported', () =>
      json({ code: 'PGRST202', message: 'Could not find the function public.bicycles_supported without parameters' }, { status: 404 }),
    );
    useOnboardingStore.getState().setVehicle({ type: 'bicicleta', service_type_slug: 'bicicleta_envio' });
    await renderScreen(VehicleInfoScreen);
    await waitFor(() => expect(useOnboardingStore.getState().vehicle.type).toBeNull());

    expect(allHints().filter((hint) => /Trek|Marlin/.test(hint))).toEqual([]);
    expect(document.querySelector('[data-testid="vehicle-type-bicicleta"]')).toBeNull();

    await choose('triciclo');
    expect(hints()).toEqual(['Ej.: Bajaj', 'Ej.: RE']);
    expect(values()).toEqual(['', '']);
  });
});

// A bicycle can go on without make or model, so it is where a hint could end up saved.
it('never saves the example, and shows it again when the driver comes back', async () => {
  const { unmount } = await renderScreen(VehicleInfoScreen);
  await choose('bicicleta');
  expect(hints()).toEqual(['Ej.: Trek', 'Ej.: Marlin 5']);
  await typeInto(getField(driverText('onboarding.vehicle_color')), 'Roja');
  await typeInto(getField(String(BICYCLE_MAX_WEIGHT_KG)), '10');
  await press(getByText(PACKAGE_CATEGORY_LABELS.documentos.es));
  await press(getButton(tr('next')));

  expect(router.push).toHaveBeenCalledWith('/onboarding/documents');
  expect(useOnboardingStore.getState().vehicle).toMatchObject({ type: 'bicicleta', make: '', model: '' });

  await unmount();
  await renderScreen(VehicleInfoScreen);
  expect(hints()).toEqual(['Ej.: Trek', 'Ej.: Marlin 5']);
  expect(values()).toEqual(['', '']);
});
