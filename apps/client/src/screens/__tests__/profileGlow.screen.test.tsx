// ============================================================
// TG-7: the orange glow of the profile card. Its box ended before the gradient
// did, so the card showed a straight edge where the glow was cut: a vertical
// line above the name and, with large text, a horizontal one at the right.
// ============================================================

import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ReactNode } from 'react';
import { StyleSheet, type StyleProp, type ViewStyle } from 'react-native';
import { renderScreen, screenText, waitFor } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { useAuthStore } from '@/stores/auth.store';
import { themeStore } from '@/stores/theme.store';

interface Point { x: number; y: number }
interface Gradient { colors: string[]; start: Point; end: Point; style?: StyleProp<ViewStyle>; children?: ReactNode }

const drawn = vi.hoisted(() => ({ gradients: [] as unknown[] }));
vi.mock('expo-linear-gradient', () => ({
  LinearGradient: (props: { children?: ReactNode }) => {
    drawn.gradients.push(props);
    return props.children ?? null;
  },
}));

import ProfileScreen from '../../../app/(tabs)/profile';

const RIDER = {
  id: '11111111-1111-4111-8111-111111111111', phone: '+5350000001', full_name: 'Pasajera Prueba',
  role: 'customer', level: 'bronce', is_active: true, email: null, avatar_url: null,
};

let backend: FakeSupabase;

beforeEach(() => {
  drawn.gradients.length = 0;
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
});

/** The glow: the gradient that ends in nothing. */
function glow() {
  const found = (drawn.gradients as Gradient[]).filter((g) => g.colors?.at(-1) === 'transparent');
  expect(found.length).toBeGreaterThan(0);
  const { start, end, style } = found[0]!;
  const { width, height } = StyleSheet.flatten(style) as { width: number; height: number };
  const from = { x: start.x * width, y: start.y * height };
  const to = { x: end.x * width, y: end.y * height };
  const line = { x: to.x - from.x, y: to.y - from.y };
  return {
    width,
    height,
    line,
    /** How much of the orange is left at a point of the box, from 1 to 0. */
    left: (x: number, y: number) => {
      const t = ((x - from.x) * line.x + (y - from.y) * line.y) / (line.x ** 2 + line.y ** 2);
      return 1 - Math.min(1, Math.max(0, t));
    },
  };
}

describe.each(['light', 'dark'] as const)('the glow of the profile card in %s', (mode) => {
  it('is gone before its box ends, so no edge of it shows', async () => {
    themeStore.getState().setMode(mode);
    useAuthStore.getState().setUser(RIDER as never);
    await backend.signIn(RIDER as never);
    await renderScreen(ProfileScreen);
    await waitFor(() => expect(screenText()).toContain('Pasajera Prueba'));
    const g = glow();
    // The top and right sides are the card's own; the left and the bottom are cut inside it.
    for (let i = 0; i <= 10; i++) {
      expect(g.left(0, (g.height * i) / 10), `left side at ${i * 10} %`).toBeLessThan(0.005);
      expect(g.left((g.width * i) / 10, g.height), `bottom side at ${i * 10} %`).toBeLessThan(0.005);
    }
    // The same glow as before: it starts in the corner and fades over 126 pt each way.
    expect(g.left(g.width, 0)).toBe(1);
    expect(g.line.x).toBeCloseTo(-126);
    expect(g.line.y).toBeCloseTo(126);
  });
});
