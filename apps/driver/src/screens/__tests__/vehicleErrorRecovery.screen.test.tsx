// ============================================================
// TG-337: correcting a vehicle field clears its error at once.
//
// The three vehicle forms ("Agregar vehículo", "Editar vehículo" and the
// signup step) wrote their errors only when the driver pressed the button,
// so a year or a plate already fixed kept its red text and its screen-reader
// hint until the next press. Now a flagged field loses its error as soon as
// its value is right; an unrelated error (the other field, the photos) stays,
// nothing is flagged while typing before the first press, and the press still
// validates everything.
// ============================================================

import type { DriverProfile, User, Vehicle } from '@tricigo/types';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { Alert } from 'react-native';
import { driverService } from '@tricigo/api';
import { i18n } from '@tricigo/i18n';
import { setSearchParams } from '@tricigo/screen-test/expo-router';
import { getButton, getField, press, renderScreen, screenText, typeInto, waitFor } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase, restRowsResponse } from '@tricigo/screen-test/fakeSupabase';

import AddVehicleScreen from '../../../app/profile/add-vehicle';
import EditVehicleScreen from '../../../app/profile/edit-vehicle';
import VehicleInfoScreen from '../../../app/onboarding/vehicle-info';
import { plateErrorText } from '@/components/vehicle/PlateField';
import { useAuthStore } from '@/stores/auth.store';
import { useDriverStore } from '@/stores/driver.store';
import { useDriverRideStore } from '@/stores/ride.store';
import { useOnboardingStore } from '@/stores/onboarding.store';

// jsdom has no screen reader: record the hint each TextInput receives, by its label.
const hints = vi.hoisted(() => new Map<string, string | undefined>());
vi.mock('react-native', async (original) => {
  const rn = await original<typeof import('react-native')>();
  return {
    ...rn,
    TextInput: (props: import('react-native').TextInputProps) => {
      if (props.accessibilityLabel) hints.set(props.accessibilityLabel, props.accessibilityHint);
      return <rn.TextInput {...props} />;
    },
  };
});

const DRIVER_ID = '00000000-0000-4000-8000-0000000000d1';
const L = (key: string, opts: Record<string, unknown> = {}) => i18n.t(key, { ns: 'driver', ...opts });

const MOTO: Vehicle = {
  id: '00000000-0000-4000-8000-0000000000a1',
  driver_id: DRIVER_ID,
  type: 'moto',
  make: 'Suzuki',
  model: 'GN 125',
  year: 2015,
  color: 'Rojo',
  plate_number: 'M481516',
  capacity: 1,
  accepts_cargo: false,
  max_cargo_weight_kg: null,
  max_cargo_length_cm: null,
  max_cargo_width_cm: null,
  max_cargo_height_cm: null,
  accepted_cargo_categories: [],
  is_active: true,
  photo_url: null,
  created_at: '2026-12-01T10:00:00Z',
  updated_at: '2026-12-01T10:00:00Z',
  review_status: 'approved',
  has_plate: true,
  removed_at: null,
};

beforeEach(() => {
  hints.clear();
  vi.mocked(Alert.alert).mockClear();
  vi.restoreAllMocks();
  const backend = installFakeSupabase();
  // The last handler that matches answers: the catch-all goes first.
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  backend.onPath('/rest/v1/vehicles', (req) => restRowsResponse(req, [MOTO]));
  useDriverRideStore.setState({ activeTrip: null });
  useDriverStore.setState({ profile: { id: DRIVER_ID, user_id: DRIVER_ID, status: 'approved' } as DriverProfile, isOnline: false });
  useAuthStore.getState().setUser({ id: DRIVER_ID, phone: '+5355550100', role: 'customer' } as unknown as User);
  useOnboardingStore.getState().setVehicle({ make: 'Suzuki', model: 'GN 125', year: '2015', color: 'Rojo', capacity: '1' });
  setSearchParams({});
  vi.spyOn(driverService, 'getDocuments').mockResolvedValue([
    { id: 'lic-1', driver_id: DRIVER_ID, document_type: 'drivers_license', rejection_reason: null } as never,
  ]);
});

afterAll(async () => { await i18n.changeLanguage('es'); });

interface Route {
  name: string;
  open: () => Promise<void>;
  action: () => string;
}

const pressRadio = (name: string) =>
  press(document.body.querySelector<HTMLElement>(`[role="radio"][aria-label="${name}"]`)!);

const ROUTES: Route[] = [
  {
    name: 'profile/add-vehicle',
    open: async () => {
      await renderScreen(AddVehicleScreen);
      await pressRadio('Moto');
      await typeInto(getField(L('onboarding.vehicle_make')), 'Suzuki');
      await typeInto(getField(L('onboarding.vehicle_model')), 'GN 125');
      await typeInto(getField(L('onboarding.vehicle_color')), 'Rojo');
    },
    action: () => L('vehicles.submit'),
  },
  {
    name: 'profile/edit-vehicle',
    open: async () => {
      await renderScreen(EditVehicleScreen);
      await waitFor(() => expect(getField(L('onboarding.plate_number')).value, screenText()).toBe('M481516'));
    },
    action: () => L('profile.cargo_save'),
  },
  {
    name: 'onboarding/vehicle-info',
    open: async () => {
      await renderScreen(VehicleInfoScreen);
      await press(document.querySelector<HTMLElement>('[data-testid="vehicle-type-moto"]')!);
    },
    action: () => i18n.t('next', { ns: 'common' }),
  },
];

