// ============================================================
// The driver's sub-screens have a header that reads on their page, in the theme
// the app really has (TG-101).
//
// The profile, wallet and fleet screens take their page from react-native's
// useColorScheme (Screen bg="dark" and the cubanDark paper), and the shared headers
// take their colors from NativeWind. On a phone both read the same Appearance, and
// app/_layout.tsx sets it to the theme store's scheme, so they agree:
// - By default the store is light, and the app is light on a dark phone too: a cream
//   page with the dark title and the light gray button.
// - The app has had no theme control since #138, but a driver who chose dark
//   before still has it saved. There both are dark, and the back button was the
//   light gray square on the navy page, the brightest thing on the screen.
//
// The screens are rendered whole, under the two lines of app/_layout.tsx that hand
// the theme to NativeWind, on the phone of support/phoneAppearance. The classes are
// resolved with NativeWind's compiler (support/nativewindColors), since
// react-native-web ignores them.
// ============================================================

import { useEffect, type ReactElement } from 'react';
import { useColorScheme } from 'nativewind';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { colors, cubanDark, cubanLight } from '@tricigo/theme';
import { getByText, renderScreen, waitFor } from '@tricigo/screen-test/dom';
import { installFakeSupabase, json, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';
import { AddFleetDriverForm } from '@tricigo/ui/fleet/AddFleetDriverForm';
import { useAuthStore } from '@/stores/auth.store';
import { setThemeMode, useSystemThemeSync, useThemeStore } from '@/stores/theme.store';
import AboutScreen from '../../../app/profile/about';
import BlockedUsersScreen from '../../../app/profile/blocked-users';
import {
  allClasses,
  backgroundBehind,
  compileNativewind,
  contrast,
  hex,
  paints,
  parseColor,
  textColor,
  type NativewindResolver,
  type Rgba,
  type Scheme,
} from './support/nativewindColors';
import { schemes, startPhone } from './support/phoneAppearance';

vi.mock('react-native', async (importOriginal) => ({
  ...(await import('./support/nativewindColors')).classNameRecorder(await importOriginal<Record<string, unknown>>()),
  ...(await import('./support/phoneAppearance')).reactNative,
}));

vi.mock('nativewind', async () => (await import('./support/phoneAppearance')).nativewind);

// The screen-test icon stub drops the color; this one keeps it.
vi.mock('@expo/vector-icons', async () => {
  const React = await import('react');
  function Icon({ name, color }: { name?: string; color?: string }) {
    return React.createElement('span', { 'data-icon': name, 'data-color': color, 'aria-hidden': true });
  }
  return {
    Ionicons: Icon,
    MaterialIcons: Icon,
    MaterialCommunityIcons: Icon,
    FontAwesome: Icon,
    FontAwesome5: Icon,
    Feather: Icon,
    AntDesign: Icon,
    Entypo: Icon,
  };
});

// Screen's SafeAreaView paints these through classes the stub drops; every
// screen here also paints its paper on a panel over it.
const SCREEN_PAGE: Record<Scheme, Rgba> = { dark: parseColor('#0d0d1a')!, light: parseColor('#FFFFFF')! };

const USER = {
  id: '11111111-1111-4111-8111-111111111111',
  phone: '+5350000001',
  full_name: 'Conductor Prueba',
  role: 'driver',
  level: 'bronce',
  is_active: true,
  email: null,
  avatar_url: null,
} as const;

let backend: FakeSupabase;

beforeEach(async () => {
  backend = installFakeSupabase();
  await backend.signIn({ id: USER.id, phone: USER.phone });
  useAuthStore.getState().setUser(USER as never);
  backend.onPath('/rest/v1/rpc/get_blocked_users', () => json([]));
});

interface Header {
  title: string;
  screen: () => ReactElement;
}

const SCREENS: Record<string, Header> = {
  'About (ProfileScreenHeader)': {
    title: tr('profile.about_title'),
    screen: () => <AboutScreen />,
  },
  'Blocked users (ScreenHeader)': {
    title: tr('block.blocked_users'),
    screen: () => <BlockedUsersScreen />,
  },
  'Add a fleet driver, as the driver app opens it': {
    title: tr('fleet.add_driver', { ns: 'driver' }),
    screen: () => <AddFleetDriverForm {...fleetFormProps()} />,
  },
  'Add a fleet driver, as the passenger app opens it': {
    title: tr('fleet.add_driver', { ns: 'driver' }),
    screen: () => <AddFleetDriverForm {...fleetFormProps()} screenBg="cuban" />,
  },
};

function fleetFormProps() {
  return {
    fleetId: '33333333-3333-4333-8333-333333333333',
    corporateAccountId: '44444444-4444-4444-8444-444444444444',
    onBack: () => undefined,
    onPickLicense: async () => null,
    onAdded: () => undefined,
  };
}

/** What app/_layout.tsx does with the theme, around one screen. */
function App({ screen }: Pick<Header, 'screen'>) {
  const resolvedScheme = useThemeStore((s) => s.resolvedScheme);
  const { setColorScheme } = useColorScheme();
  useSystemThemeSync();
  useEffect(() => {
    setColorScheme(resolvedScheme);
  }, [resolvedScheme, setColorScheme]);
  return screen();
}

async function openHeader({ title, screen }: Header): Promise<{ title: HTMLElement; nw: NativewindResolver }> {
  const { container } = await renderScreen(App, { screen });
  const el = await waitFor(() => getByText(title));
  return { title: el, nw: await compileNativewind(allClasses(container)) };
}

/**
 * The back button's colored face: the button itself or the view inside it.
 * Found by its arrow: About names it "Back" (a key that misses the common
 * namespace), the others "Volver".
 */
function backButtonFace(nw: NativewindResolver, scheme: Scheme): { face: Rgba; icon: Rgba; why: string } {
  const arrows = document.querySelectorAll('[data-icon="arrow-back"]');
  if (arrows.length !== 1) throw new Error(`expected one back arrow, found ${arrows.length}`);
  const button = arrows[0]!.closest<HTMLElement>('[role="button"]');
  if (!button) throw new Error('the back arrow is not inside a button');
  const faceEl = [button, ...Array.from(button.querySelectorAll<HTMLElement>('*'))].find(
    (el) => paints(el, 'backgroundColor', nw, scheme) !== null,
  );
  if (!faceEl) throw new Error('the back button paints no background');
  const face = paints(faceEl, 'backgroundColor', nw, scheme)!;
  const iconColor = button.querySelector('[data-icon]')?.getAttribute('data-color');
  const icon = iconColor ? parseColor(iconColor) : null;
  if (!icon) throw new Error('the back arrow has no color');
  return { face: face.color, icon, why: `arrow ${hex(icon)} on ${hex(face.color)} (${face.from})` };
}

function titleOnPage(title: HTMLElement, nw: NativewindResolver, scheme: Scheme) {
  const ink = textColor(title, nw, scheme);
  if (!ink) throw new Error(`«${title.textContent}» has no color`);
  const page = backgroundBehind(title, nw, scheme, SCREEN_PAGE[scheme]);
  return { ink: ink.color, page, ratio: contrast(ink.color, page), why: `${hex(ink.color)} (${ink.from}) on ${hex(page)}` };
}

describe.each(Object.entries(SCREENS))('%s', (_name, header) => {
  describe.each(['light', 'dark'] as const)('on a phone in %s mode', (phone) => {
    beforeEach(() => {
      startPhone(phone);
      setThemeMode('light');
    });

    it('is light by default: the dark title and the light gray button on the cream page', async () => {
      const { title, nw } = await openHeader(header);
      expect(schemes()).toEqual({ reactNative: 'light', nativewind: 'light' });
      const m = titleOnPage(title, nw, 'light');
      expect(hex(m.page)).toBe(hex(parseColor(cubanLight.bg.paper)!));
      // TG-104: the title is the brand title (ScreenTitle), in the cream page's own ink.
      expect(hex(m.ink), m.why).toBe(hex(parseColor(cubanLight.ink.primary)!));
      expect(m.ratio, m.why).toBeGreaterThanOrEqual(4.5);
      expect(hex(backButtonFace(nw, 'light').face)).toBe(hex(parseColor(colors.neutral[100])!));
    });

    it('with the dark theme saved, reads on the navy page and has a navy button with a light arrow', async () => {
      setThemeMode('dark');
      const { title, nw } = await openHeader(header);
      expect(schemes()).toEqual({ reactNative: 'dark', nativewind: 'dark' });
      const m = titleOnPage(title, nw, 'dark');
      expect(hex(m.page)).toBe(hex(parseColor(cubanDark.bg.paper)!));
      expect(m.ratio, m.why).toBeGreaterThanOrEqual(4.5);
      const b = backButtonFace(nw, 'dark');
      expect(contrast(b.icon, b.face), b.why).toBeGreaterThanOrEqual(4.5);
      // The face blends into the page instead of being its brightest spot.
      expect(contrast(b.face, m.page), `${b.why} on the page ${hex(m.page)}`).toBeLessThan(1.5);
    });
  });
});
