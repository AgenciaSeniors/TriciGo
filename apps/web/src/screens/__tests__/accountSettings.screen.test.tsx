// ============================================================
// /profile/settings when something fails (TG-17).
//
// A read that failed left the switches on their default values and the
// payment on "Efectivo", as if the account had them, and a save that failed
// moved the control back without a word.
// ============================================================

import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { flush, getButton, press, renderScreen, screenText, waitFor } from '@tricigo/screen-test/dom';
import { installFakeSupabase, json, restRowsResponse, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';

vi.mock('next/link', () => ({
  default: ({ href, children }: { href: string; children?: ReactNode }) => <a href={href}>{children}</a>,
}));

import SettingsPage from '@/app/profile/settings/page';

const USER = '11111111-1111-4111-8111-111111111111';
const web = (key: string) => tr(key, { ns: 'web' });

let backend: FakeSupabase;
let down: boolean;
let payment: string;
let paymentSaves: string[];
let answers: ((status: number) => void)[] | null;

beforeEach(async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  down = false;
  payment = 'cash';
  paymentSaves = [];
  answers = null;
  backend = installFakeSupabase();
  await backend.signIn({ id: USER });
  const broken = () => json({ message: 'boom' }, { status: 500 });
  backend.onPath('/rest/v1/rpc/ensure_notification_preferences', () => (down ? broken() : json({
    id: 'np1', user_id: USER, ride_updates: true, chat_messages: false, payment_updates: true, promotions: false,
  })));
  backend.onPath('/rest/v1/users', (req) => (down ? broken() : restRowsResponse(req, [{ id: USER, sms_notifications_enabled: false, marketing_opt_in: true }])));
  backend.onPath('/rest/v1/customer_profiles', (req) => {
    if (down) return broken();
    const row = () => restRowsResponse(req, [{ id: 'cp1', user_id: USER, default_payment_method: payment }]);
    if (req.method !== 'PATCH') return row();
    const next = (req.body as { default_payment_method: string }).default_payment_method;
    paymentSaves.push(next);
    if (!answers) { payment = next; return row(); }
    return new Promise<Response>((resolve) => {
      answers!.push((status) => { if (status < 400) payment = next; resolve(status < 400 ? row() : broken()); });
    });
  });
});

const chosenPayment = () => ['cash', 'tricicoin', 'mixed'].filter((m) => getButton(tr(`profile.payment_${m}`)).getAttribute('aria-pressed') === 'true');
const answer = async (status: number) => { await act(async () => { answers!.shift()!(status); }); await flush(); };

describe('web settings, a read that fails', () => {
  it('says so instead of showing switches and a payment nobody chose, and reads again', async () => {
    down = true;
    await renderScreen(SettingsPage);
    await waitFor(() => expect(screenText()).toContain(web('account.notices_load_error')));
    expect(screenText()).toContain(web('account.payment_load_error'));
    expect(document.querySelectorAll('[role="switch"]')).toHaveLength(0);
    // What needs no server still works.
    expect(getButton('English').hasAttribute('disabled')).toBe(false);

    down = false;
    payment = 'mixed';
    for (const retry of [...document.querySelectorAll<HTMLElement>('[role="alert"] button')]) await press(retry);
    await waitFor(() => expect(document.querySelectorAll('[role="switch"]')).toHaveLength(6));
    expect(chosenPayment()).toEqual(['mixed']);
    expect(document.querySelector('[role="alert"]')).toBeNull();
  });
});

describe('web settings, one of the reads of the switches fails', () => {
  it.each(['/rest/v1/rpc/ensure_notification_preferences', 'sms_notifications_enabled'])('%s: no switch shows a choice nobody made', async (part) => {
    if (part.startsWith('/')) backend.onPath(part, () => json({ message: 'boom' }, { status: 500 }));
    else backend.onPath('/rest/v1/users', (req) => (req.path.includes(part) ? json({ message: 'boom' }, { status: 500 }) : restRowsResponse(req, [{ id: USER, marketing_opt_in: true }])));
    await renderScreen(SettingsPage);
    await waitFor(() => expect(screenText()).toContain(web('account.notices_load_error')));
    expect(document.querySelectorAll('[role="switch"]')).toHaveLength(0);
  });
});

describe('web settings, the payment', () => {
  it('marks nothing until the server says which one it is', async () => {
    backend.onPath('/rest/v1/customer_profiles', () => new Promise<Response>(() => {}));
    await renderScreen(SettingsPage);
    await waitFor(() => getButton(tr('profile.payment_cash')));
    expect(chosenPayment()).toEqual([]);
    expect(getButton(tr('profile.payment_cash')).hasAttribute('disabled')).toBe(true);
  });

  it('says that it was not saved, and goes back to the saved one', async () => {
    await renderScreen(SettingsPage);
    await waitFor(() => expect(chosenPayment()).toEqual(['cash']));
    answers = [];
    await press(getButton(tr('profile.payment_tricicoin')));
    expect(chosenPayment()).toEqual(['tricicoin']);
    await answer(500);
    await waitFor(() => expect(chosenPayment()).toEqual(['cash']));
    expect(document.querySelector('[role="alert"]')?.textContent).toBe(web('account.save_error'));
  });

  it('ends with the last one pressed, however late the first answer is', async () => {
    await renderScreen(SettingsPage);
    await waitFor(() => expect(chosenPayment()).toEqual(['cash']));
    answers = [];
    await press(getButton(tr('profile.payment_tricicoin')));
    await press(getButton(tr('profile.payment_mixed')));
    expect(paymentSaves).toEqual(['tricicoin']);
    await answer(200);
    await answer(200);
    expect(paymentSaves).toEqual(['tricicoin', 'mixed']);
    expect(payment).toBe('mixed');
    expect(chosenPayment()).toEqual(['mixed']);
  });
});

describe('web settings, a switch that was not saved', () => {
  it('says it, for the consent of the campaign emails too', async () => {
    await renderScreen(SettingsPage);
    const title = tr('profile.marketing_settings_title');
    await waitFor(() => expect(getButton(title).getAttribute('aria-checked')).toBe('true'));
    down = true;
    await press(getButton(title));
    await waitFor(() => expect(screenText()).toContain(web('account.save_error')));
    expect(getButton(title).getAttribute('aria-checked')).toBe('true');
  });
});
