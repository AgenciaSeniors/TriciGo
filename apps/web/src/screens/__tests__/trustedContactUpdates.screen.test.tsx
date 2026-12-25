// TG-14, item 8: change a single setting on a single web contact.
// The real service talks only to the synthetic HTTP handler below.
import { act, type ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { getButton, press, renderScreen, screenText, typeInto, waitFor } from '@tricigo/screen-test/dom';
import { installFakeSupabase, json, restRowsResponse } from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn() }) }));
vi.mock('next/link', () => ({
  default: ({ href, children }: { href: string; children?: ReactNode }) => <a href={href}>{children}</a>,
}));

import TrustedContactsPage from '@/app/profile/trusted-contacts/page';

const userId = '11111111-1111-4111-8111-111111111111';
const contacts = ['First fixture', 'Second fixture'].map((name, index) => ({
  id: `00000000-0000-4000-8000-00000000000${index + 1}`,
  user_id: userId,
  name,
  phone: '',
  auto_share: true,
  is_emergency: false,
}));

function switches(label: string) {
  const found = [...document.querySelectorAll<HTMLElement>('[role="switch"]')]
    .filter((el) => el.getAttribute('aria-label') === tr(label));
  expect(found).toHaveLength(2);
  return found;
}

function expectSettings(autoShare: boolean, emergency: boolean) {
  const on = (label: string) => switches(label).map((el) => el.getAttribute('aria-checked') === 'true');
  expect(on('web.auto_share_trip')).toEqual([true, autoShare]);
  expect(on('web.mark_emergency')).toEqual([false, emergency]);
}

