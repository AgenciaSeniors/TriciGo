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

import type { ReactNode } from 'react';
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
