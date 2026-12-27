// ============================================================
// The rider's home screen without internet, and TriciCoin without balance.
//
// TG-91 (QA 2026-12-06, a Wi-Fi without internet):
//   - tapping "Solicitar viaje" said nothing on screen, and the log read
//     "AuthError: Not authenticated" ("Sesión expirada" when shown);
//   - opening the app showed "Saldo disponible 0 TC" with 4,150 TC in the wallet.
// TG-81: with TriciCoin chosen and a balance of 0, the request button looked
// ready and nothing said the balance does not cover the ride.
//
// The same real screen, stores, useRide and services as bookRide.screen.test;
// "no internet" is a fake backend whose requests fail like a dead network.
// ============================================================

import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AccessibilityInfo, Platform, TextInput } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { router } from 'expo-router';
import { getButton, getByText, isDisabled, press, renderScreen, screenText, waitFor } from '@tricigo/screen-test/dom';
import { refocusScreens } from '@tricigo/screen-test/expo-router';
import {
  emptyRestResponse,
  installFakeSupabase,
  json,
  restRowsResponse,
  type FakeSupabase,
} from '@tricigo/screen-test/fakeSupabase';
import { exchangeRateService, setOnlineStatus } from '@tricigo/api';
import { MAP_ORNAMENT_STRIP } from '@tricigo/utils';
import { useAuthStore } from '@/stores/auth.store';
import { useRideStore } from '@/stores/ride.store';
import HomeScreen from '../../../app/(tabs)/index';
import { clearLastBalances } from '@/hooks/useHomeBalance';
import { OfflineBanner } from '@/components/OfflineBanner';
import { SupportHelpButton } from '@/components/SupportHelpButton';
import { layOut } from './mapStandIn';

vi.mock('@/components/RideMapView', () => ({ RideMapView: () => null, default: () => null }));
vi.mock('@/components/WebMapView', () => ({ WebMapView: () => null, default: () => null }));
/** How far the keyboard raises the booking sheet. */
const keyboard = vi.hoisted(() => ({ height: 0 }));
vi.mock('@tricigo/ui/KeyboardAwareView', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@tricigo/ui/KeyboardAwareView')>()),
  useKeyboardInset: () => keyboard.height,
}));
vi.mock('react-native-safe-area-context', async (importOriginal) => ({
  ...(await importOriginal<typeof import('react-native-safe-area-context')>()),
  useSafeAreaInsets: () => ({ top: 47, right: 0, bottom: 0, left: 0 }),
}));

const RIDER = {
  id: '11111111-1111-4111-8111-111111111111',
  phone: '+5350000001',
  full_name: 'Pasajera Prueba',
  role: 'customer',
  level: 'bronce',
  is_active: true,
  email: null,
  avatar_url: null,
} as const;

const TRICICLO_CONFIG = {
  id: '22222222-2222-4222-8222-222222222222',
  slug: 'triciclo_basico',
  name_es: 'Triciclo',
  is_active: true,
  base_fare_cup: 300,
  per_km_rate_cup: 120,
  per_minute_rate_cup: 10,
  min_fare_cup: 1250,
  max_passengers: 4,
};

const PICKUP_CORNER = { main_street: 'Prado', cross_streets: ['Dragones', 'San José'], municipality: 'Centro Habana' };

let backend: FakeSupabase;

/** From now on every request to the backend fails like a phone without internet. */
function goOffline(): void {
  // The last handler registered is checked first.
  backend.onPath('/', () => {
    throw new TypeError('Network request failed');
  });
}

beforeEach(async () => {
  keyboard.height = 0;
  setOnlineStatus(true);
  exchangeRateService.invalidateCache();
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  backend.onPath('/rest/v1/rpc/', () => json(null));
  backend.onPath('/rest/v1/rpc/get_weather_surge', () => json(1));
  backend.onPath('/rest/v1/rpc/get_nearest_cross_streets', () => json([PICKUP_CORNER]));
  backend.onPath('/rest/v1/rpc/lookup_nearest_poi_ranked', () => json([]));
  backend.onPath('/rest/v1/service_type_configs', (req) =>
    restRowsResponse(req, req.path.includes('slug=eq.triciclo_basico') ? [TRICICLO_CONFIG] : []),
  );

  await AsyncStorage.setItem('@tricigo/onboarding_completed', 'true');
  // TG-106: the booking selects the last vehicle used; these tests were written with Triciclo first.
  await AsyncStorage.setItem(`@tricigo/last_service:${RIDER.id}`, 'triciclo_basico');
  useRideStore.getState().resetAll();
  useAuthStore.getState().setUser(RIDER as never);
  await backend.signIn(RIDER);
});

afterEach(() => setOnlineStatus(true));

