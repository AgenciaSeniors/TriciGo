import { act, useState, type ComponentType, type ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { flush, getButton, press, renderScreen, screenText, selectOption, waitFor } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase, json, restRowsResponse, type FakeSupabase, type FakeRequest } from '@tricigo/screen-test/fakeSupabase';
import { AdminToastProvider } from '@/components/ui/AdminToast';
import User from '@/app/users/[id]/page';
import Driver from '@/app/drivers/[id]/page';
import { RecordRides } from '@/components/panel/RecordRides';
import { RecordWalletEntries } from '@/components/panel/RecordWalletEntries';
import { RecordLastRide } from '@/components/panel/RecordPersonSummary';

const panel = vi.hoisted(() => ({ role: 'admin', id: 'subject', loading: false }));
vi.mock('next/navigation', () => ({ useParams: () => ({ id: panel.id }), useRouter: () => ({ push: vi.fn() }) }));
vi.mock('next/link', () => ({ default: ({ href, children }: { href: string; children: ReactNode }) => <a href={href}>{children}</a> }));
vi.mock('@/lib/panelRole', () => ({ usePanelRole: () => ({ role: panel.role, loading: panel.loading }) }));
vi.mock('@/lib/useAdminUser', () => ({ useAdminUser: () => ({ user: null, userId: 'staff', loading: false }) }));
const account = { id: 'subject', full_name: '  Test Person  ', phone: '55550100', role: 'driver', is_active: true, level: 'bronce', created_at: '2026-12-01', total_rides: 15 };
const profile = { id: 'subject', user_id: 'driver-account', full_name: '  Test Driver  ', users: { ...account, full_name: '  Test Driver  ', wallet_accounts: [] }, status: 'approved', created_at: '2026-12-01', rating_avg: 5, total_rides_completed: 12, acceptance_rate: 95, match_score: 70, is_financially_eligible: true };
const ride = { id: 'ride-one', created_at: '2026-12-01', status: 'completed', customer_id: account.id, driver_id: profile.id, service_type: 'triciclo_basico', ride_mode: 'passenger', pickup_address: 'Test Origin', dropoff_address: 'Test Destination' };
let backend: FakeSupabase;
function rows(table: string, ...data: object[]) { backend.onPath('/rest/v1/' + table, req => restRowsResponse(req, data)); }
const query = (req: FakeRequest) => new URL(req.path, 'https://test.invalid').searchParams;
const requests = (table: string) => backend.requests.filter(req => req.path.startsWith(`/rest/v1/${table}?`));
const fail = () => json({ code: '42501', message: 'Denied' }, { status: 403 });
function historyRows(count = 20) {
  backend.onPath('/rest/v1/panel_rides', req => {
    if (req.method === 'HEAD') return new Response(null, { headers: { 'content-range': '*/2400' } });
    if (query(req).get('select') === 'id,completed_at') return json([]);
    return json(query(req).get('offset') === '20' ? [] : Array.from({ length: count }, (_, i) => ({ ...ride, id: `ride-${i}` })));
  });
}
async function show(Page: ComponentType) { return renderScreen(() => <AdminToastProvider><Page /></AdminToastProvider>); }
beforeEach(async () => {
  panel.role = 'admin'; panel.id = 'subject'; panel.loading = false;
  backend = installFakeSupabase(); backend.onPath('/rest/v1/', emptyRestResponse); backend.onPath('/rest/v1/rpc/', () => json(null));
  await backend.signIn({ id: '99999999-9999-4999-8999-999999999999' });
  rows('users', account); rows('driver_profiles', profile); rows('panel_driver_profiles', profile);
  backend.onPath('/rest/v1/driver_documents', () => json([], { headers: { 'content-range': '*/0' } }));
  backend.onPath('/rest/v1/panel_driver_documents', () => json([], { headers: { 'content-range': '*/0' } }));
  backend.onPath('/rest/v1/rpc/get_review_summary', () => json({ total_reviews: 0, average_rating: 5, top_tags: [] }));
  historyRows();
});