const yearLabel = () => L('onboarding.vehicle_year');
const plateLabel = () => L('onboarding.plate_number');
const yearError = () => L('onboarding.error_year_invalid');
const plateError = () => plateErrorText('moto', (k, o) => L(k, o));

function expectError(label: string, message: string, shown: boolean) {
  const text = screenText();
  if (shown) {
    expect(text, `${label}: visible`).toContain(message);
    expect(hints.get(label), `${label}: hint`).toBe(message);
  } else {
    expect(text, `${label}: visible`).not.toContain(message);
    expect(hints.get(label), `${label}: hint`).not.toBe(message);
  }
}

async function flagBoth(route: Route) {
  await typeInto(getField(yearLabel()), '1899');
  await typeInto(getField(plateLabel()), 'P123456');
  await press(getButton(route.action()));
  expectError(yearLabel(), yearError(), true);
  expectError(plateLabel(), plateError(), true);
}

describe.each(['es', 'en', 'pt'])('TG-337 in %s', { timeout: 30_000 }, (lang) => {
  beforeEach(async () => { await i18n.changeLanguage(lang); });

  describe.each(ROUTES)('$name', (route) => {
    it('fixing the plate clears its error at once and keeps the year error, also after another press', async () => {
      await route.open();
      await flagBoth(route);

      await typeInto(getField(plateLabel()), 'M623904');
      expect(getField(plateLabel()).value).toBe('M623904');
      expectError(plateLabel(), plateError(), false);
      expectError(yearLabel(), yearError(), true);

      await press(getButton(route.action()));
      expectError(plateLabel(), plateError(), false);
      expectError(yearLabel(), yearError(), true);
    });

    it('fixing the year clears its error at once and keeps the plate error, also after another press', async () => {
      await route.open();
      await flagBoth(route);

      // Still invalid: the error stays.
      await typeInto(getField(yearLabel()), '1898');
      expectError(yearLabel(), yearError(), true);

      await typeInto(getField(yearLabel()), '2015');
      expectError(yearLabel(), yearError(), false);
      expectError(plateLabel(), plateError(), true);

      await press(getButton(route.action()));
      expectError(yearLabel(), yearError(), false);
      expectError(plateLabel(), plateError(), true);
    });

    it('a fixed plate hidden with "no plate" and shown again comes back without the error', async () => {
      await route.open();
      await flagBoth(route);
      await typeInto(getField(plateLabel()), 'M623904');
      const box = () => document.body.querySelector<HTMLElement>(`[role="checkbox"][aria-label="${L('vehicles.no_plate_checkbox')}"]`)!;

      await press(box());
      expect(screenText()).not.toContain(plateError());
      await press(box());
      expect(getField(plateLabel()).value).toBe('M623904');
      expectError(plateLabel(), plateError(), false);
      expectError(yearLabel(), yearError(), true);
    });

    it('nothing is flagged while typing before the first press', async () => {
      await route.open();
      await typeInto(getField(yearLabel()), '1899');
      await typeInto(getField(plateLabel()), 'P123456');
      expectError(yearLabel(), yearError(), false);
      expectError(plateLabel(), plateError(), false);
    });
  });
});

describe('TG-337: errors the fields do not cover stay', { timeout: 30_000 }, () => {
  beforeEach(async () => { await i18n.changeLanguage('es'); });

  it('"Agregar vehículo" keeps the documents error after the fields are fixed, and saves nothing', async () => {
    const register = vi.spyOn(driverService, 'registerVehicle');
    await ROUTES[0]!.open();
    await flagBoth(ROUTES[0]!);
    const docs = L('vehicles.docs_required');
    expect(screenText()).toContain(docs);
    await typeInto(getField(yearLabel()), '2015');
    await typeInto(getField(plateLabel()), 'M623904');
    expect(screenText()).toContain(docs);
    expect(register).not.toHaveBeenCalled();
  });

  it('"Editar vehículo" keeps the photos error, and typing saves nothing', async () => {
    const update = vi.spyOn(driverService, 'updateVehicle');
    const upload = vi.spyOn(driverService, 'uploadDocument');
    await ROUTES[1]!.open();
    await flagBoth(ROUTES[1]!);
    const photos = L('profile.all_photos_required');
    expect(screenText()).toContain(photos);
    await typeInto(getField(yearLabel()), '2015');
    await typeInto(getField(plateLabel()), 'M481516');
    expectError(plateLabel(), plateError(), false);
    expect(screenText()).toContain(photos);
    expect(update).not.toHaveBeenCalled();
    expect(upload).not.toHaveBeenCalled();
  });
});
