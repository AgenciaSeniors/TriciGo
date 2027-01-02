// Two taps on the tab bar, almost at once, could leave the second tab EMPTY: only the background,
// until the person changed tabs again (TG-13). On an iPhone 17 simulator it happened 8 times out
// of 40 with the fade between tabs, and 0 out of 40 without it. With the fade, the opacity of a
// screen follows an animation, and a second tap in the middle of it can leave the screen at 0.
//
// The tab bar is native, so what a test can hold is the option that asks for the fade.

import { act, type ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { renderScreen } from '@tricigo/screen-test/dom';
import { i18n } from '@tricigo/i18n';
import { useRideStore } from '@/stores/ride.store';
import TabLayout from '../../../app/(tabs)/_layout';

type Options = Record<string, unknown>;
const tabs = vi.hoisted(() => ({
  screenOptions: undefined as undefined | ((props: { route: { name: string } }) => Options),
  screens: [] as { name: string; options: Options }[],
}));

vi.mock('expo-router', async (original) => {
  const { Children, isValidElement } = await import('react');
  function Tabs({ screenOptions, children }: { screenOptions: typeof tabs.screenOptions; children: ReactNode }) {
    tabs.screenOptions = screenOptions;
    tabs.screens = Children.toArray(children)
      .filter(isValidElement)
      .map((child) => child.props as { name: string; options: Options });
    return null;
  }
  return { ...(await original<object>()), Tabs: Object.assign(Tabs, { Screen: () => null }) };
});

describe('changing tabs in the rider app', () => {
  it('shows every tab at once, with no fade that a second tap can cut halfway', async () => {
    await renderScreen(TabLayout);
    expect(tabs.screens.map(({ name }) => name)).toEqual(['index', 'rides', 'wallet', 'profile']);
    for (const { name, options } of tabs.screens) {
      expect({ name, animation: { ...tabs.screenOptions!({ route: { name } }), ...options }.animation }).toEqual({ name, animation: 'none' });
    }
  });
});

// Four tabs in a bar of 360 leave 80 points to each name. «Minhas viagens» needs 77 in Roboto at the
// normal size and more in the wider font of an iPhone, so any larger text cut it (TG-480). The page
// keeps its whole title.
describe('the name of the trips tab', () => {
  afterEach(() => act(async () => { await i18n.changeLanguage('es'); }));

  it.each([
    ['es', 'Mis viajes', 'Mis viajes'],
    ['en', 'My rides', 'My rides'],
    ['pt', 'Viagens', 'Minhas viagens'],
  ])('in %s reads «%s»', async (language, name, title) => {
    await act(async () => { await i18n.changeLanguage(language); });
    await renderScreen(TabLayout);
    const { options } = tabs.screens.find((tab) => tab.name === 'rides')!;
    expect(options.tabBarLabel ?? options.title).toBe(name);
    expect(options.title).toBe(title);
  });
});

// A ride can start while the rider is on another tab: the server opens the search of a ride booked for
// later, and booking one leaves them on «Mis viajes»; a gift during a ride opens TriciCoin. Without the
// bar there, an iPhone has no way back to the ride (TG-90, seen on the simulator).
describe('the tab bar during a ride', () => {
  afterEach(() => useRideStore.setState({ flowStep: 'idle' }));

  const hasBar = (name: string) =>
    (tabs.screenOptions!({ route: { name } }).tabBarStyle as { display?: string }).display !== 'none';

  it.each(['searching', 'active'] as const)('%s: only the home tab hides it, and the others lead back to the ride', async (flowStep) => {
    await renderScreen(TabLayout);
    expect(tabs.screens.filter(({ name }) => !hasBar(name)), 'before the ride').toEqual([]);
    await act(async () => useRideStore.setState({ flowStep }));
    expect(tabs.screens.map(({ name }) => [name, hasBar(name)])).toEqual([
      ['index', false], ['rides', true], ['wallet', true], ['profile', true],
    ]);
  });
});
