// ============================================================
// The home sheet says which vehicle the driver works with (00745, TG-6).
//
// With several vehicles, "Conectarme" goes online with the chosen one, so the
// home says it under the button ("Trabajas con: Moto · M481516"), with
// "Cambiar" to open "Mis vehículos". Online the line stays, without
// "Cambiar": the vehicle changes only offline.
// ============================================================

import React from 'react';
import { Animated } from 'react-native';
import { describe, expect, it, vi } from 'vitest';
import { getButton, press, queryAllButtons, renderScreen, screenText } from '@tricigo/screen-test/dom';
import { tr } from '@tricigo/screen-test/i18n';
import { HomeBottomSheet, type HomeBottomSheetProps } from '@/components/HomeBottomSheet';

const driver = (key: string, opts: Record<string, unknown> = {}) => tr(key, { ns: 'driver', ...opts });

function sheetProps(overrides: Partial<HomeBottomSheetProps>): HomeBottomSheetProps {
  return {
    isOnline: false,
    isOnBreak: false,
    isIneligible: false,
    toggling: false,
    togglingBreak: false,
    needsSelfieCheck: false,
    isSelfieProcessing: false,
    selfieLoading: false,
    notificationsBlocked: false,
    todayEarnings: { amount: 0, trips: 0 },
    yesterdayEarnings: null,
    userName: 'Daniel Pérez',
    navCountdown: null,
    nearestHotZone: null,
    nearestHotspot: null,
    fatigueLevel: 'none',
    sessionHours: 0,
    onToggleOnline: vi.fn(),
    onToggleBreak: vi.fn(),
    onSubmitSelfie: vi.fn(),
    onCancelAutoNav: vi.fn(),
    onGoToSuggestion: vi.fn(),
    onOpenNotificationSettings: vi.fn(),
    ctaScaleAnim: new Animated.Value(1),
    onCtaPressIn: vi.fn(),
    onCtaPressOut: vi.fn(),
    ...overrides,
  };
}

function render(overrides: Partial<HomeBottomSheetProps>) {
  const props = sheetProps(overrides);
  return renderScreen(() => <HomeBottomSheet {...props} />);
}

describe('home: the vehicle he works with', () => {
  it('offline: says the vehicle under "Conectarme" and "Cambiar" opens "Mis vehículos"', async () => {
    const onChangeVehicle = vi.fn();
    await render({ workVehicleLabel: 'Moto · M481516', onChangeVehicle });

    expect(screenText()).toContain(driver('home.working_with', { vehicle: 'Moto · M481516' }));
    await press(getButton(driver('home.change_vehicle_a11y')));
    expect(onChangeVehicle).toHaveBeenCalledTimes(1);
  });

  it('online: says the vehicle, without "Cambiar"', async () => {
    await render({ isOnline: true, workVehicleLabel: 'Moto · M481516', onChangeVehicle: vi.fn() });

    expect(screenText()).toContain(driver('home.working_with', { vehicle: 'Moto · M481516' }));
    expect(queryAllButtons(driver('home.change_vehicle_a11y'))).toHaveLength(0);
  });

  it('without a chosen vehicle, no line', async () => {
    await render({ workVehicleLabel: null, onChangeVehicle: vi.fn() });

    expect(screenText()).not.toContain(driver('home.working_with', { vehicle: '' }).trim());
  });
});


describe('home: the drawing of the work vehicle (TG-104)', { timeout: 30_000 }, () => {
  it.each([
    ['triciclo', 'Triciclo', false],
    ['moto', 'Moto', false],
    ['auto', 'Auto', false],
    ['confort', 'Confort', false],
    ['triciclo', 'Triciclo', true],
    ['moto', 'Moto', true],
    ['auto', 'Auto', true],
    ['confort', 'Confort', true],
  ] as const)('%s (%s) uses its branded drawing (online: %s)', async (type, label, isOnline) => {
    // The parent supplies the selected vehicle type, never a guess from its label.
    await render({ workVehicleLabel: `${label} · TEST`, workVehicleType: type, isOnline });
    expect(document.body.innerHTML).toContain(`vehicles/selection/${type}.png`);
    expect(document.querySelector('[data-icon="Ionicons:car-outline"]')).toBeNull();
  });
});
