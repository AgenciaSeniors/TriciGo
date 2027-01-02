// The page of the unsubscribe link of a marketing e-mail (TG-3), against the fake backend: the real
// supabase-js client reads the answers of marketing-unsubscribe.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { getButton, press, queryAllButtons, renderScreen, screenText, waitFor } from '@tricigo/screen-test/dom';
import { installFakeSupabase, json, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';
import OptOutPage from '@/app/correos/baja/page';

const ID = '00000000-0000-4000-8000-000000000032';
const TOKEN = 'a'.repeat(64);
let backend: FakeSupabase;
const at = (key: string) => tr(`email_optout.${key}`, { ns: 'web', setting: tr('profile.marketing_settings_title') });
const calls = () => backend.requests.filter((r) => r.path === '/functions/v1/marketing-unsubscribe');

const open = async (hash: string) => {
  window.history.replaceState(null, '', `/correos/baja${hash}`);
  await renderScreen(OptOutPage);
};

beforeEach(() => {
  backend = installFakeSupabase();
  backend.onFunction('marketing-unsubscribe', () => json({ ok: true }));
});
afterEach(() => window.history.replaceState(null, '', '/'));

describe('unsubscribe page of marketing e-mails', () => {
  it('asks first, sends the link once the person taps, and says where to turn it on again', async () => {
    await open(`#u=${ID}&t=${TOKEN}`);
    // The token leaves the address bar, and opening the page changes nothing (scanners open links).
    await waitFor(() => expect(window.location.hash).toBe(''));
    expect(calls()).toHaveLength(0);
    expect(screenText()).toContain(at('title'));

    await press(getButton(at('confirm')));
    expect(calls().map((r) => r.body)).toEqual([{ u: ID, t: TOKEN }]);
    expect(screenText()).toContain(at('done_desc'));
    expect(screenText()).toContain('«Novedades por correo»');
    expect(queryAllButtons(/./)).toHaveLength(0);
  });

  it('reads the link as the e-mail writes it, with the armour of qpSafeUrl', async () => {
    await open(`#u=%30${ID.slice(1)}&t=%61${TOKEN.slice(1)}`);
    await press(getButton(at('confirm')));
    expect(calls().map((r) => r.body)).toEqual([{ u: ID, t: TOKEN }]);
  });

  it.each(['', '#u=x&t=y', `#u=${ID}`])('an incomplete link says how else to stop them: "%s"', async (hash) => {
    await open(hash);
    expect(screenText()).toContain(at('bad_link_desc'));
    expect(document.querySelector('a[href="mailto:soporte@tricigo.com"]')).not.toBeNull();
    expect(queryAllButtons(at('confirm'))).toHaveLength(0);
  });

  it('a link the server refuses offers no retry', async () => {
    backend.onFunction('marketing-unsubscribe', () => json({ error: 'bad_link' }, { status: 403 }));
    await open(`#u=${ID}&t=${TOKEN}`);
    await press(getButton(at('confirm')));
    expect(screenText()).toContain(at('bad_link_title'));
    expect(queryAllButtons(at('retry'))).toHaveLength(0);
  });

  it.each([
    ['the server fails', () => json({ error: 'internal' }, { status: 500 }), 'failed_title'],
    ['there is no connection', () => { throw new TypeError('Failed to fetch'); }, 'network_title'],
  ] as const)('never says it is done when %s, and tries again', async (_, respond, title) => {
    backend.onFunction('marketing-unsubscribe', respond);
    await open(`#u=${ID}&t=${TOKEN}`);
    await press(getButton(at('confirm')));
    expect(screenText()).toContain(at(title));
    expect(screenText()).not.toContain(at('done_title'));
    backend.onFunction('marketing-unsubscribe', () => json({ ok: true }));
    await press(getButton(at('retry')));
    expect(screenText()).toContain(at('done_title'));
  });
});
