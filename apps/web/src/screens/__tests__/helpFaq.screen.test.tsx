// ============================================================
// The web's help page, /profile/help (TG-18, point 10).
//
// - A search box over the questions, as in the app (profile/help.tsx), with
//   the app's texts. It ignores case and accents, so "cancelacion" finds
//   "cancelación".
// - "¿Cómo cancelo un viaje?" said a cancellation fee may apply. Cancelling
//   has not charged money since 00372 (it costs rating); the answer is now the
//   app's approved one (common profile.faq_a3).
// ============================================================

import { act, type ReactNode } from 'react';
import { i18n } from '@tricigo/i18n/web';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { getButton, getField, press, renderScreen, screenText, typeInto, waitFor } from '@tricigo/screen-test/dom';
import { installFakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';

vi.mock('next/link', () => ({
  default: ({ href, children }: { href: string; children?: ReactNode }) => <a href={href}>{children}</a>,
}));

import HelpPage from '@/app/profile/help/page';

const SEARCH = tr('profile.help_search_faqs');
const CANCEL_QUESTION = tr('help.q3_question', { ns: 'web' });
const SOS_QUESTION = tr('help.q7_question', { ns: 'web' });

beforeEach(async () => {
  const backend = installFakeSupabase();
  await backend.signIn({ id: 'u-help-1' });
});

async function openHelp() {
  await renderScreen(HelpPage);
  return waitFor(() => getField(SEARCH));
}

describe('web help page', () => {
  it('announces the visible answer when opening, switching and closing questions', async () => {
    await openHelp();
    const cancel = getButton(CANCEL_QUESTION);
    const sos = getButton(SOS_QUESTION);
    const panelFor = (button: HTMLElement) => document.getElementById(button.getAttribute('aria-controls') ?? '');

    expect(cancel.getAttribute('aria-expanded')).toBe('false');
    expect(panelFor(cancel)?.hidden).toBe(true);
    expect(panelFor(cancel)).not.toBe(panelFor(sos));

    await press(cancel);
    expect(cancel.getAttribute('aria-expanded')).toBe('true');
    expect(panelFor(cancel)?.hidden).toBe(false);
    expect(panelFor(cancel)?.textContent).toBe(tr('profile.faq_a3'));

    await press(sos);
    expect(cancel.getAttribute('aria-expanded')).toBe('false');
    expect(panelFor(cancel)?.hidden).toBe(true);
    expect(sos.getAttribute('aria-expanded')).toBe('true');
    expect(panelFor(sos)?.textContent).toBe(tr('help.q7_answer', { ns: 'web' }));

    await press(sos);
    expect(sos.getAttribute('aria-expanded')).toBe('false');
    expect(panelFor(sos)?.hidden).toBe(true);
  });

  it('resets the disclosure when filtering changes the question in a row', async () => {
    const search = await openHelp();
    await press(getButton(SOS_QUESTION));
    await typeInto(search, 'CANCELACION');
    const remaining = getButton(CANCEL_QUESTION);
    expect(remaining.getAttribute('aria-expanded')).toBe('false');
    expect(screenText()).not.toContain(tr('help.q7_answer', { ns: 'web' }));
    await press(remaining);
    expect(remaining.getAttribute('aria-expanded')).toBe('true');
    expect(screenText()).toContain(tr('profile.faq_a3'));
  });

  it('keeps the same answer open when restored English inserts an earlier match', async () => {
    const search = await openHelp();
    await typeInto(search, 'can');
    await press(getButton(CANCEL_QUESTION));
    expect(getButton(CANCEL_QUESTION).getAttribute('aria-expanded')).toBe('true');
    try {
      await act(async () => { await i18n.changeLanguage('en'); });
      const payment = getButton(String(i18n.t('web:help.q2_question')));
      const cancel = getButton(String(i18n.t('web:help.q3_question')));
      expect(payment.getAttribute('aria-expanded')).toBe('false');
      expect(cancel.getAttribute('aria-expanded')).toBe('true');
      expect(document.getElementById(cancel.getAttribute('aria-controls')!)?.textContent)
        .toBe(i18n.t('common:profile.faq_a3'));
    } finally {
      await act(async () => { await i18n.changeLanguage('es'); });
    }
  });

  it('does not expand a replacement when the selected match disappears in Portuguese', async () => {
    const search = await openHelp();
    await typeInto(search, 'pago');
    const payment = getButton(tr('help.q2_question', { ns: 'web' }));
    await press(payment);
    expect(payment.getAttribute('aria-expanded')).toBe('true');
    try {
      await act(async () => { await i18n.changeLanguage('pt'); });
      const remaining = getButton(String(i18n.t('web:help.q4_question')));
      expect(remaining.getAttribute('aria-expanded')).toBe('false');
      await press(remaining);
      expect(remaining.getAttribute('aria-expanded')).toBe('true');
    } finally {
      await act(async () => { await i18n.changeLanguage('es'); });
    }
  });

  it('keeps the support address intact and allows wrapping at the domain', async () => {
    await openHelp();
    // The whole row is the link: the name of the channel and the address under it.
    const email = document.querySelector<HTMLAnchorElement>('main a[href="mailto:soporte@tricigo.com"]')!;
    expect(email.textContent).toBe(`${tr('support.contact_email_label', { ns: 'web' })}soporte@tricigo.com`);
    expect(email.querySelector('wbr')?.previousSibling?.textContent).toBe('soporte@');
  });

  it('lists every question while the search is empty', async () => {
    await openHelp();
    expect(screenText()).toContain(CANCEL_QUESTION);
    expect(screenText()).toContain(SOS_QUESTION);
  });

  it('shows only the questions that match, ignoring case and accents', async () => {
    const search = await openHelp();
    await typeInto(search, 'CANCELACION');
    await waitFor(() => {
      if (screenText().includes(SOS_QUESTION)) throw new Error('still unfiltered');
    });
    expect(screenText()).toContain(CANCEL_QUESTION);
  });

  it('says so when nothing matches', async () => {
    const search = await openHelp();
    await typeInto(search, 'zzzz-nada');
    await waitFor(() => {
      if (!screenText().includes(tr('profile.help_no_faq_results'))) throw new Error('no empty state yet');
    });
    expect(screenText()).not.toContain(CANCEL_QUESTION);
  });

  it('answers the cancellation question with the app text, with no fee', async () => {
    await openHelp();
    await press(getButton(CANCEL_QUESTION));
    expect(screenText()).toContain(tr('profile.faq_a3'));
    expect(screenText()).not.toMatch(/tarifa de cancelación/i);
  });
});
