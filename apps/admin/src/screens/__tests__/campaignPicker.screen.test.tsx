// TG-142 D10 (Eduardo, 2026-12-20): a campaign offers only public, approved and active codes that can
// be used when it goes out, shows how much they take off, and checks the code again before saving.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  getButton, getField, isDisabled, press, queryAllButtons, renderScreen, screenText, selectOption, typeInto, waitFor,
} from '@tricigo/screen-test/dom';
import { installFakeSupabase, json, restRowsResponse, type FakeRequest, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';
import CampaignsPage from '@/app/campaigns/page';
import { AdminToastProvider } from '@/components/ui/AdminToast';

vi.mock('@/lib/panelRole', () => ({ usePanelRole: () => ({ role: 'admin', loading: false }) }));
vi.mock('@/lib/useAdminUser', () => ({ useAdminUser: () => ({ userId: 'admin-1', loading: false }) }));

const NOW = '2026-12-23T15:00:00.000Z'; // 11:00 in Cuba
const at = (key: string, options: Record<string, unknown> = {}) => tr(`campaigns.${key}`, { ns: 'admin', ...options });

const promo = (code: string, over: Record<string, unknown> = {}) => ({
  id: code, code, type: 'percentage_discount', discount_percent: 10, discount_fixed_cup: null, is_active: true, is_public: true,
  grant_only: false, pending_approval: false, valid_from: '2026-12-01T04:00:00Z', valid_until: '2027-02-01T03:59:00Z',
  max_uses: 200 as number | null, current_uses: 38, ...over,
});
type Promo = ReturnType<typeof promo>;

let backend: FakeSupabase;
let codes: Promo[];
/** Answers the read of one code, right before saving. */
let recheck: (id: string, req: FakeRequest) => Response;
let created: Record<string, unknown>[];

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(NOW));
  codes = [];
  created = [];
  recheck = (id, req) => restRowsResponse(req, codes.filter((c) => c.id === id));
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => restRowsResponse(req, []));
  backend.onPath('/rest/v1/promotions', (req) => {
    const params = new URL(req.path, 'https://screen-test.invalid').searchParams;
    const id = params.get('id');
    if (id) return recheck(id.replace('eq.', ''), req);
    // The two filters the page asks for: the rest of the rule is the page's.
    expect([params.get('is_active'), params.get('is_public')]).toEqual(['eq.true', 'eq.true']);
    return restRowsResponse(req, codes.filter((c) => c.is_active && c.is_public));
  });
  backend.onPath('/rest/v1/rpc/admin_campaign_audience_count', () => json(57));
  backend.onPath('/rest/v1/campaigns', (req) => {
    if (req.method !== 'POST') return restRowsResponse(req, []);
    created.push(req.body as Record<string, unknown>);
    return restRowsResponse(req, [{ id: 'c-1' }]);
  });
  backend.onFunction('send-campaign', () => json({
    id: 'c-1', status: 'sent', recipient_count: 57, push_sent: 57, email_sent: 0, sent_count: 57, last_error: null, recorded: true,
    channels: [{ channel: 'push', ok: true, sent: 57 }],
  }));
  await backend.signIn({ id: 'admin-1' });
});
afterEach(() => { vi.useRealTimers(); });

const selects = () => Array.from(document.querySelectorAll('select'));
const picker = () => selects().find((s) => Array.from(s.options).some((o) => o.textContent === at('placeholder_no_promo')))!;
const offered = () => Array.from(picker().options, (o) => o.textContent).slice(1);
const submit = () => getButton(at(sendNow().checked ? 'send_now_btn' : 'schedule_btn'));
const sendNow = () => document.querySelector<HTMLInputElement>('fieldset input[type="checkbox"]')!;
const clock = () => document.querySelector<HTMLInputElement>('input[type="datetime-local"]')!;
const dialog = () => document.querySelector<HTMLElement>('[role="dialog"]');
const confirm = () => press(Array.from(dialog()!.querySelectorAll('button')).at(-1)!);

async function open() {
  await renderScreen(() => <AdminToastProvider><CampaignsPage /></AdminToastProvider>);
  await press(queryAllButtons(at('new_campaign'))[0]!);
  await typeInto(getField(at('placeholder_name')), 'Fin de año');
  await typeInto(getField(at('placeholder_title')), 'Viaja');
  await typeInto(getField(at('placeholder_body')), 'Pide tu viaje');
}
async function schedule(value: string) {
  if (sendNow().checked) await press(sendNow());
  await typeInto(clock(), value);
}

