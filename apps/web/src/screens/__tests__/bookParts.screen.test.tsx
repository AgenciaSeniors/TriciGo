// What is under the booking form, and an invite to split a fare (TG-18): real links and buttons,
// texts in the page's language, and one answer per tap.
import type { ReactNode } from 'react';
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { i18n } from '@tricigo/i18n/web';
import { flush, getButton, press, renderScreen, screenText, waitFor } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase, json, restRowsResponse, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';

vi.mock('next/link', () => ({
  default: ({ href, children, ...rest }: { href: string; children?: ReactNode }) => <a href={href} {...rest}>{children}</a>,
}));

import { HomeDashboard } from '@/components/HomeDashboard';
import { SplitInviteBanner } from '@/components/SplitInviteBanner';

const ME = '44444444-4444-4444-8444-444444444444';
const INVITE = {
  id: '55555555-5555-4555-8555-555555555555', ride_id: '33333333-3333-4333-8333-333333333333', share_pct: 50,
  invited_by: '11111111-1111-4111-8111-111111111111', inviter_name: 'Ana Prueba', created_at: '2026-12-06T21:00:00Z',
  ride_status: 'accepted', pickup_address: 'Capitolio, La Habana', dropoff_address: 'Hotel Nacional, La Habana', estimated_fare_trc: 2000,
};
const news = (id: string, title_es: string, cta_url: string | null) =>
  ({ id, title_es, body_es: 'Detalle', image_url: null, cta_label_es: 'Ver más', cta_url, priority: 0, city_id: null });

let backend: FakeSupabase;
const picks = { rebook: vi.fn(), service: vi.fn(), promo: vi.fn() };

beforeEach(() => {
  Object.values(picks).forEach((f) => f.mockReset());
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  backend.onPath('/rest/v1/rpc/', () => json(null));
});
afterEach(async () => { await i18n.changeLanguage('es'); });

const openDashboard = () => renderScreen(HomeDashboard, { userId: ME, onRebook: picks.rebook, onSelectService: picks.service, onApplyPromo: picks.promo });

describe('under the booking form', () => {
  it('an announcement is a link where it opens a page, a button where it picks a service, and plain where it opens nothing', async () => {
    backend.onPath('/rest/v1/home_announcements', (req) => restRowsResponse(req, [
      news('a', 'Tu saldo', '/(tabs)/wallet'), news('b', 'Envía un paquete', '/(tabs)?service=mensajeria'),
      news('c', 'Más noticias', 'https://example.com/n'), news('d', 'Feliz año', null),
    ]));
    await openDashboard();
    await waitFor(() => expect(screenText()).toContain('Feliz año'));
    const card = (title: string) => Array.from(document.querySelectorAll('.home-card')).find((c) => c.textContent?.includes(title))!;
    expect([card('Tu saldo').tagName, card('Tu saldo').getAttribute('href')]).toEqual(['A', '/wallet']);
    expect([card('Más noticias').getAttribute('target'), card('Más noticias').getAttribute('rel')]).toEqual(['_blank', 'noopener noreferrer']);
    expect(card('Envía un paquete').tagName).toBe('BUTTON');
    await press(card('Envía un paquete') as HTMLElement);
    expect(picks.service).toHaveBeenCalledWith('mensajeria');
    // Nothing to open: no button, and no text that promises one.
    expect(card('Feliz año').tagName).toBe('DIV');
    expect(card('Feliz año').textContent).not.toContain('Ver más');
  });

  it.each([
    ['es', '20% de descuento', '1,500 CUP de descuento', 'Hasta 5 de enero', 'Usar el código HAB20'],
    ['en', '20% off', '1,500 CUP off', 'Until January 5', 'Use code HAB20'],
    ['pt', '20% de desconto', '1,500 CUP de desconto', 'Até 5 de janeiro', 'Usar o código HAB20'],
  ])('a promotion says in %s what it takes off, until when and its code', async (lang, percent, fixed, until, use) => {
    await i18n.changeLanguage(lang);
    // 03:30 UTC on the 6th is still the 5th in Cuba.
    backend.onPath('/rest/v1/rpc/get_active_promotions', () => json([
      { id: '1', code: 'HAB20', title_es: null, discount_percent: 20, discount_fixed_cup: null, valid_until: '2027-01-06T03:30:00Z' },
      { id: '2', code: 'MENOS', title_es: null, discount_percent: null, discount_fixed_cup: 1500, valid_until: 'not a date' },
    ]));
    await openDashboard();
    await waitFor(() => expect(screenText()).toContain(percent));
    for (const text of [fixed, until, use]) expect(screenText()).toContain(text);
    await press(getButton(`${percent}${until}${use}`));
    expect(picks.promo).toHaveBeenCalledWith('HAB20');
  });
});

describe('an invite to split a fare', () => {
  it('says who invites, and answers once for two taps', async () => {
    backend.onPath('/rest/v1/rpc/get_my_split_invites', () => json([INVITE]));
    let answer!: (r: Response) => void;
    backend.onPath('/rest/v1/ride_splits', () => new Promise<Response>((resolve) => { answer = resolve; }));
    await renderScreen(SplitInviteBanner, { userId: ME });
    await waitFor(() => expect(screenText()).toContain('Invitado por Ana Prueba'));
    expect(screenText()).toContain('Tu parte: 50%');
    const accept = getButton('Aceptar');
    const decline = getButton('Rechazar');
    await act(async () => { accept.click(); accept.click(); decline.click(); });
    await flush();
    expect(backend.requests.filter((r) => r.path.startsWith('/rest/v1/ride_splits'))).toHaveLength(1);
    expect(backend.requests.filter((r) => r.path.includes('decline_split_invite'))).toHaveLength(0);
    answer(json([{ id: INVITE.id }]));
    await waitFor(() => expect(screenText()).toContain('Aceptaste dividir la tarifa'));
  });
});