/** Home → search → "Hotel Nacional" → the price for a triciclo. */
async function reviewTripToHotelNacional() {
  await renderScreen(HomeScreen);
  await waitFor(() => getByText('¿A dónde vamos hoy?'));
  await press(getByText('Buscar dirección o lugar…').closest('[role="search"]') as HTMLElement);
  await waitFor(() => getByText('Lugares populares'));
  await press(getByText('Hotel Nacional'));
  await waitFor(() => getButton('Solicitar viaje Triciclo · 1,250 CUP'));
}

describe('TG-91: asking for a ride without internet', () => {
  it('says there is no connection, not that the session expired, next to the button', async () => {
    await reviewTripToHotelNacional();

    goOffline();
    await press(getButton('Solicitar viaje Triciclo · 1,250 CUP'));

    await waitFor(() => expect(screenText()).toContain('Sin conexión a internet. Verifica tu red e intenta de nuevo.'));
    expect(screenText()).not.toContain('Sesión expirada');
    expect(useRideStore.getState().flowStep).toBe('selecting');
    // The rider can try again from the same screen.
    expect(getButton('Solicitar viaje Triciclo · 1,250 CUP')).toBeTruthy();
  }, 30000);
});

describe('TG-91: searching for a driver without internet', () => {
  it('says the connection is gone, not "Ampliando la búsqueda"', async () => {
    backend.onPath('/rest/v1/rides', (req) => {
      if (req.method !== 'POST') return emptyRestResponse(req);
      return json({ ...(req.body as object), id: '33333333-3333-4333-8333-333333333333', created_at: new Date().toISOString() }, { status: 201 });
    });
    await reviewTripToHotelNacional();
    await press(getButton('Solicitar viaje Triciclo · 1,250 CUP'));
    await waitFor(() => getByText('Buscando conductor cercano…'));

    // What app-providers does when NetInfo says TriciGo does not answer.
    setOnlineStatus(false);
    await waitFor(() =>
      expect(screenText()).toContain('Sin conexión. Seguimos buscando unos minutos; verás al conductor cuando vuelva la red.'),
    );
    expect(screenText()).not.toContain('Ampliando');

    setOnlineStatus(true);
    await waitFor(() => expect(screenText()).not.toContain('Sin conexión. Seguimos buscando'));
  }, 30000);
});

describe('TG-111: home dollars represent the whole balance', { timeout: 30_000 }, () => {
  it('values promo-only TriciCoin at the rate read, even with a zero anchor', async () => {
    backend.onPath('/rest/v1/wallet_accounts', (req) => restRowsResponse(req, [{
      balance: 2251, held_balance: 0, anchor_usd_cents: 0, unbacked_cup: 2251,
    }]));
    backend.onPath('/rest/v1/exchange_rates', (req) => restRowsResponse(req, [{ usd_cup_rate: 970, is_current: true }]));

    await renderScreen(HomeScreen);
    await waitFor(() => expect(screenText()).toContain('$2.32 USD'));
    expect(screenText()).not.toContain('$0.00');
  });

  it('hides dollars until the rate arrives instead of using the initial 500', async () => {
    backend.onPath('/rest/v1/wallet_accounts', (req) => restRowsResponse(req, [{
      balance: 2251, held_balance: 0, anchor_usd_cents: null,
    }]));
    let answer: () => void = () => undefined;
    backend.onPath('/rest/v1/exchange_rates', (req) => new Promise<Response>((resolve) => {
      const previous = answer;
      answer = () => { previous(); resolve(restRowsResponse(req, [{ usd_cup_rate: 970, is_current: true }])); };
    }));
    await renderScreen(HomeScreen);
    await waitFor(() => expect(screenText()).toMatch(/2[.,]?251/));
    // Resolve even if the assertion fails, so pending reads cannot leak into another test.
    try {
      expect(screenText()).not.toMatch(/↗.*USD/);
    } finally {
      await act(async () => answer());
    }
    await waitFor(() => expect(screenText()).toContain('$2.32 USD'));
  });
});

