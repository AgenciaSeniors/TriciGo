import { createRequire } from 'node:module';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { chatService } from '@tricigo/api';
import { getButton, getByText, getField, press, renderScreen, typeInto, waitFor } from '@tricigo/screen-test/dom';
import { setSearchParams } from '@tricigo/screen-test/expo-router';
import {
  emptyRestResponse, installFakeSupabase, json, restRowsResponse, type FakeSupabase,
} from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';
import { colors, cubanDark, cubanLight } from '@tricigo/theme';
import { BottomSheet } from '@tricigo/ui/BottomSheet';
import { DriverCard } from '@tricigo/ui/DriverCard';
import { ETABadge } from '@tricigo/ui/ETABadge';
import { RouteSummary } from '@tricigo/ui/RouteSummary';
import { useAuthStore } from '@/stores/auth.store';
import { useNotificationStore } from '@/stores/notification.store';
import { themeStore } from '@/stores/theme.store';
import { useRideStore } from '@/stores/ride.store';
import { CancelRideSheet } from '@/components/CancelRideSheet';
import CorporateRequestForm from '@/components/CorporateRequestForm';
import { DriverInfoMiniCard } from '@/components/DriverInfoMiniCard';
import { RideActiveView } from '@/components/RideActiveView';
import { RideCompleteView } from '@/components/RideCompleteView';
import { TripActionBar } from '@/components/TripActionBar';
import LoginScreen from '../../../app/(auth)/login';
import TabLayout from '../../../app/(tabs)/_layout';
import WalletScreen from '../../../app/(tabs)/wallet';
import ChatScreen from '../../../app/chat/[rideId]';
import NotificationsScreen from '../../../app/notifications/index';
import AssistantScreen from '../../../app/profile/assistant';
import RecurringRidesScreen from '../../../app/profile/recurring-rides';
import RidePreferencesScreen from '../../../app/profile/ride-preferences';
import RideDetailScreen from '../../../app/ride/[id]';
import GiftScreen from '../../../app/wallet/gift';
import SupportScreen from '../../../app/support';
import DisputeScreen from '../../../app/ride/dispute/[rideId]';
import LostItemScreen from '../../../app/ride/lost-item/[rideId]';
import {
  allClasses, backgroundBehind, compileNativewind, contrast, over, paints, parseColor, textColor,
  type NativewindResolver,
} from '../../../../driver/src/screens/__tests__/support/nativewindColors';

const config = createRequire(import.meta.url)('../../../tailwind.config.js');
const compile = (root: Element) => compileNativewind(allClasses(root), { appConfig: config });
const scheme = vi.hoisted(() => ({ current: 'dark' as 'dark' | 'light' }));
vi.mock('react-native', async (original) => {
  const { classNameRecorder } = await import('../../../../driver/src/screens/__tests__/support/nativewindColors');
  const RN = await original<Record<string, unknown> & { Animated: Record<string, unknown> }>();
  return {
    ...classNameRecorder(RN),
    // The arrival badge has its background on an Animated.View.
    Animated: { ...RN.Animated, View: classNameRecorder({ ...RN, View: RN.Animated.View }).View },
    useColorScheme: () => scheme.current,
  };
});
vi.mock('nativewind', async (original) => ({
  ...await original<object>(), useColorScheme: () => ({ colorScheme: scheme.current }),
}));
// The safe area stub normally discards the Screen's className.
vi.mock('react-native-safe-area-context', async (original) => ({
  ...await original<object>(), SafeAreaView: (await import('react-native')).View,
}));

// The shared stub leaves out the color of an icon.
vi.mock('@expo/vector-icons', async (original) => {
  const { createElement } = await import('react');
  return {
    ...await original<object>(),
    Ionicons: ({ name, color }: { name: string; color?: string }) =>
      createElement('span', { 'data-icon': `Ionicons:${name}`, 'aria-hidden': true, style: { color } }),
  };
});

