// ============================================================
// TG-202 and TG-203. The lost-item screen reads in both themes.
//
// The screen sat on a fixed light page (Screen bg="lightPrimary", #F8FAFC)
// while its texts and the shared header follow the theme: with the dark theme
// saved (a driver who chose it before #138 still has it), the read error and
// the broken-link message came out #F9FAFB on #F8FAFC. The page now follows the
// theme too. The screen is rendered under what app/_layout.tsx does with the
// theme, on the phone of support/phoneAppearance, and the classes are resolved
// with NativeWind's compiler (support/nativewindColors).
// ============================================================

import { useEffect } from 'react';
import { useColorScheme } from 'nativewind';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { getByText, queryAllButtons, renderScreen, waitFor } from '@tricigo/screen-test/dom';
import { setSearchParams } from '@tricigo/screen-test/expo-router';
import { installFakeSupabase, json, restRowsResponse, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';
import { setThemeMode, useSystemThemeSync, useThemeStore } from '@/stores/theme.store';
import DriverLostItemScreen from '../../../app/trip/lost-item/[id]';
import {
  allClasses,
  backgroundBehind,
  compileNativewind,
  contrast,
  hex,
  parseColor,
  textColor,
  type NativewindResolver,
  type Scheme,
} from './support/nativewindColors';
import { schemes, startPhone } from './support/phoneAppearance';

vi.mock('react-native', async (importOriginal) => ({
  ...(await import('./support/nativewindColors')).classNameRecorder(await importOriginal<Record<string, unknown>>()),
  ...(await import('./support/phoneAppearance')).reactNative,
}));

vi.mock('nativewind', async () => (await import('./support/phoneAppearance')).nativewind);

// The screen-test SafeAreaView drops className; this one keeps it, so the page
// color comes from Screen's own classes and not from the test.
vi.mock('react-native-safe-area-context', async (importOriginal) => {
  const React = await import('react');
  const { View } = await import('react-native');
  const stub = await importOriginal<Record<string, unknown>>();
  function SafeAreaView({ className, children }: { className?: string; children?: React.ReactNode }) {
    return React.createElement(View as React.ComponentType<Record<string, unknown>>, { className, testID: 'page' }, children);
  }
  return { ...stub, SafeAreaView };
});

const ride = '00000000-0000-4000-8000-0000000003a1';
const path = '/rest/v1/lost_items';
const report = {
  id: '00000000-0000-4000-8000-0000000003a2',
  ride_id: ride,
  category: 'keys',
  description: 'Llavero de prueba con cinta azul',
  status: 'reported',
  driver_found: null,
};
const label = (key: string) => tr('lost_found.' + key, { ns: 'driver' });
const back = () => tr('back', { ns: 'common' });
const retry = () => tr('retry', { ns: 'common' });
// Nothing under the page: a page that paints nothing reads as black.
const NOTHING = parseColor('#000000')!;

let backend: FakeSupabase;

function App() {
  const resolvedScheme = useThemeStore((s) => s.resolvedScheme);
  const { setColorScheme } = useColorScheme();
  useSystemThemeSync();
  useEffect(() => {
    setColorScheme(resolvedScheme);
  }, [resolvedScheme, setColorScheme]);
  return <DriverLostItemScreen />;
}

async function open(text: string): Promise<{ root: HTMLElement; nw: NativewindResolver }> {
  const { container } = await renderScreen(App);
  await waitFor(() => getByText(text));
  return { root: container, nw: await compileNativewind(allClasses(container)) };
}

function ratioOf(el: HTMLElement, nw: NativewindResolver, scheme: Scheme) {
  const ink = textColor(el, nw, scheme);
  if (!ink) throw new Error(`«${el.textContent}» has no color`);
  const page = backgroundBehind(el, nw, scheme, NOTHING);
  return { ratio: contrast(ink.color, page), why: `«${el.textContent}» ${hex(ink.color)} (${ink.from}) on ${hex(page)}` };
}

/** Every text of the screen outside a button (Button draws its own colors). */
function screenTexts(root: HTMLElement): HTMLElement[] {
  return Array.from(root.querySelectorAll<HTMLElement>('[dir="auto"]')).filter(
    (el) => el.textContent?.trim() && !el.closest('[role="button"]') && !el.querySelector('[dir="auto"]'),
  );
}

beforeEach(() => {
  backend = installFakeSupabase();
  setSearchParams({ id: ride });
});

describe.each(['light', 'dark'] as const)('with the %s theme saved', (theme) => {
  beforeEach(() => {
    startPhone(theme);
    setThemeMode(theme);
  });

  it('the read error keeps 4.5:1, with Back and Retry', async () => {
    backend.onPath(path, () => json({ code: 'PGRST000', message: 'unavailable' }, { status: 503 }));
    const { nw } = await open(label('load_error'));
    expect(schemes()).toEqual({ reactNative: theme, nativewind: theme });
    const m = ratioOf(getByText(label('load_error')), nw, theme);
    expect(m.ratio, m.why).toBeGreaterThanOrEqual(4.5);
    expect(queryAllButtons(back())).toHaveLength(1);
    expect(queryAllButtons(retry())).toHaveLength(1);
  });

  it('the broken-link message keeps 4.5:1, with Back', async () => {
    setSearchParams({ id: 'no-es-un-viaje' });
    const { nw } = await open(label('invalid_trip'));
    const m = ratioOf(getByText(label('invalid_trip')), nw, theme);
    expect(m.ratio, m.why).toBeGreaterThanOrEqual(4.5);
    expect(queryAllButtons(back())).toHaveLength(1);
    expect(backend.requests).toHaveLength(0);
  });

  it.each(['reported', 'closed'])('every text of a %s report keeps 4.5:1', async (status) => {
    backend.onPath(path, (req) => restRowsResponse(req, [{ ...report, status }]));
    const { root, nw } = await open(report.description);
    const texts = screenTexts(root);
    expect(texts.length).toBeGreaterThan(3);
    for (const el of texts) {
      const m = ratioOf(el, nw, theme);
      expect(m.ratio, m.why).toBeGreaterThanOrEqual(4.5);
    }
  });

  // TG-466. The amount was the brand orange, 3.33:1 on the white card.
  it('the amount of a return_arranged report with a fee keeps 4.5:1', async () => {
    const arranged = { ...report, status: 'return_arranged', driver_found: true, return_fee_cup: 125 };
    backend.onPath(path, (req) => restRowsResponse(req, [arranged]));
    const { nw } = await open('125 CUP');
    const m = ratioOf(getByText('125 CUP'), nw, theme);
    expect(m.ratio, m.why).toBeGreaterThanOrEqual(4.5);
  });
});