describe('TG-111: home dollars come from a rate read, kept current with the balance', { timeout: 30_000 }, () => {
  it('reads the rate again with the balance when the rider comes back (review v1, R1)', async () => {
    let row = { balance: 9700, held_balance: 0, anchor_usd_cents: 1000, unbacked_cup: 0 };
    let rate = 970;
    backend.onPath('/rest/v1/wallet_accounts', (req) => restRowsResponse(req, [row]));
    backend.onPath('/rest/v1/exchange_rates', (req) => restRowsResponse(req, [{ usd_cup_rate: rate, is_current: true }]));

    await renderScreen(HomeScreen);
    await waitFor(() => expect(screenText()).toContain('$10.00 USD'));

    // The rate moves to 1000 and a credit lands while the rider is elsewhere.
    rate = 1000;
    row = { ...row, balance: 10000 };
    exchangeRateService.invalidateCache();
    await act(async () => refocusScreens());

    await waitFor(() => expect(screenText()).toMatch(/10[.,]?000\s*TriciCoin/));
    await waitFor(() => expect(screenText()).toContain('$10.00 USD'));
    expect(screenText()).not.toContain('$10.31');
  });

  it('shows the rate another screen already read when the rider comes back (review v1, R1)', async () => {
    let row = { balance: 9700, held_balance: 0, anchor_usd_cents: 1000, unbacked_cup: 0 };
    let rate = 970;
    backend.onPath('/rest/v1/wallet_accounts', (req) => restRowsResponse(req, [row]));
    backend.onPath('/rest/v1/exchange_rates', (req) => restRowsResponse(req, [{ usd_cup_rate: rate, is_current: true }]));

    await renderScreen(HomeScreen);
    await waitFor(() => expect(screenText()).toContain('$10.00 USD'));

    rate = 1000;
    row = { ...row, balance: 10000 };
    // The TriciCoin tab read the new rate first; the home reads the same cache.
    exchangeRateService.invalidateCache();
    expect(await exchangeRateService.getConfirmedUsdCupRate()).toBe(1000);
    await act(async () => refocusScreens());

    await waitFor(() => expect(screenText()).toMatch(/10[.,]?000\s*TriciCoin/));
    await waitFor(() => expect(screenText()).toContain('$10.00 USD'));
  });

  it('shows no dollars when no rate could be read, not the built-in 520 (review v1, R2)', async () => {
    backend.onPath('/rest/v1/wallet_accounts', (req) => restRowsResponse(req, [{
      balance: 9700, held_balance: 0, anchor_usd_cents: 1000, unbacked_cup: 0,
    }]));
    backend.onPath('/rest/v1/exchange_rates', () => json({ message: 'unavailable' }, { status: 503 }));
    backend.onPath('/rest/v1/platform_config', () => json({ message: 'unavailable' }, { status: 503 }));

    await renderScreen(HomeScreen);
    await waitFor(() => expect(screenText()).toMatch(/9[.,]?700\s*TriciCoin/));
    // Both rate reads have answered by the time the balance shows; give any late one a turn.
    await act(async () => { await new Promise((r) => setTimeout(r, 50)); });
    expect(screenText()).not.toContain('$18.65');
    expect(screenText()).not.toMatch(/↗.*USD/);
  });
});

describe('the home balance', { timeout: 30_000 }, () => {
  it('explains a zero TriciCoin balance and shows its dollar equivalent without an arrow', async () => {
    backend.onPath('/rest/v1/wallet_accounts', (req) =>
      restRowsResponse(req, [{ balance: 0, held_balance: 0, anchor_usd_cents: null }]),
    );
    backend.onPath('/rest/v1/exchange_rates', (req) =>
      restRowsResponse(req, [{ usd_cup_rate: 970, is_current: true }]),
    );
    await renderScreen(HomeScreen);
    await waitFor(() => getByText('El saldo en TriciCoin te sirve para pagar viajes en TriciGo.'));
    await waitFor(() => expect(screenText()).toContain('$0.00 USD'));
    expect(screenText()).not.toContain('↗');
  });

  it('shows the last balance read on this phone, and says so', async () => {
    await AsyncStorage.setItem(
      `@tricigo/last_balance:${RIDER.id}`,
      JSON.stringify({ available: 4150, anchorUsdCents: null }),
    );
    goOffline();

    await renderScreen(HomeScreen);
    await waitFor(() => getByText('Último saldo conocido. No pudimos actualizarlo.'));

    expect(screenText()).toMatch(/4[.,\s]?150/);
  }, 30000);

  it('the server refuses the read: keeps the last balance and does not blame the connection', async () => {
    await AsyncStorage.setItem(
      `@tricigo/last_balance:${RIDER.id}`,
      JSON.stringify({ available: 4150, anchorUsdCents: null }),
    );
    backend.onPath('/rest/v1/wallet_accounts', () =>
      json({ code: '42501', message: 'permission denied for table wallet_accounts', details: null, hint: null }, { status: 403 }),
    );

    await renderScreen(HomeScreen);
    await waitFor(() => expect(screenText()).toContain('Último saldo conocido.'));

    expect(screenText()).toMatch(/4[.,\s]?150/);
    expect(screenText()).not.toContain('Sin conexión');
  }, 30000);

  it('never read on this phone: "—" and "Sin datos", not 0', async () => {
    goOffline();

    await renderScreen(HomeScreen);
    await waitFor(() => getByText('Sin datos de saldo. Revisa tu conexión.'));

    expect(getByText('—')).toBeTruthy();
  }, 30000);

  it('online, the balance read is kept for the next time without internet', async () => {
    backend.onPath('/rest/v1/wallet_accounts', (req) =>
      restRowsResponse(req, [{ balance: 4150, held_balance: 0, balance_usd_cents: null, held_balance_usd_cents: null, migration_rate: null, migration_bonus_pct: null, anchor_usd_cents: null }]),
    );

    await renderScreen(HomeScreen);
    await waitFor(() => expect(screenText()).toMatch(/4[.,\s]?150/));
    await waitFor(async () =>
      expect(JSON.parse((await AsyncStorage.getItem(`@tricigo/last_balance:${RIDER.id}`)) ?? 'null')).toMatchObject({ available: 4150 }),
    );
    expect(screenText()).not.toContain('Último saldo conocido');
  }, 30000);
});