describe('person record histories and summaries', () => {
  it.each(['admin', 'super_admin', 'operator', 'marketing'])('shows scoped passenger history for %s', async role => {
    panel.role = role; await show(User);
    await waitFor(() => expect(document.querySelector('a[href="/rides/ride-0"]')).not.toBeNull());
    expect(document.querySelector('h1')?.textContent).toBe('Test Person');
    const req = requests('panel_rides').find(req => req.method === 'GET')!;
    expect(query(req).get('customer_id')).toBe('eq.subject');
    expect(query(req).get('order')).toBe('created_at.desc,id.desc'); expect(query(req).get('limit')).toBe('20');
    const section = [...document.querySelectorAll('section')].find(s => s.textContent?.includes('Viajes recientes como pasajero'))!;
    await press([...section.querySelectorAll('button')].find(b => b.textContent === 'Siguiente')!);
    await waitFor(() => expect(section.textContent).toContain('No hay más registros'));
    expect(requests('panel_rides').some(req => query(req).get('offset') === '20')).toBe(true);
    if (role === 'marketing') {
      expect(requests('rides')).toHaveLength(0); expect(requests('wallet_accounts')).toHaveLength(0); expect(requests('ledger_entries')).toHaveLength(0);
      expect(screenText()).toContain('2400');
    }
    expect(screenText()).toContain('No disponible');
    expect(screenText()).not.toContain('records.');
  });
  it.each(['admin', 'operator', 'marketing'])('uses profile id for rides and user id for driver reviews and wallet, %s', async role => {
    panel.role = role; await show(Driver);
    await waitFor(() => expect(screenText()).toContain('Sin calificaciones'));
    expect(document.querySelector('h1')?.textContent).toBe('Test Driver');
    expect(requests('panel_rides').filter(req => req.method === 'GET').every(req => query(req).get('driver_id') === 'eq.subject')).toBe(true);
    const reviewRequests = backend.requests.filter(req => req.path.includes('/rpc/get_review_summary'));
    expect(reviewRequests.length).toBeGreaterThan(0);
    reviewRequests.forEach(req => expect(req.body).toMatchObject({ p_user_id: 'driver-account' }));
    if (role === 'marketing') {
      ['driver_profiles', 'vehicles', 'wallet_accounts', 'ledger_entries', 'ride_location_events', 'rides'].forEach(table => expect(requests(table)).toHaveLength(0));
      expect(backend.requests.some(req => /ops_vehicles|admin_ride_assist_context/.test(req.path))).toBe(false);
    } else {
      expect(requests('wallet_accounts').some(req => query(req).get('user_id') === 'eq.driver-account' && query(req).get('account_type') === 'eq.tricicoin')).toBe(true);
    }
  });
  it.each([0, 1])('distinguishes default rating from a real 5.0, count %s', async count => {
    panel.role = 'marketing'; backend.onPath('/rest/v1/rpc/get_review_summary', () => json({ total_reviews: count, average_rating: 5, top_tags: [] })); await show(Driver);
    await waitFor(() => expect(screenText()).toContain(count ? '5.0' : 'Sin calificaciones'));
    if (!count) expect(screenText()).not.toContain('5.0');
  });
  it.each(['full_name', 'phone', 'email', 'id'])('uses the public name fallback through %s', async field => {
    panel.role = 'marketing'; const person = { ...account, full_name: field === 'full_name' ? '  Named  ' : '  ', phone: field === 'phone' ? '55550100' : '', email: field === 'email' ? 'test@example.test' : null };
    rows('users', person); await show(User);
    await waitFor(() => expect(document.querySelector('h1')?.textContent).toBe(({ full_name: 'Named', phone: '55550100', email: 'test@example.test', id: 'subject…' })[field]));
  });
  it('keeps an operator wallet read only, preserving positive and negative amounts and unavailable metadata', async () => {
    panel.role = 'operator';
    rows('wallet_accounts', { id: 'wallet', account_type: 'customer_cash', balance: 60, held_balance: 0, is_active: true });
    rows('ledger_entries', { id: 'debit', amount: -70, balance_after: 30, created_at: '2026-12-01', transaction: null }, { id: 'credit', amount: 10, balance_after: 40, created_at: '2026-12-02', transaction: { id: 'staff-created', description: 'Test credit' } });
    await show(User); await waitFor(() => expect(screenText()).toContain('Test credit'));
    const section = [...document.querySelectorAll('section')].find(s => s.textContent?.includes('Movimientos de billetera'))!;
    expect(section.textContent).toContain('-70'); expect(section.textContent).toContain('+10'); expect(section.textContent).toContain('No disponible');
    expect(requests('ledger_entries')[0] && query(requests('ledger_entries')[0]!).get('account_id')).toBe('eq.wallet');
    expect(screenText()).not.toContain('Ajustar saldo');
    expect(backend.requests.some(req => req.method !== 'GET' && req.method !== 'HEAD' && !req.path.includes('/rpc/'))).toBe(false);
  });
  // TG-470: the balance of this page says TriciCoin and its movements said CUP. Both accounts are wallets.
  it.each(['customer_cash', 'tricicoin'])('writes the movements of %s in TriciCoin, like the balance', async type => {
    backend.onPath('/rest/v1/wallet_accounts', req => {
      const asked = query(req).get('account_type')!.slice(3);
      return restRowsResponse(req, [{ id: asked, account_type: asked, balance: 1500, held_balance: 0, is_active: true }]);
    });
    backend.onPath('/rest/v1/ledger_entries', req => json(query(req).get('account_id') !== `eq.${type}` ? [] : [
      { id: 'top-up', amount: 1800, balance_after: 1800, created_at: '2026-12-01', transaction: { id: 'one', type: 'recharge', reference_type: 'payment_intent', description: 'Recarga vía NETOPIA: 1800 CUP (~$2.00 USD)' } },
      { id: 'ride', amount: -300, balance_after: 1500, created_at: '2026-12-02', transaction: { id: 'two', description: null } },
      // A movement whose transaction cannot be read, for nothing.
      { id: 'empty', amount: 0, balance_after: 0, created_at: '2026-12-03', transaction: null },
    ]));
    await show(User); await waitFor(() => expect(screenText()).toMatch(/Saldo disponible1\D?500 TriciCoin/));
    const section = [...document.querySelectorAll('section')].find(s => s.textContent?.includes('Movimientos de billetera'))!;
    if (type === 'tricicoin') await selectOption(section.querySelector('select')!, type);
    await waitFor(() => expect(section.querySelectorAll('li')).toHaveLength(3));
    const text = [...section.querySelectorAll('li')].map(li => li.textContent);
    expect(text[0]).toContain('Recarga vía NETOPIA (~$2.00 USD)');
    expect(text[0]).toMatch(/\+1\D?800 TriciCoinSaldo después del movimiento: 1\D?800 TriciCoin$/);
    expect(text[1]).toMatch(/-300 TriciCoinSaldo después del movimiento: 1\D?500 TriciCoin$/);
    expect(text[2]).toMatch(/No disponible0 TriciCoinSaldo después del movimiento: 0 TriciCoin$/);
    expect(section.textContent).not.toContain('CUP');
  });
  it('writes no amount for a wallet without movements', async () => {
    rows('wallet_accounts', { id: 'wallet', account_type: 'customer_cash', balance: 0, held_balance: 0, is_active: true });
    await renderScreen(() => <RecordWalletEntries userId="u" />); await waitFor(() => expect(screenText()).toContain('Sin movimientos'));
    expect(screenText()).not.toMatch(/CUP|TriciCoin/);
  });
  it.each(['panel_driver_documents', 'driver_score_events', 'panel_driver_churn_risk'])('isolates %s failure in marketing detail', async table => {
    panel.role = 'marketing'; backend.onPath('/rest/v1/' + table, fail); await show(Driver);
    await waitFor(() => expect(document.querySelector('a[href="/rides/ride-0"]')).not.toBeNull());
    expect(document.querySelector('h1')?.textContent).toBe('Test Driver'); expect(screenText()).toContain('No disponible');
  });
  it('counts latest mandatory and optional types, while missing count makes summaries unavailable', async () => {
    panel.role = 'marketing';
    const docs = [{ id: 'a', document_type: 'selfie', is_verified: true }, { id: 'b', document_type: 'selfie', is_verified: false }, { id: 'c', document_type: 'operating_license', is_verified: true }];
    backend.onPath('/rest/v1/panel_driver_documents', () => json(docs, { headers: { 'content-range': '0-2/3' } }));
    await show(Driver);
    await waitFor(() => expect(screenText()).toContain('Obligatorios verificados: 1 de 5'));
    expect(screenText()).toContain('Tipos subidos verificados: 2 de 2');
  });
  it.each([false, true])('does not infer no trips from a 999 sentinel, has completion %s', async hasCompletion => {
    const date = new Date(Date.now() - 999 * 86_400_000).toISOString();
    backend.onPath('/rest/v1/panel_rides', req => restRowsResponse(req, hasCompletion ? [{ id: 'r', completed_at: date }] : []));
    await renderScreen(() => <RecordLastRide driverId="d" />);
    await waitFor(() => expect(screenText()).toContain(hasCompletion ? '999 días sin viajes' : 'Sin viajes'));
  });
  it.each(['panel_rides', 'wallet_accounts', 'ledger_entries'])('keeps the user when %s is unavailable', async table => {
    rows('wallet_accounts', { id: 'w' }); backend.onPath('/rest/v1/' + table, fail); await show(User);
    await waitFor(() => expect(document.querySelector('h1')?.textContent).toBe('Test Person'));
    await waitFor(() => expect(screenText()).toContain('No disponible'));
  });
});

