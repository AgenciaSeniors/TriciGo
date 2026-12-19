import { beforeEach, describe, expect, it, vi } from 'vitest';
import { getButton, getByText, press, renderScreen, waitFor } from '@tricigo/screen-test/dom';
import { headerTop, sideMargin } from '@tricigo/screen-test/brand-layout';
import { setSafeAreaInsets } from '@tricigo/screen-test/safe-area';
import { SCREEN_HEADER_TOP } from '@tricigo/theme';
import { tr } from '@tricigo/screen-test/i18n';
import { emptyRestResponse, installFakeSupabase, restRowsResponse } from '@tricigo/screen-test/fakeSupabase';
import { useAuthStore } from '@/stores/auth.store';
import RidePreferencesScreen from '../../../app/profile/ride-preferences';

const appearance = vi.hoisted(() => ({ scheme: 'light' }));
vi.mock('react-native', async (original) => ({
  ...(await import('@tricigo/screen-test/brand-layout')).recordClassNames(await original<Record<string, unknown>>()),
  useColorScheme: () => appearance.scheme,
}));
const USER = '11111111-1111-4111-8111-111111111111';
let backend: ReturnType<typeof installFakeSupabase>;
let prefs: Record<string, unknown>;
let saved: Record<string, unknown>[];
beforeEach(async () => {
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  await backend.signIn({ id: USER });
  useAuthStore.setState({ user: { id: USER } as never });
  prefs = { temperature: 'cool', quiet_mode: false, conversation_ok: true };
  saved = [];
  backend.onPath('/rest/v1/customer_profiles', (req) => {
    if (req.method === 'PATCH') {
      const body = req.body as { ride_preferences: Record<string, unknown> };
      saved.push(body.ride_preferences);
      prefs = body.ride_preferences;
    }
    return restRowsResponse(req, [{ id: 'cp1', user_id: USER, ride_preferences: prefs }]);
  });
});

describe.each(['light', 'dark'])('ride preferences in %s', (scheme) => {
  it('visibly marks the selected temperature and accessibility option', async () => {
    appearance.scheme = scheme;
    await renderScreen(RidePreferencesScreen);
    const cool = await waitFor(() => getButton('Fresco'), 2000);
    expect(cool.getAttribute('aria-selected')).toBe('true');
    expect(cool.querySelector('[data-icon="Ionicons:checkmark-circle"]')).not.toBeNull();
    expect(getComputedStyle(cool).borderTopColor).not.toBe('');
    const warm = getButton('Cálido');
    await press(warm);
    expect(warm.getAttribute('aria-selected')).toBe('true');
    expect(cool.getAttribute('aria-selected')).toBe('false');
    expect(getComputedStyle(warm).borderTopColor).not.toBe(getComputedStyle(cool).borderTopColor);
    const option = getButton('Silla de ruedas');
    await press(option);
    expect(option.getAttribute('aria-selected')).toBe('true');
    expect(option.querySelector('[data-icon="Ionicons:checkmark-circle"]')).not.toBeNull();
  });
});

it('switches mutually exclusive conversation preferences in the persisted profile', async () => {
  await renderScreen(RidePreferencesScreen);
  await waitFor(() => expect(document.querySelector('[role="switch"][aria-label="Modo silencio"]')).not.toBeNull(), 2000);
  const quiet = document.querySelector('[role="switch"][aria-label="Modo silencio"]') as HTMLElement;
  await press(quiet);
  await waitFor(() => expect(saved.at(-1)).toMatchObject({ quiet_mode: true, conversation_ok: false }), 2000);
  const conversation = document.querySelector('[role="switch"][aria-label="Conversación bienvenida"]') as HTMLElement;
  expect((conversation as HTMLInputElement).checked).toBe(false);
  await press(conversation);
  await waitFor(() => expect(saved.at(-1)).toMatchObject({ quiet_mode: false, conversation_ok: true }), 2000);
});

it('repairs conflicting stored preferences without a migration', async () => {
  prefs = { quiet_mode: true, conversation_ok: true };
  await renderScreen(RidePreferencesScreen);
  await waitFor(() => expect(saved.at(-1)).toMatchObject({ quiet_mode: true, conversation_ok: false }), 2000);
  expect((document.querySelector('[role="switch"][aria-label="Conversación bienvenida"]') as HTMLInputElement)?.checked).toBe(false);
});

it('lines the header and the body up on the 20 pt gutter (TG-104)', async () => {
  await renderScreen(RidePreferencesScreen);
  await waitFor(() => getButton('Fresco'), 2000);
  const intro = getByText(tr('preferences.desc', { ns: 'common' }));
  expect(sideMargin(getButton('Volver'))).toBe(20);
  expect(sideMargin(intro)).toBe(20);
});

describe.each([0, 47, 59])('ride preferences header with a %i pt top inset (TG-104 R1-03)', (top) => {
  it('puts the header line SCREEN_HEADER_TOP below the safe area, loading and loaded', async () => {
    setSafeAreaInsets({ top, bottom: 34 });
    let release: () => void = () => {};
    backend.onPath('/rest/v1/customer_profiles', (req) => new Promise<Response>((resolve) => {
      release = () => resolve(restRowsResponse(req, [{ id: 'cp1', user_id: USER, ride_preferences: prefs }]));
    }));
    await renderScreen(RidePreferencesScreen);
    expect(headerTop()).toBe(top + SCREEN_HEADER_TOP);
    release();
    await waitFor(() => getButton('Fresco'), 2000);
    expect(headerTop()).toBe(top + SCREEN_HEADER_TOP);
  });
});
