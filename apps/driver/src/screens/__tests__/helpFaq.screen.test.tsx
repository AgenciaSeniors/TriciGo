// ============================================================
// TG-36: the driver's Help can be read in the dark theme, and a question says if it is open.
//
// Seen on the emulator: with the dark theme, the question and the answer were near white on a white
// card (1.06:1). The cards forced a light background and their text followed the theme. And a screen
// reader never said that a question was open: the card was one element and the row had no state.
// The questions are the ones the team publishes in the panel (support_faqs, 00800; TG-32).
// ============================================================
import { useEffect, type ReactNode } from 'react';
import { useColorScheme } from 'nativewind';
import { StyleSheet } from 'react-native';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { i18n } from '@tricigo/i18n';
import { flush, getByText, press, queryAllByText, renderScreen, screenText, waitFor } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase, json, restRowsResponse, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';
import { useAuthStore } from '@/stores/auth.store';
import { allClasses, backgroundBehind, compileNativewind, contrast, hex, over, parseColor, textColor } from './support/nativewindColors';
import { schemes, startPhone } from './support/phoneAppearance';

/** The props of every Pressable and of every card, in render order (the last render wins). */
const drawn = vi.hoisted(() => ({ pressables: [] as Record<string, unknown>[], cards: [] as Record<string, unknown>[] }));
vi.mock('react-native', async (importOriginal) => {
  const rn = {
    ...(await import('./support/nativewindColors')).classNameRecorder(await importOriginal<Record<string, unknown>>()),
    ...(await import('./support/phoneAppearance')).reactNative,
  } as Record<string, unknown>;
  const { createElement, forwardRef } = await import('react');
  const recording = (name: 'Pressable' | 'View', record: (props: Record<string, unknown>) => void) =>
    forwardRef<unknown, Record<string, unknown>>(function Recorded(props, ref) {
      record(props);
      return createElement(rn[name] as never, { ...props, ref } as never, props.children as ReactNode);
    });
  return {
    ...rn,
    Pressable: recording('Pressable', (props) => drawn.pressables.push(props)),
    View: recording('View', (props) => { if (String(props.className).includes('rounded-2xl')) drawn.cards.push(props); }),
  };
});
vi.mock('nativewind', async () => (await import('./support/phoneAppearance')).nativewind);
// The stub of the icons drops their color; this one paints it.
vi.mock('@expo/vector-icons', () => ({ Ionicons: ({ name, color }: { name: string; color?: string }) => <span data-icon={name} style={{ color }} /> }));

import HelpScreen from '../../../app/profile/help';

const DRIVER = { id: '11111111-1111-4111-8111-111111111111', role: 'driver' };
const PAGE = { light: '#FFFBF5', dark: '#0A0E1A' } as const;
const FAQS = [
  { topic: 'approval', question_es: '¿Cómo sé si ya revisaron mi solicitud?', answer_es: 'Abre la app y revisa el estado de la solicitud.' },
  { topic: 'pricing', question_es: '¿De qué depende la tarifa que veo en la oferta?', answer_es: 'La tarifa depende del vehículo, la distancia y la hora.' },
  { topic: 'vehicles', question_es: '¿Cómo puedo cambiar de vehículo para trabajar?', answer_es: 'Termina tu viaje y desconéctate.' },
];
const { question_es: question, answer_es: answer } = FAQS[1]!;

/** The help page with NativeWind on `scheme`, as app/_layout.tsx leaves it. */
function helpIn(scheme: 'light' | 'dark') {
  return function App() {
    const { setColorScheme } = useColorScheme();
    useEffect(() => { setColorScheme(scheme); }, [setColorScheme]);
    return <HelpScreen />;
  };
}

/** The last render's question buttons: the only Pressables that say if they are open. */
function questionStates() {
  return drawn.pressables
    .filter((p) => (p.accessibilityState as { expanded?: boolean } | undefined)?.expanded !== undefined)
    .slice(-3);
}

let backend: FakeSupabase;
beforeEach(async () => {
  drawn.pressables.length = 0;
  drawn.cards.length = 0;
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  backend.onPath('/rest/v1/rpc/', () => json(null));
  backend.onPath('/rest/v1/support_faqs', () => json(FAQS));
  backend.onPath('/rest/v1/support_tickets', (req) => restRowsResponse(req, [{
    id: 't-1', user_id: DRIVER.id, category: 'other', subject: 'Cobro del viaje', description: null, status: 'open', priority: 'normal',
    created_at: '2026-12-06T22:00:00Z', updated_at: null, resolved_at: null, ride_id: null,
  }]));
  await backend.signIn(DRIVER);
  useAuthStore.getState().setUser(DRIVER as never);
});
afterEach(() => startPhone('light'));