describe('TG-91: the stored balance does not outlive the session', () => {
  it('sign-out forgets every stored balance and nothing else', async () => {
    await AsyncStorage.setItem(`@tricigo/last_balance:${RIDER.id}`, JSON.stringify({ available: 4150, anchorUsdCents: null }));
    await AsyncStorage.setItem('@tricigo/last_balance:someone-else', JSON.stringify({ available: 10, anchorUsdCents: null }));

    await clearLastBalances();

    expect(await AsyncStorage.getItem(`@tricigo/last_balance:${RIDER.id}`)).toBeNull();
    expect(await AsyncStorage.getItem('@tricigo/last_balance:someone-else')).toBeNull();
    expect(await AsyncStorage.getItem('@tricigo/onboarding_completed')).toBe('true');
  });
});

const NO_CONNECTION = 'Sin conexión a internet. Verifica tu red e intenta de nuevo.';
const WALLET_SHORT = 'No tienes saldo suficiente. Recarga o paga en efectivo.';
const ENOUGH_BALANCE = { balance: 5000, held_balance: 0, balance_usd_cents: null, held_balance_usd_cents: null, migration_rate: null, migration_bonus_pct: null, anchor_usd_cents: null };

describe('TG-113: losing and regaining the connection', { timeout: 30_000 }, () => {
  it('reserves the status-bar inset once, then removes the banner and restores home padding', async () => {
    setOnlineStatus(false);
    await renderScreen(() => (
      <>
        <OfflineBanner />
        <HomeScreen />
      </>
    ));

    const banner = getByText('Sin conexión · reintentando').closest('[aria-live="polite"]') as HTMLElement;
    expect(banner.style.paddingTop).toBe('47px');
    const homeContent = document.querySelector('[data-testid="home-scroll"]')!.firstElementChild!;
    expect(getComputedStyle(homeContent).paddingTop).toBe('8px');

    setOnlineStatus(true);
    await waitFor(() => {
      expect(screenText()).not.toContain('Sin conexión · reintentando');
      expect(getComputedStyle(homeContent).paddingTop).toBe('55px');
    });
  });

  it('disables requesting a ride and removes the prior red network error on reconnect', async () => {
    let answers = false;
    backend.onPath('/auth/v1/user', () => {
      if (!answers) throw new TypeError('Network request failed');
      return json({ id: RIDER.id });
    });
    await reviewTripToHotelNacional();
    const request = () => getButton('Solicitar viaje Triciclo · 1,250 CUP');
    await press(request());
    await waitFor(() => expect(screenText()).toContain(NO_CONNECTION));

    setOnlineStatus(false);
    await waitFor(() => expect(isDisabled(request())).toBe(true));
    expect(screenText()).toContain('Necesitas conexión para solicitar un viaje.');

    answers = true;
    setOnlineStatus(true);
    await waitFor(() => {
      expect(isDisabled(request())).toBe(false);
      expect(screenText()).not.toContain('Necesitas conexión para solicitar un viaje.');
      expect(screenText()).not.toContain(NO_CONNECTION);
    });
    expect(backend.requests.filter((req) => req.method === 'POST' && req.path.startsWith('/rest/v1/rides'))).toHaveLength(0);
  });

  it('shows the time of the saved balance offline and refreshes it as soon as the connection returns', async () => {
    await AsyncStorage.setItem(
      `@tricigo/last_balance:${RIDER.id}`,
      JSON.stringify({ available: 4150, anchorUsdCents: 830, readAt: Date.parse('2026-12-10T18:05:00Z') }),
    );
    backend.onPath('/rest/v1/wallet_accounts', (req) => restRowsResponse(req, [ENOUGH_BALANCE]));
    backend.onPath('/rest/v1/exchange_rates', (req) => restRowsResponse(req, [{ usd_cup_rate: 970, is_current: true }]));
    setOnlineStatus(false);
    await renderScreen(HomeScreen);

    await waitFor(() => getByText('Último saldo conocido a las 14:05.'));
    expect(screenText()).toMatch(/4[.,\s]?150/);
    // TG-111: the rate read values the whole cached balance, not just its $8.30 anchor.
    expect(screenText()).toContain('$4.28 USD');
    // Home also looks up the wallet account itself. Count the card's balance
    // query, which selects explicit columns, rather than the account lookup.
    const balanceWasRequested = () => backend.requests.some(({ path }) => {
      const { pathname, searchParams } = new URL(path, 'https://screen.test');
      return pathname === '/rest/v1/wallet_accounts' && searchParams.get('select')?.split(',').includes('balance');
    });
    expect(balanceWasRequested()).toBe(false);

    setOnlineStatus(true);
    await waitFor(() => {
      expect(screenText()).toMatch(/5[.,\s]?000/);
      expect(screenText()).not.toContain('Último saldo conocido');
      expect(balanceWasRequested()).toBe(true);
    });
  });

  it('hides WhatsApp during the outage and offers it again when online', async () => {
    await renderScreen(() => <SupportHelpButton ride={{ id: 'ride-test' }} elapsedSeconds={46} />);
    const help = '¿No aparece conductor? Pide ayuda';
    expect(getButton(help)).toBeTruthy();

    setOnlineStatus(false);
    await waitFor(() => expect(screenText()).not.toContain(help));

    setOnlineStatus(true);
    await waitFor(() => getButton(help));
  });
});

