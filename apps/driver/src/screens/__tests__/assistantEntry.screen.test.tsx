// ============================================================
// The ways to La Piquera (TG-38), Help's questions (TG-32) and the reason of a rejection.
// Nothing offers the assistant until the server says that it is open; inside the registration it
// opens there, where the router keeps whoever is not approved.
// ============================================================
import React from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { act } from 'react';
import { Dimensions } from 'react-native';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { router } from 'expo-router';
import * as Router from 'expo-router';
import { getSupabaseClient, rideService } from '@tricigo/api';
import { i18n } from '@tricigo/i18n';
import { cleanupScreens, getButton, getByText, press, renderScreen, screenText, waitFor } from '@tricigo/screen-test/dom';
import { refocusScreens } from '@tricigo/screen-test/expo-router';
import { emptyRestResponse, installFakeSupabase, json, restRowsResponse, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { tr as text } from '@tricigo/screen-test/i18n';
import { installFakeLayout, layoutView, scrollViewHolding } from '@tricigo/screen-test/layout';
import { MAP_ORNAMENT_HEIGHT, placeMapOrnaments, type HomeSheetPlace } from '@tricigo/utils';
import { useAssistantStore } from '@/stores/assistant.store';
import { useAuthStore } from '@/stores/auth.store';
import { useDriverStore } from '@/stores/driver.store';
import { useHomeSheetStore } from '@/stores/homeSheet.store';
import { useLocationStore } from '@/stores/location.store';
import { useOnboardingStore } from '@/stores/onboarding.store';
import { useDriverRideStore } from '@/stores/ride.store';
import { phoneSchemeStore } from '@/stores/theme.store';
import { MAP_BUTTON_SURFACE } from '@/components/MapRoundButton';
import { parseColor } from './support/nativewindColors';
import HomeScreen from '../../../app/(tabs)/index';
import WalletScreen from '../../../app/(tabs)/wallet';
import HelpScreen from '../../../app/profile/help';
import DocumentsScreen from '../../../app/profile/documents';
import PendingScreen from '../../../app/onboarding/pending';
import OnboardingLayout from '../../../app/onboarding/_layout';

installFakeLayout();

// As the other tests of the home: the native map, the overlay, the voice and the system's tasks.
const map = vi.hoisted(() => ({ recenterBottom: NaN, recenterSide: '', ornamentCovers: { mapHeight: 0, top: 0, bottom: 0 } }));
vi.mock('@/components/RideMapView', () => ({
  RideMapView: ({ recenterBottom, recenterSide, ornamentCovers }: typeof map) => { Object.assign(map, { recenterBottom, recenterSide, ornamentCovers }); return null; },
}));
vi.mock('@/components/DriverTripView', () => ({ DriverTripView: () => null, useActiveTripMapData: () => null }));
vi.mock('@/components/IncomingRideCard', () => ({ IncomingRideCard: () => null }));
vi.mock('../../../modules/driver-overlay', () => ({
  isDriverOverlayAvailable: false,
  default: { hideBubble: vi.fn(), canDrawOverlays: () => false, showBubble: vi.fn() },
}));
vi.mock('expo-speech', () => ({ speak: vi.fn(), stop: vi.fn(async () => undefined) }));
vi.mock('expo-task-manager', () => ({ defineTask: vi.fn(), isTaskRegisteredAsync: vi.fn(async () => false) }));

const tr = (key: string, options: Record<string, unknown> = {}) => text(key, { ns: 'driver', ...options });
const USER = '11111111-1111-4111-8111-111111111111';
const PROFILE = '22222222-2222-4222-8222-222222222222';
const FAQS = [
  { topic: 'saldo', question_es: '¿Para qué es mi saldo?', answer_es: 'Paga la comisión de cada viaje.', question_en: 'What is my balance for?', answer_en: 'It pays the commission of each trip.' },
  { topic: 'viajes', question_es: '¿Cómo me llegan los viajes?', answer_es: 'Conéctate y espera cerca de la gente.', question_en: 'How do trips reach me?', answer_en: 'Go online and wait near people.' },
];

let backend: FakeSupabase;
let available: boolean;
const entry = () => document.querySelector<HTMLElement>('[data-testid="assistant-entry"]');
const shown = () => waitFor(() => { const el = entry(); if (!el) throw new Error(`no entry in: ${screenText()}`); return el; });
const document_ = (changes: object) => ({ id: 'd-1', driver_id: PROFILE, document_type: 'drivers_license', file_name: 'foto.jpg', storage_path: `driver-docs/${PROFILE}/drivers_license/1-foto.jpg`, uploaded_at: '2026-12-20T15:00:00Z', is_verified: false, rejection_reason: null, ...changes });

beforeEach(async () => {
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  available = true;
  useAssistantStore.setState({ userId: null, character: undefined, open: false });
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (request) => emptyRestResponse(request));
  backend.onPath('/rest/v1/rpc/', () => json(null));
  backend.onPath('/rest/v1/rpc/get_my_assistant', () => json(available ? { available: true, limit: 20, remaining: 20 } : { available: false, reason: 'off' }));
  backend.onPath('/rest/v1/support_faqs', () => json(FAQS));
  await backend.signIn({ id: USER });
  useAuthStore.setState({ user: { id: USER, full_name: 'Eduardo' } as never, isAuthenticated: true });
  useDriverStore.setState({ profile: { id: PROFILE, user_id: USER, status: 'approved', is_online: false } as never, isOnline: false });
  useDriverRideStore.setState({ activeTrip: null, incomingRequests: [] });
  useHomeSheetStore.setState({ cover: null });
  // Realtime opens no sockets.
  const client = getSupabaseClient();
  const real = client.channel.bind(client);
  vi.spyOn(client, 'channel').mockImplementation((...args) => {
    const channel = real(...args);
    vi.spyOn(channel, 'subscribe').mockReturnValue(channel);
    return channel;
  });
});
afterEach(() => vi.restoreAllMocks());

