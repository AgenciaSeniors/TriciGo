import type { ComponentType, ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { advance, getButton, getField, isDisabled, press, renderScreen, screenText, typeInto } from '@tricigo/screen-test/dom';
import { installFakeSupabase, json, type FakeRequest, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';
import { adminService } from '@tricigo/api/services/admin';

vi.mock('next/link', () => ({
  default: ({ href, children }: { href: string; children?: ReactNode }) => <a href={href}>{children}</a>,
}));
vi.mock('@/lib/panelRole', () => ({ usePanelRole: () => ({ role: 'super_admin', loading: false }) }));

import PlatformConfigPage from '@/app/settings/platform-config/page';
import FeatureFlagsPage from '@/app/settings/feature-flags/page';
import { AdminToastProvider } from '@/components/ui/AdminToast';

const at = (key: string) => tr(key, { ns: 'admin' });
const open = (Page: ComponentType) => renderScreen(() => <AdminToastProvider><Page /></AdminToastProvider>);

let backend: FakeSupabase;
let writes: FakeRequest[];
function serve(path: string, rows: unknown[]) {
  backend.onPath(path, (req) => {
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      writes.push(req);
      return new Response(null, { status: 204 });
    }
    return json(rows);
  });
}
function configRow(key: string): HTMLElement {
  const label = Array.from(document.querySelectorAll('p')).find((p) => p.textContent === key);
  if (!label) throw new Error(`Missing config row: ${key}`);
  return label.parentElement!.parentElement!.parentElement!;
}
function buttonIn(row: HTMLElement, text: string): HTMLButtonElement {
  const button = Array.from(row.querySelectorAll('button')).find((b) => b.textContent === text);
  if (!button) throw new Error(`Missing button: ${text}`);
  return button;
}

beforeEach(() => {
  backend = installFakeSupabase();
  writes = [];
});

describe('platform config safety', () => {
  beforeEach(() => {
    // Every successful save schedules feedback expiry. Keep it inside this
    // test's clock so the callback cannot run after jsdom is torn down.
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  });

  it('renders objects, nested lists and null as readable JSON without an editor or save button', async () => {
    const rows = [
      { key: 'sms_routes', value: { '+5363': 'digits', default: 'd7' } },
      { key: 'netopia_proxy_health_detail', value: { healthy: false, checks: [1, 2] } },
      { key: 'nested_list', value: [[1]] },
      { key: 'object_list', value: [{ route: 'digits' }] },
      { key: 'empty_value', value: null },
    ];
    serve('/rest/v1/platform_config', rows);
    await open(PlatformConfigPage);
    for (const { key, value } of rows) {
      const row = configRow(key);
      expect(row.querySelector('pre')?.textContent).toBe(JSON.stringify(value, null, 2));
      expect(row.textContent).toContain(at('platform_config.database_only'));
      expect(row.querySelector('input, select, button')).toBeNull();
    }
    expect(document.body.innerHTML).not.toContain('[object Object]');
    expect(writes).toEqual([]);
  });

  it.each([{}, ['+536'], [1, 'a'], [[1]], [NaN], [Infinity], [-Infinity], null, undefined].map((value) => ({ value })))('rejects an unsupported write before sending it: $value', async ({ value }) => {
    serve('/rest/v1/platform_config', []);
    // Exercise the runtime boundary even when a caller bypasses TypeScript.
    await expect(adminService.updatePlatformConfig('sms_routes', value as never)).rejects.toThrow();
    expect(writes).toEqual([]);
  });

  it.each(['text', 3, false])('still writes a scalar without changing its type: %j', async (value) => {
    serve('/rest/v1/platform_config', []);
    await adminService.updatePlatformConfig('sample', value as never);
    expect(writes.map((w) => w.body)).toEqual([{ key: 'sample', value }]);
  });

  it('keeps number and boolean fields editable and saves validated fare steps as a numeric list', async () => {
    serve('/rest/v1/platform_config', [
      { key: 'commission_rate', value: 0.1 },
      { key: 'sms_otp_paused', value: false },
      { key: 'fare_raise_steps_pct', value: [10, 20, 30] },
    ]);
    await open(PlatformConfigPage);
    expect(getField(at('platform_config.commission_rate')).value).toBe('0.1');
    expect(isDisabled(buttonIn(configRow('commission_rate'), at('platform_config.save')))).toBe(true);
    const row = configRow('fare_raise_steps_pct');
    expect(row.querySelector('input')!.value).toBe('10, 20, 30');
    expect(isDisabled(buttonIn(row, at('platform_config.save')))).toBe(true);
    await typeInto(row.querySelector('input')!, '10, invalid');
    await press(buttonIn(row, at('platform_config.save')));
    expect(writes).toEqual([]);
    expect(row.textContent).toContain(at('platform_config.error_saving'));
    await typeInto(row.querySelector('input')!, '15, 25, 35');
    await press(buttonIn(row, at('platform_config.save')));
    expect(writes.map((w) => w.body)).toEqual([{ key: 'fare_raise_steps_pct', value: [15, 25, 35] }]);
    expect(row.querySelector('input')!.value).toBe('15, 25, 35');
    expect(isDisabled(buttonIn(row, at('platform_config.save')))).toBe(true);
    const saved = at('platform_config.saved');
    expect(row.textContent).toContain(saved);
    await advance(2999);
    expect(row.textContent).toContain(saved);
    await advance(1);
    expect(row.textContent).not.toContain(saved);
  });

  it.each([
    { value: ['+536'], text: '+536' },
    { value: [10, 20, 30], text: '10, 20, 30' },
    { value: [true, false], text: 'true, false' },
    { value: [1, 'a', false], text: '1, a, false' },
    { value: [], text: '' },
  ])('edits a scalar list as comma-separated text: $value', async ({ value, text }) => {
    serve('/rest/v1/platform_config', [{ key: 'sample_list', value }]);
    await open(PlatformConfigPage);
    const row = configRow('sample_list');
    expect(row.querySelector('input')!.value).toBe(text);
    expect(isDisabled(buttonIn(row, at('platform_config.save')))).toBe(true);
    await typeInto(row.querySelector('input')!, 'new, values');
    await press(buttonIn(row, at('platform_config.save')));
    expect(writes.map((w) => w.body)).toEqual([{ key: 'sample_list', value: 'new, values' }]);
  });

  const secretKeys = [
    'eltoque_api_token', 'openweather_api_key', 'netopia_live_signature', 'netopia_sandbox_signature',
    'another_token', 'another_secret', 'another_signature', 'another_api_key', 'another_password',
    // platform_config_is_secret (00517) also hides these from anon (code review R2).
    'smspm_hash', 'smspm_token', 'infobip_api_key', 'another_hash',
  ];
  it.each(secretKeys)('masks %s and supports an empty replacement editor, cancellation and saving', async (key) => {
    const oldValue = 'ab'.repeat(15);
    const newValue = 'cd'.repeat(13);
    serve('/rest/v1/platform_config', [{ key, value: oldValue }]);
    await open(PlatformConfigPage);
    const row = configRow(key);
    expect(document.body.innerHTML).not.toContain(oldValue);
    expect(row.querySelector('input')).toBeNull();
    await press(buttonIn(row, at('platform_config.replace_secret')));
    expect(row.querySelector('input')!.value).toBe('');
    expect(document.body.innerHTML).not.toContain(oldValue);
    await typeInto(row.querySelector('input')!, newValue);
    await press(buttonIn(row, at('common.cancel')));
    expect(writes).toEqual([]);
    expect(row.querySelector('input')).toBeNull();
    await press(buttonIn(row, at('platform_config.replace_secret')));
    expect(row.querySelector('input')!.value).toBe('');
    await typeInto(row.querySelector('input')!, newValue);
    await press(buttonIn(row, at('platform_config.save')));
    expect(writes.map((w) => w.body)).toEqual([{ key, value: newValue }]);
    expect(row.querySelector('input')).toBeNull();
    expect(document.body.innerHTML).not.toContain(newValue);
    expect(document.body.innerHTML).not.toContain(oldValue);
  });
});

it.each(['stripe_publishable_key', 'netopia_publishable_hash'])('shows %s as a normal value, like the database does', async (key) => {
  serve('/rest/v1/platform_config', [{ key, value: 'pk_sample_value' }]);
  await open(PlatformConfigPage);
  expect(configRow(key).querySelector('input')!.value).toBe('pk_sample_value');
});

describe('feature flag effects', () => {
  // git grep finds only the seed INSERTs for these six keys. TG-132 added a
  // scheduled_rides_enabled reader in apps/web/src/app/book/page.tsx.
  const unused = ['sos_enabled', 'cash_payment_enabled', 'tricicoin_payment_enabled',
    'driver_registration_open', 'promotions_enabled', 'surge_pricing_enabled'];
  it('marks only confirmed unused flags and still lets the admin change them', async () => {
    serve('/rest/v1/feature_flags', [...unused, 'scheduled_rides_enabled', 'referral_program_enabled'].map((key) => ({
      id: key, key, value: true, description: key,
    })));
    await open(FeatureFlagsPage);
    for (const key of [...unused, 'scheduled_rides_enabled', 'referral_program_enabled']) {
      const toggle = document.querySelector<HTMLElement>(`[aria-label="Toggle ${key}"]`)!;
      const text = toggle.parentElement!.textContent!;
      expect(text.includes(at('feature_flags.no_app_effect'))).toBe(unused.includes(key));
      expect(text.includes(at('feature_flags.no_app_effect_help'))).toBe(unused.includes(key));
      expect(isDisabled(toggle)).toBe(false);
    }
    await press(document.querySelector<HTMLElement>('[aria-label="Toggle sos_enabled"]')!);
    const dialog = document.querySelector<HTMLElement>('[role="dialog"]')!;
    expect(dialog.textContent).toContain(at('feature_flags.no_app_effect_help'));
    expect(dialog.textContent).not.toContain(at('feature_flags.turn_off_confirm'));
    expect(writes).toEqual([]);
    await press(getButton(at('feature_flags.turn_off')));
    expect(writes).toHaveLength(1);
    expect(writes[0]!.body).toMatchObject({ value: false });
    expect(screenText()).toContain(at('feature_flags.no_app_effect'));
  });
});
