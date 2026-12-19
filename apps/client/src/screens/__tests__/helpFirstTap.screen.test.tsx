// ============================================================
// TG-326: with the FAQ search focused and the keyboard open, the first tap on
// a matching question must open it. React Native's FlatList (a ScrollView)
// takes that tap to dismiss the keyboard unless keyboardShouldPersistTaps is
// "handled".
//
// react-native-web ignores the prop and jsdom has no responder system, so the
// test wraps FlatList in a marker that records the prop on the DOM and reads
// the nearest marker above the question. The tap itself is checked on a device.
// ============================================================

import React from 'react';
import { describe, expect, it, vi } from 'vitest';
import { i18n } from '@tricigo/i18n';
import { advance, getButton, getField, press, renderScreen, screenText, typeInto, waitFor } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase, json } from '@tricigo/screen-test/fakeSupabase';
import type { User } from '@tricigo/types';
import { useAuthStore } from '@/stores/auth.store';
import HelpScreen from '../../../app/profile/help';

vi.mock('react-native', async (importOriginal) => {
  const RN = await importOriginal<typeof import('react-native')>();
  // react-native-web writes dataSet as data-* attributes; RN's types do not know it.
  const marker = (scroll: string, persistTaps: unknown) =>
    ({ dataSet: { scroll, persistTaps: String(persistTaps ?? 'omitted') } }) as object;
  const FlatList = React.forwardRef<unknown, Record<string, unknown>>((props, ref) => (
    <RN.View {...marker('FlatList', props.keyboardShouldPersistTaps)}>
      <RN.FlatList {...(props as unknown as import('react-native').FlatListProps<unknown>)} ref={ref as never} />
    </RN.View>
  ));
  return { ...RN, FlatList };
});

describe('rider Help first tap (TG-326)', () => {
  it.each([
    ['es', 'CANCELACIÓN'],
    ['pt', 'AVALIAÇÃO'],
    ['en', 'CANCELLATION'],
  ] as const)('in %s, a question found by "%s" sits in a list that lets a handled tap through', async (language, term) => {
    const backend = installFakeSupabase();
    backend.onPath('/rest/v1/', emptyRestResponse);
    backend.onPath('/rest/v1/rpc/', () => json(null));
    const rider = { id: '11111111-1111-4111-8111-111111111326', role: 'customer' } as User;
    await backend.signIn(rider);
    useAuthStore.getState().setUser(rider);
    await i18n.changeLanguage(language);
    await renderScreen(HelpScreen);
    const t = i18n.getFixedT(language, 'common');

    await typeInto(getField(t('profile.help_search_faqs')), term);
    await waitFor(() => expect(screenText()).not.toContain(t('profile.faq_q7')));

    const marker = getButton(t('profile.faq_q3')).closest<HTMLElement>('[data-scroll]');
    expect(marker?.dataset.scroll).toBe('FlatList');
    expect(marker?.dataset.persistTaps).toBe('handled');
  });

  // R1 (review of #1789): with the tap now reaching the question while the
  // keyboard is open, a tap inside the 300 ms search debounce opened the row by
  // its position in the list that was about to be filtered. Typing "via" after
  // "vi" and tapping question 3 then showed answer 4 once the filter ran.
  it('a tap during the search debounce keeps the tapped question open after the list is filtered', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      const backend = installFakeSupabase();
      backend.onPath('/rest/v1/', emptyRestResponse);
      backend.onPath('/rest/v1/rpc/', () => json(null));
      const rider = { id: '11111111-1111-4111-8111-111111111327', role: 'customer' } as User;
      await backend.signIn(rider);
      useAuthStore.getState().setUser(rider);
      await i18n.changeLanguage('es');
      await renderScreen(HelpScreen);
      const t = i18n.getFixedT('es', 'common');
      const field = getField(t('profile.help_search_faqs'));

      await typeInto(field, 'vi');
      await advance(310);
      await typeInto(field, 'via');
      await advance(150);
      await press(getButton(t('profile.faq_q3')));
      await advance(200);

      const text = screenText();
      expect(text).toContain(t('profile.faq_a3'));
      expect(text).not.toContain(t('profile.faq_a4'));
    } finally {
      vi.useRealTimers();
    }
  });
});
