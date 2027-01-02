// ============================================================
// The words of the driver's state and of "Desconectar" are read at 4.5:1 on what they are
// written on, in both themes (TG-110). On the light sheet, seen on an iPhone, "En línea ·
// Buscando viajes" was green on its own tint at 2.0:1 and "Desconectar" red at 3.3:1.
// ============================================================

import { describe, expect, it, vi } from 'vitest';
import { Animated } from 'react-native';
import { cubanDark, cubanLight } from '@tricigo/theme';
import { renderScreen } from '@tricigo/screen-test/dom';
import { tr } from '@tricigo/screen-test/i18n';
import { HomeBottomSheet, type HomeBottomSheetProps } from '@/components/HomeBottomSheet';
import { contrast, over, parseColor } from './support/nativewindColors';

const theme = vi.hoisted(() => ({ scheme: 'light' as 'light' | 'dark', reachable: true }));
vi.mock('@/hooks/useOnlineStatus', () => ({ useOnlineStatus: () => theme.reachable }));
vi.mock('nativewind', async (original) => ({
  ...(await original<Record<string, unknown>>()),
  useColorScheme: () => ({ colorScheme: theme.scheme, setColorScheme: () => undefined, toggleColorScheme: () => undefined }),
}));
vi.mock('react-native', async (original) => ({
  ...(await original<Record<string, unknown>>()),
  useColorScheme: () => theme.scheme,
}));

const D = { ns: 'driver' };
const noop = vi.fn();
const base: HomeBottomSheetProps = {
  isOnline: true, isOnBreak: false, isIneligible: false, toggling: false, togglingBreak: false,
  needsSelfieCheck: false, isSelfieProcessing: false, selfieLoading: false, notificationsBlocked: false,
  todayEarnings: { amount: 4420, trips: 2 }, yesterdayEarnings: null, userName: 'Triciclo',
  navCountdown: null, nearestHotZone: null, nearestHotspot: null,
  fatigueLevel: 'none', sessionHours: 0,
  credit: 5000, lastRideEarning: null, topInset: 84, containerHeight: 736,
  onToggleOnline: noop, onToggleBreak: noop, onSubmitSelfie: noop, onCancelAutoNav: noop, onGoToSuggestion: noop,
  onOpenNotificationSettings: noop, onJoinWhatsapp: noop, onDismissWhatsapp: noop, onDismissSystemDrop: noop,
  onResendEmailLink: noop, onDismissEmailNotice: noop,
  ctaScaleAnim: new Animated.Value(1), onCtaPressIn: noop, onCtaPressOut: noop,
};
const Sheet = (p: HomeBottomSheetProps) => <HomeBottomSheet {...p} />;

/** The contrast of these words with every background behind them, down to the sheet's. */
function ratioOf(words: string, sheetColor: string): number {
  const label = Array.from(document.querySelectorAll('*')).find((el) => el.children.length === 0 && el.textContent === words)!;
  expect(label, words).toBeDefined();
  const layers = [];
  for (let el: Element | null = label; el; el = el.parentElement) {
    const color = parseColor(getComputedStyle(el).backgroundColor);
    if (color && color.a > 0) layers.push(color);
    if (color?.a === 1) break;
  }
  const behind = layers.reverse().reduce((under, layer) => over(layer, under), parseColor(sheetColor)!);
  return contrast(over(parseColor(getComputedStyle(label).color)!, behind), behind);
}

describe.each([['light', cubanLight], ['dark', cubanDark]] as const)('driver home in the %s theme', (scheme, palette) => {
  it.each([
    ['home.idle_status', {}],
    ['home.idle_status_deliveries', { deliveryMode: 'deliveries' }],
    ['home.reconnecting', {}],
    ['home.break_status', { isOnBreak: true }],
    ['home.offline', { isOnline: false }],
    ['home.disconnect', {}],
  ] as const)('%s reads at 4.5:1', async (key, state) => {
    theme.scheme = scheme;
    theme.reachable = key !== 'home.reconnecting';
    await renderScreen(Sheet, { ...base, ...state } as HomeBottomSheetProps);
    expect(ratioOf(tr(key, D), palette.bg.paper)).toBeGreaterThanOrEqual(4.5);
  });
});
