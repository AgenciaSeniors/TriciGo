// "Disputar viaje" and "Reportar objeto perdido" (/rides/[id]/dispute and /lost-item): what is
// missing, what failed and how to try again (TG-18).
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { flush, getButton, getField, isDisabled, press, queryAllButtons, renderScreen, screenText, typeInto, waitFor } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase, json, restRowsResponse, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';

const RIDE_ID = '33333333-3333-4333-8333-333333333333';
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn() }),
  useParams: () => ({ id: RIDE_ID }),
}));
vi.mock('next/link', () => ({ default: ({ href, children }: { href: string; children?: ReactNode }) => <a href={href}>{children}</a> }));

import DisputePage from '@/app/rides/[id]/dispute/page';
import LostItemPage from '@/app/rides/[id]/lost-item/page';

const rider = (key: string, options = {}) => tr(key, { ns: 'rider', ...options });
const web = (key: string, options = {}) => tr(key, { ns: 'web', ...options });
const alertText = () => document.querySelector('[role="alert"]')?.textContent ?? null;

let backend: FakeSupabase;
/** The reports the ride already has, or `null` while that read fails. */
let reports: Record<string, unknown>[] | null;

const FORMS = [
  { name: 'dispute', Page: DisputePage, table: 'ride_disputes', field: 'dispute.description_label', send: 'dispute.submit', sent: 'dispute.submitted', exists: 'dispute.dispute_exists' },
  { name: 'lost item', Page: LostItemPage, table: 'lost_items', field: 'lost_found.description_label', send: 'lost_found.submit', sent: 'lost_found.submitted', exists: 'lost_found.already_reported' },
] as const;

beforeEach(async () => {
  reports = [];
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  backend.onPath('/rest/v1/rpc/', () => json(null));
  backend.onPath('/rest/v1/feature_flags', () => json({ value: true }));
  backend.onPath('/rest/v1/rides', (req) => restRowsResponse(req, [{
    id: RIDE_ID, customer_id: '11111111-1111-4111-8111-111111111111', status: 'completed',
    driver_id: '22222222-2222-4222-8222-222222222222', completed_at: '2026-12-19T12:00:00Z',
  }]));
  backend.onPath('/rest/v1/rpc/get_finished_ride_driver', () => json([{ driver_user_id: '55555555-5555-4555-8555-555555555555', driver_display_name: 'Carlos' }]));
  for (const { table } of FORMS) {
    backend.onPath(`/rest/v1/${table}`, (req) => (req.method !== 'GET' ? restRowsResponse(req, [{ id: 'new' }]) : reports ? restRowsResponse(req, reports) : json({ message: 'down' }, { status: 503 })));
  }
  await backend.signIn({ id: '11111111-1111-4111-8111-111111111111' });
});
afterEach(() => vi.unstubAllGlobals());

const choose = async (name: string) => {
  if (name === 'dispute') await act(async () => { document.querySelector<HTMLInputElement>('input[value="wrong_fare"]')!.click(); });
  else await press([...document.querySelectorAll<HTMLButtonElement>('button[aria-pressed]')].find((b) => b.textContent?.includes(rider('lost_found.category_bag')))!);
};
const sentOf = (table: string) => backend.requests.filter((r) => r.path.startsWith(`/rest/v1/${table}`) && r.method === 'POST');

