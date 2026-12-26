// TG-12. A driver waiting for offers is online even with zero trips.
import { act } from 'react';
import * as Notifications from 'expo-notifications';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { advance, getButton, press, renderScreen, screenText } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase, json, restRowsResponse } from '@tricigo/screen-test/fakeSupabase';
import { i18n } from '@tricigo/i18n';
import { useAuthStore } from '@/stores/auth.store';
import { useDriverStore } from '@/stores/driver.store';
import HomeScreen from '../../../app/(tabs)/index';

vi.mock('@/components/RideMapView', () => ({ RideMapView: () => null, default: () => null }));
vi.mock('@/components/DriverTripView', () => ({ DriverTripView: () => null, useActiveTripMapData: () => null }));
// The floating bubble is a native module.
vi.mock('../../../modules/driver-overlay', () => ({ isDriverOverlayAvailable: false, DriverOverlay: {} }));
vi.mock('@/hooks/useOverlayBubble', () => ({ useOverlayBubble: () => undefined }));
vi.mock('@/lib/overlayPrompt', () => ({ maybePromptOverlay: vi.fn() }));
vi.mock('@/services/locationBackgroundTask', () => ({
  startBgLocationTracking: vi.fn(async () => undefined),
  demoteBgLocationToOnline: vi.fn(async () => undefined),
  stopBgLocationTracking: vi.fn(async () => undefined),
}));
vi.mock('@/lib/offerLaunch', () => ({ attemptOfferLaunch: vi.fn() }));

const now = Date.parse('2026-12-18T13:00:00Z');
const minute = 60_000;

async function showOnline(minutes: number, language: string) {
  vi.useFakeTimers({ now });
  // TG-110 shows one notice at a time, and "notifications off" outranks the fatigue reminder:
  // with notifications on, the reminder is the notice on the sheet.
  vi.mocked(Notifications.getPermissionsAsync).mockResolvedValue(
    { status: 'granted', granted: true, canAskAgain: true } as never,
  );
  await i18n.changeLanguage(language);
  const user = { id: '11111111-1111-4111-8111-111111111111', full_name: 'QA Driver', role: 'driver' };
  const profile = {
    id: '22222222-2222-4222-8222-222222222222', user_id: user.id, status: 'approved', is_online: true,
  };
  const backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  backend.onPath('/rest/v1/driver_profiles', (req) => restRowsResponse(req, [profile]));
  backend.onPath('/rest/v1/rpc/', () => json(null));
  backend.onPath('/rest/v1/rpc/get_active_work_session', () => json([{
    started_at: new Date(now - minutes * minute).toISOString(), minutes_online: minutes,
  }]));
  await backend.signIn(user);
  useAuthStore.getState().setUser(user as never);
  useDriverStore.setState({ profile: profile as never, isOnline: true, isProfileLoaded: true });
  await renderScreen(HomeScreen);
}

describe('time online with zero trips (TG-12)', { timeout: 30_000 }, () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it.each([
    ['es', 'Llevas 6 h en línea', 'Llevas 10 h en línea. Para por seguridad', 'Tomar descanso'],
    ['en', '6 hours online', '10 hours online. Stop for safety', 'Take a break'],
    ['pt', 'Você está online há 6 h', 'Você está online há 10 h. Pare por segurança', 'Fazer uma pausa'],
  ])('%s: both reminders count completed hours and allow a break', async (lng, soft, firm, action) => {
    await showOnline(359, lng);
    expect(screenText()).not.toContain(action);

    await advance(minute);
    expect(screenText()).toContain(soft);
    expect(screenText()).toContain(action);

    // Skip four hours of polling and check the ticks on either side of ten hours.
    vi.setSystemTime(now + 239 * minute);
    await advance(minute);
    expect(screenText()).toContain(soft.replace('6', '9'));
    expect(screenText()).not.toContain(firm);
    expect(screenText()).toContain(action);

    await advance(minute);
    expect(screenText()).toContain(firm);
    expect(screenText()).not.toContain(soft);

    await press(getButton(action));
    expect(screenText()).not.toContain(firm);
    expect(screenText()).not.toContain(action);
  });

  it('keeps the same session when the language changes with a reminder visible', async () => {
    await showOnline(599, 'es');
    expect(screenText()).toContain('Llevas 9 h en línea');
    await act(async () => { await i18n.changeLanguage('en'); });
    expect(screenText()).toContain('9 hours online');
    expect(screenText()).not.toContain('Tomar descanso');

    await advance(minute);
    expect(screenText()).toContain('10 hours online. Stop for safety');
    await act(async () => { await i18n.changeLanguage('pt'); });
    expect(screenText()).toContain('Você está online há 10 h. Pare por segurança');
    expect(screenText()).not.toContain('Take a break');
    await press(getButton('Fazer uma pausa'));
    expect(screenText()).not.toContain('Pare por segurança');
  });
});
