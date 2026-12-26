// TG-15 section 12. Follow the directory's three reads without opening an account.
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { flush, getButton, isDisabled, press, renderScreen, screenText } from '@tricigo/screen-test/dom';
import { installFakeSupabase, json, type FakeRequest, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';
import Businesses from '@/app/businesses/page';
import { deferred, params, serve } from './pagingFixture';

vi.mock('next/link', () => ({
  default: ({ href, children }: { href: string; children: ReactNode }) => <a href={href}>{children}</a>,
}));

const company = (id: string, status = 'approved', owner = false) => ({
  id, name: 'Sample ' + id, status, is_fleet_owner: owner,
  created_at: '2026-01-01T12:00:00Z', monthly_budget_trc: 0, current_month_spent: 0,
});
const accounts = [
  company('request', 'pending'), company('owner', 'approved', true), company('client'),
  company('paused', 'suspended'), company('denied', 'rejected'), company('legacy', 'approved', true),
];
const fleets = ['request', 'owner', 'paused', 'denied'].map(id => ({
  id: 'fleet-' + id, corporate_account_id: id,
}));
const members = [
  ...fleets.map(f => ({ fleet_id: f.id, status: 'pending_review' })),
  { fleet_id: 'fleet-owner', status: 'pending_review' },
  { fleet_id: 'fleet-request', status: 'active' },
];
const label = (key: string) => tr(key, { ns: 'admin' });
const tab = (status: string) => getButton(label('businesses.filter_' + status));
const next = () => getButton(label('pagination.next_page'));
const failed = () => json({ message: 'Directory unavailable' }, { status: 400 });
let backend: FakeSupabase;

function listed(req: FakeRequest, key: string) {
  const value = params(req).get(key);
  return value?.slice(4, -1).split(',') ?? [];
}

beforeEach(() => {
  backend = installFakeSupabase();
  serve(backend, 'corporate_accounts', accounts);
  backend.onPath('/rest/v1/driver_fleets', req =>
    json(fleets.filter(f => listed(req, 'corporate_account_id').includes(f.corporate_account_id))));
  backend.onPath('/rest/v1/fleet_members', req => json(members.filter(m =>
    listed(req, 'fleet_id').includes(m.fleet_id) && params(req).get('status') === 'eq.' + m.status)));
});

afterEach(() => {
  for (const req of backend.requests) {
    expect(req.method).toBe('GET');
    expect(req.path.split('?')[0]).toMatch(/^\/rest\/v1\/(corporate_accounts|driver_fleets|fleet_members)$/);
  }
});

// Check both the table and the linked compact card. The status and amount columns are unrelated.
function expectAccount(id: string, fleet: boolean, pending = 0) {
  const name = 'Sample ' + id;
  const cell = Array.from(document.querySelectorAll('tbody tr td:first-child'))
    .find(td => td.textContent?.startsWith(name));
  const card = document.querySelector(`a[href="/businesses/${id}"]`);
  for (const node of [cell, card]) {
    expect(node?.textContent).toContain(name);
    const tags = Array.from(node!.querySelectorAll('span'), span => span.textContent);
    expect(tags.includes('Flota')).toBe(fleet);
    const counts = tags.filter(text => /^\d+ conductor(?:es)? por revisar$/.test(text ?? ''));
    const key = pending === 1 ? 'businesses.pending_drivers_one' : 'businesses.pending_drivers_other';
    expect(counts).toEqual(pending ? [tr(key, { ns: 'admin', count: pending })] : []);
  }
}

describe('fleet identification and review queue', () => {
  it('labels an unapproved application and an existing owner, leaving a corporate client unmarked', async () => {
    await renderScreen(Businesses);
    expectAccount('request', true, 1);
    expectAccount('owner', true, 2);
    expectAccount('client', false);
    expectAccount('legacy', true);
  });

  it.each([['suspended', 'paused'], ['rejected', 'denied']])(
    'keeps the fleet label on a %s company without offering members for review',
    async (status, id) => {
      await renderScreen(Businesses);
      const start = backend.requests.length;
      await press(tab(status));
      expectAccount(id, true);
      expect(screenText()).not.toContain('Sample owner');
      expect(backend.requests.slice(start).some(req => req.path.includes('/fleet_members'))).toBe(false);
    },
  );

  it('clears old cards and skips both dependent lookups on an empty filter', async () => {
    serve(backend, 'corporate_accounts', [company('owner')]);
    await renderScreen(Businesses);
    expectAccount('owner', true, 2);
    const start = backend.requests.length;
    await press(tab('pending'));
    // There is a company, in another tab: only the filter has nothing (TG-15).
    expect(screenText()).toContain('Nada coincide con estos filtros');
    expect(screenText()).not.toContain(label('businesses.empty_title'));
    expect(screenText()).not.toContain('Sample owner');
    expect(backend.requests.slice(start)).toHaveLength(1);
  });

  it('scopes both fleet reads to page two and resets the offset on changing status', async () => {
    const rows = Array.from({ length: 19 }, (_, i) => company(String(i)));
    // Keep these two sentinels on opposite pages regardless of ID tie breaking.
    const calls = serve(backend, 'corporate_accounts', [
      { ...company('request', 'pending'), created_at: '2026-01-02T12:00:00Z' },
      ...rows,
      { ...company('owner'), created_at: '2025-12-31T12:00:00Z' },
    ]);
    await renderScreen(Businesses);
    expectAccount('request', true, 1);
    expect(screenText()).not.toContain('Sample owner');
    const start = backend.requests.length;
    await press(next());
    expectAccount('owner', true, 2);
    expect(isDisabled(next())).toBe(true);
    const lookups = backend.requests.slice(start).filter(req => req.path.includes('/driver_fleets'));
    expect(lookups.map(req => listed(req, 'corporate_account_id'))).toEqual([['owner'], ['owner']]);
    await press(tab('pending'));
    expect(calls.lastPage().get('offset')).toBe('0');
    expect(calls.lastPage().get('status')).toBe('eq.pending');
    expectAccount('request', true, 1);
    expect(screenText()).not.toContain('Sample owner');
  });
});

describe('fleet reads under delay and failure', () => {
  it.each(['success', 'error'])('ignores a late member %s after switching to approved accounts', async result => {
    const late = deferred();
    backend.onPath('/rest/v1/fleet_members', () => late.promise);
    await renderScreen(Businesses);
    expect(backend.requests.some(req => req.path.includes('/fleet_members'))).toBe(true);
    backend.onPath('/rest/v1/fleet_members', () => json([{ fleet_id: 'fleet-owner' }]));
    await press(tab('approved'));
    expectAccount('owner', true, 1);
    late.release(result === 'error' ? failed() : json([{ fleet_id: 'fleet-request' }]));
    await flush();
    expect(tab('approved').getAttribute('aria-pressed')).toBe('true');
    expectAccount('owner', true, 1);
    expect(screenText()).not.toContain('Sample request');
    expect(screenText()).not.toContain(label('common.load_error'));
  });

  it.each(['corporate_accounts', 'driver_fleets', 'fleet_members'] as const)(
    'reports a failed %s read and retries the filtered list instead of assuming zero',
    async table => {
      await renderScreen(Businesses);
      backend.onPath('/rest/v1/' + table, failed);
      await press(tab('pending'));
      expect(screenText()).toContain(label('common.load_error'));
      expect(screenText()).not.toContain(label('businesses.empty_title'));
      expect(screenText()).not.toContain('Sample owner');
      const retryRows = {
        corporate_accounts: [company('request', 'pending')],
        driver_fleets: [{ id: 'fleet-request', corporate_account_id: 'request' }],
        fleet_members: [{ fleet_id: 'fleet-request' }],
      };
      backend.onPath('/rest/v1/' + table, () => json(retryRows[table]));
      await press(getButton(label('common.retry')));
      expect(screenText()).not.toContain(label('common.load_error'));
      expect(tab('pending').getAttribute('aria-pressed')).toBe('true');
      expectAccount('request', true, 1);
      expect(screenText()).not.toContain('Sample owner');
    },
  );
});

it.each(['corporate_accounts', 'driver_fleets', 'fleet_members'] as const)(
  'TG199 recovers a last full page after %s fails', async table => {
    const rows = Array.from({ length: 39 }, (_, i) => company(String(i).padStart(3, '0')));
    serve(backend, 'corporate_accounts', [...rows, company('owner'), company('request', 'pending')]);
    await renderScreen(Businesses);
    await press(tab('approved'));
    expect(isDisabled(next())).toBe(false);
    backend.onPath('/rest/v1/' + table, failed);
    await press(next());
    expect(screenText()).toContain(label('common.load_error'));
    expect(screenText()).not.toContain('Sample 000');
    serve(backend, 'corporate_accounts', [...rows, company('owner'), company('request', 'pending')]);
    backend.onPath('/rest/v1/driver_fleets', req =>
      json(fleets.filter(f => listed(req, 'corporate_account_id').includes(f.corporate_account_id))));
    backend.onPath('/rest/v1/fleet_members', () => json([{ fleet_id: 'fleet-owner' }]));
    await press(getButton(label('common.retry')));
    expectAccount('owner', true, 1);
    expect(screenText()).not.toContain('Sample request');
    expect(isDisabled(next())).toBe(true);
    expect(tab('approved').getAttribute('aria-pressed')).toBe('true');
  },
);

it('TG199 skips dependent lookups for the previous filter after a late page', async () => {
  const held = deferred();
  serve(backend, 'corporate_accounts', accounts, req => {
    if (params(req).get('status') === 'eq.approved') return held.promise;
  });
  await renderScreen(Businesses);
  await press(tab('approved'));
  await press(tab('pending'));
  expectAccount('request', true, 1);
  const count = backend.requests.length;
  held.release(json(Array.from({ length: 21 }, (_, n) => company(String(n)))));
  await flush();
  expect(backend.requests).toHaveLength(count);
  expectAccount('request', true, 1);
  expect(isDisabled(next())).toBe(true);
});

// TG-251: the contact of a rejected company is erased (00812). A blank phone alone does not say that.
describe('the contact in the directory', () => {
  const contactOf = (id: string) => {
    const row = Array.from(document.querySelectorAll('tbody tr')).find(tr => tr.textContent?.startsWith('Sample ' + id));
    expect(row, id).toBeDefined();
    return row!.querySelectorAll('td')[1]!.textContent;
  };

  it('says "Borrado" only for a company whose decision erased it', async () => {
    const contact = (phone: string, email: string | null) => ({ contact_phone: phone, contact_email: email });
    serve(backend, 'corporate_accounts', [
      { ...company('normal', 'pending'), ...contact('+5351234567', 'a@example.invalid') },
      { ...company('mail', 'pending'), ...contact('', 'solo@example.invalid') },
      { ...company('blank', 'pending'), ...contact('', null) },
      { ...company('open'), ...contact('', null) },
      { ...company('erased', 'rejected'), ...contact('', null) },
      // Rejected before 00812 was applied.
      { ...company('kept', 'rejected'), ...contact('+5357654321', null) },
      { ...company('denied', 'rejected'), ...contact('', null) },
      { ...company('flag', 'rejected', true), ...contact('', null) },
    ]);
    await renderScreen(Businesses);
    expect(contactOf('normal')).toBe('+5351234567');
    expect(contactOf('mail')).toBe('solo@example.invalid');
    expect(contactOf('blank')).toBe('—');
    expect(contactOf('open')).toBe('—');
    expect(contactOf('erased')).toBe('Borrado');
    expect(contactOf('kept')).toBe('+5357654321');
    expect(contactOf('denied')).toBe('—');
    expect(contactOf('flag')).toBe('—');
  });
});
