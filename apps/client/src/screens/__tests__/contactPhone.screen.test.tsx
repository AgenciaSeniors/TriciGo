// ============================================================
// The phone of a contact can be from abroad (TG-130), with the same rule as the
// web: isValidContactPhone of @tricigo/utils.
// ============================================================

import { Alert } from 'react-native';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { getButton, getByText, getField, press, renderScreen, screenText, typeInto, waitFor } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase, json, restRowsResponse, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';
import { AddContactSheet } from '@/components/AddContactSheet';
import TrustedContactsScreen from '../../../app/profile/trusted-contacts';
import { useAuthStore } from '@/stores/auth.store';
import EmergencyContactScreen from '../../../app/profile/emergency-contact';

const ID = '11111111-1111-4111-8111-111111111111';
const PHONE = '+53 5XXXXXXX o 6XXXXXXX';

let backend: FakeSupabase;

beforeEach(async () => {
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/customer_profiles', (req) => restRowsResponse(req, [{ id: ID, user_id: ID, emergency_contact: null }]));
  backend.onPath('/rest/v1/trusted_contacts', (req) =>
    req.method === 'POST' ? json({ id: ID, ...(req.body as object) }, { status: 201 }) : emptyRestResponse(req));
  await backend.signIn({ id: ID });
});

const added = () =>
  backend.requests.filter((r) => r.method === 'POST' && r.path.startsWith('/rest/v1/trusted_contacts')).map((r) => r.body);

describe('contact phones from abroad', () => {
  it.each(['5351234567', '+5351234567'])('shows a saved trusted contact phone %s in international format', async (phone) => {
    useAuthStore.getState().setUser({ id: ID } as never);
    backend.onPath('/rest/v1/trusted_contacts', () =>
      json([{ id: ID, name: 'Contacto de prueba', phone }]));

    await renderScreen(TrustedContactsScreen);

    await waitFor(() => getByText('Contacto de prueba'));
    expect(screenText()).toContain('+53 5123 4567');
  });

  it('shows the automatic-sharing switch with the contact name and the shared off style', async () => {
    useAuthStore.getState().setUser({ id: ID } as never);
    backend.onPath('/rest/v1/trusted_contacts', () =>
      json([{ id: ID, name: 'Contacto de prueba', auto_share: false }]));
    await renderScreen(TrustedContactsScreen);
    const label = `${tr('trusted_contacts.auto_share')}, Contacto de prueba`;
    await waitFor(() => {
      const input = document.querySelector<HTMLInputElement>(`input[role="switch"][aria-label="${label}"]`);
      expect(input?.checked).toBe(false);
      expect((input?.previousElementSibling as HTMLElement).style.backgroundColor).toBe('rgb(82, 82, 82)');
    });
  });

  it('uses the shared switch for automatic sharing', async () => {
    await renderScreen(AddContactSheet, { visible: true, onClose: vi.fn(), userId: ID, onAdded: vi.fn() });
    const label = tr('trusted_contacts.auto_share');
    const input = document.querySelector<HTMLInputElement>(`input[role="switch"][aria-label="${label}"]`)!;
    expect(input.checked).toBe(true);
    expect((input.parentElement?.firstElementChild as HTMLElement).style.backgroundColor).toBe('rgb(255, 77, 0)');
    await press(input);
    expect(input.checked).toBe(false);
    expect((input.previousElementSibling as HTMLElement).style.backgroundColor).toBe('rgb(82, 82, 82)');
  });

  it('trusted contact: refuses a number without its country, saves one with it', async () => {
    await renderScreen(AddContactSheet, { visible: true, onClose: vi.fn(), userId: ID, onAdded: vi.fn() });
    expect(screenText()).toContain(tr('trusted_contacts.phone_abroad_hint'));
    await typeInto(getField('Juan Pérez'), 'Luis');
    await typeInto(getField(PHONE), '612345678');
    await press(getButton(tr('save')));
    expect(Alert.alert).toHaveBeenCalledWith(tr('error'), tr('errors.contact_phone_invalid'));
    expect(added()).toHaveLength(0);

    await typeInto(getField(PHONE), '+34 612 345 678');
    await press(getButton(tr('save')));
    await waitFor(() => expect(added()[0]).toMatchObject({ phone: '+34612345678' }));
  });

  it('emergency contact: saves a number from abroad', async () => {
    useAuthStore.getState().setUser({ id: ID, full_name: 'Ana', phone: '+5350000001' } as never);
    await renderScreen(EmergencyContactScreen);
    await typeInto(await waitFor(() => getField('Juan Pérez')), 'Luis');
    await typeInto(getField(PHONE), '612345678');
    await press(getButton(tr('save')));
    expect(added()).toHaveLength(0);

    await typeInto(getField(PHONE), '+34 612 345 678');
    await press(getButton(tr('save')));
    await waitFor(() => expect(added()[0]).toMatchObject({ phone: '+34612345678', is_emergency: true }));
  });
});
