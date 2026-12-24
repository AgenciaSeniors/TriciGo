import { createRequire } from 'node:module';
import { beforeEach, expect, it, vi } from 'vitest';
import { getByText, press, renderScreen, waitFor } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase, json } from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';
import { colors, cubanDark } from '@tricigo/theme';
import { useAuthStore } from '@/stores/auth.store';
import { themeStore } from '@/stores/theme.store';
import { useRideStore } from '@/stores/ride.store';
import CorporateRequestForm from '@/components/CorporateRequestForm';
import { RideCompleteView } from '@/components/RideCompleteView';
import TabLayout from '../../../app/(tabs)/_layout';
import RidePreferencesScreen from '../../../app/profile/ride-preferences';
import {
  allClasses, backgroundBehind, compileNativewind, contrast, over, paints, parseColor, textColor,
  type NativewindResolver,
} from '../../../../driver/src/screens/__tests__/support/nativewindColors';

const config = createRequire(import.meta.url)('../../../tailwind.config.js');
const compile = (root: Element) => compileNativewind(allClasses(root), { appConfig: config });
const scheme = vi.hoisted(() => ({ current: 'dark' as 'dark' | 'light' }));
vi.mock('react-native', async (original) => ({
  ...(await import('../../../../driver/src/screens/__tests__/support/nativewindColors'))
    .classNameRecorder(await original<Record<string, unknown>>()),
  useColorScheme: () => scheme.current,
}));
vi.mock('nativewind', async (original) => ({
  ...await original<object>(), useColorScheme: () => ({ colorScheme: scheme.current }),
}));
// The safe area stub normally discards the Screen's className.
vi.mock('react-native-safe-area-context', async (original) => ({
  ...await original<object>(), SafeAreaView: (await import('react-native')).View,
}));

type Options = {
  tabBarStyle: { backgroundColor: string };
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
beforeEach(async () => {
  scheme.current = 'dark';
  themeStore.getState().setMode('dark');
  useRideStore.getState().resetAll();
  const backend = installFakeSupabase();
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
  for (const tint of [options.tabBarActiveTintColor, options.tabBarInactiveTintColor]) {
    expect(contrast(parseColor(tint)!, bg)).toBeGreaterThanOrEqual(4.5);
  }
  await unmount();
  scheme.current = 'light';
  themeStore.getState().setMode('light');
  await renderScreen(TabLayout);
  expect(options.tabBarStyle.backgroundColor).toBe(colors.background.primary);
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
