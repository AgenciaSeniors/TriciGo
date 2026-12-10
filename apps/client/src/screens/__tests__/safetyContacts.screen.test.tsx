// ============================================================
// TG-93: one list of contacts. "Centro de seguridad" had a card of "Contacto de emergencia", whose
// data nobody on the server reads, above the one of "Contactos de confianza", who do get the SOS.
// Now only the second is there, with how many there are. It loads on focus too: the person adds a
// contact in the next screen and comes back.
// ============================================================

import { act } from 'react';
import { beforeEach, describe, expect, it } from 'vitest';
import { renderScreen, screenText, waitFor } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase, json, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { refocusScreens } from '@tricigo/screen-test/expo-router';
import { tr } from '@tricigo/screen-test/i18n';
import { useAuthStore } from '@/stores/auth.store';
import SafetyCenterScreen from '../../../app/profile/safety';

const USER = '22222222-2222-4222-8222-222222222222';
const contact = (n: number) => ({ id: `c${n}`, user_id: USER, name: `Contacto ${n}`, phone: `+535555010${n}`, relationship: '', auto_share: false, is_emergency: true });

let backend: FakeSupabase;
let contacts: ReturnType<typeof contact>[];
let failContacts: boolean;

beforeEach(() => {
  contacts = [];
  failContacts = false;
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  backend.onPath('/rest/v1/trusted_contacts', () => (failContacts ? json({ message: 'down' }, { status: 500 }) : json(contacts)));
  useAuthStore.setState({ user: { id: USER, role: 'customer', full_name: 'Ana Pérez' } as never, isAuthenticated: true, isLoading: false });
});

const NOBODY = () => tr('trusted_contacts.no_contacts_desc');

describe('Centro de seguridad: the contacts', () => {
  it('has Contactos de confianza and no Contacto de emergencia', async () => {
    await renderScreen(SafetyCenterScreen);
    await waitFor(() => expect(screenText()).toContain(NOBODY()));
    expect(screenText()).toContain(tr('trusted_contacts.title'));
    expect(screenText()).not.toMatch(/contacto de emergencia/i);
    expect(backend.requests.some((r) => r.path.startsWith('/rest/v1/customer_profiles'))).toBe(false);
  });

  it('counts again when the person comes back from adding one', async () => {
    await renderScreen(SafetyCenterScreen);
    await waitFor(() => expect(screenText()).toContain(NOBODY()));

    contacts = [contact(1), contact(2)];
    await act(async () => { refocusScreens(); });

    await waitFor(() => expect(screenText()).toContain('2 contactos de confianza'));
    expect(screenText()).not.toContain(NOBODY());
  });

  it('does not say there is nobody when the list did not load', async () => {
    failContacts = true;
    await renderScreen(SafetyCenterScreen);
    await waitFor(() => expect(backend.requests.some((r) => r.path.startsWith('/rest/v1/trusted_contacts'))).toBe(true));
    await waitFor(() => expect(screenText()).toContain(tr('trusted_contacts.title')));
    expect(screenText()).not.toContain(NOBODY());
  });
});