describe('Help', () => {
  it('has the street of the four on top, and the questions as the team wrote them', async () => {
    await renderScreen(HelpScreen);
    await press(await shown());
    expect(router.push).toHaveBeenCalledWith('/assistant');
    const answer = 'Paga la comisión de cada viaje.';
    expect(screenText()).not.toContain(answer);
    await press(getButton('¿Para qué es mi saldo?'));
    expect(screenText()).toContain(answer);
    await press(getButton('¿Cómo me llegan los viajes?'));
    expect(screenText()).not.toContain(answer);
    const read = decodeURIComponent(backend.requests.find((request) => request.path.startsWith('/rest/v1/support_faqs'))!.path);
    expect(read).toContain('select=topic,question_es,answer_es');
    expect(read).toContain('is_active=eq.true');
  });
  it('asks for them in the language of the app', async () => {
    await i18n.changeLanguage('en');
    try {
      await renderScreen(HelpScreen);
      await waitFor(() => getButton('What is my balance for?'));
    } finally {
      await i18n.changeLanguage('es');
    }
  });
  it('in another language it asks again, and nothing of the one before stays or arrives late', async () => {
    const reads: Array<{ language: string; arrive: () => void }> = [];
    backend.onPath('/rest/v1/support_faqs', (request) => new Promise<Response>((resolve) => {
      reads.push({ language: /question_(\w\w)/.exec(request.path)![1]!, arrive: () => resolve(json(FAQS)) });
    }));
    const asked = (...languages: string[]) => waitFor(() => expect(reads.map((read) => read.language)).toEqual(languages));
    const speak = (language: string) => act(async () => { await i18n.changeLanguage(language); });
    try {
      await renderScreen(HelpScreen);
      await asked('es');
      // The app starts in Spanish and puts on the language of the driver a moment later.
      await speak('en');
      await asked('es', 'en');
      await act(async () => { reads[0]!.arrive(); });
      expect(screenText()).not.toContain('¿Para qué es mi saldo?');
      await act(async () => { reads[1]!.arrive(); });
      await waitFor(() => getButton('What is my balance for?'));
      await speak('es');
      expect(screenText()).not.toContain('What is my balance for?');
      await asked('es', 'en', 'es');
      await act(async () => { reads[2]!.arrive(); });
      await waitFor(() => getButton('¿Para qué es mi saldo?'));
    } finally {
      await speak('es');
    }
  });
  it('the ones in another language do not cover for the ones that could not be read', async () => {
    await renderScreen(HelpScreen);
    await waitFor(() => getButton('¿Para qué es mi saldo?'));
    backend.onPath('/rest/v1/support_faqs', () => { throw new TypeError('Network request failed'); });
    await act(async () => { await i18n.changeLanguage('en'); });
    try {
      await waitFor(() => expect(screenText()).toContain(i18n.getFixedT('en', 'driver')('assistant.faqs_failed')));
      expect(screenText()).not.toContain('¿Para qué es mi saldo?');
    } finally {
      await act(async () => { await i18n.changeLanguage('es'); });
    }
  });
  it('without them it says so and tries again; the contacts and the tickets stay', async () => {
    backend.onPath('/rest/v1/support_faqs', () => json({ code: 'PGRST205', message: 'Could not find the table' }, { status: 404 }));
    await renderScreen(HelpScreen);
    await waitFor(() => expect(screenText()).toContain(tr('assistant.faqs_failed')));
    expect(screenText()).toContain('soporte@tricigo.com');
    getButton(text('profile.help_create_ticket'));
    backend.onPath('/rest/v1/support_faqs', () => json(FAQS));
    await press(getButton(tr('assistant.try_again')));
    await waitFor(() => getButton('¿Para qué es mi saldo?'));
    // A later read that fails does not take away what is on the screen.
    backend.onPath('/rest/v1/support_faqs', () => { throw new TypeError('Network request failed'); });
    await act(async () => { refocusScreens(); });
    await new Promise((resolve) => setTimeout(resolve, 20));
    getButton('¿Para qué es mi saldo?');
  });
  it('closed: nothing offers it, the questions stay', async () => {
    available = false;
    await renderScreen(HelpScreen);
    await waitFor(() => getButton('¿Para qué es mi saldo?'));
    expect(entry()).toBeNull();
  });
  it('before the server has it, it is as if it were closed', async () => {
    backend.onPath('/rest/v1/rpc/get_my_assistant', () => json({ code: 'PGRST202', message: 'Could not find the function' }, { status: 404 }));
    await renderScreen(HelpScreen);
    await waitFor(() => getButton('¿Para qué es mi saldo?'));
    expect(entry()).toBeNull();
  });
});