vi.mock('@/components/RideMapView', () => ({ RideMapView: () => null }));
// The camera, which jsdom does not have.
vi.mock('@/components/GiftQrScanner', () => ({ GiftQrScanner: () => null }));
vi.mock('@/hooks/useDriverPosition', () => ({
  useDriverPosition: () => null,
  useDriverPositionWithCache: () => ({ position: null, isCached: false, cachedAt: null, isStale: false }),
}));
vi.mock('@/components/NetopiaCheckout', () => ({
  useNetopiaCheckout: () => ({ present: vi.fn(), prewarm: vi.fn(), checkoutElement: null }),
  PaymentLoadingOverlay: () => null,
}));

type Options = {
  tabBarStyle: { backgroundColor: string; borderTopColor: string };
  tabBarActiveTintColor: string;
  tabBarInactiveTintColor: string;
};
let options: Options;
vi.mock('expo-router', async (original) => ({
  ...await original<object>(),
  Tabs: Object.assign(({ screenOptions }: { screenOptions: (args: { route: { name: string } }) => Options }) => {
    options = screenOptions({ route: { name: 'index' } });
    return null;
  }, { Screen: () => null }),
}));

const id = '11111111-1111-4111-8111-111111111111';
let backend: FakeSupabase;
beforeEach(async () => {
  scheme.current = 'dark';
  themeStore.getState().setMode('dark');
  useRideStore.getState().resetAll();
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  backend.onPath('/rest/v1/rpc/', () => json(null));
  backend.onPath('/rest/v1/customer_profiles', () => json({ message: 'Forbidden' }, { status: 403 }));
  await backend.signIn({ id });
  useAuthStore.setState({ user: { id } as never });
});

function checkLabel(el: HTMLElement, nw: NativewindResolver, dark: string, light: string) {
  const bg = backgroundBehind(el, nw, 'dark', parseColor('#000000')!);
  expect(bg).toEqual(parseColor(dark));
  expect(backgroundBehind(el, nw, 'light', parseColor('#000000')!)).toEqual(parseColor(light));
  const ink = textColor(el, nw, 'dark')!.color;
  expect(contrast(over(ink, bg), bg)).toBeGreaterThanOrEqual(4.5);
}

it('uses paper behind both tab labels and keeps the light tab bar', async () => {
  const { unmount } = await renderScreen(TabLayout);
  const bg = parseColor(options.tabBarStyle.backgroundColor)!;
  expect(bg).toEqual(parseColor(cubanDark.bg.paper));
  expect(options.tabBarStyle.borderTopColor).toBe(cubanDark.border);
  for (const tint of [options.tabBarActiveTintColor, options.tabBarInactiveTintColor]) {
    expect(contrast(parseColor(tint)!, bg)).toBeGreaterThanOrEqual(4.5);
  }
  await unmount();
  scheme.current = 'light';
  themeStore.getState().setMode('light');
  await renderScreen(TabLayout);
  expect(options.tabBarStyle.backgroundColor).toBe(colors.background.primary);
  expect(options.tabBarStyle.borderTopColor).toBe(colors.neutral[200]);
});

it('uses the default Screen paper behind the preferences error', async () => {
  const { container } = await renderScreen(RidePreferencesScreen);
  const message = await waitFor(() => getByText(tr('errors.preferences_load_failed')));
  const nw = await compile(container);
  for (const el of [message, getByText(tr('errors.generic_title'))]) {
    checkLabel(el, nw, cubanDark.bg.paper, '#FFFFFF');
  }
});

it('uses navy chips with a solid border for sector and size until selected', async () => {
  const { container } = await renderScreen(() => <CorporateRequestForm onSubmitted={() => undefined} />);
  await waitFor(() => getByText('Turismo'));
  const nw = await compile(container);
  for (const label of ['Turismo', '200+']) {
    const el = getByText(label);
    checkLabel(el, nw, cubanDark.bg.elev1, '#FFFFFF');
    const chip = el.closest<HTMLElement>('[role="radio"]')!;
    expect(paints(chip, 'borderColor', nw, 'dark')?.color).toEqual(parseColor(cubanDark.border));
    await press(chip);
    const selected = getByText(label).closest('[role="radio"]')!;
    const selectedNw = await compile(selected);
    for (const prop of ['backgroundColor', 'borderColor'] as const) {
      expect(paints(selected, prop, selectedNw, 'dark')?.color).toEqual(parseColor(colors.primary[500]));
    }
  }
});