/** From now on the balance read never gets an answer: our 30 s timeout aborts it. */
function balanceReadTimesOut(): void {
  backend.onPath('/rest/v1/wallet_accounts', () => {
    throw new DOMException('This operation was aborted', 'AbortError');
  });
}

describe('TG-91 (cross-review TG91-1): a short balance, then the connection drops', () => {
  it('the tap says there is no connection next to the button, and the two ways out stay', async () => {
    await reviewTripToHotelNacional();
    await press(getButton('TriciCoin'));
    await waitFor(() => getByText(WALLET_SHORT));

    goOffline();
    await press(getButton(/^Solicitar viaje Triciclo · /));

    await waitFor(() => expect(screenText()).toContain(NO_CONNECTION));
    expect(getButton('Recargar')).toBeTruthy();
    expect(getButton('Pagar en efectivo')).toBeTruthy();
    expect(useRideStore.getState().flowStep).toBe('selecting');
  }, 30000);
});

describe('TG-91 (cross-review TG91-2): the balance read times out on the tap', () => {
  it('TriciCoin: says there is no connection, never the English abort text', async () => {
    backend.onPath('/rest/v1/wallet_accounts', (req) => restRowsResponse(req, [ENOUGH_BALANCE]));
    await reviewTripToHotelNacional();
    await press(getButton('TriciCoin'));
    const request = await waitFor(() => getButton(/^Solicitar viaje Triciclo · .*TriciCoin/));

    balanceReadTimesOut();
    await press(request);

    await waitFor(() => expect(screenText()).toContain(NO_CONNECTION));
    expect(screenText()).not.toContain('AbortError');
    expect(screenText()).not.toContain('aborted');
  }, 30000);

  it('Mixto: says there is no connection, never the English abort text', async () => {
    backend.onPath('/rest/v1/wallet_accounts', (req) => restRowsResponse(req, [ENOUGH_BALANCE]));
    await reviewTripToHotelNacional();
    await press(getButton('Mixto'));
    const request = await waitFor(() => getButton(/^Solicitar viaje Triciclo · /));

    balanceReadTimesOut();
    await press(request);

    await waitFor(() => expect(screenText()).toContain(NO_CONNECTION));
    expect(screenText()).not.toContain('AbortError');
    expect(screenText()).not.toContain('aborted');
  }, 30000);
});

