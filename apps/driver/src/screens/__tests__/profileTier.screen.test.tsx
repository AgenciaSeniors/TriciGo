import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderScreen, screenText, waitFor } from '@tricigo/screen-test/dom';
import { tr } from '@tricigo/screen-test/i18n';
import { emptyRestResponse, installFakeSupabase, json, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { useAuthStore } from '@/stores/auth.store';
import ProfileScreen from '../../../app/(tabs)/profile';
const theme = vi.hoisted(() => ({ value: 'light' }));
vi.mock('react-native', async (importOriginal) => ({
  ...await importOriginal<typeof import('react-native')>(),
  useColorScheme: () => theme.value,
}));

const DRIVER = {
  id: '11111111-1111-4111-8111-111111111111',
  phone: '+5350000001',
  full_name: 'Conductor Prueba',
  role: 'driver',
  level: 'bronce',
  is_active: true,
  email: null,
  avatar_url: null,
} as const;

const LEVELS = ['bronce', 'plata', 'oro', 'platino', 'diamante'] as const;
const SCHEMES = ['light', 'dark'] as const;

let backend: FakeSupabase;

/** [r, g, b, alpha] of a CSS color as jsdom reports it. */
function parseColor(value: string): [number, number, number, number] {
  const m = value.match(/^rgba?\((\d+),\s*(\d+),\s*(\d+)(?:,\s*([\d.]+))?\)$/);
  if (!m) throw new Error(`not a color: «${value}»`);
  return [Number(m[1]), Number(m[2]), Number(m[3]), m[4] === undefined ? 1 : Number(m[4])];
}

function luminance([r, g, b]: [number, number, number, number]): number {
  const [R, G, B] = [r, g, b].map((v) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * R! + 0.7152 * G! + 0.0722 * B!;
}

/** WCAG 2 contrast ratio. */
function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(parseColor(a)), luminance(parseColor(b))].sort((x, y) => y - x);
  return (hi! + 0.05) / (lo! + 0.05);
}

/** The badge (it carries the level as its accessible name) and the colors it paints. */
function tierBadge(label: string): { background: string; text: string } {
  const badge = document.querySelector<HTMLElement>(`[aria-label="${label}"]`);
  if (!badge) throw new Error(`no badge named ${label}. Screen text: «${screenText()}»`);
  const textEl = Array.from(badge.querySelectorAll<HTMLElement>('*')).find((el) => el.textContent === label && el.children.length === 0);
  if (!textEl) throw new Error(`the ${label} badge does not show its label`);
  return { background: getComputedStyle(badge).backgroundColor, text: getComputedStyle(textEl).color };
}

async function showProfile(overrides: Partial<Record<keyof typeof DRIVER, unknown>> = {}) {
  const user = { ...DRIVER, ...overrides };
  useAuthStore.getState().setUser(user as never);
  await backend.signIn(user as never);
  await renderScreen(ProfileScreen);
  await waitFor(() => expect(screenText()).toContain('Conductor Prueba'));
}

beforeEach(() => {
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  backend.onPath('/rest/v1/rpc/', () => json(null));
  theme.value = 'light';
});

describe('driver profile tier contrast', { timeout: 30_000 }, () => {
  for (const scheme of SCHEMES) {
    for (const level of LEVELS) {
      it(`${scheme}: the ${level} badge text reads at 4.5:1 or more`, async () => {
        theme.value = scheme;
        await showProfile({ level });
        const label = tr(`profile.level_${level}`);
        const { background, text } = tierBadge(label);
        expect(background, `${label} paints its own background`).not.toBe('');
        // Opaque, so the ratio does not depend on the card behind the badge.
        expect(parseColor(background)[3], `${label} background ${background}`).toBe(1);
        expect(contrast(text, background), `${label} ${text} on ${background}`).toBeGreaterThanOrEqual(4.5);
      });
    }
  }
});
