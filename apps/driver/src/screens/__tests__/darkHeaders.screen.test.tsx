// ============================================================
// The driver's sub-screens with the phone in dark mode have a header that
// reads on their dark page (TG-101).
//
// The driver keeps NativeWind light, but its profile, wallet and fleet screens
// paint the page from the phone's setting (useColorScheme of react-native):
// Screen bg="dark" and the cubanDark paper. The shared headers took their colors
// from NativeWind, so on that navy page the title was near-black (#111111,
// about 1.1:1) and the back button the light gray square. Each screen now tells
// its header which page it sits on (`scheme`), and the header draws the title
// in cream and the button in navy.
//
// The screens are rendered whole, with NativeWind's real (light) scheme, like
// on a driver's phone: only react-native's useColorScheme answers "dark". The
// classes are resolved with NativeWind's compiler (support/nativewindColors),
// since react-native-web ignores them.
// ============================================================

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { colors, cubanLight } from '@tricigo/theme';
import { getByText, renderScreen, waitFor } from '@tricigo/screen-test/dom';
import { installFakeSupabase, json, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';
import { AddFleetDriverForm } from '@tricigo/ui/fleet/AddFleetDriverForm';
import { useAuthStore } from '@/stores/auth.store';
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

const phone = vi.hoisted(() => ({ scheme: 'dark' as 'light' | 'dark' }));

// The phone's setting is what these screens follow; NativeWind keeps the
// screen-test stub, which is light, like the driver app.
vi.mock('react-native', async (importOriginal) => {
  const RN = (await import('./support/nativewindColors')).classNameRecorder(
    await importOriginal<Record<string, unknown>>(),
  );
  return { ...RN, useColorScheme: () => phone.scheme };
});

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
  render: () => Promise<{ container: HTMLElement }>;
}

const SCREENS: Record<string, Header> = {
  'About (ProfileScreenHeader)': {
    title: tr('profile.about_title'),
    render: () => renderScreen(AboutScreen),
  },
  'Blocked users (ScreenHeader)': {
    title: tr('block.blocked_users'),
    render: () => renderScreen(BlockedUsersScreen),
  },
  'Add a fleet driver, as the driver app opens it': {
    title: tr('fleet.add_driver', { ns: 'driver' }),
    render: () => renderScreen(AddFleetDriverForm, fleetFormProps()),
  },
  // The passenger app passes screenBg="cuban", but the header sits on the
  // form's panel, which paints the phone's paper there too.
  'Add a fleet driver, as the passenger app opens it': {
    title: tr('fleet.add_driver', { ns: 'driver' }),
    render: () => renderScreen(AddFleetDriverForm, { ...fleetFormProps(), screenBg: 'cuban' }),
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

async function renderHeader(screen: Header): Promise<{ title: HTMLElement; nw: NativewindResolver }> {
  const { container } = await screen.render();
  const title = await waitFor(() => getByText(screen.title));
  return { title, nw: await compileNativewind(allClasses(container)) };
}

/**
 * The back button's colored face: the button itself or the view inside it.
 * Found by its arrow: About names it "Back" (a key that misses the common
 * namespace), the others "Volver".
 */
function backButtonFace(nw: NativewindResolver): { face: Rgba; icon: Rgba; why: string } {
  const arrows = document.querySelectorAll('[data-icon="arrow-back"]');
  if (arrows.length !== 1) throw new Error(`expected one back arrow, found ${arrows.length}`);
  const button = arrows[0]!.closest<HTMLElement>('[role="button"]');
  if (!button) throw new Error('the back arrow is not inside a button');
  const faceEl = [button, ...Array.from(button.querySelectorAll<HTMLElement>('*'))].find(
    (el) => paints(el, 'backgroundColor', nw, 'light') !== null,
  );
  if (!faceEl) throw new Error('the back button paints no background');
  const face = paints(faceEl, 'backgroundColor', nw, 'light')!;
  const iconColor = button.querySelector('[data-icon]')?.getAttribute('data-color');
  const icon = iconColor ? parseColor(iconColor) : null;
  if (!icon) throw new Error('the back arrow has no color');
  return { face: face.color, icon, why: `arrow ${hex(icon)} on ${hex(face.color)} (${face.from})` };
}

function titleOnPage(title: HTMLElement, nw: NativewindResolver, scheme: Scheme) {
  const ink = textColor(title, nw, 'light');
  if (!ink) throw new Error(`«${title.textContent}» has no color`);
  const page = backgroundBehind(title, nw, 'light', SCREEN_PAGE[scheme]);
  return { ink: ink.color, page, ratio: contrast(ink.color, page), why: `${hex(ink.color)} (${ink.from}) on ${hex(page)}` };
}

describe.each(Object.entries(SCREENS))('%s', (_name, screen) => {
  describe('with the phone in dark mode', () => {
    beforeEach(() => {
      phone.scheme = 'dark';
    });

    it('reads the title at 4.5:1 or more on the dark page', async () => {
      const { title, nw } = await renderHeader(screen);
      const m = titleOnPage(title, nw, 'dark');
      expect(m.ratio, m.why).toBeGreaterThanOrEqual(4.5);
    });

    it('draws a navy back button with a light arrow, not the light gray square', async () => {
      const { title, nw } = await renderHeader(screen);
      const { page } = titleOnPage(title, nw, 'dark');
      const b = backButtonFace(nw);
      expect(contrast(b.icon, b.face), b.why).toBeGreaterThanOrEqual(4.5);
      // The face blends into the page instead of being its brightest spot.
      expect(contrast(b.face, page), `${b.why} on the page ${hex(page)}`).toBeLessThan(1.5);
    });
  });

  describe('with the phone in light mode', () => {
    beforeEach(() => {
      phone.scheme = 'light';
    });

    it('keeps the dark title and the light gray button it always had', async () => {
      const { title, nw } = await renderHeader(screen);
      const m = titleOnPage(title, nw, 'light');
      expect(hex(m.page)).toBe(hex(parseColor(cubanLight.bg.paper)!));
      expect(hex(m.ink), m.why).toBe(hex(parseColor(colors.neutral[950])!));
      expect(hex(backButtonFace(nw).face)).toBe(hex(parseColor(colors.neutral[100])!));
    });
  });
});