describe('which codes a campaign offers', () => {
  it('only the ones anybody can use now, with how much they take off', async () => {
    codes = [
      promo('PLAYA10'),
      promo('LUNES500', { type: 'fixed_discount', discount_percent: null, discount_fixed_cup: 1500 }),
      promo('BONO15', { type: 'bonus_credit', discount_percent: 15 }),
      promo('SINTOPE', { max_uses: null, current_uses: 9000, valid_until: null }),
      promo('PRIVADO', { is_public: false }),
      promo('DISCULPA', { is_public: false, grant_only: true }),
      promo('APAGADO', { is_active: false }),
      promo('PORAPROBAR', { pending_approval: true }),
      promo('FUTURO', { valid_from: '2026-12-23T15:00:00.001Z' }),
      promo('VENCIDO', { valid_until: NOW }),
      promo('AGOTADO', { max_uses: 50, current_uses: 50 }),
    ];
    await open();
    expect(offered()).toEqual(['PLAYA10 · 10%', 'LUNES500 · 1,500 CUP', 'BONO15 · 15%', 'SINTOPE · 10%']);
    expect(screenText()).toContain(at('promo_hint'));
  });

  it('follows the time chosen for the campaign: the start counts and the end does not', async () => {
    codes = [
      promo('EMPIEZA28', { valid_from: '2026-12-28T04:00:00Z' }),
      promo('TERMINA28', { valid_until: '2026-12-28T04:00:00Z' }),
    ];
    await open();
    expect(offered()).toEqual(['TERMINA28 · 10%']);
    await schedule('2026-12-27T23:59');
    expect(offered()).toEqual(['TERMINA28 · 10%']);
    await schedule('2026-12-28T00:00');
    expect(offered()).toEqual(['EMPIEZA28 · 10%']);
  });

  it('keeps a chosen code that the new time leaves out, says why and does not let it go', async () => {
    codes = [promo('TERMINA28', { valid_until: '2026-12-28T04:00:00Z' })];
    await open();
    await selectOption(picker(), 'TERMINA28');
    await schedule('2026-12-28T00:00');
    expect(picker().value).toBe('TERMINA28');
    expect(screenText()).toContain(at('code_expired'));
    expect(isDisabled(submit())).toBe(true);
    await schedule('2026-12-27T23:59');
    expect(screenText()).not.toContain(at('code_expired'));
    expect(isDisabled(submit())).toBe(false);
  });

  it('says so when there is none', async () => {
    codes = [promo('PRIVADO', { is_public: false })];
    await open();
    expect(offered()).toEqual([]);
    expect(screenText()).toContain(at('promo_none'));
  });

  it('a list that does not load is not «no codes»: it can be tried again', async () => {
    backend.onPath('/rest/v1/promotions', () => json({ message: 'Unavailable' }, { status: 403 }));
    await open();
    await waitFor(() => expect(screenText()).toContain(at('promo_load_error')));
    expect(isDisabled(picker())).toBe(true);
    expect(screenText()).not.toContain(at('promo_none'));
    backend.onPath('/rest/v1/promotions', (req) => restRowsResponse(req, [promo('PLAYA10')]));
    await press(getButton(at('promo_retry')));
    await waitFor(() => expect(offered()).toEqual(['PLAYA10 · 10%']));
  });
});

describe('the code is checked again when the campaign is confirmed', () => {
  async function choose() {
    codes = [promo('PLAYA10', { max_uses: 50, current_uses: 49 })];
    await open();
    await selectOption(picker(), 'PLAYA10');
    await press(submit());
    expect(dialog()).not.toBeNull();
  }

  it('still usable: saved with the code and sent', async () => {
    await choose();
    await confirm();
    await waitFor(() => expect(backend.calls('send-campaign')).toHaveLength(1));
    expect(created).toHaveLength(1);
    expect(created[0]).toMatchObject({ promo_code_id: 'PLAYA10', segment_type: 'new_users' });
  });

  it.each([
    ['exhausted', { current_uses: 50 }],
    ['paused', { is_active: false }],
    ['private', { is_public: false }],
    ['expired', { valid_until: NOW }],
  ])('%s meanwhile: nothing is saved or sent, and the form keeps the draft', async (reason, over) => {
    await choose();
    codes = [promo('PLAYA10', { max_uses: 50, current_uses: 49, ...over })];
    await confirm();
    await waitFor(() => expect(screenText()).toContain(at(`code_${reason}`)));
    expect(created).toHaveLength(0);
    expect(backend.calls('send-campaign')).toHaveLength(0);
    expect(getField(at('placeholder_name')).value).toBe('Fin de año');
    expect(picker().value).toBe('PLAYA10');
    expect(isDisabled(submit())).toBe(true);
  });

  it('deleted meanwhile: nothing is saved, and the code leaves the form', async () => {
    await choose();
    codes = [];
    await confirm();
    await waitFor(() => expect(screenText()).toContain(at('promo_gone')));
    expect(created).toHaveLength(0);
    expect(picker().value).toBe('');
  });

  it('cannot be read: nothing is saved, and it can be sent once it can', async () => {
    await choose();
    recheck = () => json({ message: 'boom' }, { status: 500 });
    await confirm();
    await waitFor(() => expect(screenText()).toContain(at('promo_check_failed')));
    expect(created).toHaveLength(0);
    recheck = (id, req) => restRowsResponse(req, codes.filter((c) => c.id === id));
    await press(submit());
    await confirm();
    await waitFor(() => expect(created).toHaveLength(1));
  });
});

