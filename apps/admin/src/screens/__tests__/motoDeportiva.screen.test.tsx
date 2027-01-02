// TG-15 section 11. Only the three read RPCs are allowed in this screen suite.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  asScreenText, flush, getButton, getByText, getField, press, queryAllButtons,
  renderScreen, screenText, typeInto,
} from '@tricigo/screen-test/dom';
import { installFakeSupabase, json, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';
import { formatCUP } from '@tricigo/utils';
import MotoDeportiva from '@/app/moto-deportiva/page';
import { AdminToastProvider } from '@/components/ui/AdminToast';
import { formatAdminDate } from '@/lib/formatDate';
import { deferred } from './pagingFixture';

const path = '/rest/v1/rpc/admin_moto_deportiva_';
const overview = path + 'overview';
const subscribers = path + 'subscribers';
const metrics = path + 'metrics';
const at = '2026-01-07T12:00:00Z';
const summary = {
  active: true, status: 'available', waitlist_count: 2, last_notice_at: at,
  pilots: [
    { driver_profile_id: 'a', full_name: 'Pilot A', is_online: true, status: 'approved', vehicle_id: 'va',
      make: 'Yamaha', model: 'R6', plate_number: 'M100', is_chosen: true, vehicle_review_status: 'approved', sport_status: 'approved' },
    { driver_profile_id: 'b', full_name: 'Pilot B', is_online: false, status: 'approved', vehicle_id: 'vb',
      make: 'Honda', model: 'CBR', plate_number: null, is_chosen: true, vehicle_review_status: 'approved', sport_status: 'pending' },
  ],
};
const waiting = [
  { user_id: 'one', full_name: 'Test Alpha', phone: null, subscribed_at: at, notified_at: null },
  { user_id: 'two', full_name: null, phone: 'TEST-890', subscribed_at: at, notified_at: at },
];
const label = (key: string, options = {}) => tr(`moto_deportiva.${key}`, { ns: 'admin', ...options });
const period = (count: number) => getButton(label('days', { count }));
const open = () => renderScreen(() => <AdminToastProvider><MotoDeportiva /></AdminToastProvider>);
let backend: FakeSupabase;

function report(days: number) {
  return json({
    days, subscribers_now: 2, subscribers_new: 1, notices_sent: 3, people_notified: 4,
    requests: days * 2, completed: days, canceled: days - 1, switched_to_moto: 2,
    revenue_cup: days * 500, first_ride_people: 5, pilot_hours_online: 6.5,
  });
}

function metric(key: string) {
  return getByText(label(key)).nextElementSibling?.textContent;
}

function tableRow(text: string) {
  const row = Array.from(document.querySelectorAll('tbody tr')).find(r => r.textContent?.includes(text));
  return Array.from(row?.querySelectorAll('td') ?? [], cell => asScreenText(cell.textContent ?? ''));
}

beforeEach(() => {
  backend = installFakeSupabase();
  backend.onPath(overview, () => json({ ...summary, visible: true }));
  backend.onPath(subscribers, () => json({ subscribers: waiting }));
  backend.onPath(metrics, req => report((req.body as { p_days: number }).p_days));
});

afterEach(() => {
  for (const req of backend.requests) {
    expect(req.method).toBe('POST');
    expect([overview, subscribers, metrics]).toContain(req.path);
  }
});

describe('Moto Deportiva overview', () => {
  it.each(['available', 'busy', 'offline', 'off'])('shows %s independently of card visibility', async status => {
    backend.onPath(overview, () => json({ ...summary, active: status !== 'off', status, visible: false }));
    await open();
    expect(getByText(label('status_' + status))).toBeDefined();
    expect(screenText()).toContain(label('card_hidden_badge'));
    expect(getByText(label('last_notice', { when: formatAdminDate(at) }))).toBeDefined();
    expect(screenText()).toContain(label('subscribers', { count: 2 }));
  });

  it('keeps the pilot connection state attached to the right pilot', async () => {
    await open();
    expect(tableRow('Pilot A').slice(0, 4)).toEqual(['Pilot A', 'Yamaha · R6 · M100', label('mark_approved'), label('yes')]);
    expect(tableRow('Pilot B').slice(0, 4)).toEqual(['Pilot B', `Honda · CBR · ${label('no_plate')}`, label('mark_pending'), label('no')]);
    // 00856: no pilot is added by phone any more; the marks are reviewed with the vehicles.
    expect(screenText()).not.toContain(tr('moto_deportiva.pilot_phone', { ns: 'admin' }));
    expect(screenText()).toContain(label('pilots_how'));
    expect(queryAllButtons(label('hide_card'))).toHaveLength(1);
    expect(screenText()).not.toContain(label('card_hidden_badge'));
  });

  // Each mark to review leads to where it can be decided.
  it.each([
    ['approved', 'approved', '/vehicle-review'], ['suspended', 'pending', '/vehicle-review'],
    ['under_review', 'pending', '/drivers/b'], ['approved', 'rejected', '/drivers/b'],
  ])('a mark of a driver %s with a moto %s goes to %s', async (status, vehicle_review_status, href) => {
    backend.onPath(overview, () => json({ ...summary, visible: true, pilots: [{ ...summary.pilots[1], status, vehicle_review_status }] }));
    await open();
    expect(getByText(label('mark_pending')).closest('a')?.getAttribute('href')).toBe(href);
  });

  it('supports an older overview without a card switch and empty lists', async () => {
    backend.onPath(overview, () => json({
      active: false, status: 'off', pilots: [], last_notice_at: null, waitlist_count: 0,
    }));
    backend.onPath(subscribers, () => json({ subscribers: [] }));
    await open();
    expect(queryAllButtons(label('hide_card'))).toHaveLength(0);
    expect(queryAllButtons(label('show_card'))).toHaveLength(0);
    expect(screenText()).toContain(label('last_notice', { when: '—' }));
    expect(screenText()).toContain(label('no_pilots'));
    expect(screenText()).toContain(label('no_subscribers'));
  });

  it('distinguishes a role refusal from a missing RPC', async () => {
    backend.onPath(path, () => json({ error: 'forbidden' }));
    await open();
    expect(screenText()).toContain(label('err_forbidden'));
    expect(screenText()).not.toContain(label('unavailable'));
    expect(screenText()).not.toContain(label('pilots'));
    expect(screenText()).toContain(label('metrics_unavailable'));
  });

  it('keeps the metrics available when an overview RPC is missing', async () => {
    backend.onPath(overview, () => json({ code: 'PGRST202', message: 'Missing function' }, { status: 404 }));
    await open();
    expect(screenText()).toContain(label('unavailable'));
    expect(screenText()).not.toContain(label('err_forbidden'));
    expect(metric('m_requests')).toBe('60');
  });
});

describe('Moto Deportiva waitlist', () => {
  it('filters nullable names and phones locally and restores the full list', async () => {
    await open();
    expect(tableRow('Test Alpha').slice(0, 4)).toEqual(['Test Alpha', '—', asScreenText(formatAdminDate(at)), '—']);
    expect(tableRow('TEST-890').slice(0, 2)).toEqual(['—', 'TEST-890']);
    const filter = getField(label('filter'));
    await typeInto(filter, '  ALpH  ');
    expect(screenText()).toContain('Test Alpha');
    expect(screenText()).not.toContain('TEST-890');
    await typeInto(filter, '89');
    expect(screenText()).not.toContain('Test Alpha');
    expect(screenText()).toContain('TEST-890');
    expect(screenText()).toContain(label('subscribers', { count: 2 }));
    await typeInto(filter, '');
    expect(screenText()).toContain('Test Alpha');
    expect(screenText()).toContain('TEST-890');
    expect(backend.requests).toHaveLength(3);
  });

  it('keeps the selected metrics when a slow waitlist eventually loads', async () => {
    const slow = deferred();
    backend.onPath(subscribers, () => slow.promise);
    await open();
    await press(period(7));
    expect(metric('m_requests')).toBe('14');
    slow.release(json({ subscribers: waiting }));
    await flush();
    expect(screenText()).toContain('Test Alpha');
    expect(period(7).getAttribute('aria-pressed')).toBe('true');
    expect(metric('m_requests')).toBe('14');
  });
});

describe('Moto Deportiva period metrics', () => {
  it('matches each period to its own request, totals and pilot retention note', async () => {
    await open();
    for (const days of [30, 7, 90]) {
      if (days !== 30) await press(period(days));
      expect(period(days).getAttribute('aria-pressed')).toBe('true');
      expect(metric('m_requests')).toBe(String(days * 2));
      expect(metric('m_completed')).toBe(String(days));
      expect(metric('m_canceled')).toBe(String(days - 1));
      expect(metric('m_switched')).toBe('2');
      expect(metric('m_revenue')).toBe(formatCUP(days * 500));
      expect(metric('m_first_ride')).toBe('5');
      expect(metric('m_pilot_hours')).toBe('6.5');
      expect(screenText()).toContain(label('m_pilot_hours_note'));
      expect(metric('m_subscribers')).toBe('2');
      expect(screenText()).toContain(label('m_subscribers_new', { count: 1 }));
      expect(metric('m_notices')).toBe('3');
      expect(screenText()).toContain(label('m_people_notified', { count: 4 }));
    }
    expect(backend.requests.filter(r => r.path === metrics).map(r => r.body))
      .toEqual([{ p_days: 30 }, { p_days: 7 }, { p_days: 90 }]);
    expect(backend.requests).toHaveLength(5);
  });

  // The reversed response order is reproduced separately in the TG-197 report.
  it.each([true, false])('finishes on 90 days after a rapid switch (earlier request succeeds: %s)', async ok => {
    await open();
    const seven = deferred();
    const ninety = deferred();
    backend.onPath(metrics, req => (req.body as { p_days: number }).p_days === 7 ? seven.promise : ninety.promise);
    await press(period(7));
    await press(period(90));
    expect(period(90).getAttribute('aria-pressed')).toBe('true');
    seven.release(ok ? report(7) : json({ message: 'Unavailable' }, { status: 400 }));
    await flush();
    ninety.release(report(90));
    await flush();
    expect(period(90).getAttribute('aria-pressed')).toBe('true');
    expect(metric('m_requests')).toBe('180');
    expect(screenText()).not.toContain(label('metrics_unavailable'));
  });

  it('recovers from a metrics failure on the next period without losing the waitlist filter', async () => {
    await open();
    await typeInto(getField(label('filter')), '89');
    backend.onPath(metrics, () => json({ message: 'Unavailable' }, { status: 400 }));
    await press(period(7));
    expect(screenText()).toContain(label('metrics_unavailable'));
    expect(screenText()).not.toContain(label('m_requests'));
    expect(screenText()).toContain('Pilot A');
    backend.onPath(metrics, () => report(90));
    await press(period(90));
    expect(screenText()).not.toContain(label('metrics_unavailable'));
    expect(metric('m_requests')).toBe('180');
    expect(screenText()).toContain('TEST-890');
    expect(screenText()).not.toContain('Test Alpha');
  });
});
