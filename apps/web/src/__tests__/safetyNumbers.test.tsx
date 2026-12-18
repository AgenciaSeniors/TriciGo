import { describe, expect, it, vi } from 'vitest';
import { renderScreen, waitFor } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import SafetyPage from '../app/profile/safety/page';

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn() }) }));

// These numbers are supplied by TG-116; this test makes no external calls.
describe('web emergency numbers', () => {
  it('names the three services and links each to the matching telephone number', async () => {
    const backend = installFakeSupabase();
    backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
    await backend.signIn({ id: '11111111-1111-4111-8111-111111111111' });
    await renderScreen(SafetyPage);
    await waitFor(() => expect(document.querySelector('a[href="tel:106"]')?.textContent).toBe('Policía · 106'), 2000);
    expect(document.querySelector('a[href="tel:104"]')?.textContent).toBe('Ambulancia · 104');
    expect(document.querySelector('a[href="tel:105"]')?.textContent).toBe('Bomberos · 105');
  });
});
