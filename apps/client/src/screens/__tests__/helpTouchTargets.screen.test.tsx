// TG-336: on a 360 dp Android screen the FAQ question row was 21 dp tall and
// the rest of the card ignored a tap, and the contact rows (e-mail and the two
// WhatsApp phones) were 18.5 dp tall and touched each other: their minHeight
// lived inside a Pressable style function, which loses its layout on the phone.
// jsdom cannot measure, so this checks the props that produce the touch area.
import type { ReactNode } from 'react';
import { StyleSheet } from 'react-native';
import { i18n } from '@tricigo/i18n';
import { expect, it, vi } from 'vitest';
import { getButton, getByText, press, renderScreen, screenText } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase, json } from '@tricigo/screen-test/fakeSupabase';
import { formatPhoneForDisplay, SUPPORT_WHATSAPP_PHONES } from '@tricigo/utils';
import type { User } from '@tricigo/types';
import { useAuthStore } from '@/stores/auth.store';
import HelpScreen from '../../../app/profile/help';

// Props of every Pressable, in render order (the last render wins).
const pressables = vi.hoisted(() => [] as Record<string, unknown>[]);
vi.mock('react-native', async original => {
  const rn = await original<typeof import('react-native')>();
  const Real = rn.Pressable as unknown as (p: Record<string, unknown>) => ReactNode;
  return { ...rn, Pressable: (p: Record<string, unknown>) => { pressables.push(p); return <Real {...p} />; } };
});

async function openHelp(language: string) {
  const backend = installFakeSupabase();
  backend.onPath('/rest/v1/', emptyRestResponse);
  backend.onPath('/rest/v1/rpc/', () => json(null));
  const rider = { id: '11111111-1111-4111-8111-111111111111', role: 'customer' } as User;
  await backend.signIn(rider);
  useAuthStore.getState().setUser(rider);
  await i18n.changeLanguage(language);
  pressables.length = 0;
  await renderScreen(HelpScreen);
  return i18n.getFixedT(language, 'common');
}

// The ten FAQ cards are the only Pressables with an expanded state; q1 is the
// first of the last render.
function firstFaqState() {
  const faq = pressables.filter(p => (p.accessibilityState as { expanded?: boolean } | undefined)?.expanded !== undefined);
  return faq.slice(-10)[0]?.accessibilityState;
}

function staticStyle(label: string) {
  const props = [...pressables].reverse().find(p => p.accessibilityLabel === label);
  expect(props, `no Pressable labelled ${label}`).toBeTruthy();
  expect(typeof props!.style, `${label} uses a style function`).not.toBe('function');
  return (StyleSheet.flatten(props!.style as never) ?? {}) as Record<string, unknown>;
}

it.each(['es', 'en', 'pt'])('makes each whole FAQ card the 44 dp button in %s', async lng => {
  const t = await openHelp(lng);
  const question = t('profile.faq_q1');
  const answer = t('profile.faq_a1', { phone: formatPhoneForDisplay(SUPPORT_WHATSAPP_PHONES[0]!) });
  const card = getButton(question);
  // The button is the card itself: its padding is part of the touch area.
  const style = getComputedStyle(card);
  expect(parseFloat(style.minHeight)).toBeGreaterThanOrEqual(44);
  expect(style.paddingTop).toBe('14px');
  expect(style.borderTopLeftRadius).toBe('14px');
  expect(firstFaqState()).toEqual({ expanded: false });

  await press(card);
  expect(screenText()).toContain(answer.slice(0, 20));
  expect(firstFaqState()).toEqual({ expanded: true });
  // Expanded, the button also reads the answer; tap the same card again.
  await press(card);
  expect(firstFaqState()).toEqual({ expanded: false });
  expect(screenText()).not.toContain(answer.slice(0, 20));
});

it('gives the e-mail and each support phone a static 44 dp area with space between them', async () => {
  await openHelp('es');
  const labels = ['soporte@tricigo.com', ...SUPPORT_WHATSAPP_PHONES.map(formatPhoneForDisplay)];
  expect(labels.length).toBeGreaterThanOrEqual(2);
  for (const label of labels) {
    expect(getByText(label)).toBeTruthy();
    const style = staticStyle(label);
    expect(Number(style.minHeight)).toBeGreaterThanOrEqual(44);
    expect(style.justifyContent).toBe('center');
    expect(Number(style.marginBottom)).toBeGreaterThan(0);
    expect(style.height).toBeUndefined();
  }
});