describe('why a campaign did not go out', () => {
  it('the list says it in words, and keeps a technical message as a hint only', async () => {
    const row = (id: string, last_error: string | null) => ({
      id, name: id, segment_type: 'all', channel: 'push', status: 'failed', sent_count: 0, message_title: 't', message_body: 'b',
      created_at: NOW, scheduled_at: NOW, last_error,
    });
    backend.onPath('/rest/v1/campaigns', (req) => restRowsResponse(req, [row('uno', 'promo_exhausted'), row('dos', 'recipients: boom')]));
    await renderScreen(() => <AdminToastProvider><CampaignsPage /></AdminToastProvider>);
    await waitFor(() => expect(screenText()).toContain(at('error_promo_exhausted')));
    expect(screenText()).not.toContain('promo_exhausted');
    expect(screenText()).not.toContain('recipients: boom');
    expect(document.querySelector('[title="recipients: boom"]')).not.toBeNull();
  });

  it('a campaign that the server stopped right away says why', async () => {
    codes = [promo('PLAYA10')];
    backend.onFunction('send-campaign', () => json({
      id: 'c-1', status: 'failed', recipient_count: 0, push_sent: 0, email_sent: 0, sent_count: 0, last_error: 'promo_expired',
      recorded: true, channels: [],
    }));
    await open();
    await selectOption(picker(), 'PLAYA10');
    await press(submit());
    await confirm();
    await waitFor(() => expect(screenText()).toContain(at('error_promo_expired')));
  });
});

describe('the province of the last pickup (D12)', () => {
  const select = (label: string) => Array.from(document.querySelectorAll('label'))
    .find((l) => l.textContent!.startsWith(label))!.querySelector('select')!;

  it('is chosen from the 16 provinces or «Desconocida», for passengers only', async () => {
    await open();
    const segment = select(at('field_segment'));
    expect(Array.from(segment.options, (o) => o.value)).not.toContain('by_city');
    await selectOption(segment, 'by_province');
    expect(isDisabled(submit())).toBe(true);
    const province = select(at('field_province'));
    expect(province.options).toHaveLength(18);
    expect(screenText()).toContain(at('province_hint'));
    await selectOption(province, 'CU-15');
    await press(submit());
    await waitFor(() => expect(dialog()!.textContent).toContain('57'));
    expect(dialog()!.textContent).toContain('Por provincia de recogida · Artemisa');
    expect(backend.requests.find((r) => r.path.includes('admin_campaign_audience_count'))!.body)
      .toEqual({ p_segment: 'by_province', p_audience: 'customer', p_province: 'CU-15' });
    await confirm();
    await waitFor(() => expect(created).toHaveLength(1));
    expect(created[0]).toMatchObject({ segment_type: 'by_province', segment_province: 'CU-15', audience_role: 'customer' });

    await press(queryAllButtons(at('new_campaign'))[0]!);
    await selectOption(select(at('field_segment')), 'by_province');
    await selectOption(select(at('field_audience')), 'driver');
    expect(select(at('field_segment')).value).toBe('all');
    expect(Array.from(select(at('field_segment')).options, (o) => o.value)).not.toContain('by_province');
  });

  it('the list names the province, and an old «Por ciudad» row keeps its name', async () => {
    const row = (id: string, over: object) => ({
      id, name: id, channel: 'push', status: 'sent', sent_count: 1, message_title: 't', message_body: 'b', created_at: NOW,
      scheduled_at: NOW, last_error: null, ...over,
    });
    backend.onPath('/rest/v1/campaigns', (req) => restRowsResponse(req, [
      row('uno', { segment_type: 'by_province', segment_province: 'CU-99' }), row('dos', { segment_type: 'by_city' }),
      row('tres', { segment_type: 'by_province', segment_province: 'unknown' }),
    ]));
    await renderScreen(() => <AdminToastProvider><CampaignsPage /></AdminToastProvider>);
    await waitFor(() => expect(screenText()).toContain('Última recogida: Isla de la Juventud'));
    expect(screenText()).toContain('Última recogida: Desconocida (sin pedidos)');
    expect(screenText()).toContain(at('segment_by_city'));
  });
});