describe('TG-81: TriciCoin with a balance that does not cover the ride', () => {
  it('warns before the tap, with "Recargar" and "Pagar en efectivo"', async () => {
    await reviewTripToHotelNacional();

    await press(getButton('TriciCoin'));
    await waitFor(() => getByText('No tienes saldo suficiente. Recarga o paga en efectivo.'));

    // The button stays on: the tap reads the balance again and decides.
    const request = await waitFor(() => getButton(/^Solicitar viaje Triciclo · /));
    expect(isDisabled(request)).toBe(false);
    let asked = false;
    backend.onPath('/rest/v1/rides', (req) => {
      if (req.method === 'POST') asked = true;
      return emptyRestResponse(req);
    });
    await press(request);
    await waitFor(() => expect(useRideStore.getState().error).toBe('No tienes saldo suficiente. Recarga o paga en efectivo.'));
    expect(asked).toBe(false);
    // Said once: the notice already says it, the error line does not repeat it.
    expect(screenText().split('No tienes saldo suficiente').length - 1).toBe(1);

    await press(getButton('Recargar'));
    expect(router.push).toHaveBeenCalledWith('/(tabs)/wallet');

    await press(getButton('Pagar en efectivo'));
    await waitFor(() => expect(screenText()).not.toContain('No tienes saldo suficiente'));
    expect(useRideStore.getState().draft.paymentMethod).toBe('cash');
    expect(isDisabled(await waitFor(() => getButton('Solicitar viaje Triciclo · 1,250 CUP')))).toBe(false);
    // The reason under the button was about TriciCoin: it goes with the change.
    expect(useRideStore.getState().error).toBeNull();
  }, 30000);

  it('a recharge that lands while the warning is up: the tap reads it and asks for the ride', async () => {
    await reviewTripToHotelNacional();
    await press(getButton('TriciCoin'));
    await waitFor(() => getByText('No tienes saldo suficiente. Recarga o paga en efectivo.'));

    // A gift or a recharge lands; the card still holds the balance it read.
    backend.onPath('/rest/v1/wallet_accounts', (req) =>
      restRowsResponse(req, [{ balance: 5000, held_balance: 0, balance_usd_cents: null, held_balance_usd_cents: null, migration_rate: null, migration_bonus_pct: null, anchor_usd_cents: null }]),
    );
    let asked = false;
    backend.onPath('/rest/v1/rides', (req) => {
      if (req.method !== 'POST') return emptyRestResponse(req);
      asked = true;
      return json({ ...(req.body as object), id: '44444444-4444-4444-8444-444444444444', created_at: new Date().toISOString() }, { status: 201 });
    });

    await press(getButton(/^Solicitar viaje Triciclo · /));
    await waitFor(() => expect(asked).toBe(true));
  }, 30000);

  it('a balance that covers it shows no warning', async () => {
    backend.onPath('/rest/v1/wallet_accounts', (req) =>
      restRowsResponse(req, [{ balance: 5000, held_balance: 0, balance_usd_cents: null, held_balance_usd_cents: null, migration_rate: null, migration_bonus_pct: null, anchor_usd_cents: null }]),
    );
    await reviewTripToHotelNacional();

    await press(getButton('TriciCoin'));
    const request = await waitFor(() => getButton(/^Solicitar viaje Triciclo · .*TriciCoin/));
    expect(screenText()).not.toContain('No tienes saldo suficiente');
    expect(isDisabled(request)).toBe(false);
  }, 30000);
});

