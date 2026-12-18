import WalletPage from '@/app/wallet/page';
import GiftsPage from '@/app/wallet/gifts/page';
import ReceiptsPage from '@/app/wallet/receipts/page';
import { advance, getField, typeInto } from '@tricigo/screen-test/dom';
import { formatTriciCoin, formatUSD } from '@tricigo/utils';
import { canOpenPanelPath } from '@tricigo/utils/adminPanelAccess';
import type { ComponentProps, ComponentType } from 'react';
import { beforeEach, expect, it, vi } from 'vitest';
import { getButton, getSelect, isDisabled, press, renderScreen, screenText, selectOption } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase, json, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { AdminToastProvider } from '@/components/ui/AdminToast';
import { at, deferred, id, params, serve } from './pagingFixture';

const nav = vi.hoisted(() => ({ role: 'super_admin', router: { push: vi.fn() } }));
vi.mock('next/navigation', () => ({
  useRouter: () => nav.router,
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => window.location.pathname,
}));
vi.mock('next/link', () => ({ default: (props: ComponentProps<'a'>) => <a {...props} /> }));
vi.mock('@/lib/panelRole', () => ({ usePanelRole: () => ({ role: nav.role, loading: false }) }));

vi.mock('@/lib/useAdminUser', () => ({ useAdminUser: () => ({ userId: '00000000-0000-4000-8000-000000000001' }) }));
let backend: FakeSupabase;
beforeEach(async () => {
  nav.role = 'super_admin';
  window.history.replaceState(null, '', '/');
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', emptyRestResponse);
  backend.onPath('/rest/v1/rpc/', () => json(null));
  await backend.signIn({ id: '00000000-0000-4000-8000-000000000001' });
});
const render = (Page: ComponentType) => renderScreen(() => <AdminToastProvider><Page /></AdminToastProvider>);
const next = () => getButton(/^(Página )?siguiente$/i);
const previous = () => getButton(/^(Página )?anterior$/i);
const size = () => getSelect('Por página');
const rows = () => document.querySelectorAll('tbody tr');
const summary = (value: string) => expect(document.querySelector('[aria-live="polite"][data-tabular]')?.textContent).toBe(value);

const gifts = Array.from({ length: 21 }, (_, i) => ({
  id: id(i), to_user_id: 'target' + id(i), from_user_id: null, from_user: null, to_user: null,
  kind: 'gift', reversed_at: null, created_at: at, amount: 120,
}));
const receipts = Array.from({ length: 51 }, (_, i) => ({
  id: id(i), receipt_no: i === 50 ? 'Special' : 'Receipt' + id(i), user_id: id(i), user: null,
  created_at: at, usd_charged: i === 50 ? '2.15' : '1.01', tc_credited: i === 50 ? '1.11' : '0.20',
  pdf_storage_path: i < 5 || i === 50 ? 'sample' : null,
}));

it('keeps global gift cards separate from the three transfer counts, even with hidden embeds', async () => {
  const api = serve(backend, 'wallet_transfers', [
    ...gifts, { ...gifts[0], id: 'original', reversed_at: at }, { ...gifts[1], id: 'reversal', kind: 'gift_reversal' },
  ]);
  backend.onPath('/rest/v1/rpc/get_gift_stats', () => json({ total_gifts: 987, volume_cup: 99, reversed: 1, gifts_7d: 4 }));
  await render(GiftsPage);
  expect(screenText()).toContain('Todos los regalos');
  expect(getButton(/^Todos\s*23/)).toBeTruthy();
  await press(next());
  await press(getButton(/^Revertidos\s*2/));
  expect(api.lastPage().get('or')).toBe('(reversed_at.not.is.null,kind.eq.gift_reversal)');
  summary('1 a 2 de 2');
  expect(screenText()).toContain('987');
  await press(getButton(/^Regalos\s*21/));
  expect(api.lastPage().get('kind')).toBe('eq.gift');
  summary('1 a 20 de 21');
  await press(next());
  summary('21 a 21 de 21');
  await press(previous());
  expect(rows()).toHaveLength(20);
  await selectOption(size(), '50');
  expect(api.lastPage().get('limit')).toBe('51');
  expect(rows()).toHaveLength(21);
});

it('keeps Previous after removal and shows unavailable when the gift RPC fails', async () => {
  const data = gifts.slice();
  serve(backend, 'wallet_transfers', data);
  backend.onPath('/rest/v1/rpc/get_gift_stats', () => json({}, { status: 403 }));
  await render(GiftsPage);
  expect(screenText()).toContain('Total no disponible');
  data.pop();
  await press(next());
  summary('Sin resultados');
  expect(isDisabled(previous())).toBe(false);
  await press(previous());
  summary('1 a 20 de 20');
});

