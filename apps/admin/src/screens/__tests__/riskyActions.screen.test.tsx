// ============================================================
// Panel: switches that change the service ask first and say what happens, nothing risky comes
// chosen, and a row only offers the actions its state allows (TG-140).
// ============================================================

import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { ComponentType, ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  advance,
  getButton,
  getField,
  getSelect,
  isDisabled,
  press,
  queryAllButtons,
  renderScreen,
  screenText,
  selectOption,
  typeInto,
  waitFor,
} from '@tricigo/screen-test/dom';
import {
  installFakeSupabase,
  json,
  restRowsResponse,
  type FakeRequest,
  type FakeSupabase,
} from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';

vi.mock('next/link', () => ({
  default: ({ href, children }: { href: string; children?: ReactNode }) => <a href={href}>{children}</a>,
}));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  usePathname: () => '/',
  useSearchParams: () => new URLSearchParams(),
}));
const panel = vi.hoisted(() => ({ role: 'super_admin' }));
vi.mock('@/lib/panelRole', () => ({ usePanelRole: () => ({ role: panel.role, loading: false }) }));
vi.mock('@/lib/useAdminUser', () => ({
  useAdminUser: () => ({ user: null, userId: 'admin-1', email: 'a@example.com', loading: false }),
}));

import WeatherPage from '@/app/settings/weather/page';
import FeatureFlagsPage from '@/app/settings/feature-flags/page';
import ExchangeRatePage from '@/app/settings/exchange-rate/page';
import MotoDeportivaPage from '@/app/moto-deportiva/page';
import TeamPage from '@/app/equipo/page';
import GiftsPage from '@/app/wallet/gifts/page';
import ReferralsPage from '@/app/referrals/page';
import IncidentsPage from '@/app/incidents/page';
import FraudPage from '@/app/fraud/page';
import QuestsPage from '@/app/quests/page';
import ReviewsPage from '@/app/reviews/page';
import { AdminToastProvider } from '@/components/ui/AdminToast';

const open = (Screen: ComponentType) =>
  renderScreen(() => (
    <AdminToastProvider>
      <Screen />
    </AdminToastProvider>
  ));
const at = (key: string, options: Record<string, unknown> = {}) => tr(key, { ns: 'admin', ...options });
const dialog = () => document.querySelector<HTMLElement>('[role="dialog"]');
/** The buttons of the table row that contains `text` (the phone cards repeat them). */
const rowButtons = (text: string) => {
  const row = Array.from(document.querySelectorAll('tbody tr')).find((r) => r.textContent!.includes(text));
  if (!row) throw new Error(`no row with ${text}: ${document.body.textContent}`);
  return Array.from(row.querySelectorAll('button')).map((b) => b.textContent);
};

let backend: FakeSupabase;
let writes: FakeRequest[];
const table = (path: string, rows: unknown[]) =>
  backend.onPath(path, (req) => {
    if (req.method === 'GET' || req.method === 'HEAD') return restRowsResponse(req, rows);
    writes.push(req);
    return new Response(null, { status: 204 });
  });

beforeEach(async () => {
  panel.role = 'super_admin';
  writes = [];
  backend = installFakeSupabase();
  table('/rest/v1/', []);
  await backend.signIn({ id: 'admin-1' });
});