describe.each(FORMS)('web $name form', ({ name, Page, table, field, send, sent, exists }) => {
  it('does not open the form when it could not check the reports of the ride, and tries again', async () => {
    reports = null;
    await renderScreen(Page);
    await waitFor(() => expect(alertText()).toBe(web('ride_detail.error_loading')));
    expect(queryAllButtons(rider(send))).toHaveLength(0);
    reports = [{ id: 'old', status: 'open' }];
    await press(getButton(tr('retry')));
    await waitFor(() => expect(screenText()).toContain(rider(exists)));
  });

  it('says what is missing, then sends one report for two taps', async () => {
    await renderScreen(Page);
    await waitFor(() => getField(rider(field)));
    const button = getButton(rider(send));
    expect(isDisabled(button)).toBe(true);
    const said = () => document.getElementById(button.getAttribute('aria-describedby') ?? '')?.textContent ?? null;
    const both = said();
    expect(both).toBeTruthy();
    await choose(name);
    expect(said()).not.toBe(both);
    await typeInto(getField(rider(field)), 'Mochila azul');
    expect(said()).toBeNull();
    expect(isDisabled(button)).toBe(false);
    await act(async () => { button.click(); button.click(); });
    await waitFor(() => expect(document.querySelector('[role="status"]')?.textContent).toContain(rider(sent)));
    expect(sentOf(table)).toHaveLength(1);
  });

  it('keeps what was written and says it when the report does not go out', async () => {
    await renderScreen(Page);
    await waitFor(() => getField(rider(field)));
    await choose(name);
    await typeInto(getField(rider(field)), 'Mochila azul');
    backend.onPath(`/rest/v1/${table}`, () => { throw new TypeError('Failed to fetch'); });
    await press(getButton(rider(send)));
    await waitFor(() => expect(alertText()).toBeTruthy());
    expect((getField(rider(field)) as HTMLTextAreaElement).value).toBe('Mochila azul');
    expect(isDisabled(getButton(rider(send)))).toBe(false);
  });
});

describe.each(FORMS)('web $name, sent twice because the first answer was lost', ({ name, Page, table, field, send, exists }) => {
  it('shows the report the ride already has, instead of a refusal', async () => {
    await renderScreen(Page);
    await waitFor(() => getField(rider(field)));
    await choose(name);
    await typeInto(getField(rider(field)), 'Mochila azul');
    const saved = [{ id: 'first', status: 'open' }];
    backend.onPath(`/rest/v1/${table}`, (req) => {
      if (req.method === 'GET') return restRowsResponse(req, saved);
      return json({ code: '23505', message: 'duplicate key value violates unique constraint' }, { status: 409 });
    });
    await press(getButton(rider(send)));
    await waitFor(() => expect(screenText()).toContain(rider(exists)));
    expect(screenText()).not.toContain(tr('errors.duplicate_record'));
    expect(queryAllButtons(rider(send))).toHaveLength(0);
  });
});

describe('another account signs in with the form open', () => {
  it.each(FORMS)('$name: what the first one wrote does not reach the second', async ({ name, Page, field }) => {
    await renderScreen(Page);
    await waitFor(() => getField(rider(field)));
    await choose(name);
    await typeInto(getField(rider(field)), 'Mochila azul');
    await act(async () => { await backend.signIn({ id: '99999999-1111-4111-8111-111111111111' }); });
    await waitFor(() => expect((document.querySelector('textarea') as HTMLTextAreaElement | null)?.value ?? '').toBe(''));
    expect(document.querySelector('input:checked, button[aria-pressed="true"]')).toBeNull();
  });
});

describe('photos of a dispute', () => {
  it('names each photo and takes out the one that was asked', async () => {
    vi.stubGlobal('createImageBitmap', () => Promise.reject(new Error('no canvas')));
    let n = 0;
    const urls = { create: URL.createObjectURL, revoke: URL.revokeObjectURL };
    URL.createObjectURL = () => `blob:photo-${++n}`;
    URL.revokeObjectURL = vi.fn();
    try {
      await renderScreen(DisputePage);
      const input = await waitFor(() => { const i = document.querySelector<HTMLInputElement>('input[type="file"]'); expect(i).not.toBeNull(); return i!; });
      Object.defineProperty(input, 'files', { value: [1, 2].map((i) => new File(['x'], `${i}.png`, { type: 'image/png' })), configurable: true });
      await act(async () => { input.dispatchEvent(new Event('change', { bubbles: true })); });
      await waitFor(() => expect(document.querySelectorAll('img')).toHaveLength(2));
      await press(getButton(web('ride_help.remove_photo', { n: 1 })));
      await flush();
      expect([...document.querySelectorAll('img')].map((i) => i.getAttribute('src'))).toEqual(['blob:photo-2']);
    } finally {
      URL.createObjectURL = urls.create;
      URL.revokeObjectURL = urls.revoke;
    }
  });
});
