// ============================================================
// Driver "Responder a disputa" (app/trip/dispute-respond/[disputeId].tsx):
// the disabled "Enviar respuesta" button says what is missing (TG-100).
// ============================================================

import { act } from 'react';
import { Alert } from 'react-native';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { disputeService } from '@tricigo/api';
import { i18n } from '@tricigo/i18n';
import { getButton, getField, isDisabled, press, renderScreen, screenText, typeInto, waitFor } from '@tricigo/screen-test/dom';
import { tr } from '@tricigo/screen-test/i18n';
import { installFakeSupabase, restRowsResponse } from '@tricigo/screen-test/fakeSupabase';
import { setSearchParams } from '@tricigo/screen-test/expo-router';
import { useAuthStore } from '@/stores/auth.store';
import DisputeRespondScreen from '../../../app/trip/dispute-respond/[disputeId]';
import { contrastRatio, headerTop, readSharedHeader } from '@tricigo/screen-test/brand-layout';
import { setSafeAreaInsets } from '@tricigo/screen-test/safe-area';
import { SCREEN_HEADER_TOP } from '@tricigo/theme';

// Screen bg="lightPrimary" stays light when NativeWind switches to dark.
vi.mock('nativewind', () => ({
  useColorScheme: () => ({ colorScheme: 'dark' }),
}));

const SEND = 'Enviar respuesta';
const live = () => document.querySelector('[aria-live="polite"]')?.textContent ?? '';

beforeEach(() => {
  setSearchParams({ disputeId: 'dispute-1' });
  vi.spyOn(disputeService, 'getDisputeById').mockResolvedValue({
    id: 'dispute-1',
    reason: 'wrong_fare',
    description: 'Me cobró de más',
    ride_final_fare_trc: null,
  } as never);
});

describe('dispute response: the disabled button says what is missing', () => {
  it('asks for the response until the driver writes one', async () => {
    await renderScreen(DisputeRespondScreen);
    await waitFor(() => getButton(SEND));
    expect(isDisabled(getButton(SEND))).toBe(true);
    expect(live()).toBe(tr('dispute.response_missing', { ns: 'driver' }));
    const reason = document.querySelector('[aria-live="polite"] > *');
    expect(getComputedStyle(reason!).color).toBe('rgb(82, 82, 82)');

    await typeInto(getField(tr('dispute.respond_placeholder', { ns: 'driver' })), '   ');
    expect(isDisabled(getButton(SEND))).toBe(true);
    expect(live()).toBe(tr('dispute.response_missing', { ns: 'driver' }));

    await typeInto(getField(tr('dispute.respond_placeholder', { ns: 'driver' })), 'El viaje fue más largo por un desvío.');
    expect(isDisabled(getButton(SEND))).toBe(false);
    expect(live()).toBe('');
  });
});

describe('dispute response: the shared header (TG-104)', () => {
  it('has the 44 pt back circle with the title on the same line', async () => {
    await renderScreen(DisputeRespondScreen);
    await waitFor(() => {
      const h = readSharedHeader();
      expect(h.circle).toEqual([44, 44]);
      expect(h.lineMinHeight).toBe(44);
      expect(h.title).toBe(tr('dispute.respond', { ns: 'driver' }));
      expect(h.titleFont).toContain('BricolageGrotesque_700Bold');
    });
  });
});

// TG-104 R1-05: the page is a fixed light surface (Screen bg="lightPrimary",
// #F8FAFC, see packages/ui/src/Screen.tsx), but with the dark theme saved the
// title took the dark theme's light ink: 1.085:1. A large title needs 3:1.
const LIGHT_PRIMARY = '#F8FAFC';

describe('dispute response title on its fixed light page', () => {
  it('stays readable with the dark theme saved', async () => {
    await renderScreen(DisputeRespondScreen);
    const h = await waitFor(() => readSharedHeader());
    expect(contrastRatio(h.titleColor, LIGHT_PRIMARY)).toBeGreaterThanOrEqual(3);
  });
});

describe.each([0, 47, 59])('dispute response header with a %i pt top inset (TG-104 R1-03)', (top) => {
  it('puts the header line SCREEN_HEADER_TOP below the safe area', async () => {
    setSafeAreaInsets({ top, bottom: 34 });
    await renderScreen(DisputeRespondScreen);
    await waitFor(() => readSharedHeader());
    expect(headerTop()).toBe(top + SCREEN_HEADER_TOP);
  });
});

