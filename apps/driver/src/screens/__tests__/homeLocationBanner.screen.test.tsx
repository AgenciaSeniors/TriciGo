// ============================================================
// Driver home (app/(tabs)/index.tsx → HomeBottomSheet): online without a
// position on the server (TG-77).
//
// Dispatch cannot offer a ride to a driver whose position never reached the
// server. The home sheet says so while the driver is online, with
// "Reintentar", and shows the retry running. Off shift, or once the position
// arrived, nothing is shown.
// ============================================================

import { afterEach, describe, expect, it, vi } from 'vitest';
import React, { act } from 'react';
import { Animated, AppState, Platform, type AppStateStatus } from 'react-native';
import { router } from 'expo-router';
import * as Location from 'expo-location';
import { getButton, getByText, isDisabled, press, queryAllButtons, renderScreen, screenText } from '@tricigo/screen-test/dom';
import { refocusScreens } from '@tricigo/screen-test/expo-router';
import { tr } from '@tricigo/screen-test/i18n';
import { HomeBottomSheet, type HomeBottomSheetProps } from '@/components/HomeBottomSheet';

function sheetProps(overrides: Partial<HomeBottomSheetProps>): HomeBottomSheetProps {
  return {
    isOnline: true,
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
    userName: 'Triciclo',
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

const Sheet = (props: HomeBottomSheetProps) => <HomeBottomSheet {...props} />;

describe('driver home: online without a position (TG-77)', () => {
  it('warns that no ride will arrive and retries on "Reintentar"', async () => {
    const onRetryLocation = vi.fn();
    await renderScreen(Sheet, sheetProps({ locationMissing: 'missing', onRetryLocation }));

    expect(screenText()).toContain(tr('home.location_unavailable_title', { ns: 'driver' }));
    expect(screenText()).toContain(tr('home.location_unavailable_subtitle', { ns: 'driver' }));

    await press(getButton(tr('home.location_unavailable_action', { ns: 'driver' })));
    expect(onRetryLocation).toHaveBeenCalledTimes(1);
  });

  it('shows the retry running, with the button off', async () => {
    const onRetryLocation = vi.fn();
    await renderScreen(Sheet, sheetProps({ locationMissing: 'retrying', onRetryLocation }));

    expect(screenText()).toContain(tr('home.location_unavailable_title', { ns: 'driver' }));
    const retrying = getButton(tr('home.location_retrying', { ns: 'driver' }));
    expect(isDisabled(retrying)).toBe(true);
    expect(queryAllButtons(tr('home.location_unavailable_action', { ns: 'driver' }))).toHaveLength(0);
  });

  it('shows nothing once the position reached the server', async () => {
    await renderScreen(Sheet, sheetProps({ locationMissing: null }));
    expect(screenText()).not.toContain(tr('home.location_unavailable_title', { ns: 'driver' }));
  });

  it('shows nothing while off shift', async () => {
    await renderScreen(Sheet, sheetProps({ isOnline: false, locationMissing: 'missing' }));
    expect(screenText()).not.toContain(tr('home.location_unavailable_title', { ns: 'driver' }));
  });
});

describe('driver home: manual location accuracy (TG-161)', { timeout: 30_000 }, () => {
  const accuracyAction = 'Activar precisión';
  const providerStatus = vi.mocked(Location.getProviderStatusAsync);
  const enableNetworkProvider = vi.mocked(Location.enableNetworkProviderAsync);
  const networkOff = { locationServicesEnabled: true, backgroundModeEnabled: true, networkAvailable: false };

  afterEach(() => {
    Platform.OS = 'android';
    providerStatus.mockReset();
    enableNetworkProvider.mockReset();
    vi.restoreAllMocks();
  });

  it('offers to turn on accuracy and retries location once after acceptance', async () => {
    providerStatus.mockResolvedValueOnce(networkOff);
    const onRetryLocation = vi.fn();
    await renderScreen(Sheet, sheetProps({ locationMissing: 'missing', onRetryLocation }));

    expect(enableNetworkProvider).not.toHaveBeenCalled();
    await press(getButton(accuracyAction));

    expect(enableNetworkProvider).toHaveBeenCalledTimes(1);
    expect(onRetryLocation).toHaveBeenCalledTimes(1);
    expect(providerStatus).toHaveBeenCalledTimes(2);
    expect(queryAllButtons(accuracyAction)).toHaveLength(0);
  });

  it('leaves the action available without retrying location when the dialog is refused', async () => {
    providerStatus.mockResolvedValueOnce(networkOff);
    enableNetworkProvider.mockRejectedValueOnce(new Error('Refused'));
    const onRetryLocation = vi.fn();
    await renderScreen(Sheet, sheetProps({ locationMissing: 'missing', onRetryLocation }));

    await press(getButton(accuracyAction));

    expect(enableNetworkProvider).toHaveBeenCalledTimes(1);
    expect(onRetryLocation).not.toHaveBeenCalled();
    expect(isDisabled(getButton(accuracyAction))).toBe(false);
  });

  it('only checks and offers network accuracy on Android', async () => {
    providerStatus.mockResolvedValue(networkOff);
    const android = await renderScreen(Sheet, sheetProps({ locationMissing: 'missing' }));
    expect(getButton(accuracyAction)).toBeDefined();
    await android.unmount();
    providerStatus.mockClear();

    Platform.OS = 'ios';
    await renderScreen(Sheet, sheetProps({ locationMissing: 'missing', onRetryLocation: vi.fn() }));

    expect(getButton('Reintentar')).toBeDefined();
    expect(queryAllButtons(accuracyAction)).toHaveLength(0);
    expect(providerStatus).not.toHaveBeenCalled();
  });

  it.each(['focus', 'foreground'] as const)('shows and hides the action on %s after a provider change', async (returnPath) => {
    // Every AppState listener hears the change: the home sheet listens too (TG-110 B5).
    const appStateListeners = new Set<(state: AppStateStatus) => void>();
    const onAppStateChange = (state: AppStateStatus) => { for (const fn of [...appStateListeners]) fn(state); };
    if (returnPath === 'foreground') {
      vi.spyOn(AppState, 'addEventListener').mockImplementation((_event, listener) => {
        appStateListeners.add(listener);
        return { remove: () => { appStateListeners.delete(listener); } };
      });
    }
    await renderScreen(Sheet, sheetProps({ locationMissing: 'missing' }));
    expect(providerStatus).toHaveBeenCalledTimes(1);
    expect(queryAllButtons(accuracyAction)).toHaveLength(0);

    async function returnToScreen() {
      await act(async () => {
        if (returnPath === 'focus') refocusScreens();
        else {
          onAppStateChange('background');
          onAppStateChange('active');
        }
      });
    }

    providerStatus.mockResolvedValueOnce(networkOff);
    await returnToScreen();
    expect(getButton(accuracyAction)).toBeDefined();

    await returnToScreen();
    expect(queryAllButtons(accuracyAction)).toHaveLength(0);
  });
});

// TG-4: a driver whose vehicle takes no cargo is pointed at the screen that turns deliveries on.
describe('driver home: rides only', () => {
  it('opens the cargo settings, where deliveries are turned on', async () => {
    await renderScreen(Sheet, sheetProps({ isOnline: false, deliveryMode: 'rides' }));
    await press(getByText(tr('home.delivery_mode_rides_only', { ns: 'driver' })));
    expect(router.push).toHaveBeenCalledWith('/profile/cargo-settings');
  });
});

// TG-110 m2 R1: after two seconds or more in the background the sheet is mounted again (TG-110 B5).
// The system's "turn on accuracy" dialog keeps waiting across that: its late confirmation still
// retries the location once, and never on another shift.
describe('driver home: accuracy confirmed after the sheet was mounted again (m2 R1)', { timeout: 30_000 }, () => {
  const providerStatus = vi.mocked(Location.getProviderStatusAsync);
  const enableNetworkProvider = vi.mocked(Location.enableNetworkProviderAsync);
  const networkOff = { locationServicesEnabled: true, backgroundModeEnabled: true, networkAvailable: false };
  afterEach(() => {
    providerStatus.mockReset();
    enableNetworkProvider.mockReset();
    vi.restoreAllMocks();
  });

  async function pendingDialogThenRemount(onRetryLocation: () => void) {
    const listeners = new Set<(state: AppStateStatus) => void>();
    vi.spyOn(AppState, 'addEventListener').mockImplementation((_event, listener) => {
      listeners.add(listener);
      return { remove: () => { listeners.delete(listener); } };
    });
    const now = vi.spyOn(Date, 'now').mockReturnValue(5_000_000);
    providerStatus.mockResolvedValue(networkOff);
    let accept: () => void = () => {};
    enableNetworkProvider.mockImplementationOnce(() => new Promise<void>((r) => { accept = r; }) as never);
    let setOnline: (on: boolean) => void = () => {};
    function Host() {
      const [online, set] = React.useState(true);
      setOnline = set;
      return <HomeBottomSheet {...sheetProps({ isOnline: online, locationMissing: 'missing', onRetryLocation })} />;
    }
    await renderScreen(Host);
    const before = document.querySelector('[data-testid="bottom-sheet"]')?.getAttribute('data-instance');
    await press(getButton('Activar precisión'));
    expect(enableNetworkProvider).toHaveBeenCalledTimes(1);
    await act(async () => { for (const fn of [...listeners]) fn('background'); });
    now.mockReturnValue(5_000_000 + 3_000);
    await act(async () => { for (const fn of [...listeners]) fn('active'); });
    expect(document.querySelector('[data-testid="bottom-sheet"]')?.getAttribute('data-instance')).not.toBe(before);
    return { accept: () => act(async () => { accept(); await Promise.resolve(); }), setOnline: (on: boolean) => act(async () => { setOnline(on); }) };
  }

  it('the late confirmation retries the location once', async () => {
    const onRetryLocation = vi.fn();
    const dialog = await pendingDialogThenRemount(onRetryLocation);
    await dialog.accept();
    expect(onRetryLocation).toHaveBeenCalledTimes(1);
    // The remounted sheet does not open a second dialog while the first was pending.
    expect(enableNetworkProvider).toHaveBeenCalledTimes(1);
  });

  it('confirmed after the shift ended: no retry', async () => {
    const onRetryLocation = vi.fn();
    const dialog = await pendingDialogThenRemount(onRetryLocation);
    await dialog.setOnline(false);
    await dialog.accept();
    expect(onRetryLocation).not.toHaveBeenCalled();
  });

  it('confirmed on a new shift (offline, then online again): no retry for the old one', async () => {
    const onRetryLocation = vi.fn();
    const dialog = await pendingDialogThenRemount(onRetryLocation);
    await dialog.setOnline(false);
    await dialog.setOnline(true);
    await dialog.accept();
    expect(onRetryLocation).not.toHaveBeenCalled();
  });
});