describe('while working', () => {
  it('the wallet offers the one the driver chose', async () => {
    await AsyncStorage.setItem(`@tricigo/assistant_character:${USER}`, 'mariela');
    await renderScreen(WalletScreen);
    const card = await shown();
    await waitFor(() => expect(entry()!.textContent).toContain('Preguntarle a Mariela'));
    expect(card.textContent).toContain(tr('assistant.entry_wallet'));
    await press(entry()!);
    expect(router.push).toHaveBeenCalledWith('/assistant');
  });
  it('the documents offer it only when one was rejected', async () => {
    backend.onPath('/rest/v1/driver_documents', (request) => restRowsResponse(request, [document_({})]));
    const waiting = await renderScreen(DocumentsScreen);
    await waitFor(() => expect(screenText()).toContain('foto.jpg'));
    await waitFor(() => expect(useAssistantStore.getState().open).toBe(true));
    expect(entry()).toBeNull();
    await waiting.unmount();
    backend.onPath('/rest/v1/driver_documents', (request) => restRowsResponse(request, [
      document_({ rejection_reason: 'No se lee el número' }), document_({ id: 'd-2', document_type: 'national_id', file_name: 'otra.jpg', rejection_reason: 'Está vencido' }),
    ]));
    await renderScreen(DocumentsScreen);
    expect((await shown()).textContent).toContain(tr('assistant.entry_documents'));
    // Once, next to the first one, not at the end of the list.
    expect(document.querySelectorAll('[data-testid="assistant-entry"]')).toHaveLength(1);
    const read = screenText();
    expect(read.indexOf('No se lee el número')).toBeLessThan(read.indexOf(tr('assistant.entry_documents')));
    expect(read.indexOf(tr('assistant.entry_documents'))).toBeLessThan(read.indexOf('otra.jpg'));
    // The one of a vehicle that is no longer theirs is not on the screen, and it takes nothing with it.
    backend.onPath('/rest/v1/driver_documents', (request) => restRowsResponse(request, [
      document_({ document_type: 'vehicle_registration', vehicle_id: '00000000-0000-4000-8000-00000000d0d0', file_name: 'vieja.jpg', rejection_reason: 'Es de otro' }),
      document_({ id: 'd-2', document_type: 'national_id', file_name: 'otra.jpg', rejection_reason: 'Está vencido' }),
    ]));
    await cleanupScreens();
    await renderScreen(DocumentsScreen);
    await waitFor(() => expect(screenText()).toContain('otra.jpg'));
    expect(screenText()).not.toContain('vieja.jpg');
    expect((await shown()).textContent).toContain(tr('assistant.entry_documents'));
  });
  it('the home has it on the map, and never over an offer', { timeout: 30_000 }, async () => {
    useLocationStore.setState({ latitude: 23.135, longitude: -82.359 });
    await renderScreen(HomeScreen);
    const pill = await shown();
    expect(pill.textContent).toBe(tr('assistant.entry_home'));
    await press(pill);
    expect(router.push).toHaveBeenCalledWith('/assistant');
    await act(async () => { useDriverRideStore.setState({ incomingRequests: [{ id: 'r-1', offer_expires_at: new Date(Date.now() + 60_000).toISOString() }] as never }); });
    expect(entry()).toBeNull();
    await act(async () => { useDriverRideStore.setState({ incomingRequests: [] }); });
    await shown();
  });
  it.each(['light', 'dark'] as const)('over the %s map it looks like the other buttons', { timeout: 30_000 }, async (scheme) => {
    phoneSchemeStore.setState({ scheme });
    useLocationStore.setState({ latitude: 23.135, longitude: -82.359 });
    await renderScreen(HomeScreen);
    const pill = await shown();
    const { fill, border, ink } = MAP_BUTTON_SURFACE[scheme];
    const box = getComputedStyle(pill.firstElementChild!);
    expect(parseColor(box.backgroundColor)).toEqual(parseColor(fill));
    expect(parseColor(box.borderTopColor)).toEqual(parseColor(border));
    expect(parseColor(getComputedStyle(getByText(tr('assistant.entry_home'))).color)).toEqual(parseColor(ink));
  });

  const window_ = Dimensions.get.bind(Dimensions);
  /** The home of a phone `height` tall, laid out: its tab bar (64), its header (60) and, with demand, the notice under it. */
  async function homeOf(height: number, hot: boolean) {
    vi.spyOn(Dimensions, 'get').mockImplementation(((dim: 'window' | 'screen') => ({ ...window_(dim), width: 360, height })) as never);
    useLocationStore.setState({ latitude: 23.135, longitude: -82.359 });
    useDriverStore.setState({ profile: { id: PROFILE, user_id: USER, status: 'approved', is_online: true } as never, isOnline: true });
    vi.spyOn(rideService, 'getDemandHotspots').mockResolvedValue(hot ? [{ lat: 23.14, lng: -82.36, intensity: 0.8, live_count: 3, historical_avg: 2 }] as never : []);
    await renderScreen(HomeScreen);
    await waitFor(() => { expect(useAssistantStore.getState().open).toBe(true); expect(screenText().includes(tr('home.hotspots_one'))).toBe(hot); });
    const home = document.querySelector('[data-testid="bottom-sheet"]')!.parentElement!;
    const lay = (el: Element, y: number, h: number) => act(async () => { await layoutView(el, { y, height: h }); });
    await lay(home, 0, height - 64);
    await lay([...home.children].find((child) => getComputedStyle(child).zIndex === '10')!, 0, 60);
    if (hot) await lay([...home.children].find((child) => child.textContent!.includes(tr('home.hotspots_one')))!, 64, 56);
    return {
      /** The sheet says where it is while it moves (homeMapOrnaments has the real one). */
      sheet: (cover: HomeSheetPlace) => act(async () => { useHomeSheetStore.getState().setCover(cover); }),
      /** From the top of the window. The home ends where the tab bar starts, and the map goes on under it. */
      pill: () => { const pill = entry(); const end = pill && height - 64 - parseFloat(pill.style.bottom); return end === null ? null : { top: end - 52, end }; },
      logoTop: () => height - placeMapOrnaments(map.ornamentCovers) - MAP_ORNAMENT_HEIGHT,
      recenterTop: () => height - map.recenterBottom - 44,
    };
  }

  // Mapbox asks for its logo and its "i" in view, wherever the driver leaves the sheet (TG-8).
  it('follows the sheet over the logo of the map, and gives way when there is no room for both', { timeout: 30_000 }, async () => {
    const home = await homeOf(800, false);
    for (const top of [560, 500, 431.6, 300, 190]) {
      await home.sheet({ top });
      expect(map.ornamentCovers).toMatchObject({ mapHeight: 800, top: 60, bottom: 800 - top });
      expect(home.pill()!.end).toBeCloseTo(home.logoTop() - 8, 5);
      expect(home.pill()!.end).toBeLessThan(top);
      expect(home.pill()!.top).toBeGreaterThanOrEqual(60 + 8);
    }
    // Under the header there is the logo and nothing else.
    for (const top of [160, 104, 80]) { await home.sheet({ top }); expect(home.pill()).toBeNull(); }
    await home.sheet({ top: 500 });
    expect(home.pill()!.end).toBe(home.logoTop() - 8);
  });
  it('on a small phone it is never over the header, the notice of high demand nor the button that centres the map', { timeout: 30_000 }, async () => {
    const at = async (height: number, hot: boolean) => {
      const home = await homeOf(height, hot);
      const read = { pill: home.pill(), logoTop: home.logoTop(), recenterTop: home.recenterTop(), side: map.recenterSide };
      await cleanupScreens();
      return read;
    };
    for (const hot of [false, true]) {
      const { pill, logoTop, side } = await at(800, hot);
      expect(side).toBe('right');
      expect(pill!.end).toBe(logoTop - 8);
      expect(pill!.top).toBeGreaterThanOrEqual(64 + 56 + 8);
    }
    // There the button that centres the map goes beside the logo. There is room for the three under the header, and not under the notice.
    const small = await at(480, false);
    expect(small.side).toBe('left');
    expect(small.pill!.end).toBe(small.recenterTop - 8);
    expect(small.pill!.end).toBeLessThanOrEqual(small.logoTop - 8);
    expect(small.pill!.top).toBeGreaterThanOrEqual(60 + 8);
    expect((await at(480, true)).pill).toBeNull();
  });
  it.each([['Help', HelpScreen], ['the wallet', WalletScreen]])('%s does not offer it with a trip, and does again when it ends', async (_name, Shown) => {
    const trip = (status: string | null) => act(async () => { useDriverRideStore.setState({ activeTrip: status && { id: 'r-1', status } } as never); });
    await trip('driver_en_route');
    await renderScreen(Shown);
    await waitFor(() => expect(useAssistantStore.getState().open).toBe(true));
    expect(entry()).toBeNull();
    await trip('arrived_at_destination');
    expect(entry()).toBeNull();
    // The one that ended stays in the store while its summary is on the screen.
    await trip('completed');
    await shown();
  });
  it('another account on the phone does not inherit it', async () => {
    const first = await renderScreen(WalletScreen);
    await shown();
    await first.unmount();
    backend.onPath('/rest/v1/rpc/get_my_assistant', () => { throw new TypeError('Network request failed'); });
    useAuthStore.setState({ user: { id: '99999999-9999-4999-8999-999999999999' } as never });
    await renderScreen(WalletScreen);
    await waitFor(() => expect(useAssistantStore.getState().userId).toBe('99999999-9999-4999-8999-999999999999'));
    expect(entry()).toBeNull();
  });
});

