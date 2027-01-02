// ============================================================
// Panel: the login-code SMS pause switch in Settings → Platform config
// (app/settings/platform-config/page.tsx, 00705, #1287).
//
// The row is stored as a jsonb boolean (00705 seeds `false`), and PostgREST
// returns it as a JS boolean, not as text. The panel has to show it as a
// true/false select, and saving "true" has to write a value the Edge Function
// reads as paused. That last check runs the value through the server's own
// parser (configFlag, the one send-sms-otp uses), so the panel and the Edge
// Function cannot drift apart without this test failing.
// ============================================================

import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  getSelect,
  isDisabled,
  press,
  renderScreen,
  screenText,
  selectOption,
} from '@tricigo/screen-test/dom';
import { installFakeSupabase, json, type FakeSupabase, type FakeRequest } from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';
import { configFlag } from '../../../../../supabase/functions/_shared/fx-sync-outcome';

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

const label = () => tr('platform_config.sms_otp_paused', { ns: 'admin' });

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

/** The save button on the same row as the select. */
function saveButtonOf(select: HTMLSelectElement): HTMLElement {
  const button = select.parentElement!.querySelector('button');
  if (!button) throw new Error('no save button next to the select');
  return button;
}

beforeEach(() => {
  backend = installFakeSupabase();
  panel.role = 'super_admin';
});

describe('panel: sms_otp_paused', () => {
  it('shows a true/false select with the help text, set to the stored boolean', async () => {
    serveConfig([
      { key: 'commission_rate', value: 0.15 },
      { key: 'sms_otp_paused', value: false },
    ]);
    await renderScreen(Page);

    const select = getSelect(label());
    expect(Array.from(select.options).map((o) => o.value)).toEqual(['false', 'true']);
    expect(select.value).toBe('false');
    expect(screenText()).toContain(tr('platform_config.sms_otp_paused_help', { ns: 'admin' }));
    // Nothing changed yet: nothing to save.
    expect(isDisabled(saveButtonOf(select))).toBe(true);
  });

  it('shows "true" when it is paused, stored as a boolean or as text', async () => {
    serveConfig([{ key: 'sms_otp_paused', value: true }]);
    const first = await renderScreen(Page);
    expect(getSelect(label()).value).toBe('true');
    await first.unmount();

    serveConfig([{ key: 'sms_otp_paused', value: 'true' }]);
    await renderScreen(Page);
    expect(getSelect(label()).value).toBe('true');
  });

  it('saving "true" writes a value send-sms-otp reads as paused', async () => {
    serveConfig([{ key: 'sms_otp_paused', value: false }]);
    await renderScreen(Page);

    const select = getSelect(label());
    await selectOption(select, 'true');
    expect(isDisabled(saveButtonOf(select))).toBe(false);
    await press(saveButtonOf(select));

    expect(upserts).toHaveLength(1);
    expect(upserts[0]!.path).toContain('on_conflict=key');
    expect(upserts[0]!.body).toEqual({ key: 'sms_otp_paused', value: 'true' });
    expect(configFlag((upserts[0]!.body as { value: unknown }).value, false)).toBe(true);
    expect(screenText()).toContain(tr('platform_config.saved', { ns: 'admin' }));
  });

  it('saving "false" again writes a value send-sms-otp reads as not paused', async () => {
    serveConfig([{ key: 'sms_otp_paused', value: true }]);
    await renderScreen(Page);

    const select = getSelect(label());
    await selectOption(select, 'false');
    await press(saveButtonOf(select));

    expect(upserts[0]!.body).toEqual({ key: 'sms_otp_paused', value: 'false' });
    expect(configFlag((upserts[0]!.body as { value: unknown }).value, true)).toBe(false);
  });

  it('an admin who is not super_admin sees it and cannot save it', async () => {
    panel.role = 'admin';
    serveConfig([{ key: 'sms_otp_paused', value: false }]);
    await renderScreen(Page);

    const select = getSelect(label());
    await selectOption(select, 'true');

    expect(isDisabled(saveButtonOf(select))).toBe(true);
    await press(saveButtonOf(select));
    expect(upserts).toHaveLength(0);
  });
});