// Letters at 200 % on a phone 800 points tall: the notice is 280 points and it was fixed over the
// button, so the list of vehicles, the ways to pay and the promo code had 0 points and could not be
// reached. At 130 % on one 640 tall they had 42, less than one vehicle.
describe('TG-8: the notice of a short balance on a sheet with no room for it', () => {
  const byId = (id: string) => document.querySelector<HTMLElement>(`[data-testid="${id}"]`)!;
  const notice = () => document.querySelector<HTMLElement>('[role="alert"]')!;
  const list = () => getButton('TriciCoin').closest<HTMLElement>('[data-testid="booking-sheet-list"]')!;
  const sheetHeight = () => Number.parseFloat(getComputedStyle(byId('booking-sheet')).maxHeight);

  /** The booking with TriciCoin chosen and no balance, laid out as this phone does. */
  async function shortOn({ height, bar, noticeHeight }: { height: number; bar: number; noticeHeight: number }) {
    await reviewTripToHotelNacional();
    await layOut(byId('booking-sheet').parentElement, { width: 360, height });
    await layOut(byId('address-bar'), { width: 336, height: bar - 36, x: 12, y: 36 });
    await layOut(byId('booking-sheet-footer'), { width: 328, height: 64 });
    // The ways to pay are at the end of the list.
    list().scrollTop = 421;
    await press(getButton('TriciCoin'));
    await waitFor(() => getByText(WALLET_SHORT));
    await layOut(byId('booking-sheet-notice'), { width: 328, height: noticeHeight });
  }

  it.each([
    { phone: 'letters at 200 %, 800 tall', height: 800, bar: 332, noticeHeight: 280 },
    { phone: 'letters at 200 %, 640 tall', height: 640, bar: 332, noticeHeight: 280 },
    { phone: 'letters at 130 %, 640 tall', height: 640, bar: 240, noticeHeight: 158 },
  ])('$phone: it goes first in the list, which has room again, and the button stays', async (phone) => {
    await shortOn(phone);
    expect(list().contains(notice())).toBe(true);
    expect(notice().compareDocumentPosition(getButton(/^Triciclo/)) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(list().contains(byId('booking-request-button'))).toBe(false);
    // The handle takes 24 and the bottom 8. Half the screen is for the sheet, or what the Mapbox logo
    // leaves under the addresses.
    expect(sheetHeight()).toBe(Math.min(phone.height / 2, phone.height - phone.bar - MAP_ORNAMENT_STRIP));
    expect(sheetHeight() - 24 - 64 - 8).toBeGreaterThanOrEqual(144);
    // Measured in its new place, it stays there.
    await layOut(byId('booking-sheet-notice'), { width: 328, height: phone.noticeHeight });
    expect(list().contains(notice())).toBe(true);
  }, 30_000);

  it('the list goes back to its start once, where the notice is, and then it is the rider who moves it', async () => {
    await shortOn({ height: 800, bar: 332, noticeHeight: 280 });
    expect(list().scrollTop).toBe(0);
    list().scrollTop = 300;
    await press(getButton(/^Solicitar viaje Triciclo · /));
    await waitFor(() => expect(useRideStore.getState().error).toBe(WALLET_SHORT));
    expect(list().scrollTop).toBe(300);
  }, 30_000);

  // The prices are asked for again every minute (BUG-223). The notice left with the button's "Actualizando
  // tarifa…" and came back, and each time it sent whoever was writing a promo code to the start of the list.
  it('stays while the prices are asked for again, and the list with it', async () => {
    await shortOn({ height: 800, bar: 332, noticeHeight: 280 });
    list().scrollTop = 300;
    const kept = notice();
    await act(async () => useRideStore.setState({ pendingFares: ['triciclo_basico'] }));
    expect(byId('booking-request-button').textContent).not.toContain('Solicitar viaje');
    expect(list().contains(kept)).toBe(true);
    await act(async () => useRideStore.setState({ pendingFares: [] }));
    getButton(/^Solicitar viaje Triciclo · /);
    expect(notice()).toBe(kept);
    expect(list().scrollTop).toBe(300);
  }, 30_000);

  it('the tap that finds no balance says so next to the button: the notice may be scrolled away', async () => {
    await shortOn({ height: 800, bar: 332, noticeHeight: 280 });
    expect(byId('booking-sheet-footer').textContent).not.toContain(WALLET_SHORT);
    await press(getButton(/^Solicitar viaje Triciclo · /));
    await waitFor(() => expect(byId('booking-sheet-footer').textContent).toContain(WALLET_SHORT));
  }, 30_000);

  it('a delivery that is not filled in yet: the prices asked for again bring no notice, and the list stays', async () => {
    backend.onPath('/rest/v1/service_type_configs', (req) => {
      const slug = /slug=eq\.([a-z_]+)/.exec(req.path)?.[1];
      return restRowsResponse(req, slug ? [{ ...TRICICLO_CONFIG, slug }] : []);
    });
    backend.onPath('/rest/v1/rpc/get_cargo_vehicle_caps', () => json([
      { vehicle_type: 'moto', max_cargo_weight_kg: 20, max_cargo_length_cm: 100, max_cargo_width_cm: 50, max_cargo_height_cm: 50, accepted_cargo_categories: ['documentos'], vehicle_count: 3 },
    ]));
    await reviewTripToHotelNacional();
    await layOut(byId('booking-sheet').parentElement, { width: 360, height: 800 });
    await layOut(byId('address-bar'), { width: 336, height: 296, x: 12, y: 36 });
    await press(getButton('TriciCoin'));
    await waitFor(() => getByText(WALLET_SHORT));
    await layOut(byId('booking-sheet-notice'), { width: 328, height: 280 });
    await press(getButton(/^Mensajería/));
    await press(await waitFor(() => getButton(/^Moto$/)));
    await waitFor(() => expect(byId('booking-sheet-footer').textContent).toContain('Completa los datos del envío'));
    expect(notice()).toBeNull();
    list().scrollTop = 300;
    await act(async () => useRideStore.setState({ pendingFares: ['moto_standard'] }));
    expect(byId('booking-request-button').textContent).toContain('Actualizando tarifa');
    expect(notice()).toBeNull();
    expect(list().scrollTop).toBe(300);
    await act(async () => useRideStore.setState({ pendingFares: [] }));
    expect(list().scrollTop).toBe(300);
  }, 30_000);

  // 360 x 740 with the usual letters: the notice over the button leaves 74 points of list, and the line of a
  // lost connection takes 24. It was left over the button, with 50 for a vehicle that needs 72.
  const connection = async (online: boolean) => {
    await act(async () => setOnlineStatus(online));
    await waitFor(() => expect(getButton(/^Solicitar viaje Triciclo · /).getAttribute('aria-disabled')).toBe(online ? null : 'true'));
    await layOut(byId('booking-sheet-footer'), { width: 328, height: online ? 64 : 64 + 24 });
  };
  it('a connection that comes and goes does not move the notice nor the list: its line is counted before it comes', async () => {
    await shortOn({ height: 740, bar: 216, noticeHeight: 200 });
    const measure = byId('booking-offline-line');
    // Measured, not seen nor read.
    expect(measure.textContent).toContain('Necesitas conexión');
    expect([getComputedStyle(measure).opacity, getComputedStyle(measure).position, measure.getAttribute('aria-hidden')]).toEqual(['0', 'absolute', 'true']);
    await layOut(measure, { width: 328, height: 24 });
    expect(list().contains(notice())).toBe(true);
    list().scrollTop = 300;
    for (const online of [false, true, false]) {
      await connection(online);
      expect(list().contains(notice())).toBe(true);
      expect(sheetHeight()).toBe(370);
      expect(list().scrollTop).toBe(300);
    }
  }, 30_000);

  it('a notice that the connection did move, because its banner made the map shorter, does not come back with it', async () => {
    await shortOn({ height: 800, bar: 216, noticeHeight: 200 });
    await layOut(byId('booking-offline-line'), { width: 328, height: 24 });
    expect(list().contains(notice())).toBe(false);
    const map = (height: number) => layOut(byId('booking-sheet').parentElement, { width: 360, height });
    await connection(false);
    await map(740);
    expect(list().contains(notice())).toBe(true);
    list().scrollTop = 300;
    await connection(true);
    await map(800);
    expect(list().contains(notice())).toBe(true);
    expect(list().scrollTop).toBe(300);
    // Paid another way and back: there is room for it over the button again.
    await press(getButton('Pagar en efectivo'));
    await press(getButton('TriciCoin'));
    await waitFor(() => getByText(WALLET_SHORT));
    expect(list().contains(notice())).toBe(false);
  }, 30_000);

  it('comes in while something is being written: it is brought into view when the keyboard closes, once', async () => {
    keyboard.height = 300;
    (TextInput as unknown as { State: unknown }).State = { currentlyFocusedInput: () => null };
    await shortOn({ height: 800, bar: 332, noticeHeight: 280 });
    expect(list().contains(notice())).toBe(true);
    expect(list().scrollTop).toBe(421);
    const typed = async (height: number) => { keyboard.height = height; await act(async () => useRideStore.setState({ promoCode: `a${height}` })); };
    await typed(0);
    expect(list().scrollTop).toBe(0);
    list().scrollTop = 300;
    await typed(300);
    await typed(0);
    expect(list().scrollTop).toBe(300);
  }, 30_000);

  // VoiceOver goes from the ways to pay to the button, and the notice is no longer between them.
  it.each([['ios', 1], ['android', 0]] as const)('%s: said aloud %i time(s) by the screen; Android reads the notice itself', async (os, times) => {
    const real = Platform.OS;
    try {
      (Platform as { OS: string }).OS = os;
      await shortOn({ height: 800, bar: 332, noticeHeight: 280 });
      const said = vi.mocked(AccessibilityInfo.announceForAccessibilityWithOptions).mock.calls.filter(([words]) => words === WALLET_SHORT);
      expect(said).toHaveLength(times);
      expect(notice().getAttribute('aria-live')).toBe('polite');
    } finally { (Platform as { OS: string }).OS = real; }
  }, 30_000);

  it('what the tap said was about the vehicle chosen then: with one the balance covers it goes', async () => {
    backend.onPath('/rest/v1/service_type_configs', (req) => {
      const slug = /slug=eq\.([a-z_]+)/.exec(req.path)?.[1];
      return restRowsResponse(req, slug === 'triciclo_basico' ? [TRICICLO_CONFIG] : slug === 'moto_standard' ? [{ ...TRICICLO_CONFIG, slug, base_fare_cup: 100, per_km_rate_cup: 50, min_fare_cup: 600 }] : []);
    });
    backend.onPath('/rest/v1/wallet_accounts', (req) =>
      restRowsResponse(req, [{ balance: 1000, held_balance: 0, balance_usd_cents: null, held_balance_usd_cents: null, migration_rate: null, migration_bonus_pct: null, anchor_usd_cents: null }]),
    );
    await shortOn({ height: 800, bar: 332, noticeHeight: 280 });
    await press(getButton(/^Solicitar viaje Triciclo · /));
    await waitFor(() => expect(byId('booking-sheet-footer').textContent).toContain(WALLET_SHORT));
    await press(getButton(/^Moto/));
    await waitFor(() => getButton(/^Solicitar viaje Moto · 600/));
    expect(screenText()).not.toContain('No tienes saldo suficiente');
  }, 30_000);

  it('with room for a vehicle it stays over the button, where it is always seen', async () => {
    await shortOn({ height: 800, bar: 216, noticeHeight: 136 });
    expect(list().contains(notice())).toBe(false);
    expect(byId('booking-sheet').contains(notice())).toBe(true);
    expect(list().scrollTop).toBe(421);
  }, 30_000);
});
