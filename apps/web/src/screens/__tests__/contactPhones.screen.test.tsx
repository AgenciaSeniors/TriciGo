// ============================================================
// The phone of another person can be from abroad (TG-130): a trusted contact,
// the emergency contact and who receives a gift. The web only took Cuban
// numbers, while the database and the SMS accept E.164.
// ============================================================

import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { getButton, getField, press, renderScreen, screenText, typeInto, waitFor } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase, json, restRowsResponse, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';

const ID = '11111111-1111-4111-8111-111111111111';
const router = vi.hoisted(() => ({ push: vi.fn(), replace: vi.fn() }));

vi.mock('next/navigation', () => ({ useRouter: () => router, useSearchParams: () => params }));
vi.mock('next/link', () => ({
  default: ({ href, children }: { href: string; children?: ReactNode }) => <a href={href}>{children}</a>,
}));
const session = { user: { id: ID }, isAuthenticated: true, isLoading: false };
const params = new URLSearchParams();
vi.mock('@/app/providers', () => ({ useAuth: () => session }));

import EmergencyContactPage from '@/app/profile/emergency-contact/page';
import TrustedContactsPage from '@/app/profile/trusted-contacts/page';
import WalletGiftPage from '@/app/wallet/gift/page';

const PHONE = '+53 5XXXXXXX o 6XXXXXXX';
const INVALID = 'errors.contact_phone_invalid';

let backend: FakeSupabase;

beforeEach(async () => {
  backend = installFakeSupabase();
  // The last handler that matches answers, so the general one goes first.
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  backend.onPath('/rest/v1/customer_profiles', (req) => restRowsResponse(req, [{ id: ID, user_id: ID, emergency_contact: null }]));
  backend.onPath('/rest/v1/trusted_contacts', (req) =>
    req.method === 'POST' ? json({ id: ID, ...(req.body as object) }, { status: 201 }) : emptyRestResponse(req));
  backend.onPath('/rest/v1/rpc/find_user_by_phone', () => json([{ id: 'other', full_name: 'Luis Pérez', phone: '+34612345678' }]));
  await backend.signIn({ id: ID });
});

const sent = (method: string, path: string) =>
  backend.requests.filter((r) => r.method === method && r.path.startsWith(path)).map((r) => r.body as Record<string, unknown>);

describe('web: phones from abroad', () => {
  it('trusted contact', async () => {
    await renderScreen(TrustedContactsPage);
    await press(await waitFor(() => getButton(tr('web.add_contact'))));
    expect(screenText()).toContain(tr('trusted_contacts.phone_abroad_hint'));
    await typeInto(getField('Juan Pérez'), 'Luis');
    await typeInto(getField(PHONE), '612345678');
    await press(getButton(tr('web.add')));
    expect(screenText()).toContain(tr(INVALID));
    expect(sent('POST', '/rest/v1/trusted_contacts')).toHaveLength(0);

    await typeInto(getField(PHONE), '+34 612 345 678');
    await press(getButton(tr('web.add')));
    await waitFor(() => expect(sent('POST', '/rest/v1/trusted_contacts')[0]).toMatchObject({ phone: '+34612345678' }));
  });

  it.each([
    ['+34 612 345 678', '+34612345678'],
    ['51234567', '+5351234567'],
  ])('emergency contact: %s is saved as %s in both places', async (typed, saved) => {
    await renderScreen(EmergencyContactPage);
    await typeInto(await waitFor(() => getField('Juan Pérez')), 'Luis');
    await typeInto(getField(PHONE), '612345678');
    await press(getButton(tr('save')));
    expect(screenText()).toContain(tr(INVALID));

    await typeInto(getField(PHONE), typed);
    await press(getButton(tr('save')));
    await waitFor(() => {
      expect(sent('POST', '/rest/v1/trusted_contacts')[0]).toMatchObject({ phone: saved, is_emergency: true });
      expect(sent('PATCH', '/rest/v1/customer_profiles')[0]).toMatchObject({ emergency_contact: { phone: saved } });
    });
  });

  it('gift by phone', async () => {
    await renderScreen(WalletGiftPage);
    await press(getButton(tr('gift.by_phone')));
    await typeInto(getField('+53XXXXXXXX'), '612345678');
    await press(getButton(tr('gift.search')));
    expect(screenText()).toContain(tr(INVALID));
    expect(sent('POST', '/rest/v1/rpc/find_user_by_phone')).toHaveLength(0);

    await typeInto(getField('+53XXXXXXXX'), '+34 612 345 678');
    await press(getButton(tr('gift.search')));
    await waitFor(() => expect(screenText()).toContain('Luis Pérez'));
    expect(sent('POST', '/rest/v1/rpc/find_user_by_phone')).toEqual([{ p_phone: '+34612345678' }]);
  });
});