it('uses operator-visible receipts, submitted search and complete PDF and money cards', async () => {
  nav.role = 'operator';
  expect(canOpenPanelPath('operator', '/wallet/receipts')).toBe(true);
  expect(canOpenPanelPath('operator', '/wallet/gifts')).toBe(false);
  expect(canOpenPanelPath('operator', '/settings/pricing')).toBe(false);
  const api = serve(backend, 'wallet_receipts', receipts);
  await render(ReceiptsPage);
  summary('1 a 50 de 51');
  expect(screenText()).toContain(formatUSD(52.65));
  expect(screenText()).toContain('11.11 TriciCoin');
  expect(screenText()).toContain('6/51');
  expect(api.lastPage().get('limit')).toBe('51');
  await press(next());
  summary('51 a 51 de 51');
  await press(previous());
  await selectOption(size(), '20');
  expect(rows()).toHaveLength(20);
  expect(api.lastPage().get('limit')).toBe('21');
  await typeInto(document.querySelector('form input')!, 'Special');
  await press(getButton('Buscar'));
  summary('1 a 1 de 1');
  expect(screenText()).toContain('1/1');
  expect(screenText()).not.toContain('11.11 TriciCoin');
  const cards = document.querySelectorAll('p.font-editorial');
  expect(cards[1]?.textContent).toBe(formatUSD(2.15));
  expect(cards[2]?.textContent).toBe('1.11 TriciCoin');
  const filtered = api.calls.filter(r => params(r).get('or')?.includes('Special'));
  expect(filtered.filter(r => r.method === 'HEAD')).toHaveLength(2);
  expect(filtered.filter(r => r.method === 'GET')).toHaveLength(2);
  expect(api.calls.some(r => r.path.includes('.sum('))).toBe(false);
});

it.each(['overflow', 'short', 'failed', 'slow'])('preserves receipt rows, count and PDF count for a %s sum', async mode => {
  vi.useFakeTimers();
  try {
    const held = deferred();
    const api = serve(backend, 'wallet_receipts', receipts, req => {
      if (params(req).get('limit') !== '1000') return;
      if (mode === 'slow') return held.promise;
      if (mode === 'failed') return json({}, { status: 403 });
      return json(receipts, { headers: { 'Content-Range': '*/' + (mode === 'short' ? 52 : 1001) } });
    });
    await render(ReceiptsPage);
    expect(rows()).toHaveLength(50);
    expect(isDisabled(next())).toBe(false);
    expect(api.calls.filter(r => params(r).get('limit') === '1000')).toHaveLength(1);
    await advance(8001);
    held.release(json(receipts, { headers: { 'Content-Range': '*/51' } }));
    await advance(1);
    expect(screenText().match(/Total no disponible/g)).toHaveLength(2);
    expect(screenText()).toContain('6/51');
  } finally {
    vi.useRealTimers();
  }
});

const reference = '00000000-0000-4000-8000-000000000002';
const movements = Array.from({ length: 51 }, (_, i) => ({
  id: id(i), type: i > 0 ? 'recharge' : 'commission', status: i === 1 ? 'pending' : 'posted',
  reference_id: i < 50 ? null : reference, created_at: at, description: 'Movement ' + id(i),
  ledger_entries: [{ amount: 15 }, { amount: 100 }, { amount: -115 }],
}));

it('filters ledger parents by type, status, Havana days and exact reference with independent circulation', async () => {
  nav.role = 'operator';
  const api = serve(backend, 'ledger_transactions', movements);
  backend.onPath('/rest/v1/rpc/get_admin_wallet_stats', () => json({ total_in_circulation: 654321 }));
  await render(WalletPage);
  await press(getButton('Libro mayor'));
  await selectOption(size(), '50');
  expect(api.lastPage().get('limit')).toBe('51');
  expect(rows()).toHaveLength(50);
  await press(next());
  await selectOption(getSelect('Tipo de movimiento'), 'recharge');
  summary('1 a 50 de 50');
  await selectOption(getSelect('Estado del movimiento'), 'posted');
  summary('1 a 49 de 49');
  await typeInto(getField('Desde'), '2026-01-10');
  await typeInto(getField('Hasta'), '2026-01-11');
  const before = api.calls.length;
  await typeInto(getField('Referencia'), 'invalid');
  expect(screenText()).toContain('Introduce una referencia válida');
  expect(api.calls).toHaveLength(before);
  await typeInto(getField('Referencia'), reference);
  summary('1 a 1 de 1');
  expect(api.lastPage().get('reference_id')).toBe('eq.' + reference);
  expect(api.lastPage().getAll('created_at')).toEqual(['gte.2026-01-10T05:00:00.000Z', 'lt.2026-01-12T05:00:00.000Z']);
  expect(rows()[0]?.textContent).toContain('Movement 0050');
  expect(screenText()).toContain('654,321');
  await press(getButton('Limpiar filtros'));
  summary('1 a 50 de 51');
  expect(api.lastPage().has('type')).toBe(false);
  expect(api.lastPage().has('reference_id')).toBe(false);
  expect(backend.requests.filter(r => r.path.includes('get_admin_wallet_stats'))).toHaveLength(1);
});