it('discards pending history from an old person and old page', async () => {
  let resolve!: (value: Response) => void;
  backend.onPath('/rest/v1/panel_rides', req => query(req).get('customer_id') === 'eq.old' ? new Promise<Response>(r => { resolve = r; }) : json([{ ...ride, id: 'new-person-ride' }]));
  let update!: (id: string) => void;
  function Harness() { const [id, set] = useState('old'); update = set; return <RecordRides id={id} />; }
  await renderScreen(Harness); await waitFor(() => expect(resolve).toBeTypeOf('function'));
  await act(async () => update('new')); await flush();
  await waitFor(() => expect(document.querySelector('a[href="/rides/new-person-ride"]')).not.toBeNull());
  await act(async () => resolve(json([{ ...ride, id: 'old-person-ride' }]))); await flush();
  expect(document.querySelector('a[href="/rides/old-person-ride"]')).toBeNull();
});
it('discards pending wallet entries after the account changes', async () => {
  let resolve!: (response: Response) => void;
  backend.onPath('/rest/v1/wallet_accounts', req => restRowsResponse(req, [{ id: query(req).get('account_type') === 'eq.tricicoin' ? 'work' : 'cash' }]));
  backend.onPath('/rest/v1/ledger_entries', req => query(req).get('account_id') === 'eq.cash' ? new Promise<Response>(r => { resolve = r; }) : json([]));
  await renderScreen(() => <RecordWalletEntries userId="u" driver />); await waitFor(() => expect(resolve).toBeTypeOf('function'));
  await selectOption(document.querySelector('select')!, 'tricicoin');
  await waitFor(() => expect(screenText()).toContain('Sin movimientos'));
  await act(async () => resolve(json([{ id: 'old-entry', amount: 999, balance_after: 999, created_at: '2026-12-01', transaction: { id: 'old', description: 'Wrong account' } }]))); await flush();
  expect(screenText()).not.toContain('Wrong account');
});
it('retries a failed history without hiding its parent record', async () => {
  backend.onPath('/rest/v1/panel_rides', fail); await renderScreen(() => <RecordRides id="u" />);
  await waitFor(() => expect(screenText()).toContain('No disponible')); historyRows(0);
  await press(getButton('Volver a intentar')); await waitFor(() => expect(screenText()).toContain('Sin viajes'));
});

