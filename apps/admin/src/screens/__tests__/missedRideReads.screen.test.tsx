// TG-15 section 3. Read the two data sources without contacting anyone.
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  flush, getButton, getSelect, isDisabled, press, queryAllButtons, renderScreen, screenText, selectOption,
} from '@tricigo/screen-test/dom';
import { installFakeSupabase, json, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';
import { canOpenPanelPath, type PanelRole } from '@tricigo/utils/adminPanelAccess';
import MissedRidesPage from '@/app/missed-rides/page';
import { AdminToastProvider } from '@/components/ui/AdminToast';
import { at, deferred } from './pagingFixture';

const panel = vi.hoisted(() => ({ role: 'operator' as PanelRole }));
vi.mock('@/lib/panelRole', () => ({ usePanelRole: () => ({ role: panel.role, loading: false }) }));
vi.mock('next/link', () => ({
  default: ({ href, children }: { href: string; children?: ReactNode }) => <a href={href}>{children}</a>,
}));

const list = '/rest/v1/rpc/admin_missed_riders';
const current = '/rest/v1/rpc/admin_missed_ride_coupon';
const roles = ['operator', 'admin', 'super_admin'] as const;
const label = (key: string, options = {}) => tr('missed_rides.' + key, { ns: 'admin', ...options });
const retry = tr('common.retry', { ns: 'admin' });
const unavailable = tr('ops_errors.MISSED_RIDES_UNAVAILABLE', { ns: 'admin' });
const missing = () => json({ code: 'PGRST202', message: 'Synthetic missing function' }, { status: 404 });
const days = (value: string) => selectOption(getSelect(label('days_label')), value);
const contacted = () => press(getButton(label('tab_contacted')));
const coupon = {
  id: 'sample', code: 'QA-CURRENT', type: 'percentage_discount', discount_percent: '12',
  current_uses: '2', max_uses: '7', valid_until: null,
};
const pending = {
  user_id: 'a', full_name: 'Muestra A', phone: '0000000000', failed_requests: '3', last_failed_at: at,
  last_pickup: 'Punto A', last_dropoff: 'Punto B', in_segment: true, contacts: '0', coupon_status: 'none',
};
const history = {
  ...pending, user_id: 'b', full_name: 'Muestra B', contacts: '1', last_contacted_at: at,
  last_contacted_by: 'Equipo Azul', in_segment: false, rode_after_contact: true, coupon_status: 'used',
};

let backend: FakeSupabase;
const queries = () => backend.requests.filter(r => r.path === list).map(r => r.body);

async function open(role: PanelRole = 'operator') {
  panel.role = role;
  expect(canOpenPanelPath(role, '/missed-rides')).toBe(true);
  await renderScreen(() => <AdminToastProvider><MissedRidesPage /></AdminToastProvider>);
}

beforeEach(() => {
  vi.spyOn(window, 'open').mockReturnValue(null);
  backend = installFakeSupabase();
  backend.onPath(list, req => json([(req.body as { p_view: string }).p_view === 'pending' ? pending : history]));
  backend.onPath(current, () => json(coupon));
});

afterEach(() => {
  try {
    expect(window.open).not.toHaveBeenCalled();
    for (const req of backend.requests) {
      expect(req.method).toBe('POST');
      expect([list, current]).toContain(req.path);
    }
  } finally {
    vi.restoreAllMocks();
  }
});

describe('unmatched rider reads', () => {
  it.each(roles)('%s sees contact eligibility and the right history through all periods', async role => {
    await open(role);
    expect(screenText()).toContain('Punto A → Punto B');
    expect(screenText()).toContain(label('status_pending'));
    expect(screenText()).toContain(label('coupon_uses', { used: 2, max: 7 }));
    expect(screenText()).toContain(label('coupon_discount', { discount: 'un 12 %' }));
    const eligible = queryAllButtons(label('action_write'));
    expect(eligible.length).toBeGreaterThan(0);
    expect(eligible.every(button => !isDisabled(button))).toBe(true);
    await days('90');
    await contacted();
    expect(screenText()).not.toContain(pending.full_name);
    expect(screenText()).toContain(history.full_name);
    expect(screenText()).toContain(history.last_contacted_by);
    expect(screenText()).toContain(label('coupon_status_used'));
    expect(screenText()).toContain(label('rode_again'));
    const returned = queryAllButtons(label('action_write_again'));
    expect(returned.length).toBeGreaterThan(0);
    expect(returned.every(isDisabled)).toBe(true);
    await days('all');
    expect(queries()).toEqual([
      { p_view: 'pending', p_days: 30 }, { p_view: 'pending', p_days: 90 },
      { p_view: 'contacted', p_days: 90 }, { p_view: 'contacted', p_days: null },
    ]);
  });

  it('keeps missing phone numbers ineligible even when a coupon was already granted', async () => {
    expect(canOpenPanelPath('marketing', '/missed-rides')).toBe(false);
    backend.onPath(list, () => json([{
      ...pending, full_name: null, phone: null, coupon_status: 'granted', coupon_code: 'QA-PRIOR',
    }]));
    backend.onPath(current, () => json(null));
    await open();
    expect(screenText()).toContain(label('no_name'));
    expect(screenText()).toContain(label('no_phone'));
    expect(screenText()).toContain(label('coupon_status_granted', { code: 'QA-PRIOR' }));
    expect(screenText()).toContain(label('coupon_none'));
    const actions = queryAllButtons(label('action_write'));
    expect(actions.length).toBeGreaterThan(0);
    for (const action of actions) {
      expect(isDisabled(action)).toBe(true);
      expect(action.title).toBe(label('write_no_phone'));
    }
  });

  it.each([list, current])('retries both reads for the selected period after %s is unavailable', async path => {
    backend.onPath(list, () => json([]));
    await open();
    expect(screenText()).toContain(label('empty_pending'));
    await contacted();
    expect(screenText()).toContain(label('empty_contacted'));
    backend.onPath(path, missing);
    await days('all');
    expect(screenText()).toContain(unavailable);
    expect(screenText()).not.toContain(label('empty_contacted'));
    backend.onPath(list, () => json([history]));
    backend.onPath(current, () => json(null));
    const before = backend.requests.length;
    await press(getButton(retry));
    expect(backend.requests.slice(before).map(req => req.path).sort()).toEqual([list, current].sort());
    expect(queries().at(-1)).toEqual({ p_view: 'contacted', p_days: null });
    expect(screenText()).not.toContain(unavailable);
    expect(screenText()).toContain(history.full_name);
    expect(screenText()).toContain(label('coupon_none'));
    expect(screenText()).not.toContain(coupon.code);
  });

  it.each(['success', 'failure'])('ignores a late %s after changing both the window and tab', async result => {
    const slowList = deferred();
    const slowCoupon = deferred();
    backend.onPath(list, () => slowList.promise);
    backend.onPath(current, () => slowCoupon.promise);
    await open();
    backend.onPath(list, () => json([]));
    backend.onPath(current, () => json(null));
    await days('90');
    backend.onPath(list, () => json([history]));
    backend.onPath(current, () => json(coupon));
    await contacted();
    expect(screenText()).toContain(history.full_name);
    slowList.release(result === 'failure' ? missing() : json([pending]));
    slowCoupon.release(json(null));
    await flush();
    expect(getSelect(label('days_label')).value).toBe('90');
    expect(getButton(label('tab_contacted')).getAttribute('aria-pressed')).toBe('true');
    expect(screenText()).not.toContain(unavailable);
    expect(screenText()).not.toContain(pending.full_name);
    expect(screenText()).toContain(history.full_name);
    expect(screenText()).toContain(coupon.code);
  });
});

describe('TG-259 coupon read states', () => {
  it.each(roles)('%s does not report no coupon when the first read fails', async role => {
    backend.onPath(current, missing);
    await open(role);
    expect(screenText()).toContain(unavailable);
    expect(screenText()).not.toContain(label('coupon_none'));
    expect(screenText()).toContain(label('coupon_unavailable'));
    expect(screenText()).not.toContain(label('coupon_link'));
  });

  it.each(roles)('%s does not advertise the previous coupon after a failed refresh', async role => {
    await open(role);
    expect(screenText()).toContain(coupon.code);
    backend.onPath(current, missing);
    await days('90');
    expect(screenText()).toContain(unavailable);
    expect(screenText()).not.toContain(coupon.code);
    expect(screenText()).not.toContain(label('coupon_discount', { discount: 'un 12 %' }));
    expect(screenText()).toContain(label('coupon_unavailable'));
  });

  it.each(roles)('%s reloads a different coupon from the card after a failed read', async role => {
    backend.onPath(current, missing);
    await open(role);
    backend.onPath(current, () => json({ ...coupon, code: 'QA-NEXT', discount_percent: '15' }));
    const before = backend.requests.length;
    await press(getButton(label('coupon_retry')));
    expect(backend.requests.slice(before).map(req => req.path).sort()).toEqual([list, current].sort());
    expect(screenText()).not.toContain(unavailable);
    expect(screenText()).not.toContain(label('coupon_unavailable'));
    expect(screenText()).toContain('QA-NEXT');
    expect(screenText()).toContain(label('coupon_discount', { discount: 'un 15 %' }));
  });

  it('keeps showing a coupon that loaded when only the list fails', async () => {
    backend.onPath(list, missing);
    await open();
    expect(screenText()).toContain(unavailable);
    expect(screenText()).toContain(coupon.code);
    expect(screenText()).not.toContain(label('coupon_unavailable'));
  });

  it.each(roles)('%s sees an actual empty coupon after a successful refresh', async role => {
    await open(role);
    backend.onPath(current, () => json(null));
    await days('90');
    expect(screenText()).not.toContain(unavailable);
    expect(screenText()).not.toContain(coupon.code);
    expect(screenText()).toContain(label('coupon_none'));
  });
});
