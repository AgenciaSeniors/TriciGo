// ============================================================
// TG-115: the rider home while it loads.
//
// Until the wallet answers (or 3 s pass), IdleView draws a loading state. It
// was the old "fullscreen map" layout: an elev2 block where a map used to be
// and a bottom sheet with SkeletonCard, whose bars measured about 1.02:1
// against the card (capture pas/01). The home has no map: it is a column of
// cards on the cream page. The loading state now draws that column (header,
// balance card, "¿A dónde vamos hoy?" and its search pill, the services row),
// and every placeholder reaches 3:1 against the surface it sits on, the WCAG
// rule for non-text UI, in light and in dark, also at the faint end of the pulse.
//
// The wallet request never answers here, so the home stays in its loading
// state; everything else below the screen is real.
// ============================================================

import { beforeEach, describe, expect, it, vi } from 'vitest';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { cubanDark, cubanLight, colors } from '@tricigo/theme';
import { SKELETON_OPACITY } from '@tricigo/ui/Skeleton';
import { renderScreen } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase, json, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { useAuthStore } from '@/stores/auth.store';
import { useRideStore } from '@/stores/ride.store';
import { themeStore } from '@/stores/theme.store';
import HomeScreen from '../../../app/(tabs)/index';
import { contrast, over, parseColour } from './colour';

// A real map, if the home ever mounted one while it loads, shows up here.
vi.mock('@/components/RideMapView', async () => {
  const { createElement } = await import('react');
  const Map = () => createElement('div', { 'data-testid': 'map' });
  return { RideMapView: Map, default: Map };
});
vi.mock('@/components/WebMapView', async () => {
  const { createElement } = await import('react');
  const Map = () => createElement('div', { 'data-testid': 'map' });
  return { WebMapView: Map, default: Map };
});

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

const SECTIONS = ['header', 'balance', 'destination', 'services'] as const;

let backend: FakeSupabase;

beforeEach(async () => {
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  backend.onPath('/rest/v1/rpc/', () => json(null));
  // walletService.ensureAccount ends the loading state; it never answers here.
  backend.onPath('/rest/v1/rpc/ensure_wallet_account', () => new Promise<Response>(() => undefined));
  await AsyncStorage.setItem('@tricigo/onboarding_completed', 'true');
  useRideStore.getState().resetAll();
  useAuthStore.getState().setUser(RIDER as never);
  await backend.signIn(RIDER);
  themeStore.getState().setMode('light');
});

function loadingState(): HTMLElement {
  const root = document.querySelector<HTMLElement>('[data-testid="home-loading"]');
  if (!root) throw new Error('the home is not in its loading state');
  return root;
}

function within(root: HTMLElement, testId: string): HTMLElement[] {
  return Array.from(root.querySelectorAll<HTMLElement>(`[data-testid="${testId}"]`));
}

function isOpaque(css: string): boolean {
  if (!css || css === 'transparent') return false;
  return parseColour(css)[3] === 1;
}

function hex(css: string): string {
  const [r, g, b] = parseColour(css);
  return `#${[r, g, b].map((c) => c.toString(16).padStart(2, '0')).join('')}`.toUpperCase();
}

/** The colour of the nearest ancestor that paints an opaque background. */
function surfaceUnder(el: HTMLElement): string {
  for (let node = el.parentElement; node; node = node.parentElement) {
    const bg = getComputedStyle(node).backgroundColor;
    if (isOpaque(bg)) return bg;
  }
  throw new Error('no opaque surface under the placeholder');
}

function placeholderColour(scheme: 'light' | 'dark'): string {
  return scheme === 'dark' ? colors.skeleton.dark : colors.skeleton.light;
}

describe('rider home while it loads', () => {
  it('draws the home: header, balance card, search pill and services row, and no map', async () => {
    await renderScreen(HomeScreen);
    const root = loadingState();

    const sections = SECTIONS.map((name) => {
      const [section, ...more] = within(root, `home-loading-${name}`);
      expect(section, `section ${name}`).toBeDefined();
      expect(more).toHaveLength(0);
      return section!;
    });
    // In the order the home shows them, top to bottom.
    for (let i = 1; i < sections.length; i++) {
      expect(sections[i - 1]!.compareDocumentPosition(sections[i]!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    }
    // Under the question, the search pill: one of the home's cards, with its icon and its text.
    const [destination] = within(root, 'home-loading-destination');
    const bars = within(destination!, 'home-loading-placeholder');
    expect(bars, 'the question, and the icon and the text of the pill').toHaveLength(3);
    const [question, icon, text] = bars;
    const pill = icon!.parentElement!;
    expect(hex(getComputedStyle(pill).backgroundColor)).toBe(cubanLight.bg.elev1);
    expect(pill.contains(text!)).toBe(true);
    expect(pill.contains(question!)).toBe(false);
    // The five service tiles of the home (Moto Deportiva only joins when visible).
    expect(within(root, 'home-loading-service')).toHaveLength(5);

    // No map component…
    expect(document.querySelector('[data-testid="map"]')).toBeNull();
    // …and no map-shaped block: every surface it paints is the home's page or
    // one of the home's cards (elev1); the rest is placeholders. The old state
    // painted elev2, the map's frame colour, over most of the screen.
    const tokens = cubanLight;
    const placeholders = new Set(within(root, 'home-loading-placeholder'));
    for (const el of [root, ...Array.from(root.querySelectorAll<HTMLElement>('*'))]) {
      if (placeholders.has(el)) continue;
      const bg = getComputedStyle(el).backgroundColor;
      if (!isOpaque(bg)) continue;
      expect([tokens.bg.paper, tokens.bg.elev1]).toContain(hex(bg));
    }
    expect(hex(getComputedStyle(root).backgroundColor)).toBe(tokens.bg.paper);
  });

  it.each(['light', 'dark'] as const)(
    'every placeholder reaches 3:1 against its surface in the %s theme, also at the faint end of the pulse',
    async (scheme) => {
      themeStore.getState().setMode(scheme);
      const tokens = scheme === 'dark' ? cubanDark : cubanLight;
      await renderScreen(HomeScreen);
      const root = loadingState();
      expect(hex(getComputedStyle(root).backgroundColor)).toBe(tokens.bg.paper);

      const placeholders = within(root, 'home-loading-placeholder');
      expect(placeholders.length).toBeGreaterThanOrEqual(15);
      for (const placeholder of placeholders) {
        const fill = getComputedStyle(placeholder).backgroundColor;
        // The theme's placeholder colour, not one picked by NativeWind's scheme.
        expect(hex(fill)).toBe(placeholderColour(scheme));
        const surface = surfaceUnder(placeholder);
        expect([tokens.bg.paper, tokens.bg.elev1]).toContain(hex(surface));
        const [r, g, b] = parseColour(fill);
        const faintest = over(`rgba(${r}, ${g}, ${b}, ${SKELETON_OPACITY.min})`, surface);
        expect(contrast(faintest, surface)).toBeGreaterThanOrEqual(3);
      }
    },
  );
});
