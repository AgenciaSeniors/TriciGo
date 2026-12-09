// ============================================================
// Panel: the settings of the +536 route watchdogs in Settings → Platform config
// (app/settings/platform-config/page.tsx, 00730, TG-37).
//
// Each one shows its label and its help text; without its KNOWN_KEYS entry the
// row has no help. The migration stores the prefixes as a jsonb array; the
// panel shows it as text and saves an edit as comma-separated text, which
// check_sms_digits_logins also reads (rehearsal W14 of 00730).
// ============================================================

import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { getField, isDisabled, press, renderScreen, screenText, typeInto } from '@tricigo/screen-test/dom';
import { installFakeSupabase, json, type FakeSupabase, type FakeRequest } from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';

vi.mock('next/link', () => ({
  default: ({ href, children }: { href: string; children?: ReactNode }) => <a href={href}>{children}</a>,
}));

const panel = vi.hoisted(() => ({ role: 'super_admin' as string }));

vi.mock('@/lib/panelRole', () => ({
  usePanelRole: () => ({ role: panel.role, loading: false }),
}));

import PlatformConfigPage from '@/app/settings/platform-config/page';
import { AdminToastProvider } from '@/components/ui/AdminToast';

function Page() {
  return (
    <AdminToastProvider>
      <PlatformConfigPage />
    </AdminToastProvider>
  );
}

const KEYS = [
  'sms_digits_balance_alert_usd',
  'sms_digits_balance_empty_usd',
  'sms_digits_login_watch_prefixes',
  'sms_digits_login_watch_min_phones',
  'sms_digits_login_watch_window_hours',
] as const;

// As 00730 seeds them, plus the exclusion list of the D7 watch, which keeps +536.
const ROWS = [
  { key: 'sms_digits_balance_alert_usd', value: 3 },
  { key: 'sms_digits_balance_empty_usd', value: 0.2 },
  { key: 'sms_digits_login_watch_prefixes', value: ['+536'] },
  { key: 'sms_digits_login_watch_min_phones', value: 2 },
  { key: 'sms_digits_login_watch_window_hours', value: 168 },
  { key: 'sms_login_watch_exclude_prefixes', value: ['+536'] },
];

const label = (key: string) => tr(`platform_config.${key}`, { ns: 'admin' });

let backend: FakeSupabase;
let upserts: FakeRequest[];

function serveConfig(rows: Array<{ key: string; value: unknown }>) {
  upserts = [];
  backend.onPath('/rest/v1/platform_config', (req) => {
    if (req.method === 'POST') {
      upserts.push(req);
      return new Response(null, { status: 201 });
    }
    return json(rows);
  });
}

/** The save button on the same row as the field. */
function saveButtonOf(field: HTMLElement): HTMLElement {
  const button = field.parentElement!.querySelector('button');
  if (!button) throw new Error('no save button next to the field');
  return button;
}

beforeEach(() => {
  backend = installFakeSupabase();
  panel.role = 'super_admin';
});

describe('panel: the +536 route watchdog settings', () => {
  it('shows each one with its label, its stored value and its help text', async () => {
    serveConfig(ROWS);
    await renderScreen(Page);

    const text = screenText();
    for (const key of KEYS) {
      expect(text).toContain(tr(`platform_config.${key}_help`, { ns: 'admin' }));
    }
    expect(getField(label('sms_digits_balance_alert_usd')).value).toBe('3');
    expect(getField(label('sms_digits_balance_empty_usd')).value).toBe('0.2');
    expect(getField(label('sms_digits_login_watch_prefixes')).value).toBe('+536');
    expect(getField(label('sms_digits_login_watch_min_phones')).value).toBe('2');
    expect(getField(label('sms_digits_login_watch_window_hours')).value).toBe('168');
    // The D7 watch keeps excluding +536, and its help text says why it stays.
    expect(text).toContain(tr('platform_config.sms_login_watch_exclude_prefixes_help', { ns: 'admin' }));
    expect(text).not.toContain('quítalos de aquí');
  });

  it('saves an edit of the prefixes as comma-separated text', async () => {
    serveConfig(ROWS);
    await renderScreen(Page);

    const field = getField(label('sms_digits_login_watch_prefixes'));
    expect(isDisabled(saveButtonOf(field))).toBe(true);
    await typeInto(field, '+536, +5364');
    await press(saveButtonOf(field));

    expect(upserts).toHaveLength(1);
    expect(upserts[0]!.path).toContain('on_conflict=key');
    expect(upserts[0]!.body).toEqual({ key: 'sms_digits_login_watch_prefixes', value: '+536, +5364' });
    expect(screenText()).toContain(tr('platform_config.saved', { ns: 'admin' }));
  });

  it('an admin who is not super_admin sees them and cannot save', async () => {
    panel.role = 'admin';
    serveConfig(ROWS);
    await renderScreen(Page);

    const field = getField(label('sms_digits_balance_alert_usd'));
    await typeInto(field, '5');
    expect(isDisabled(saveButtonOf(field))).toBe(true);
    await press(saveButtonOf(field));
    expect(upserts).toHaveLength(0);
  });
});
