// TG-35: a top-up paid in person goes through support, from the recharge of the web wallet.
import { act, type ReactNode } from 'react';
import { beforeEach, expect, it, vi } from 'vitest';
import { flush, getByText, renderScreen, waitFor } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase, json, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => '/wallet',
}));
vi.mock('next/link', () => ({
  default: ({ href, children }: { href: string; children?: ReactNode }) => <a href={href}>{children}</a>,
}));

const RIDER = { id: '11111111-1111-4111-8111-111111111111', phone: '+5350000001', email: null };
vi.mock('@/app/providers', () => ({
  useAuth: () => ({ user: RIDER, isAuthenticated: true, isLoading: false, signOut: async () => undefined }),
}));

import WalletPage from '@/app/wallet/page';

let backend: FakeSupabase;
beforeEach(async () => {
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  backend.onPath('/rest/v1/rpc/', () => json(null));
  backend.onPath('/rest/v1/rpc/get_support_contact', () => json({ phone: '+5350000099' }));
  await backend.signIn(RIDER);
});

it('links to the WhatsApp of support with the message written', async () => {
  await renderScreen(WalletPage);
  await waitFor(() => getByText(tr('wallet.recharge_support_link')), 15000);
  await flush();
  expect(getByText(tr('wallet.recharge_support_link')).closest('a')!.getAttribute('href')).toBe(
    `https://wa.me/5350000099?text=${encodeURIComponent(tr('wallet.recharge_in_person_message'))}`);
});

const linked = () => getByText(tr('wallet.recharge_support_link')).closest('a')!.getAttribute('href')!;
const toPhone = (digits: string) => `https://wa.me/${digits}?text=${encodeURIComponent(tr('wallet.recharge_in_person_message'))}`;
const open = async () => {
  await renderScreen(WalletPage);
  await waitFor(() => expect(linked()).toBe(toPhone('5350000099')), 15000);
};

it.each([
  ['the tab', () => document.dispatchEvent(new Event('visibilitychange'))],
  ['the connection', () => window.dispatchEvent(new Event('online'))],
])('goes to the operator of the new shift when %s comes back', async (_what, comeBack) => {
  await open();
  backend.onPath('/rest/v1/rpc/get_support_contact', () => json({ phone: '+5350000077' }));
  await act(async () => { comeBack(); });
  await waitFor(() => expect(linked()).toBe(toPhone('5350000077')));
});

it('a slow answer of the shift before does not come back, and out of reach it stays', async () => {
  await open();
  let late!: (response: Response) => void;
  backend.onPath('/rest/v1/rpc/get_support_contact', () => new Promise<Response>((resolve) => { late = resolve; }));
  await act(async () => { window.dispatchEvent(new Event('online')); });
  await waitFor(() => expect(late).toBeTruthy());
  backend.onPath('/rest/v1/rpc/get_support_contact', () => json({ phone: '+5350000077' }));
  await act(async () => { window.dispatchEvent(new Event('online')); });
  await waitFor(() => expect(linked()).toBe(toPhone('5350000077')));
  await act(async () => late(json({ phone: '+5350000099' })));
  await flush();
  expect(linked()).toBe(toPhone('5350000077'));
  window.localStorage.clear();
  backend.onPath('/rest/v1/rpc/get_support_contact', () => json({ message: 'x' }, { status: 503 }));
  await act(async () => { window.dispatchEvent(new Event('online')); });
  await flush();
  expect(linked()).toBe(toPhone('5350000077'));
});