it('discards a pending second page after navigating back', async () => {
  let resolve!: (response: Response) => void;
  backend.onPath('/rest/v1/panel_rides', req => query(req).get('offset') === '20' ? new Promise<Response>(r => { resolve = r; }) : json(Array.from({ length: 20 }, (_, i) => ({ ...ride, id: `first-${i}` }))));
  await renderScreen(() => <RecordRides id="u" />);
  await waitFor(() => expect(document.querySelector('a[href="/rides/first-0"]')).not.toBeNull());
  await press(getButton('Siguiente')); await waitFor(() => expect(resolve).toBeTypeOf('function'));
  expect(document.querySelector('a[href="/rides/first-0"]')).toBeNull();
  await press(getButton('Anterior'));
  await waitFor(() => expect(document.querySelector('a[href="/rides/first-0"]')).not.toBeNull());
  await act(async () => resolve(json([{ ...ride, id: 'late-second-page' }]))); await flush();
  expect(document.querySelector('a[href="/rides/late-second-page"]')).toBeNull();
});
it.each(['admin', 'marketing'])('does not show a previous main user record during navigation for %s', async role => {
  panel.role = role; let resolve!: (response: Response) => void;
  backend.onPath('/rest/v1/users', req => query(req).get('id') === 'eq.subject' ? new Promise<Response>(r => { resolve = r; }) : restRowsResponse(req, [{ ...account, id: 'new-person', full_name: 'New Test Person' }]));
  let rerender!: () => void;
  function Harness() { const [, set] = useState(0); rerender = () => set(v => v + 1); return <AdminToastProvider><User /></AdminToastProvider>; }
  await renderScreen(Harness); await waitFor(() => expect(resolve).toBeTypeOf('function'));
  panel.id = 'new-person'; await act(async () => rerender()); await flush();
  await waitFor(() => expect(document.querySelector('h1')?.textContent).toBe('New Test Person'));
  await act(async () => resolve(restRowsResponse({ method: 'GET', path: '/rest/v1/users', body: null, headers: { accept: 'application/vnd.pgrst.object+json' } }, [account]))); await flush();
  expect(document.querySelector('h1')?.textContent).toBe('New Test Person'); expect(screenText()).not.toContain('Test PersonTest Person');
});
it.each(['admin', 'marketing'])('keeps document rows but marks a truncated population unavailable for %s', async role => {
  panel.role = role;
  backend.onPath(`/rest/v1/${role === 'marketing' ? 'panel_driver_documents' : 'driver_documents'}`, () => json([{ id: 'selfie', document_type: 'selfie', is_verified: true, uploaded_at: '2026-12-01' }], { headers: { 'content-range': '0-0/101' } }));
  await show(Driver); await waitFor(() => expect(document.querySelector('h1')?.textContent).toBe('Test Driver'));
  const section = [...document.querySelectorAll('section')].find(s => s.querySelector('h2')?.textContent === 'Documentos')!;
  expect(section.textContent).toContain('No disponible'); expect(section.textContent).toContain('Selfie'); expect(section.textContent).not.toContain('Tipos subidos verificados: 1 de 1');
});
it('does not treat a failed review summary as a cached five-star rating', async () => {
  panel.role = 'marketing'; backend.onPath('/rest/v1/rpc/get_review_summary', fail); await show(Driver);
  await waitFor(() => expect(screenText()).toContain('No disponible')); expect(screenText()).not.toContain('5.0');
});
it.each(['missing-date', 'failed'])('distinguishes unavailable last ride from no rides: %s', async mode => {
  backend.onPath('/rest/v1/panel_rides', req => mode === 'failed' ? fail() : restRowsResponse(req, [{ id: 'completed', completed_at: null }]));
  await renderScreen(() => <RecordLastRide driverId="d" />); await waitFor(() => expect(screenText()).toContain('No disponible')); expect(screenText()).not.toContain('Sin viajes');
});
it.each(['marketing', 'unknown', 'loading'])('never starts privileged wallet reads for %s', async mode => {
  panel.role = mode; panel.loading = mode === 'loading'; await renderScreen(() => <RecordWalletEntries userId="u" />); await flush();
  expect(screenText()).toContain('No disponible'); expect(requests('wallet_accounts')).toHaveLength(0); expect(requests('ledger_entries')).toHaveLength(0);
});
it('retains the repeated plate badge and links a peer whose vehicle is not active', async () => {
  const vehicle = { id: 'v', driver_id: 'subject', type: 'auto', make: 'Test', model: 'Test Model', year: 2000, color: 'Test', plate_number: 'TEST000', has_plate: true, capacity: 4, photo_url: null, accepts_cargo: false, is_active: true, review_status: 'approved', review_reason: null, reviewed_at: null, removed_at: null, created_at: '2026-12-01', plate_confirmed: true, review_token: 'test', plate_to_confirm: false, driver: { id: 'subject', user_id: 'driver-account', full_name: 'Test Driver', status: 'approved' }, documents: [], license: null,
    same_plate: [{ driver_id: 'peer-driver', vehicle_id: 'peer-vehicle', full_name: 'Test Peer', review_status: 'approved', is_active: false, plate_confirmed: true }] };
  backend.onPath('/rest/v1/rpc/ops_vehicles', () => json({ ok: true, vehicles: [vehicle] }));
  await show(Driver); await waitFor(() => expect(document.querySelector('a[href="/drivers/peer-driver"]')?.textContent).toBe('Test Peer'));
  expect(screenText()).toContain('Chapa repetida');
});
it('keeps the legacy vehicle with unavailable plate verification when ops_vehicles is missing', async () => {
  rows('vehicles', { id: 'v', type: 'auto', make: 'Test Legacy', model: 'Test Model', year: 2000, color: 'Test', plate_number: 'TEST000', capacity: 4 });
  backend.onPath('/rest/v1/rpc/ops_vehicles', () => json({ code: 'PGRST202', message: 'Missing function ops_vehicles' }, { status: 404 }));
  await show(Driver); await waitFor(() => expect(screenText()).toContain('Test Legacy'));
  expect(screenText()).toContain('Verificación de chapa repetidaNo disponible');
});
