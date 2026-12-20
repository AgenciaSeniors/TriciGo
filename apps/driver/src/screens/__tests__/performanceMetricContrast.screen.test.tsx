// ============================================================
// Mi desempeño (app/profile/performance.tsx): the metric cards are surface Cards, which follow the
// phone (#F5F5F5 light, #262626 dark). TG-100 darkened the light tertiary token to #5E6D82; the card
// labels and hints kept it in dark mode and fell to 2.9:1 there, the values (#0F172A) to 1.3:1.
// ============================================================

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { driverService } from '@tricigo/api';
import { renderScreen, waitFor } from '@tricigo/screen-test/dom';
import { tr } from '@tricigo/screen-test/i18n';
import { useDriverStore } from '@/stores/driver.store';
import PerformanceScreen from '../../../app/profile/performance';

let scheme: 'light' | 'dark' = 'light';
vi.mock('react-native', async (importOriginal) => {
  const rn = await importOriginal<Record<string, unknown>>();
  return { ...rn, useColorScheme: () => scheme };
});
// The page and the cards follow NativeWind's scheme (usePageScheme, TG-358).
vi.mock('nativewind', () => ({
  useColorScheme: () => ({ colorScheme: scheme, setColorScheme: () => undefined, toggleColorScheme: () => undefined }),
  cssInterop: <T,>(component: T) => component,
  remapProps: <T,>(component: T) => component,
  vars: (v: Record<string, string>) => v,
}));
vi.mock('@/hooks/useDriverPerformanceTrend', () => ({
  useDriverPerformanceTrend: () => ({ trend: [], loading: false }),
}));

const CARD = { light: '#F5F5F5', dark: '#262626' } as const;

function luminance(rgb: string): number {
  const [r, g, b] = (rgb.match(/\d+/g) ?? []).slice(0, 3).map((v) => {
    const c = Number(v) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
}

function hexToRgb(hex: string): string {
  const n = parseInt(hex.slice(1), 16);
  return `rgb(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255})`;
}

function contrast(fg: string, bg: string): number {
  const [a, b] = [luminance(fg), luminance(hexToRgb(bg))].sort((x, y) => y - x);
  return (a! + 0.05) / (b! + 0.05);
}

function colourOf(text: string): string {
  const el = Array.from(document.querySelectorAll<HTMLElement>('*')).find((node) => node.textContent === text && !node.children.length);
  if (!el) throw new Error(`no text "${text}" on the screen`);
  return getComputedStyle(el).color;
}

beforeEach(() => {
  useDriverStore.setState({ profile: { id: 'driver-1' } as never });
  vi.spyOn(driverService, 'getDriverStats').mockResolvedValue({
    acceptance_rate: 0.9,
    cancellation_rate: 0.05,
    completion_rate: 0.95,
    total_rides: 40,
    total_offered: 44,
    total_accepted: 40,
    total_completed: 38,
    total_canceled: 2,
    avg_rating: 4.8,
    avg_response_time_s: 20,
  } as never);
});

describe.each(['light', 'dark'] as const)('Mi desempeño in %s mode: the metric cards are readable', (mode) => {
  it('the label and the hint keep 4.5:1 on the card', async () => {
    scheme = mode;
    await renderScreen(PerformanceScreen);
    const label = tr('performance.acceptance_label', { ns: 'driver' });
    await waitFor(() => expect(() => colourOf(label)).not.toThrow(), 2000);

    const hint = tr('performance.acceptance_hint', { ns: 'driver' });
    expect(contrast(colourOf(label), CARD[mode])).toBeGreaterThanOrEqual(4.5);
    expect(contrast(colourOf(hint), CARD[mode])).toBeGreaterThanOrEqual(4.5);
  });
});