describe('switches', () => {
  it('weather: "Desactivar" explains the effect and writes only after confirming', async () => {
    table('/rest/v1/platform_config', [{ key: 'weather_surge_enabled', value: 'true' }]);
    // It reads the weather of each area through a function: a POST, but not a write.
    backend.onPath('/rest/v1/rpc/get_area_weather_status', () => json([]));
    await open(WeatherPage);
    await press(getButton('Desactivar'));
    expect(writes).toHaveLength(0);
    expect(dialog()!.textContent).toContain(at('weather.disable_confirm'));
    await press(dialog()!.querySelectorAll('button')[1]!);
    expect(writes.map((w) => w.body)).toEqual([{ key: 'weather_surge_enabled', value: 'false' }]);
  });

  it('feature flags: the switch asks first', async () => {
    table('/rest/v1/feature_flags', [{ id: 'f-1', key: 'kyc_enabled', value: true, description: 'Pide identidad' }]);
    await open(FeatureFlagsPage);
    await press(document.querySelector<HTMLElement>('[role="switch"]')!);
    expect(writes).toHaveLength(0);
    expect(dialog()!.textContent).toContain(at('feature_flags.turn_off_title', { key: 'kyc_enabled' }));
    expect(dialog()!.textContent).toContain('Pide identidad');
    await press(getButton(at('feature_flags.turn_off')));
    expect(writes).toHaveLength(1);
    expect(writes[0]!.body).toMatchObject({ value: false });
  });

  it('exchange rate: shows how much it moves and what it changes before saving', async () => {
    table('/rest/v1/exchange_rates', [
      { id: 'x-1', usd_cup_rate: 600, source: 'eltoque_api', fetched_at: new Date().toISOString(), is_current: true },
    ]);
    await open(ExchangeRatePage);
    await typeInto(document.querySelector<HTMLInputElement>('input[type="number"]')!, '660');
    await press(getButton(at('exchange_rate.set_rate')));
    expect(writes).toHaveLength(0);
    expect(dialog()!.textContent).toContain('1 USD pasa de 600 a 660 CUP (+10 %)');
    expect(dialog()!.textContent).toContain(at('exchange_rate.confirm_effect'));
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      await press(getButton(at('exchange_rate.confirm_button')));
      expect(writes.map((w) => w.body)).toMatchObject([{ p_source: 'manual', p_usd_cup_rate: 660 }]);
      expect(screenText()).toContain(at('exchange_rate.rate_saved'));
      await advance(2999);
      expect(screenText()).toContain(at('exchange_rate.rate_saved'));
      await advance(1);
      expect(screenText()).not.toContain(at('exchange_rate.rate_saved'));
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it('exchange rate: only a super admin is offered to change it (00866)', async () => {
    table('/rest/v1/exchange_rates', [
      { id: 'x-1', usd_cup_rate: 600, source: 'eltoque_api', fetched_at: new Date().toISOString(), is_current: true },
    ]);
    panel.role = 'admin';
    await open(ExchangeRatePage);
    expect(screenText()).toContain('600 CUP');
    expect(screenText()).toContain(at('exchange_rate.super_admin_only'));
    expect(document.querySelector('input[type="number"]')).toBeNull();
    expect(screenText()).not.toContain(at('exchange_rate.set_rate'));
  });

  it.each([
    ['exchange_rate_super_admin_only', 'exchange_rate.super_admin_only'],
    [null, 'exchange_rate.error_saving'],
  ])('exchange rate: the server refuses it (detail %s) and the page says why', async (details, key) => {
    table('/rest/v1/exchange_rates', [
      { id: 'x-1', usd_cup_rate: 600, source: 'eltoque_api', fetched_at: new Date().toISOString(), is_current: true },
    ]);
    backend.onPath('/rest/v1/rpc/upsert_exchange_rate', () => json({ code: 'P0001', message: 'refused', details, hint: null }, { status: 400 }));
    await open(ExchangeRatePage);
    await typeInto(document.querySelector<HTMLInputElement>('input[type="number"]')!, '660');
    await press(getButton(at('exchange_rate.set_rate')));
    await press(getButton(at('exchange_rate.confirm_button')));
    await waitFor(() => expect(screenText()).toContain(at(key)));
    expect(screenText()).not.toContain(at('exchange_rate.rate_saved'));
  });

  // The text the server sends, from the newest migration that writes it.
  const sentNotice = () => {
    const dir = join(__dirname, '../../../../../supabase/migrations');
    const sql = readdirSync(dir).sort().map((f) => readFileSync(join(dir, f), 'utf8'))
      .filter((text) => /'moto-deportiva-waitlist'[\s\S]*?'title',/.test(text)).at(-1)!;
    const [, title, body] = sql.match(/'moto-deportiva-waitlist'[\s\S]*?'title',\s*'([^']+)',\s*'body',\s*'([^']+)'/)!;
    return { title: title!, body: body! };
  };

  it.each([
    ['activating', { active: false, visible: true }, 'moto_deportiva.activate'],
    ['showing the card again', { active: true, visible: false }, 'moto_deportiva.show_card'],
  ])('moto deportiva: %s says how many subscribers may be notified, and with what text', async (_what, state, button) => {
    const subscriber = (n: number) => ({
      user_id: `s-${n}`, full_name: `S ${n}`, phone: null, subscribed_at: '2026-12-01T00:00:00Z', notified_at: null,
    });
    backend.onPath('/rest/v1/rpc/admin_moto_deportiva_overview', () =>
      json({ ...state, status: 'off', pilots: [], last_notice_at: null }),
    );
    backend.onPath('/rest/v1/rpc/admin_moto_deportiva_subscribers', () =>
      json({ subscribers: [subscriber(1), subscriber(2)] }),
    );
    backend.onPath('/rest/v1/rpc/admin_moto_deportiva_metrics', () => json({ message: 'x' }, { status: 400 }));
    await open(MotoDeportivaPage);
    await press(getButton(at(button)));
    expect(dialog()!.textContent).toContain('personas suscritas (2)');
    expect(dialog()!.textContent).toContain(sentNotice().title);
    expect(dialog()!.textContent).toContain(sentNotice().body);
  });
});

it('team: no role comes chosen, and nobody is invited without one', async () => {
  backend.onPath('/rest/v1/rpc/', () => json({ members: [], invitations: [] }));
  await open(TeamPage);
  const select = getSelect(at('team.col_role'));
  expect(select.value).toBe('');
  await typeInto(getField(at('team.email_placeholder')), 'persona@example.com');
  expect(isDisabled(getButton(at('team.invite')))).toBe(true);
  await selectOption(select, 'marketing');
  expect(isDisabled(getButton(at('team.invite')))).toBe(false);
});

describe('row actions follow the state', () => {
  it('gifts: freeze or unfreeze, never both; a platform gift has neither nor "Revertir"', async () => {
    const gift = (id: string, from: string | null, over: Record<string, unknown> = {}) => ({
      id, from_user_id: from, to_user_id: 'r-1', amount: 100, transaction_id: 't', note: null, kind: 'gift',
      reversed_at: null, reversed_by: null, reversal_of: null, created_at: '2026-12-01T00:00:00Z',
      from_user: from ? { id: from, full_name: `De ${id}`, phone: null } : null,
      to_user: { id: 'r-1', full_name: `Para ${id}`, phone: null }, ...over,
    });
    table('/rest/v1/wallet_transfers', [
      gift('libre', 's-free'),
      gift('helada', 's-frozen'),
      gift('plataforma', null),
      gift('revertida', 's-free', { reversed_at: '2026-12-02T00:00:00Z' }),
    ]);
    table('/rest/v1/wallet_accounts', [{ user_id: 's-frozen' }]);
    await open(GiftsPage);
    expect(rowButtons('Para libre')).toEqual(['Revertir', 'Congelar emisor']);
    expect(rowButtons('Para helada')).toEqual(['Revertir', 'Descongelar emisor']);
    expect(rowButtons('Para plataforma')).toEqual([]);
    expect(rowButtons('Para revertida')).toEqual(['Congelar emisor']);
  });

  it('gifts: one that cannot be taken back says why, in the words of the server (TG-498)', async () => {
    const why = 'Ese regalo pagó una deuda y no se puede revertir. Ajusta las dos billeteras a mano.';
    table('/rest/v1/wallet_transfers', [{
      id: 'g-1', from_user_id: 's-1', to_user_id: 'r-1', amount: 100, transaction_id: 't', note: null, kind: 'gift',
      reversed_at: null, reversed_by: null, reversal_of: null, created_at: '2026-12-01T00:00:00Z',
      from_user: { id: 's-1', full_name: 'De Ana', phone: null }, to_user: { id: 'r-1', full_name: 'Para Luis', phone: null },
    }]);
    table('/rest/v1/wallet_accounts', []);
    backend.onPath('/rest/v1/rpc/admin_reverse_gift', () => json({ code: 'P0001', message: why, details: 'gift_paid_debt', hint: null }, { status: 400 }));
    await open(GiftsPage);
    const row = Array.from(document.querySelectorAll('tbody tr')).find((r) => r.textContent!.includes('Para Luis'))!;
    await press(Array.from(row.querySelectorAll('button')).find((b) => b.textContent === 'Revertir')!);
    await press(Array.from(dialog()!.querySelectorAll('button')).at(-1)!);
    await waitFor(() => expect(document.body.textContent).toContain(why));
  });

  it('referrals: "Premiar" and "Invalidar" only while pending', async () => {
    const ref = (code: string, status: string) => ({
      id: code, code, status, referrer_id: 'aaaaaaaa-1', referee_id: 'bbbbbbbb-1', bonus_amount: 500,
      created_at: '2026-12-01T00:00:00Z',
    });
    table('/rest/v1/referrals', [ref('PEND', 'pending'), ref('PAGO', 'rewarded')]);
    await open(ReferralsPage);
    expect(rowButtons('PEND')).toEqual(['Premiar', 'Invalidar']);
    expect(rowButtons('PAGO')).toEqual([]);
  });

  it('incidents: each state offers its next step only', async () => {
    const incident = (status: string) => ({
      id: status, type: 'other', severity: 'medium', status, description: `caso-${status}`, ride_id: null,
      reported_by: null, against_user_id: null, created_at: '2026-12-01T00:00:00Z',
    });
    table('/rest/v1/incident_reports', [incident('open'), incident('investigating'), incident('resolved')]);
    await open(IncidentsPage);
    expect(rowButtons('caso-open')).toEqual(['Investigar']);
    expect(rowButtons('caso-investigating')).toEqual(['Resolver']);
    expect(rowButtons('caso-resolved')).toEqual([]);
  });

  it('fraud: a resolved alert has no "Resolver"', async () => {
    const alert = (id: string, resolved: boolean) => ({
      id, user_id: `${id}-user`, alert_type: 'otro', severity: 'low', details: { id }, resolved,
      created_at: '2026-12-01T00:00:00Z',
    });
    table('/rest/v1/fraud_alerts', [alert('fa-1', true), alert('fa-2', false)]);
    await open(FraudPage);
    const rows = Array.from(document.querySelectorAll('tbody tr'));
    expect(rows).toHaveLength(2);
    expect(rows.map((r) => r.querySelectorAll('button').length)).toEqual([0, 1]);
  });

  it('quests: an active one can be turned off, and no quest can be turned on (TG-142)', async () => {
    const quest = (title: string, is_active: boolean) => ({
      id: title, title_es: title, title_en: title, description_es: '', description_en: '', quest_type: 'ride_count',
      target_value: 5, reward_cup: 100, is_active, starts_at: '2026-01-01T00:00:00Z', ends_at: '2027-12-01T00:00:00Z',
      created_at: '2026-12-01T00:00:00Z',
    });
    table('/rest/v1/driver_quests', [quest('encendida', true), quest('apagada', false)]);
    await open(QuestsPage);
    expect(rowButtons('encendida')).toEqual(['Desactivar']);
    expect(rowButtons('apagada')).toEqual([]);
  });

  it('reviews: one verb per button', async () => {
    const review = (comment: string, is_visible: boolean, is_featured: boolean) => ({
      id: comment, ride_id: 'r', rating: 5, comment, is_visible, is_featured, reviewer_id: 'a', reviewee_id: 'b',
      created_at: '2026-12-01T00:00:00Z',
    });
    table('/rest/v1/reviews', [review('comentario uno', true, false), review('comentario dos', false, true)]);
    await open(ReviewsPage);
    expect(rowButtons('comentario uno')).toEqual(['Ocultar', 'Destacar']);
    expect(rowButtons('comentario dos')).toEqual(['Mostrar', 'Quitar de destacadas']);
    expect(queryAllButtons('Mostrar/Ocultar')).toHaveLength(0);
  });
});
