import type { ComponentType, ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { getButton, press, renderScreen, screenText, waitFor } from '@tricigo/screen-test/dom';
import {
  emptyRestResponse, installFakeSupabase, json, restRowsResponse, type FakeSupabase,
} from '@tricigo/screen-test/fakeSupabase';
import { AdminToastProvider } from '@/components/ui/AdminToast';
import Audit from '@/app/audit/page';
import Support from '@/app/support/page';
import Fraud from '@/app/fraud/page';
import Referrals from '@/app/referrals/page';
import Notifications from '@/app/notifications/page';
import Wallet from '@/app/wallet/page';
import Earnings from '@/app/earnings/page';
import Ride from '@/app/rides/[id]/page';
import Cancellation from '@/app/cancellations/[id]/page';
import Drivers from '@/app/drivers/page';
import DriverDetail from '@/app/drivers/[id]/page';
import UserDetail from '@/app/users/[id]/page';

const panel = vi.hoisted(() => ({
  role: 'admin', id: 'row', router: { push: vi.fn(), replace: vi.fn(), back: vi.fn(), refresh: vi.fn() },
}));
vi.mock('next/navigation', () => ({
  useParams: () => ({ id: panel.id }),
  useRouter: () => panel.router,
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => '/',
}));
vi.mock('next/link', () => ({
  default: ({ href, children }: { href: string; children?: ReactNode }) => <a href={href}>{children}</a>,
}));
vi.mock('@/lib/panelRole', () => ({ usePanelRole: () => ({ role: panel.role, loading: false }) }));
vi.mock('@/lib/useAdminUser', () => ({
  useAdminUser: () => ({ user: null, userId: 'staff', email: '', loading: false }),
}));

const user = { id: 'account-123', full_name: 'Test Account', role: 'customer', is_active: true, level: 'bronce' };
const driver = { id: 'profile-456', user_id: 'driver-account', full_name: 'Test Driver', status: 'approved' };
const row = { id: 'row', created_at: '2026-12-01T10:00:00Z' };
let backend: FakeSupabase;

beforeEach(async () => {
  panel.role = 'admin';
  panel.id = row.id;
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', emptyRestResponse);
  backend.onPath('/rest/v1/rpc/', () => json(null));
  await backend.signIn({ id: '99999999-9999-4999-8999-999999999999' });
});

function rows(table: string, ...items: object[]) {
  backend.onPath('/rest/v1/' + table, (req) => restRowsResponse(req, items));
}

async function show(Page: ComponentType) {
  await renderScreen(() => <AdminToastProvider><Page /></AdminToastProvider>);
}

function link(href: string, text: string) {
  expect(document.querySelector(`a[href="${href}"]`)?.textContent).toContain(text);
}

describe('panel people', () => {
  it.each([
    { Page: Audit, table: 'admin_actions', field: 'actor', id: 'admin_id', data: { action: 'approve_driver', target_type: 'driver' } },
    { Page: Support, table: 'support_tickets', field: 'requester', id: 'user_id', data: { subject: 'Test ticket', category: 'other', priority: 'normal', status: 'open' } },
    { Page: Fraud, table: 'fraud_alerts', field: 'user', id: 'user_id', data: { severity: 'high', alert_type: 'other', resolved: false, details: null } },
  ])('keeps named and unreadable people in $table', async ({ Page, table, field, id, data }) => {
    if (Page === Support) panel.role = 'marketing';
    if (Page === Fraud) panel.role = 'operator';
    rows(table,
      { ...row, ...data, [id]: user.id, [field]: user },
      { ...row, ...data, id: 'second', [id]: 'unreadable', [field]: null },
    );
    await show(Page);
    await waitFor(() => link('/users/account-123', user.full_name));
    link('/users/unreadable', 'unreadab…');
    expect(document.querySelector('button a')).toBeNull();
  });

  it('loads the requester when a notification opens a ticket outside the list', async () => {
    const id = '11111111-1111-4111-8111-111111111111';
    const original = HTMLElement.prototype.scrollIntoView;
    HTMLElement.prototype.scrollIntoView = vi.fn();
    window.history.replaceState(null, '', `/support?ticket=${id}`);
    try {
      backend.onPath('/rest/v1/support_tickets', (req) => {
        if (!req.path.includes(`id=eq.${id}`)) return json([]);
        const selected = decodeURIComponent(req.path).includes('requester:users!support_tickets_user_id_fkey');
        return restRowsResponse(req, [{
          ...row, id, user_id: user.id, subject: 'Test ticket', status: 'resolved', category: 'other',
          requester: selected ? user : null,
        }]);
      });
      await show(Support);
      await waitFor(() => link('/users/account-123', user.full_name));
    } finally {
      window.history.replaceState(null, '', '/');
      HTMLElement.prototype.scrollIntoView = original;
    }
  });

  it('distinguishes the referrer and referee', async () => {
    rows('referrals', { ...row, code: 'TEST', status: 'pending', bonus_amount: 10, referrer_id: user.id, referrer: user,
      referee_id: 'second-account', referee: { full_name: 'Test Invitee' } });
    await show(Referrals);
    await waitFor(() => link('/users/account-123', user.full_name));
    link('/users/second-account', 'Test Invitee');
  });

  it('shows the recipient of a personal push in operator history', async () => {
    panel.role = 'operator';
    rows('notification_log', { ...row, title: 'Test', target_type: 'user', sent_count: 1, target_user_id: user.id, recipient: user });
    await show(Notifications);
    await waitFor(() => link('/users/account-123', user.full_name));
  });

  it('shows the owners of both wallets, even when staff created the transaction', async () => {
    rows('ledger_transactions', { ...row, type: 'transfer', created_by: 'staff', ledger_entries: [
      { amount: -10, account: { user_id: user.id, owner: user } },
      { amount: 10, account: { user_id: 'unreadable', owner: null } },
    ] });
    await show(Wallet);
    await press(getButton('Libro mayor'));
    await waitFor(() => link('/users/account-123', user.full_name));
    link('/users/unreadable', 'unreadab…');
    expect(document.querySelector('a[href="/users/staff"]')).toBeNull();
  });

  it('links the ranked driver by profile id', async () => {
    rows('rpc/get_top_drivers', { driver_id: driver.id, driver_name: driver.full_name, rides_count: 1, revenue: 1 });
    await show(Earnings);
    await waitFor(() => link('/drivers/profile-456', driver.full_name));
  });

  it.each([true, false])('links the ride participants with names available = %s', async (available) => {
    rows('rides', { ...row, customer_id: user.id, driver_id: driver.id, status: 'completed',
      service_type: 'triciclo_basico', ride_mode: 'passenger', payment_method: 'cash', final_fare_cup: 100,
      pickup_address: 'Test pickup', dropoff_address: 'Test destination', estimated_fare_cup: 100, dispatch_round: 1 });
    rows('driver_profiles', driver);
    if (available) {
      backend.onPath('/rest/v1/users', (req) => restRowsResponse(req, [req.path.includes(driver.user_id) ? driver : user]));
    }
    await show(Ride);
    await waitFor(() => link('/users/account-123', available ? user.full_name : 'account-…'));
    link('/drivers/profile-456', available ? driver.full_name : 'profile-…');
  });

  it('links the two parties to a cancellation review', async () => {
    rows('cancellation_reviews', { ...row, customer_id: user.id, driver_id: driver.id, status: 'pending', risk_score: 70, ride_ids: [], signals: {} });
    rows('driver_profiles', driver);
    backend.onPath('/rest/v1/users', (req) => restRowsResponse(req, [req.path.includes(driver.user_id) ? driver : user]));
    await show(Cancellation);
    await waitFor(() => link('/users/account-123', user.full_name));
    link('/drivers/profile-456', driver.full_name);
  });

  it('uses real links for the desktop and mobile driver lists', async () => {
    rows('panel_driver_profiles', { ...row, ...driver });
    await show(Drivers);
    await waitFor(() => expect(document.querySelectorAll('a[href="/drivers/profile-456"]')).toHaveLength(2));
    link('/drivers/profile-456', driver.full_name);
  });

  describe.each(['operator', 'marketing'])('%s records', (role) => {
    beforeEach(() => { panel.role = role; });

    it('links to the account from a driver profile', async () => {
      panel.id = driver.id;
      rows('panel_driver_profiles', { ...row, ...driver });
      rows('driver_profiles', { ...row, ...driver, users: { full_name: driver.full_name, wallet_accounts: [] } });
      await show(DriverDetail);
      await waitFor(() => link('/users/driver-account', 'Ver ficha de usuario'));
    });

    it.each([true, false])('checks for a driver profile regardless of account role (exists = %s)', async (exists) => {
      panel.id = user.id;
      rows('users', { ...row, ...user });
      rows('panel_driver_profiles', ...(exists ? [{ id: driver.id, user_id: user.id }] : []));
      await show(UserDetail);
      await waitFor(() => expect(screenText()).toContain(user.full_name));
      await waitFor(() => expect(backend.requests.some(({ path }) =>
        path.startsWith('/rest/v1/panel_driver_profiles?') && path.includes('user_id=eq.account-123'),
      )).toBe(true));
      if (exists) await waitFor(() => link('/drivers/profile-456', 'Ver ficha de conductor'));
      else expect(document.querySelector('a[href^="/drivers/"]')).toBeNull();
    });
  });
});
