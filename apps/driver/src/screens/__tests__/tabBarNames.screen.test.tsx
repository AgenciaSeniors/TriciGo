// The names of the tabs, seen in the emulator (TG-12): at 130 % they read «Gananc…» and «Mis viaj…»,
// and the closed ones were grey on black, at 3.87:1.
import { act, Children, isValidElement, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderScreen } from '@tricigo/screen-test/dom';
import { i18n } from '@tricigo/i18n';
import { emptyRestResponse, installFakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { useDriverRideStore } from '@/stores/ride.store';
import { contrast, parseColor } from './support/nativewindColors';
import TabLayout from '../../../app/(tabs)/_layout';

type Style = { backgroundColor?: string; display?: string };
type Tab = { name: string; options: { title?: string; tabBarLabel?: string; tabBarStyle?: Style } };
const tabs = vi.hoisted(() => ({ options: {} as Record<string, unknown> & { tabBarStyle: Style }, screens: [] as Tab[] }));
vi.mock('expo-router', async (importOriginal) => {
  const Tabs = Object.assign(({ screenOptions, children }: { screenOptions: typeof tabs.options; children?: ReactNode }) => {
    tabs.options = screenOptions;
    tabs.screens = Children.toArray(children).filter(isValidElement).map((child) => child.props as Tab);
    return children ?? null;
  }, { Screen: () => null });
  return { ...(await importOriginal<Record<string, unknown>>()), Tabs };
});

beforeEach(() => {
  installFakeSupabase().onPath('/rest/v1/', (req) => emptyRestResponse(req));
});
afterEach(() => act(async () => { await i18n.changeLanguage('es'); }));

it('the names of the tabs read on the bar and do not grow out of their place', async () => {
  await renderScreen(TabLayout);
  const { tabBarAllowFontScaling, tabBarActiveTintColor, tabBarInactiveTintColor, tabBarStyle } = tabs.options;
  expect(tabBarAllowFontScaling).toBe(false);
  const bar = parseColor(tabBarStyle.backgroundColor!)!;
  for (const ink of [tabBarActiveTintColor, tabBarInactiveTintColor]) {
    expect(contrast(parseColor(ink as string)!, bar), String(ink)).toBeGreaterThanOrEqual(4.5);
  }
});

// Five tabs in a bar of 360 leave 62 points to each name, and «Minhas viagens» needs 80 in Roboto: it
// was cut at any text size (TG-480). The page keeps its whole title.
it.each([
  ['es', 'Mis viajes', 'Mis viajes'],
  ['en', 'My trips', 'My trips'],
  ['pt', 'Viagens', 'Minhas viagens'],
])('in %s the trips tab reads «%s»', async (language, name, title) => {
  await act(async () => { await i18n.changeLanguage(language); });
  await renderScreen(TabLayout);
  const { options } = tabs.screens.find((tab) => tab.name === 'trips')!;
  expect(options.tabBarLabel ?? options.title).toBe(name);
  expect(options.title).toBe(title);
});

// A trip can appear while the driver is on another tab: support gives it, the server returns one it had
// released, or a payment notice opens "Ganancias" in the middle of one. Without the bar there, an iPhone
// has no way to the trip (TG-90, seen on the simulator).
describe('the tab bar during a trip', () => {
  afterEach(() => act(async () => useDriverRideStore.setState({ activeTrip: null })));

  const withoutBar = () => tabs.screens
    .filter(({ options }) => ({ ...tabs.options, ...options }).tabBarStyle.display === 'none')
    .map(({ name }) => name);

  it.each([
    ['accepted', ['index']], ['in_progress', ['index']], ['completed', []], ['canceled', []],
  ])('%s: only the home tab can hide it, and the others lead back to the trip', async (status, hidden) => {
    await renderScreen(TabLayout);
    expect(tabs.screens.map(({ name }) => name)).toEqual(['index', 'earnings', 'wallet', 'trips', 'profile']);
    expect(withoutBar(), 'without a trip').toEqual([]);
    await act(async () => useDriverRideStore.setState({ activeTrip: { status } as never }));
    expect(withoutBar()).toEqual(hidden);
  });
});
