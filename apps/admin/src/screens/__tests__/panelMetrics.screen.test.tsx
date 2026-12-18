import { beforeEach, describe, expect, it, vi } from 'vitest';
import { flush, getButton, press, renderScreen, screenText, selectOption, waitFor } from '@tricigo/screen-test/dom';
import { installFakeSupabase, json, type FakeRequest, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import * as clock from '@tricigo/api/serverClock';
import { i18n } from '@tricigo/i18n';
import FunnelPage from '@/app/funnel/page';

vi.setConfig({ testTimeout: 30_000 });
vi.mock('@/lib/panelRole', () => ({ usePanelRole: () => ({ role: 'admin', loading: false }) }));
let backend: FakeSupabase;
let fail = false;
let reply: (req: FakeRequest) => Response;
let activeRows: typeof rows;
const rows = [
  { id: '1', created_at: '2026-12-14T12:00:00.000Z', accepted_at: '2026-12-14T12:01:00.000Z', status: 'completed', estimated_fare_cup: 100, dispatch_round: 1, customer_is_test: false },
  { id: '2', created_at: '2026-11-01T12:00:00.000Z', accepted_at: '2026-12-14T13:00:00.000Z', status: 'canceled', estimated_fare_cup: 100, dispatch_round: 1, customer_is_test: false },
];
beforeEach(() => {
  vi.spyOn(clock, 'serverNowMs').mockReturnValue(Date.parse('2026-12-15T04:00:00Z'));
  fail = false;
  activeRows = rows;
  backend = installFakeSupabase();
  reply = req => {
    if (fail) return json({ message: 'Unavailable fixture' }, { status: 500 });
    const query = new URL(req.path, 'https://fixture.invalid').searchParams;
    let matches = activeRows.slice();
    for (const [key, value] of query) {
      const field = (row: typeof rows[number]) => row[key as keyof typeof row];
      if (value.startsWith('gte.')) matches = matches.filter(r => String(field(r) ?? '') >= value.slice(4));
      if (value.startsWith('lt.')) matches = matches.filter(r => String(field(r) ?? '') < value.slice(3));
      if (value.startsWith('gt.')) matches = matches.filter(r => Number(field(r)) > Number(value.slice(3)));
      if (value.startsWith('eq.')) matches = matches.filter(r => String(field(r)) === value.slice(3));
      if (value.startsWith('in.')) matches = matches.filter(r => value.slice(4, -1).split(',').includes(String(field(r))));
    }
    return req.method === 'HEAD'
      ? new Response(null, { headers: { 'Content-Range': `*/${matches.length}` } }) : json(matches);
  };
  backend.onPath('/rest/v1/panel_rides', reply);
});

describe('coherent panel funnel', () => {
  it('includes a canceled recorded acceptance from an older creation and uses one ratio in both views', async () => {
    await renderScreen(FunnelPage);
    await waitFor(() => expect(screenText()).toContain('50.0%'));
    expect(document.body.textContent?.match(/50\.0%/g)).toHaveLength(2);
    const acceptance = backend.requests.filter(r => decodeURIComponent(r.path).includes('accepted_at=gte.'));
    expect(acceptance.length).toBeGreaterThan(0);
    expect(acceptance.every(r => !decodeURIComponent(r.path).includes('created_at='))).toBe(true);
    expect(screenText()).toContain('Aceptaciones registradas');
    expect(screenText()).not.toContain('sesiones');
    expect(screenText()).toContain('No disponible');
  });

  it('offers a seven-date Havana cohort with an exclusive upper bound', async () => {
    await renderScreen(FunnelPage);
    const select = document.querySelector('select');
    expect(select).not.toBeNull();
    await selectOption(select!, '7');
    await waitFor(() => expect(backend.requests.some(r => decodeURIComponent(r.path).includes('created_at=gte.2026-12-09T04:00:00.000Z'))).toBe(true));
    expect(backend.requests.filter(r => decodeURIComponent(r.path).includes('2026-12-09T04:00:00.000Z')).every(r => decodeURIComponent(r.path).includes('lt.2026-12-16T04:00:00.000Z'))).toBe(true);
    expect(screenText()).toContain('2026-12-09');
  });

  it('shows an error instead of zero on a failed count and retries', async () => {
    fail = true;
    await renderScreen(FunnelPage);
    await waitFor(() => expect(screenText()).toContain('Unavailable fixture'));
    fail = false;
    await press(getButton('Reintentar'));
    await waitFor(() => expect(screenText()).toContain('50.0%'));
    expect(screenText()).not.toContain('Unavailable fixture');
  });

  it('ignores a slow 30-date response after selecting seven dates', async () => {
    const pending: (() => void)[] = [];
    backend.onPath('/rest/v1/panel_rides', req => {
      if (decodeURIComponent(req.path).includes('gte.2026-11-16T04:00:00.000Z')) {
        return new Promise<Response>(resolve => pending.push(() => resolve(new Response(null, { headers: { 'Content-Range': '*/0' } }))));
      }
      return reply(req);
    });
    await renderScreen(FunnelPage);
    await waitFor(() => expect(pending).toHaveLength(8));
    await selectOption(document.querySelector('select')!, '7');
    await waitFor(() => expect(screenText()).toContain('50.0%'));
    for (const release of pending) release();
    await flush();
    await waitFor(() => expect(screenText()).toContain('50.0%'));
    expect(document.querySelector('select')!.value).toBe('7');
  });

  it('does not hide recorded acceptances when there are no new requests', async () => {
    activeRows = rows.map(row => ({ ...row, created_at: '2026-11-01T12:00:00.000Z' }));
    await renderScreen(FunnelPage);
    await waitFor(() => expect(screenText()).toContain('50.0%'));
    expect(document.querySelector('[data-funnel-step="requests"]')?.textContent).toContain('0');
    expect(document.querySelector('[data-funnel-step="accepted"]')?.textContent).toContain('2');
  });

  it.each([
    ['en', 'Recorded acceptances', 'Choose the period', 'of recorded acceptances'],
    ['pt', 'Aceitações registradas', 'Escolha o período', 'das aceitações registradas'],
  ])('renders translated cohorts and controls in %s', async (language, acceptance, period, denominator) => {
    await i18n.changeLanguage(language);
    try {
      await renderScreen(FunnelPage);
      await waitFor(() => expect(screenText()).toContain('50.0%'));
      expect(screenText()).toContain(acceptance);
      expect(screenText()).toContain(period);
      expect(screenText()).toContain(denominator);
      expect(screenText()).not.toContain('metrics.');
    } finally { await i18n.changeLanguage('es'); }
  });

});