it('uses a navy surface behind the receipt and share label', async () => {
  useRideStore.setState({
    activeRide: {
      id: '33333333-3333-4333-8333-333333333333', customer_id: id, status: 'completed',
      service_type: 'triciclo_basico', payment_method: 'cash', ride_mode: 'passenger',
      estimated_fare_cup: 2000, final_fare_cup: 2000, discount_amount_cup: 0,
      pickup_address: 'Capitolio', dropoff_address: 'Hotel Nacional',
    } as never,
  });
  const { container } = await renderScreen(RideCompleteView);
  const label = await waitFor(() => getByText(tr('ride.receipt_and_share', { ns: 'rider' })));
  checkLabel(label, await compile(container), cubanDark.bg.elev1, colors.neutral[100]);
});

// ============================================================
// TG-101: the greys that were left. Each screen is rendered in each theme, because some of its
// colors are classes and some are picked in code by the theme.
// ============================================================

const RIDE_ID = '33333333-3333-4333-8333-333333333333';
const DRIVER_ID = '55555555-5555-4555-8555-555555555555';
const { paper, elev1, elev2 } = cubanDark.bg;
const rider = { ns: 'rider' };

describe.each(['dark', 'light'] as const)('the rider in %s', (mode) => {
  const dark = mode === 'dark';

  beforeEach(() => {
    scheme.current = mode;
    themeStore.getState().setMode(mode);
    setSearchParams({});
  });

  /** What is painted behind an element, sheets included (they render outside the container). */
  async function painted() {
    const nw = await compile(document.body);
    const behind = (el: Element) => backgroundBehind(el, nw, mode, parseColor('#000000')!);
    const surface = (el: Element, inDark: string, inLight: string) =>
      expect(behind(el), el.textContent ?? '').toEqual(parseColor(dark ? inDark : inLight));
    return {
      surface,
      /** The surface behind a text, and in dark the text read on it. */
      text(el: Element, inDark: string, inLight: string) {
        surface(el, inDark, inLight);
        if (!dark) return;
        const bg = behind(el);
        const ink = textColor(el, nw, mode)!.color;
        expect(contrast(over(ink, bg), bg), el.textContent ?? '').toBeGreaterThanOrEqual(4.5);
      },
      /** An icon, which needs 3:1 on what is behind it. */
      mark(el: Element) {
        const bg = behind(el);
        const ink = paints(el, 'color', nw, mode);
        expect(ink, `${el.getAttribute('data-icon')} has a color`).not.toBeNull();
        expect(contrast(over(ink!.color, bg), bg), el.getAttribute('data-icon') ?? '').toBeGreaterThanOrEqual(3);
      },
      border: (el: Element, inDark: string, inLight: string) =>
        expect(paints(el, 'borderColor', nw, mode)?.color).toEqual(parseColor(dark ? inDark : inLight)),
    };
  }

  /** The closest element with a class, for the lines and boxes that have no role. */
  const boxOf = (el: Element, name: string) => {
    const box = el.closest(`[data-nw~="${name}"]`);
    if (!box) throw new Error(`no ${name} around "${el.textContent}"`);
    return box;
  };

  it('gift: the half of «Código / Teléfono» that is not chosen, and the ink of the one that is', async () => {
    backend.onPath('/rest/v1/wallet_accounts', (req) => restRowsResponse(req, [{ id: 'w', balance: 5000, held_balance: 0 }]));
    backend.onPath('/rest/v1/rpc/get_wallet_summary', () => json([{ available_balance: 5000, held_balance: 0, total_earned: 0, total_spent: 0, currency: 'TRC' }]));
    await renderScreen(GiftScreen);
    const phone = await waitFor(() => getByText('Teléfono'));
    const see = await painted();
    see.text(phone, elev2, colors.neutral[100]);
    see.text(getByText('Código'), colors.primary[500], colors.primary[500]);
  });

  // TG-38: the sheet had the color of what rests on it, and a box was only its line of 8 %.
  it('La Parada: the sheet is a page, and a box is apart from it', async () => {
    const byId = (testID: string) => waitFor(() => {
      const el = document.querySelector(`[data-testid="${testID}"]`);
      expect(el, testID).not.toBeNull();
      return el!;
    });
    backend.onPath('/rest/v1/rpc/get_my_rider_assistant', () => json({ available: true, reason: null, limit: 20, remaining: 18, firstName: 'Marta', conversation: null }));
    backend.onFunction('driver-assistant', () => json({
      status: 'ok', turnId: 't-1', conversationId: 'c-1', remaining: 17,
      answer: { text: 'Tienes 0 TriciCoin.', mood: 'normal', source: null, action: null, facts: [{ id: 'saldo', label: 'Tu saldo', value: '0 TriciCoin' }] },
    }));
    await renderScreen(AssistantScreen);
    const talk = await byId('assistant-talk');
    (await painted()).surface(talk.parentElement!, paper, cubanLight.bg.paper);
    await press(talk as HTMLElement);
    await byId('assistant-greeting');
    const field = getField(tr('assistant.field', rider));
    await typeInto(field, '¿Cuánto tengo?');
    await press(getButton(tr('assistant.send', rider)));
    const box = await byId('assistant-facts');
    const see = await painted();
    see.surface(box, elev1, cubanLight.bg.elev1);
    see.surface(box.parentElement!, paper, cubanLight.bg.paper);
    see.text(getByText('Tu saldo'), elev1, cubanLight.bg.elev1);
    see.text(await byId('assistant-answer'), paper, cubanLight.bg.paper);
    // The bar where they write is of the sheet too.
    see.surface(getButton(tr('assistant.send', rider)).parentElement!, paper, cubanLight.bg.paper);
  });

  it('support: the line between two questions', async () => {
    await renderScreen(SupportScreen);
    const second = await waitFor(() => {
      const rows = Array.from(document.querySelectorAll('[data-nw~="border-t"]'));
      expect(rows.length).toBeGreaterThan(1);
      return rows[0]!;
    });
    const see = await painted();
    see.border(second, cubanDark.border, colors.neutral[100]);
  });

  it('login: the Google button and the line above it', async () => {
    await renderScreen(LoginScreen);
    const label = getByText('Continuar con Google');
    const see = await painted();
    see.text(label, elev1, colors.neutral[50]);
    see.border(boxOf(label, 'rounded-2xl'), cubanDark.border, colors.neutral[200]);
    see.surface(document.querySelector('[data-nw~="h-px"]')!, cubanDark.border, colors.neutral[200]);
  });

  it('chat: the other bubble, the field, the send button and the safety button', async () => {
    vi.spyOn(chatService, 'subscribeToMessages').mockReturnValue({ unsubscribe: vi.fn() } as never);
    vi.spyOn(chatService, 'subscribeToTyping').mockReturnValue({ unsubscribe: vi.fn() } as never);
    backend.onPath('/rest/v1/ride_messages', (req) => restRowsResponse(req, [{
      id: '77777777-7777-4777-8777-000000000001', ride_id: RIDE_ID, sender_id: DRIVER_ID, body: 'Ya llegué',
      created_at: new Date().toISOString(), read_at: null,
    }]));
    useRideStore.setState({
      activeRide: { id: RIDE_ID, status: 'accepted' } as never,
      rideWithDriver: { id: RIDE_ID, status: 'accepted', driver_user_id: DRIVER_ID, driver_name: 'Carlos Pérez' } as never,
    });
    setSearchParams({ rideId: RIDE_ID });
    await renderScreen(ChatScreen);
    const message = await waitFor(() => getByText('Ya llegué'));
    const see = await painted();
    see.text(message, elev2, colors.neutral[200]);
    see.text(getField(tr('chat.placeholder', rider)), elev1, colors.neutral[100]);
    see.surface(getButton(tr('chat.send', rider)), elev2, colors.neutral[200]);
    see.surface(getButton(tr('chat.safety_menu_title', { ...rider, defaultValue: 'Seguridad' })), elev1, colors.neutral[100]);
    // The lines under the header and above the field.
    for (const side of ['border-b', 'border-t']) see.border(document.querySelector(`[data-nw~="${side}"]`)!, cubanDark.border, colors.neutral[100]);
  });

  it('wallet: the amounts and the summary of a recharge', async () => {
    const account = '22222222-2222-4222-8222-222222222222';
    backend.onPath('/rest/v1/rpc/ensure_wallet_account', () => json(account));
    backend.onPath('/rest/v1/wallet_accounts', (req) => restRowsResponse(req, [{
      id: account, user_id: id, account_type: 'customer_cash', balance: 2251, held_balance: 0,
      balance_usd_cents: null, held_balance_usd_cents: null, migration_rate: null, migration_bonus_pct: null, anchor_usd_cents: null,
    }]));
    backend.onPath('/rest/v1/rpc/get_my_wallet_movements', () => json([]));
    await renderScreen(WalletScreen);
    await press(await waitFor(() => getButton(/^Recargar/)));
    const summary = await waitFor(() => getByText(/^Pagas \$/));
    const see = await painted();
    see.text(summary, elev1, colors.neutral[50]);
    const amounts = Array.from(document.querySelectorAll('[data-testid="recharge-form"] [data-nw~="rounded-full"]:not([data-nw~="bg-primary-500"])'));
    expect(amounts.length).toBeGreaterThan(1);
    for (const amount of amounts) see.text(amount.querySelector('[data-nw]')!, elev1, colors.neutral[100]);
  });

  it('notifications: the filter that is not chosen and the line under a notice', async () => {
    useNotificationStore.getState().reset();
    backend.onPath('/rest/v1/notifications', (req) => restRowsResponse(req, [{
      id: 'n-1', user_id: id, type: 'ride', title: 'Conductor asignado', body: 'Un conductor aceptó tu viaje',
      data: { type: 'ride', ride_id: RIDE_ID }, read: true, created_at: new Date().toISOString(),
    }]));
    await renderScreen(NotificationsScreen);
    const title = await waitFor(() => getByText('Conductor asignado'));
    const see = await painted();
    see.text(getByText(tr('notifications.unread', rider)), elev1, colors.neutral[100]);
    see.border(boxOf(title, 'border-b'), cubanDark.border, colors.neutral[100]);
  });

  const RIDE = {
    id: RIDE_ID, customer_id: id, driver_id: '44444444-4444-4444-8444-444444444444', status: 'completed',
    ride_mode: 'passenger', service_type: 'triciclo_basico', payment_method: 'cash',
    pickup_address: 'El Capitolio', dropoff_address: '23 y 12, Vedado',
    pickup_lat: 23.1352, pickup_lng: -82.3597, dropoff_lat: 23.1418, dropoff_lng: -82.3806,
    pickup_location: '0101000020E6100000C2172653059754C0516B9A779C223740',
    dropoff_location: '0101000020E6100000E3361AC05B9854C0A3923A014D243740',
    estimated_fare_cup: 2240, final_fare_cup: 2240, final_fare_trc: 2240, discount_amount_cup: 0,
    estimated_distance_m: 3200, estimated_duration_s: 1920, created_at: new Date().toISOString(),
    completed_at: new Date().toISOString(), canceled_at: null, share_token: null, vehicle_id: null,
  };
  it('ride detail: the help card and the buttons on it', async () => {
    backend.onPath('/rest/v1/rides', (req) => restRowsResponse(req, [RIDE]));
    backend.onPath('/rest/v1/rpc/get_assigned_driver_info', () => json([{ user_id: DRIVER_ID, rating_avg: 4.8, total_rides_completed: 120 }]));
    backend.onPath('/rest/v1/users', (req) => restRowsResponse(req, [{ full_name: 'Carlos Pérez', phone: null, avatar_url: null }]));
    backend.onPath('/rest/v1/feature_flags', (req) => restRowsResponse(req, [{ value: true }]));
    setSearchParams({ id: RIDE_ID });
    await renderScreen(RideDetailScreen);
    const problem = await waitFor(() => getByText(tr('ride.report_issue', rider)));
    const see = await painted();
    see.text(problem, elev2, '#FFFFFF');
    see.surface(problem.closest('[role="button"]')!.parentElement!, elev1, colors.neutral[50]);
  });

  // Its texts follow the theme, and the tile stayed pale: «Toca para copiar» was near-white on #FFF0EB.
  it('ride detail: the code of a delivery and the words under it', async () => {
    backend.onPath('/rest/v1/rides', (req) => restRowsResponse(req, [{ ...RIDE, ride_mode: 'cargo', status: 'in_progress' }]));
    backend.onPath('/rest/v1/rpc/get_delivery_details_for_ride', () => json([{ ride_id: RIDE_ID, recipient_name: 'Rosa', recipient_phone: '+5350000002', package_description: 'Libro', delivery_otp: '482913' }]));
    setSearchParams({ id: RIDE_ID });
    await renderScreen(RideDetailScreen);
    const code = await waitFor(() => getByText('482913'));
    const see = await painted();
    see.text(getByText(tr('delivery.tap_to_copy', rider)), elev2, colors.primary[50]);
    see.surface(code.closest('[role="button"]')!, elev2, colors.primary[50]);
  });

  it('the driver card: the plate', async () => {
    await renderScreen(() => <DriverCard driverName="Carlos Pérez" vehiclePlate="P123456" />);
    const plate = await waitFor(() => getByText('P123456'));
    const see = await painted();
    see.surface(plate.parentElement!, elev2, colors.neutral[100]);
  });

  it('preferences: an option, and the chosen one apart from it', async () => {
    backend.onPath('/rest/v1/customer_profiles', (req) => restRowsResponse(req, [{
      id: 'cp1', user_id: id, ride_preferences: { temperature: 'cool', accessibility_needs: ['wheelchair'] },
    }]));
    await renderScreen(RidePreferencesScreen);
    const chosen = await waitFor(() => getButton('Fresco'));
    const see = await painted();
    see.text(getByText('Fresco'), elev2, colors.primary[50]);
    see.border(chosen, colors.primary[500], colors.primary[500]);
    see.text(getByText('Cálido'), elev1, '#FFFFFF');
    see.border(getButton('Cálido'), cubanDark.border, colors.neutral[200]);
    const needs = Array.from(document.querySelectorAll('[role="button"][data-nw~="gap-3"]'));
    expect(needs.length).toBeGreaterThan(1);
    for (const need of needs) {
      const on = need.getAttribute('aria-selected') === 'true';
      const lines = Array.from(need.querySelectorAll('[data-nw~="text-sm"], [data-nw~="text-xs"]'));
      expect(lines).toHaveLength(2);
      for (const line of lines) see.text(line, on ? elev2 : elev1, on ? colors.primary[50] : '#FFFFFF');
    }
    // An icon needs 3:1. Those of the rows were #525252 on the navy card, 2.3:1, and in light an option
    // that is not chosen had its icon at 2.5:1 and its empty ring at 1.5:1.
    const icons = Array.from(document.querySelectorAll('[data-icon]'));
    expect(icons.length).toBeGreaterThanOrEqual(5 + 4 + 2 * needs.length);
    for (const icon of icons) see.mark(icon);
  });

  // On 360 points each third had 88 and «Da igual», once chosen, needs 91 for its two icons and its
  // name. The buttons take the width of what they hold, and go down a line when they do not fit.
  it('preferences: the three temperatures are as wide as what they say', async () => {
    backend.onPath('/rest/v1/customer_profiles', (req) => restRowsResponse(req, [{
      id: 'cp1', user_id: id, ride_preferences: { temperature: 'no_preference' },
    }]));
    await renderScreen(RidePreferencesScreen);
    const chosen = await waitFor(() => getButton('Da igual'));
    expect(chosen.querySelectorAll('[data-icon]')).toHaveLength(2);
    for (const option of [getButton('Fresco'), getButton('Cálido'), chosen]) {
      const { flexGrow, flexBasis } = getComputedStyle(option);
      expect({ flexGrow, flexBasis }, option.textContent ?? '').toEqual({ flexGrow: '1', flexBasis: 'auto' });
      expect(option.getAttribute('data-nw')).not.toMatch(/(?:^|\s)flex-1(?:\s|$)/);
    }
    expect(getComputedStyle(chosen.parentElement!).flexWrap).toBe('wrap');
  });

  it('dispute: the reasons, the description and the photo', async () => {
    backend.onPath('/rest/v1/feature_flags', (req) => restRowsResponse(req, [{ value: true }]));
    setSearchParams({ rideId: RIDE_ID });
    await renderScreen(DisputeScreen);
    const reason = await waitFor(() => getByText(tr('dispute.reason_wrong_route', rider)));
    const field = getField(tr('dispute.description_placeholder', rider));
    const photo = getByText(tr('dispute.add_photo', rider));
    const see = await painted();
    see.border(boxOf(reason, 'border-b'), cubanDark.border, colors.neutral[100]);
    see.border(field, cubanDark.border, colors.neutral[200]);
    // In light the field has no fill of its own: the page shows through.
    see.text(field, elev1, cubanLight.bg.paper);
    see.text(photo, elev1, colors.neutral[50]);
    see.border(boxOf(photo, 'border-dashed'), cubanDark.border, colors.neutral[300]);
  });

  it('lost item: a category and the description', async () => {
    backend.onPath('/rest/v1/feature_flags', (req) => restRowsResponse(req, [{ value: true }]));
    setSearchParams({ rideId: RIDE_ID, driverId: DRIVER_ID });
    await renderScreen(LostItemScreen);
    const category = await waitFor(() => getByText(tr('lost_found.category_keys', rider)));
    const field = getField(tr('lost_found.description_placeholder', rider));
    const see = await painted();
    see.text(category, elev1, '#FFFFFF');
    see.border(boxOf(category, 'border-2'), cubanDark.border, colors.neutral[200]);
    see.border(field, cubanDark.border, colors.neutral[200]);
    see.text(field, elev1, cubanLight.bg.paper);
  });

  it('cancel sheet: the notice without a preview, and a reason', async () => {
    await renderScreen(CancelRideSheet, {
      visible: true, onClose: vi.fn(), onConfirm: vi.fn(), onSafety: vi.fn(), isLoading: false,
      ratingImpact: null, previewLoading: false, rideStatus: 'driver_en_route', driverName: 'Ana Pérez',
    });
    const notice = getByText(tr('ride.cancel_impact_unknown', rider));
    const reason = document.querySelector('[role="radio"][data-nw~="rounded-xl"]')!;
    const see = await painted();
    see.text(notice, elev1, colors.neutral[50]);
    see.border(boxOf(notice, 'rounded-xl'), cubanDark.border, colors.neutral[200]);
    see.text(reason.querySelector('[data-nw~="ml-2"]')!, paper, '#FFFFFF');
    see.border(reason, cubanDark.border, colors.neutral[200]);
  });

  it('the marks that carry no text are still seen: the handle, the route line and an empty checkbox', async () => {
    await renderScreen(() => (
      <>
        <BottomSheet visible onClose={vi.fn()}><RouteSummary pickupAddress="Capitolio" dropoffAddress="Hotel Nacional" /></BottomSheet>
        <CorporateRequestForm onSubmitted={() => undefined} />
      </>
    ));
    const nw = await compile(document.body);
    const seen = (selector: string, prop: 'backgroundColor' | 'borderColor', inLight: string, ratio: number) => {
      const el = document.querySelector(selector)!;
      const mark = paints(el, prop, nw, mode)!.color;
      if (!dark) return expect(mark).toEqual(parseColor(inLight));
      const under = backgroundBehind(el.parentElement!, nw, mode, parseColor('#000000')!);
      return expect(contrast(over(mark, under), under)).toBeGreaterThanOrEqual(ratio);
    };
    seen('[data-nw~="w-10"][data-nw~="h-1"]', 'backgroundColor', colors.neutral[300], 1.5);
    seen('[data-nw~="w-0.5"][data-nw~="h-5"]', 'backgroundColor', colors.neutral[300], 2.5);
    // The border is all there is of an empty checkbox: 3:1.
    seen('[role="checkbox"] [data-nw~="border-2"]', 'borderColor', colors.neutral[300], 3);
  });

  it('recurring rides: a day without a ride and the actions, inside the card', async () => {
    backend.onPath('/rest/v1/feature_flags', (req) => restRowsResponse(req, [{ value: true }]));
    backend.onPath('/rest/v1/recurring_rides', (req) => restRowsResponse(req, [{
      id: 'r-1', user_id: id, status: 'active', days_of_week: [1], time_of_day: '08:00', next_occurrence_at: null,
      pickup_address: 'Capitolio', dropoff_address: 'Hotel Nacional', service_type: 'triciclo_basico', payment_method: 'cash',
    }]));
    await renderScreen(RecurringRidesScreen);
    const pause = await waitFor(() => getByText(tr('recurring.pause', rider)));
    const see = await painted();
    see.text(pause, elev2, colors.neutral[100]);
    const days = Array.from(document.querySelectorAll('[data-nw~="w-7"]:not([data-nw~="bg-primary-500"])'));
    expect(days).toHaveLength(6);
    for (const day of days) see.text(day.firstElementChild!, elev2, colors.neutral[100]);
  });

  it('on the trip: the action bar, the arrival badge and the search card', async () => {
    const actions = { onChat: vi.fn(), onCall: vi.fn(), onSafety: vi.fn() };
    const driver = (driverId: string, name: string) => ({ driverId, name, avatarUrl: null, rating: 4.8 });
    await renderScreen(() => (
      <>
        <TripActionBar unreadCount={0} callEnabled {...actions} />
        <ETABadge label="Llega en ~5 min" />
        <DriverInfoMiniCard
          isSearching drivers={[driver('d-1', 'María'), driver('d-2', 'Carlos')] as never}
          pickupAddress="Capitolio" fareDisplay="2,000 CUP"
        />
      </>
    ));
    const see = await painted();
    const label = (key: string) => getByText(tr(key, rider));
    for (const key of ['ride.toolbar_chat', 'ride.toolbar_call', 'ride.toolbar_safety']) see.text(label(key), elev1, '#FFFFFF');
    see.text(getByText('Llega en ~5 min'), elev1, '#FFFFFF');
    see.text(getByText('Capitolio'), elev1, '#FFFFFF');
    see.text(label('ride.estimated_fare'), elev1, '#FFFFFF');
    see.text(getByText('María'), elev2, colors.neutral[50]);
  });

  // The note that #2074 put over the map, in place of the curtain.
  it('on the trip: the note while the position of the driver is missing', async () => {
    useRideStore.getState().setActiveRide({
      id: RIDE_ID, customer_id: id, driver_id: DRIVER_ID, service_type: 'moto_standard', status: 'accepted',
      payment_method: 'cash', ride_mode: 'passenger', scheduled_at: null, created_at: new Date().toISOString(),
      pickup_location: { latitude: 23.1352, longitude: -82.3597 }, pickup_address: 'Capitolio',
      dropoff_location: { latitude: 23.1428, longitude: -82.3829 }, dropoff_address: 'Hotel Nacional',
      estimated_fare_cup: 1544, estimated_distance_m: 3000, estimated_duration_s: 600,
    } as never);
    useRideStore.getState().setFlowStep('active');
    await renderScreen(RideActiveView);
    const note = await waitFor(() => getByText(tr('errors.waiting_driver_location', { ns: 'common' })));
    (await painted()).text(note, elev1, '#FFFFFF');
  });
});
