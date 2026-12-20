// TG-14, item 8: change a single setting on a single web contact.
// The real service talks only to the synthetic HTTP handler below.
import type { ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { press, renderScreen, screenText, waitFor } from '@tricigo/screen-test/dom';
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
  const inputs = [...document.querySelectorAll<HTMLInputElement>('input[role="switch"]')]
    .filter((input) => input.getAttribute('aria-label') === tr(label));
  expect(inputs).toHaveLength(2);
  return inputs;
}

function expectSettings(autoShare: boolean, emergency: boolean) {
  expect(switches('web.auto_share_trip').map((el) => el.checked)).toEqual([true, autoShare]);
  expect(switches('web.mark_emergency').map((el) => el.checked)).toEqual([false, emergency]);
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
});
