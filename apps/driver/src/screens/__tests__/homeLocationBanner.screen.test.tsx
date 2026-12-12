// ============================================================
// Driver home (app/(tabs)/index.tsx → HomeBottomSheet): online without a
// position on the server (TG-77).
//
// Dispatch cannot offer a ride to a driver whose position never reached the
// server. The home sheet says so while the driver is online, with
// "Reintentar", and shows the retry running. Off shift, or once the position
// arrived, nothing is shown.
// ============================================================

import { describe, expect, it, vi } from 'vitest';
import { Animated } from 'react-native';
import { router } from 'expo-router';
import { getButton, getByText, isDisabled, press, queryAllButtons, renderScreen, screenText } from '@tricigo/screen-test/dom';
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

// TG-4: a driver whose vehicle takes no cargo is pointed at the screen that turns deliveries on.
describe('driver home: rides only', () => {
  it('opens the cargo settings, where deliveries are turned on', async () => {
    await renderScreen(Sheet, sheetProps({ isOnline: false, deliveryMode: 'rides' }));
    await press(getByText(tr('home.delivery_mode_rides_only', { ns: 'driver' })));
    expect(router.push).toHaveBeenCalledWith('/profile/cargo-settings');
  });
});