describe.each(['light', 'dark'] as const)('the Help in the %s theme', (scheme) => {
  it('every text of its cards is at 4.5:1 or more, and the arrow at 3:1', async () => {
    startPhone(scheme);
    const { container } = await renderScreen(helpIn(scheme));
    await waitFor(() => { getByText('Cobro del viaje'); getByText(question); });
    await press(getByText(question));
    await flush();
    expect(schemes().nativewind).toBe(scheme);
    const nw = await compileNativewind(allClasses(container));
    const measure = (el: Element) => {
      const bg = backgroundBehind(el, nw, scheme, parseColor(PAGE[scheme])!);
      const fg = over(textColor(el, nw, scheme)!.color, bg);
      return { ratio: contrast(fg, bg), said: `${el.textContent}: ${hex(fg)} on ${hex(bg)}` };
    };
    for (const text of [question, answer, tr('profile.help_contact'), 'soporte@tricigo.com', 'Cobro del viaje']) {
      const { ratio, said } = measure(getByText(text));
      expect(ratio, said).toBeGreaterThanOrEqual(4.5);
    }
    const { ratio, said } = measure(getByText(question).parentElement!.querySelector('[data-icon="chevron-up"]')!);
    expect(ratio, `arrow ${said}`).toBeGreaterThanOrEqual(3);
  });
});

it('a question is a 44 dp button that says if it is open', async () => {
  await renderScreen(helpIn('light'));
  await waitFor(() => getByText(question));
  const states = () => questionStates().map((p) => (p.accessibilityState as { expanded: boolean }).expanded);
  expect(states()).toEqual([false, false, false]);
  for (const button of questionStates()) {
    expect(button.accessibilityRole).toBe('button');
    expect(Number((StyleSheet.flatten(button.style as never) as { minHeight?: number }).minHeight)).toBeGreaterThanOrEqual(44);
  }
  // A card that is one element for a screen reader hides the button, and the links of the contact card.
  const withButtons = drawn.cards.filter((card) => !String(card.className).includes('mb-2'));
  expect(withButtons.length).toBeGreaterThan(0);
  for (const card of withButtons) expect(card.accessible).toBeFalsy();

  await press(getByText(question));
  expect(states()).toEqual([false, true, false]);
  expect(screenText()).toContain(answer);
  // Opening another closes this one.
  await press(getByText(FAQS[2]!.question_es));
  expect(states()).toEqual([false, false, true]);
  expect(queryAllByText(answer)).toHaveLength(0);
});

it('the questions follow the language of the app, and a late answer in the other one is not drawn', async () => {
  const waiting: Record<string, (response: Response) => void> = {};
  const rows = {
    es: [{ topic: 'pricing', question_es: question, answer_es: answer }],
    en: [{ topic: 'pricing', question_en: 'What does the fare depend on?', answer_en: 'The vehicle, the distance and the hour.' }],
  };
  backend.onPath('/rest/v1/support_faqs', (request) => new Promise<Response>((resolve) => { waiting[request.path.includes('question_en') ? 'en' : 'es'] = resolve; }));
  try {
    await renderScreen(helpIn('light'));
    await waitFor(() => expect(waiting.es).toBeDefined());
    await act(async () => { await i18n.changeLanguage('en'); });
    await waitFor(() => expect(waiting.en).toBeDefined());
    await act(async () => { waiting.en!(json(rows.en)); });
    await waitFor(() => getByText('What does the fare depend on?'));
    await act(async () => { waiting.es!(json(rows.es)); });
    await flush();
    expect(queryAllByText(question)).toHaveLength(0);
    // Back in Spanish without a network, the English ones do not stay under a Spanish title.
    backend.onPath('/rest/v1/support_faqs', () => { throw new TypeError('Network request failed'); });
    await act(async () => { await i18n.changeLanguage('es'); });
    await waitFor(() => getByText(tr('assistant.faqs_failed', { ns: 'driver' })));
    expect(queryAllByText('What does the fare depend on?')).toHaveLength(0);
  } finally {
    await i18n.changeLanguage('es');
  }
});