describe('web trusted contact settings', () => {
  it.each([
    { label: 'web.auto_share_trip', patch: { auto_share: false } },
    { label: 'web.mark_emergency', patch: { is_emergency: true } },
  ])('keeps the saved state on rejection and retries only $label on the second row', async ({ label, patch }) => {
    const backend = installFakeSupabase();
    const writes: { id: string | null; body: unknown }[] = [];
    const target = contacts[1]!;
    backend.onPath('/rest/v1/trusted_contacts', (req) => {
      if (req.method === 'GET') return restRowsResponse(req, contacts);
      if (req.method !== 'PATCH') throw new Error(`Unexpected method ${req.method}`);
      const id = new URL(req.path, 'https://fixture.invalid').searchParams.get('id');
      writes.push({ id, body: req.body });
      if (writes.length === 1) return json({ code: 'P0001', message: 'fixture rejection' }, { status: 400 });
      return restRowsResponse(req, [{ ...target, ...patch }]);
    });
    await backend.signIn({ id: userId });
    await renderScreen(TrustedContactsPage);
    await waitFor(() => expectSettings(true, false));

    const expected = { id: `eq.${target.id}`, body: patch };
    const failure = tr('web.update_contact_error');
    await press(switches(label)[1]!);
    await waitFor(() => expect(screenText()).toContain(failure));
    expect(writes).toEqual([expected]);
    expectSettings(true, false);

    await press(switches(label)[1]!);
    const updated = { ...target, ...patch };
    await waitFor(() => expectSettings(updated.auto_share, updated.is_emergency));
    expect(writes).toEqual([expected, expected]);
    expect(screenText()).not.toContain(failure);
  });

  it('a list read while a switch is being saved does not turn it back', async () => {
    const backend = installFakeSupabase();
    let release: (() => void) | undefined;
    let reads = 0;
    backend.onPath('/rest/v1/trusted_contacts', (req) => {
      // The read that starts before the save reaches the server brings the old row.
      if (req.method === 'GET') { reads++; return restRowsResponse(req, contacts); }
      return new Promise<Response>((resolve) => { release = () => resolve(restRowsResponse(req, [{ ...contacts[1]!, is_emergency: true }])); });
    });
    await backend.signIn({ id: userId });
    await renderScreen(TrustedContactsPage);
    await waitFor(() => expectSettings(true, false));
    await press(switches('web.mark_emergency')[1]!);
    await waitFor(() => expect(release).toBeDefined());
    const before = reads;
    await act(async () => { window.dispatchEvent(new Event('focus')); });
    await waitFor(() => expect(reads).toBe(before + 1));
    await act(async () => { release!(); });
    await waitFor(() => expectSettings(true, true));
  });

  it('a contact added while the list is read again shows once', async () => {
    const backend = installFakeSupabase();
    const added = { ...contacts[0]!, id: '00000000-0000-4000-8000-000000000009', name: 'Rosa', phone: '+5355512345' };
    let rows = contacts;
    let release: (() => void) | undefined;
    backend.onPath('/rest/v1/trusted_contacts', (req) => {
      if (req.method !== 'POST') return restRowsResponse(req, rows);
      rows = [...contacts, added];
      return new Promise<Response>((resolve) => { release = () => resolve(json(added, { status: 201 })); });
    });
    await backend.signIn({ id: userId });
    await renderScreen(TrustedContactsPage);
    await press(await waitFor(() => getButton(tr('web.add_contact'))));
    await typeInto(document.getElementById('tc-name') as HTMLInputElement, 'Rosa');
    await typeInto(document.getElementById('tc-phone') as HTMLInputElement, '55512345');
    await press(getButton(tr('web.add')));
    await waitFor(() => expect(release).toBeDefined());
    await act(async () => { window.dispatchEvent(new Event('focus')); });
    const cards = () => [...document.querySelectorAll('main ul[aria-label]')].map((list) => list.getAttribute('aria-label'));
    await waitFor(() => expect(cards()).toContain('Rosa'));
    await act(async () => { release!(); });
    await waitFor(() => expect(screenText()).toContain(tr('web:account.contact_added')));
    expect(cards()).toEqual(['First fixture', 'Second fixture', 'Rosa']);
  });

  // TG-481: the account can change in this tab while the page is open (a sign-in in another tab).
  it.each(['saved', 'refused'])('a contact of the account before, %s once another one signed in, stays out of its page', async (outcome) => {
    const other = '22222222-2222-4222-8222-222222222222';
    const backend = installFakeSupabase();
    let release: (() => void) | undefined;
    backend.onPath('/rest/v1/trusted_contacts', (req) => {
      if (req.method === 'POST') {
        return new Promise<Response>((resolve) => {
          release = () => resolve(outcome === 'saved'
            ? json({ ...contacts[0]!, id: '00000000-0000-4000-8000-000000000009', name: 'Rosa' }, { status: 201 })
            : json({ code: 'XX000', message: 'boom' }, { status: 500 }));
        });
      }
      const owner = new URL(req.path, 'https://fixture.invalid').searchParams.get('user_id');
      return restRowsResponse(req, owner === `eq.${other}` ? [{ ...contacts[0]!, user_id: other, name: 'Luz' }] : contacts);
    });
    await backend.signIn({ id: userId });
    await renderScreen(TrustedContactsPage);
    await press(await waitFor(() => getButton(tr('web.add_contact'))));
    await typeInto(document.getElementById('tc-name') as HTMLInputElement, 'Rosa');
    await typeInto(document.getElementById('tc-phone') as HTMLInputElement, '55512345');
    await press(getButton(tr('web.add')));
    await waitFor(() => expect(release).toBeDefined());
    await act(async () => { await backend.signIn({ id: other }); });
    const cards = () => [...document.querySelectorAll('main ul[aria-label]')].map((list) => list.getAttribute('aria-label'));
    await waitFor(() => expect(cards()).toEqual(['Luz']));
    await act(async () => { release!(); });
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 20)); });
    expect(cards()).toEqual(['Luz']);
    expect(screenText()).not.toContain(tr('web:account.contact_added'));
    expect(screenText()).not.toContain(tr('web.add_contact_error'));
    // What the one before was writing is gone too.
    expect(document.getElementById('tc-name')).toBeNull();
  });

  it('says what they get after the list, with nobody added too', async () => {
    const backend = installFakeSupabase();
    backend.onPath('/rest/v1/trusted_contacts', (req) => restRowsResponse(req, []));
    await backend.signIn({ id: userId });
    await renderScreen(TrustedContactsPage);
    await waitFor(() => expect(screenText()).toContain(tr('web:account.contacts_what_guest')));
    const text = screenText();
    expect(text.indexOf(tr('web.no_trusted_contacts'))).toBeLessThan(text.indexOf(tr('web:account.contacts_what')));
  });
});
