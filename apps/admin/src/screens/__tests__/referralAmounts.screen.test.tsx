// TG-15 section 9. Exercise the referrals page through the real panel permissions and API.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  getButton, getByText, isDisabled, press, queryAllButtons, renderScreen, screenText, typeInto, waitFor,
} from '@tricigo/screen-test/dom';
import { installFakeSupabase, json, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';
import type { PanelRole } from '@tricigo/utils/adminPanelAccess';
import Referrals from '@/app/referrals/page';
import { AdminToastProvider } from '@/components/ui/AdminToast';
import { deferred } from './pagingFixture';

const panel = vi.hoisted(() => ({ role: 'marketing' as PanelRole }));
vi.mock('@/lib/panelRole', () => ({ usePanelRole: () => ({ role: panel.role, loading: false }) }));

const config = '/rest/v1/platform_config';
const savePath = '/rest/v1/rpc/set_referral_amounts';
const initial = {
  referral_bonus_cup: 500, referral_bonus_driver_cup: 100,
  referral_welcome_bonus_cup: 75, referral_welcome_bonus_driver_cup: 25,
};
type Amounts = typeof initial;
const keys = Object.keys(initial) as (keyof Amounts)[];
const label = (key: string) => tr(`referrals.${key}`, { ns: 'admin' });
const save = () => getButton(label('amounts_save'));
const post = (changes: Partial<Amounts>) => ['POST', savePath, { p_amounts: changes }];
let backend: FakeSupabase;

function field(key: keyof Amounts) {
  return (getByText(label(`amount_${key}`)) as HTMLLabelElement).control as HTMLInputElement;
}

function expectAmounts(amounts: Amounts) {
  for (const key of keys) expect(field(key).value).toBe(String(amounts[key]));
}

function serveAmounts(amounts: Amounts) {
  backend.onPath(config, () => json(keys.map(key => ({ key, value: amounts[key] }))));
}

function writes() {
  // admin_referral_review is a POST that only reads (00799).
  return backend.requests.filter(req => req.method !== 'GET' && req.method !== 'HEAD' && !req.path.endsWith('/admin_referral_review'))
    .map(req => [req.method, req.path, req.body]);
}

async function open(role: PanelRole = 'marketing') {
  panel.role = role;
  await renderScreen(() => <AdminToastProvider><Referrals /></AdminToastProvider>);
}

beforeEach(() => {
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/referrals', () => json([]));
  serveAmounts(initial);
});

describe('referral amounts by role', () => {
  it('shows the operator all four values without editing controls', async () => {
    await open('operator');
    expectAmounts(initial);
    for (const key of keys) expect(field(key).readOnly).toBe(true);
    expect(queryAllButtons(label('amounts_save'))).toHaveLength(0);
    expect(queryAllButtons(label('amounts_discard'))).toHaveLength(0);
    expect(writes()).toEqual([]);
  });

  it.each(['marketing', 'admin', 'super_admin'] as const)(
    '%s can save changed amounts only and sees the complete server response',
    async role => {
      backend.onPath('/rest/v1/referrals', () => json([{
        id: 'ref', code: 'DEMO', status: 'pending', referrer_id: 'a', referee_id: 'b',
        bonus_amount: 500, created_at: '2026-01-05T12:00:00Z',
      }]));
      const changes = { referral_bonus_driver_cup: 0, referral_welcome_bonus_cup: 0 };
      // Another editor changed an untouched field. The response reflects both edits.
      const amounts = { ...initial, ...changes, referral_welcome_bonus_driver_cup: 50 };
      backend.onPath(savePath, () => json({ success: true, amounts }));
      await open(role);
      expect(screenText()).toContain('DEMO');
      expect(queryAllButtons(label('action_reward')).length > 0).toBe(role !== 'marketing');
      for (const key of keys) expect(field(key).readOnly).toBe(false);
      await typeInto(field('referral_bonus_cup'), '0500');
      expect(isDisabled(save())).toBe(true);
      await typeInto(field('referral_bonus_driver_cup'), '0');
      await typeInto(field('referral_welcome_bonus_cup'), '0');
      await press(save());
      expect(writes()).toEqual([post(changes)]);
      expect(screenText()).toContain(label('amounts_saved'));
      expectAmounts(amounts);
      expect(isDisabled(save())).toBe(true);
    },
  );
});

describe('editing CUP amounts', () => {
  it.each(['', '-3', '1.5', '1e3', '2147483648'])(
    'rejects "%s" before submitting any part of a mixed edit',
    async invalid => {
      await open();
      await typeInto(field('referral_bonus_cup'), '600');
      const driver = field('referral_welcome_bonus_driver_cup');
      await typeInto(driver, invalid);
      expect(driver.getAttribute('aria-invalid')).toBe('true');
      expect(screenText()).toContain(label('amount_invalid_hint'));
      await press(save());
      expect(screenText()).toContain(label('amounts_invalid'));
      expect(field('referral_bonus_cup').value).toBe('600');
      expect(writes()).toEqual([]);
    },
  );

  it('discards both valid and invalid edits without saving', async () => {
    await open();
    await typeInto(field('referral_bonus_cup'), '0');
    await typeInto(field('referral_welcome_bonus_cup'), '-1');
    await press(getButton(label('amounts_discard')));
    expectAmounts(initial);
    expect(screenText()).not.toContain(label('amount_invalid_hint'));
    expect(isDisabled(save())).toBe(true);
    expect(writes()).toEqual([]);
  });

  it('accepts the maximum int4 and locks the controls until the save completes', async () => {
    const pending = deferred();
    const amounts = { ...initial, referral_bonus_cup: 2147483647 };
    backend.onPath(savePath, () => pending.promise);
    await open();
    await typeInto(field('referral_bonus_cup'), '2147483647');
    await press(save());
    try {
      expect(isDisabled(getButton(label('amounts_saving')))).toBe(true);
      for (const key of keys) expect(field(key).disabled).toBe(true);
      expect(queryAllButtons(label('amounts_discard'))).toHaveLength(0);
      expect(screenText()).not.toContain(label('amounts_saved'));
    } finally {
      pending.release(json({ success: true, amounts }));
    }
    await waitFor(() => expect(screenText()).toContain(label('amounts_saved')));
    expectAmounts(amounts);
    expect(writes()).toEqual([post({ referral_bonus_cup: 2147483647 })]);
  });
});

describe('recovering referral amounts', () => {
  it('offers a retry after a failed read without offering defaults to save', async () => {
    backend.onPath(config, () => json({ message: 'Unavailable' }, { status: 400 }));
    await open();
    expect(screenText()).toContain(label('amounts_load_error'));
    expect(queryAllButtons(label('amounts_save'))).toHaveLength(0);
    serveAmounts(initial);
    await press(getButton(label('amounts_retry')));
    expect(screenText()).not.toContain(label('amounts_load_error'));
    expectAmounts(initial);
    expect(isDisabled(save())).toBe(true);
    expect(writes()).toEqual([]);
  });

  it('keeps the draft after a refusal and retries only on request', async () => {
    const changes = { referral_welcome_bonus_driver_cup: 0 };
    backend.onPath(savePath, () => json({ error: 'forbidden' }));
    await open();
    await typeInto(field('referral_welcome_bonus_driver_cup'), '0');
    await press(save());
    expect(screenText()).toContain('No tienes permiso para cambiar los montos de referidos.');
    expect(screenText()).not.toContain(label('amounts_saved'));
    expectAmounts({ ...initial, ...changes });
    expect(writes()).toEqual([post(changes)]);
    backend.onPath(savePath, () => json({ success: true, amounts: { ...initial, ...changes } }));
    await press(save());
    expect(screenText()).toContain(label('amounts_saved'));
    expect(isDisabled(save())).toBe(true);
    expect(writes()).toEqual([post(changes), post(changes)]);
  });

  it('reads the values again when the save response omits them, preserving explicit zero', async () => {
    const changes = { referral_bonus_driver_cup: 200 };
    const amounts = { ...initial, referral_bonus_cup: 0 };
    serveAmounts(amounts);
    backend.onPath(savePath, () => json({ success: true }));
    await open();
    expectAmounts(amounts);
    await typeInto(field('referral_bonus_driver_cup'), '200');
    serveAmounts({ ...amounts, ...changes });
    await press(save());
    expect(backend.requests.filter(req => req.path.startsWith(config))).toHaveLength(2);
    expectAmounts({ ...amounts, ...changes });
    expect(screenText()).toContain(label('amounts_saved'));
    expect(writes()).toEqual([post(changes)]);
  });
});

it.each(['zero', 'partial', 'unavailable'])('TG190 confirms the full snapshot after an ambiguous %s response', async mode => {
  const changes = { referral_bonus_driver_cup: 230 };
  const updated = { ...initial, ...changes };
  backend.onPath(savePath, () => json({ success: true, amounts: mode === 'partial' ? changes : { ...updated, referral_bonus_cup: 0 } }));
  await open();
  await typeInto(field('referral_bonus_driver_cup'), '230');
  if (mode === 'unavailable') backend.onPath(config, () => json({ message: 'offline' }, { status: 400 }));
  else serveAmounts(updated);
  await press(save());
  if (mode === 'unavailable') {
    expect(screenText()).toContain(label('amounts_saved_unavailable'));
    expect(queryAllButtons(label('amounts_save'))).toHaveLength(0);
    await press(getButton(label('amounts_retry')));
    expect(screenText()).toContain(label('amounts_saved_unavailable'));
    serveAmounts(updated);
    await press(getButton(label('amounts_retry')));
  }
  expectAmounts(updated);
  expect(isDisabled(save())).toBe(true);
  expect(writes()).toEqual([post(changes)]);
});