// TG-496: the push and the inbox open this screen at any time, also after the answer or the decision.
describe('a dispute that no longer waits for an answer', () => {
  const open = (over: object) => vi.spyOn(disputeService, 'getDisputeById').mockResolvedValue({
    id: 'dispute-1', reason: 'wrong_fare', description: 'Me cobró de más', ride_final_fare_trc: null, status: 'open', ...over,
  } as never);
  const form = () => document.querySelector('textarea');

  it('already answered: shows the answer and sends no other', async () => {
    open({ status: 'under_review', respondent_replied_at: '2026-12-25T10:00:00Z', respondent_message: 'Hubo un desvío.' });
    await renderScreen(DisputeRespondScreen);
    await waitFor(() => expect(screenText()).toContain(tr('dispute.responded', { ns: 'driver' })));
    expect(screenText()).toContain('Hubo un desvío.');
    expect(form()).toBeNull();
  });

  it.each(['escalated', 'resolved_rider', 'resolved_driver', 'closed'])('%s: says it, without the form', async (status) => {
    open({ status });
    await renderScreen(DisputeRespondScreen);
    await waitFor(() => expect(screenText()).toContain(tr('dispute.no_answer_needed', { ns: 'driver' })));
    expect(form()).toBeNull();
  });

  // Without the dispute the screen cannot know whether it was answered: a second answer replaces the first.
  it('could not be read: no form until a retry reads it', async () => {
    vi.spyOn(disputeService, 'getDisputeById').mockRejectedValueOnce(new TypeError('Network request failed'));
    await renderScreen(DisputeRespondScreen);
    await waitFor(() => getButton('Reintentar'));
    expect(form()).toBeNull();
    await press(getButton('Reintentar'));
    await waitFor(() => expect(screenText()).toContain('Me cobró de más'));
    expect(form()).not.toBeNull();
    expect(screenText()).not.toContain('Reintentar');
  });

  it('while it is read, it says so', async () => {
    let answer!: (d: null) => void;
    vi.spyOn(disputeService, 'getDisputeById').mockReturnValue(new Promise((resolve) => { answer = resolve; }) as never);
    await renderScreen(DisputeRespondScreen);
    const spinner = () => document.querySelector('[role="progressbar"]');
    await waitFor(() => expect(spinner()).not.toBeNull());
    expect(form()).toBeNull();
    await act(async () => answer(null));
    await waitFor(() => expect(screenText()).toContain(tr('dispute.not_available', { ns: 'driver' })));
    expect(spinner()).toBeNull();
  });

  it('of another account, or gone: says it, without the form', async () => {
    vi.spyOn(disputeService, 'getDisputeById').mockResolvedValue(null);
    await renderScreen(DisputeRespondScreen);
    await waitFor(() => expect(screenText()).toContain(tr('dispute.not_available', { ns: 'driver' })));
    expect(form()).toBeNull();
  });

  it.each(['open', 'under_review'])('%s without an answer: the form is there', async (status) => {
    open({ status });
    await renderScreen(DisputeRespondScreen);
    await waitFor(() => expect(screenText()).toContain('Me cobró de más'));
    expect(form()).not.toBeNull();
  });
});

// TG-102: the fare in dispute, in the currency the driver reads that ride in everywhere else.
describe('the fare in dispute', () => {
  it.each([['tricicoin', '2,000 TriciCoin'], ['cash', '2,000 CUP'], [null, '2,000 CUP']])('of a ride paid with %s: %s', async (payment_method, fare) => {
    vi.mocked(disputeService.getDisputeById).mockRestore();
    const backend = installFakeSupabase();
    const asked: string[] = [];
    backend.onPath('/rest/v1/ride_disputes', (req) => {
      asked.push(decodeURIComponent(req.path));
      return restRowsResponse(req, [{ id: 'dispute-1', reason: 'wrong_fare', description: '', ride_final_fare_trc: 2000,
        ride: payment_method && { payment_method } }]);
    });
    await renderScreen(DisputeRespondScreen);
    await waitFor(() => expect(screenText()).toContain(fare));
    expect(asked[0]).toContain('ride:rides!ride_disputes_ride_id_fkey(payment_method)');
  });
});

// TG-390: PostgREST answers in technical English. The screen says it in the app language.
describe('dispute response with the server down', () => {
  const down = { code: 'PGRST002', message: 'Could not query the database for the schema cache', details: null, hint: null };
  const text = (key: string) => String(i18n.t(`common:${key}`));

  afterEach(async () => { await act(async () => { await i18n.changeLanguage('es'); }); });

  it.each(['es', 'en', 'pt'])('%s: the dispute that could not be read', async (language) => {
    await i18n.changeLanguage(language);
    vi.spyOn(disputeService, 'getDisputeById').mockRejectedValue(down);
    await renderScreen(DisputeRespondScreen);
    await waitFor(() => expect(screenText()).toContain(text('ui.error_state.description')));
    expect(screenText()).not.toContain('schema cache');
  });

  it.each(['es', 'en', 'pt'])('%s: the answer that could not be sent stays written', async (language) => {
    await i18n.changeLanguage(language);
    useAuthStore.getState().setUser({ id: '11111111-1111-4111-8111-111111111111' } as never);
    vi.spyOn(disputeService, 'respondToDispute').mockRejectedValue(down);
    const dialog = vi.spyOn(Alert, 'alert').mockImplementation(() => {});
    await renderScreen(DisputeRespondScreen);
    const send = String(i18n.t('driver:dispute.submit_response'));
    await waitFor(() => getButton(send));
    const field = getField(String(i18n.t('driver:dispute.respond_placeholder')));
    await typeInto(field, 'Hubo un desvío.');
    await press(getButton(send));
    await waitFor(() => expect(dialog).toHaveBeenCalledTimes(1));
    expect(dialog.mock.calls[0]?.[1]).toBe(text('errors.server'));
    expect((field as HTMLTextAreaElement).value).toBe('Hubo un desvío.');
  });
});