describe('inside the registration', () => {
  const application = (status: string) => {
    backend.onPath('/rest/v1/driver_profiles', (request) => restRowsResponse(request, [{ id: PROFILE, user_id: USER, status }]));
    useDriverStore.setState({ profile: { id: PROFILE, user_id: USER, status } as never });
  };
  it.each([
    ['under_review', 'assistant.entry_register'], ['rejected', 'assistant.entry_register'],
    ['suspended', 'assistant.entry_account'],   // it was approved: it has no registration to ask about
  ])('%s: the assistant is one tap away, on its side of the router', async (status, title) => {
    application(status);
    await renderScreen(PendingScreen);
    expect((await shown()).textContent).toContain(tr(title));
    // With the card the buttons do not fit in a small phone: the screen scrolls.
    scrollViewHolding(tr('onboarding.contact_support'));
    await press(entry()!);
    expect(router.push).toHaveBeenCalledWith('/onboarding/assistant');
  });
  it('the header has it as soon as the registration makes them a driver', async () => {
    available = false;
    useOnboardingStore.setState({ driverProfileId: null });
    await renderScreen(OnboardingLayout);
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(useAssistantStore.getState().open).toBe(false);
    available = true;
    await act(async () => { useOnboardingStore.setState({ driverProfileId: PROFILE }); });
    await waitFor(() => expect(useAssistantStore.getState().open).toBe(true));
  });
  it('the header of every step has the face, and it asks once', async () => {
    // The stand-in for the stack draws no headers.
    type Header = { screenOptions: { headerRight?: () => React.ReactNode } };
    vi.spyOn(Router as unknown as { Stack: (props: Header) => React.ReactNode }, 'Stack')
      .mockImplementation(({ screenOptions }) => <>{screenOptions.headerRight?.()}</>);
    Object.assign(Router.Stack, { Screen: () => null });
    await renderScreen(OnboardingLayout);
    const face = await shown();
    expect(face.getAttribute('aria-label')).toContain(tr('assistant.entry_register'));
    await press(face);
    expect(router.push).toHaveBeenCalledWith('/onboarding/assistant');
    expect(backend.requests.filter((request) => request.path.startsWith('/rest/v1/rpc/get_my_assistant'))).toHaveLength(1);
  });
});