it('keeps pending recharges usable without stats and orders globally for the operator', async () => {
  nav.role = 'operator';
  const recharges = movements.map((row, i) => ({
    id: row.id, status: 'pending', amount: 100 - i, created_at: at, users: { full_name: 'Requester ' + row.id },
  }));
  const api = serve(backend, 'wallet_recharge_requests', recharges);
  backend.onPath('/rest/v1/rpc/get_admin_wallet_stats', () => json({}, { status: 403 }));
  await render(WalletPage);
  expect(screenText()).toContain('Total no disponible');
  await press(getButton('Monto'));
  expect(api.lastPage().get('order')).toBe('amount.asc.nullslast,id.asc');
  expect(rows()[0]?.textContent).toContain('Requester 0050');
  expect(screenText()).not.toContain('Aprobar');
  await selectOption(size(), '50');
  expect(api.lastPage().get('limit')).toBe('51');
  expect(rows()).toHaveLength(50);
  summary('1 a 50 de 51');
});

it('after approval refreshes circulation and returns once from an emptied last page', async () => {
  const pending = movements.slice(0, 21).map(row => ({
    id: row.id, status: 'pending', amount: 40, created_at: at, users: { full_name: 'Requester ' + row.id },
  }));
  const api = serve(backend, 'wallet_recharge_requests', pending);
  backend.onPath('/rest/v1/rpc/approve_wallet_recharge', () => {
    pending.pop();
    return json(null);
  });
  backend.onPath('/rest/v1/rpc/get_admin_wallet_stats', () => json({ total_in_circulation: pending.length === 21 ? 123 : 456 }));
  await render(WalletPage);
  await press(next());
  summary('21 a 21 de 21');
  await press(document.querySelector<HTMLButtonElement>('tbody button')!);
  await press(getButton('Confirmar'));
  summary('1 a 20 de 20');
  expect(screenText()).toContain('456');
  expect(isDisabled(next())).toBe(true);
  expect(api.calls.filter(r => r.method === 'GET').map(r => params(r).get('offset'))).toEqual(['0', '20', '20', '0']);
});

it('finds an active gift beyond an initial page of legacy transfers', async () => {
  const api = serve(backend, 'wallet_transfers', gifts.map((gift, i) => ({
    ...gift, kind: i === 20 ? 'gift' : 'transfer',
  })));
  await render(GiftsPage);
  await press(getButton(/^Regalos\s*1$/));
  summary('1 a 1 de 1');
  expect(api.lastPage().get('reversed_at')).toBe('is.null');
  expect(api.lastPage().get('kind')).toBe('eq.gift');
  expect(rows()).toHaveLength(1);
});

// TG-120: tc_credited is whole CUP since Recarga V2 (1 TriciCoin = 1 CUP). The page showed it as
// "13600.00 TC" next to "13,600 CUP": no thousands separator, two decimals and the old unit.
it('shows whole TriciCoin amounts the way the rest of the panel does', async () => {
  const whole = [{ ...receipts[0], tc_credited: '13600.00', usd_charged: '14.21' }];
  serve(backend, 'wallet_receipts', whole);
  await render(ReceiptsPage);
  const cards = document.querySelectorAll('p.font-editorial');
  expect(cards[2]?.textContent).toBe(formatTriciCoin(13600));
  expect(rows()[0]?.textContent).toContain(formatTriciCoin(13600));
  expect(screenText()).not.toContain('13600.00');
  expect(screenText()).not.toMatch(/\bTC\b/);
});

it('keeps a complete receipt sum and PDF count when the independent total fails', async () => {
  serve(backend, 'wallet_receipts', receipts, req =>
    req.method === 'HEAD' && !params(req).has('pdf_storage_path') ? new Response(null, { status: 403 }) : undefined);
  await render(ReceiptsPage);
  summary('1 a 50');
  const cards = document.querySelectorAll('p.font-editorial');
  expect(cards[0]?.textContent).toBe('Total no disponible');
  expect(cards[1]?.textContent).toBe(formatUSD(52.65));
  expect(cards[2]?.textContent).toBe('11.11 TriciCoin');
  expect(cards[3]?.textContent).toBe('6');
  expect(isDisabled(next())).toBe(false);
});
