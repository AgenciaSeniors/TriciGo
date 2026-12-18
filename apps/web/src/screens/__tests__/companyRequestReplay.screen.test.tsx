import type { ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { companyApplicant, companyRequestServer } from '@tricigo/screen-test/corporateRequest';
import { getButton, getField, isDisabled, press, renderScreen, typeInto, waitFor } from '@tricigo/screen-test/dom';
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

describe.each([
  { route: '/empresas/registro', Page: Registration, name: 'Ej: Hotel Habana Libre' },
  { route: '/profile/corporate', Page: Corporate, name: 'Ej: Hotel Palmares S.A.' },
])('Company request at $route', ({ Page, name }) => {
  const send = () => getButton('Enviar solicitud');

  async function retry(loss: 'before' | 'after') {
    const server = await companyRequestServer(loss);
    await renderScreen(Page);
    await typeInto(await waitFor(() => getField(name)), 'Empresa de prueba');
    await press(getButton('Turismo'));
    await press(getButton('1 – 10'));
    await typeInto(getField('+53 5XXXXXXX o 6XXXXXXX'), '+5350000273');
    await press(send());
    await waitFor(() => expect(server.submissions()).toHaveLength(1));
    await waitFor(() => expect(isDisabled(send())).toBe(false));
    expect(getField(name).value).toBe('Empresa de prueba');
    expect(server.submissions()[0]!.body).toMatchObject({ p_expected_user_id: companyApplicant });
    expect(server.committed).toHaveLength(loss === 'before' ? 0 : 1);
    await press(send());
    await waitFor(() => expect(server.submissions()).toHaveLength(2));
    expect(server.submissions()[1]!.body).toEqual(server.submissions()[0]!.body);
    expect(server.writes()).toEqual(server.submissions());
    return server.committed;
  }

  it('creates one account when the first attempt never committed', async () => {
    expect(await retry('before')).toHaveLength(1);
  });

  // Enable permanently with the idempotent server contract. See the TG-273 plan.
  it.runIf(process.env.TG273_REPLAY === '1')('keeps one account when the response is lost after commit', async () => {
    expect(await retry('after')).toHaveLength(1);
  });
});
