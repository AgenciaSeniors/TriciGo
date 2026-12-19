// TG-273: a company request whose response is lost after the server committed
// must not create a second company, on either web route. Both routes share one
// request id per owner in localStorage and recover a committed request on
// remount through the owner-only receipt lookup (00793).
import type { ComponentType, ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  companyApplicant,
  companyKeyedRequestPath,
  companyRequestServer,
  type CompanyRequestServerOptions,
} from '@tricigo/screen-test/corporateRequest';
import { getButton, getField, isDisabled, press, renderScreen, screenText, typeInto, waitFor } from '@tricigo/screen-test/dom';
import { tr } from '@tricigo/screen-test/i18n';
import Registration from '@/app/empresas/registro/page';
import Corporate from '@/app/profile/corporate/page';

const router = vi.hoisted(() => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn(), refresh: vi.fn(), prefetch: vi.fn() }));
vi.mock('next/navigation', () => ({
  useRouter: () => router,
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => '/',
}));
vi.mock('next/link', () => ({
  default: ({ href, children }: { href: string; children?: ReactNode }) => <a href={href}>{children}</a>,
}));

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const storageKey = `tricigo:corporate-request:${companyApplicant}`;
const send = () => getButton('Enviar solicitud');

beforeEach(() => {
  window.localStorage.clear();
});

const routes = [
  { route: '/empresas/registro', Page: Registration as ComponentType, name: 'Ej: Hotel Habana Libre' },
  { route: '/profile/corporate', Page: Corporate as ComponentType, name: 'Ej: Hotel Palmares S.A.' },
];

async function fillAndSend(name: string) {
  await typeInto(await waitFor(() => getField(name)), 'Empresa de prueba');
  await press(getButton('Turismo'));
  await press(getButton('1 – 10'));
  await typeInto(getField('+53 5XXXXXXX o 6XXXXXXX'), '+5350000273');
  await press(send());
}

describe.each(routes)('Company request at $route', ({ Page, name }) => {
  async function firstAttempt(loss: 'before' | 'after' | 'none', options?: CompanyRequestServerOptions) {
    const server = await companyRequestServer(loss, options);
    const screen = await renderScreen(Page);
    await fillAndSend(name);
    await waitFor(() => expect(server.submissions()).toHaveLength(1));
    return { ...server, screen };
  }

  async function retry(loss: 'before' | 'after') {
    const server = await firstAttempt(loss);
    await waitFor(() => expect(isDisabled(send())).toBe(false));
    expect(getField(name).value).toBe('Empresa de prueba');
    expect(server.submissions()[0]!.body).toMatchObject({ p_expected_user_id: companyApplicant });
    expect(server.committed).toHaveLength(loss === 'before' ? 0 : 1);
    await press(send());
    await waitFor(() => expect(server.submissions()).toHaveLength(2));
    expect(server.committed).toHaveLength(1);
    expect(server.submissions()[1]!.body).toEqual(server.submissions()[0]!.body);
    expect(server.writes()).toEqual(server.submissions());
    return server;
  }

  it('creates one account when the first attempt never committed', async () => {
    await retry('before');
  });

  it('keeps one account when the response is lost after commit', async () => {
    const server = await retry('after');
    expect(server.committed).toHaveLength(1);
    const [key] = server.requestKeys();
    expect(key).toMatch(UUID_RE);
    expect(server.requestKeys()).toEqual([key, key]);
    expect(server.submissions().every(req => req.path.startsWith(companyKeyedRequestPath))).toBe(true);
  });

  it('recovers a committed request on remount instead of sending it again', async () => {
    const server = await firstAttempt('after');
    await waitFor(() => expect(isDisabled(send())).toBe(false));
    await server.screen.unmount();
    await renderScreen(Page);
    await waitFor(() => expect(server.lookups()).toHaveLength(1));
    expect(server.lookups()[0]!.body).toEqual({ p_request_id: server.requestKeys()[0] });
    await waitFor(() => expect(window.localStorage.getItem(storageKey)).toBeNull());
    expect(server.submissions()).toHaveLength(1);
    expect(server.committed).toHaveLength(1);
  });

  it('does not send when the request id cannot be stored', async () => {
    const server = await companyRequestServer('none');
    await renderScreen(Page);
    const blocked = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('QuotaExceededError'); });
    try {
      await fillAndSend(name);
      await waitFor(() => expect(screenText()).toContain(tr('web:corporate_request.storage_failed')));
      expect(server.submissions()).toHaveLength(0);
      expect(getField(name).value).toBe('Empresa de prueba');
    } finally {
      blocked.mockRestore();
    }
  });

  it('keeps the draft and never falls back to the unkeyed function when the keyed one is missing', async () => {
    const server = await firstAttempt('none', { keyedUnavailable: true });
    await waitFor(() => expect(isDisabled(send())).toBe(false));
    expect(server.submissions()[0]!.path.startsWith(companyKeyedRequestPath)).toBe(true);
    expect(server.committed).toHaveLength(0);
    expect(getField(name).value).toBe('Empresa de prueba');
    expect(window.localStorage.getItem(storageKey)).not.toBeNull();
  });
});

it('shares the pending request between the two web routes', async () => {
  const server = await companyRequestServer('after');
  const first = await renderScreen(Registration);
  await fillAndSend('Ej: Hotel Habana Libre');
  await waitFor(() => expect(server.submissions()).toHaveLength(1));
  await waitFor(() => expect(isDisabled(send())).toBe(false));
  await first.unmount();
  await renderScreen(Corporate);
  await waitFor(() => expect(server.lookups()).toHaveLength(1));
  expect(server.lookups()[0]!.body).toEqual({ p_request_id: server.requestKeys()[0] });
  expect(server.submissions()).toHaveLength(1);
  expect(server.committed).toHaveLength(1);
});

it('shows the sent state on /empresas/registro after recovering a lost response', async () => {
  const server = await companyRequestServer('after');
  const first = await renderScreen(Registration);
  await fillAndSend('Ej: Hotel Habana Libre');
  await waitFor(() => expect(server.submissions()).toHaveLength(1));
  await waitFor(() => expect(isDisabled(send())).toBe(false));
  await first.unmount();
  await renderScreen(Registration);
  await waitFor(() => expect(screenText()).toContain(tr('web:company_signup.sent_title')));
  expect(server.submissions()).toHaveLength(1);
});
