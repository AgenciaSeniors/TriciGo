// ============================================================
// Notification settings on the web, one switch per category (TG-18, point 4).
//
// Before, /profile/settings had one "push" switch writing ride_updates,
// chat_messages and payment_updates together, and a switch labelled "Correo
// electrónico: Recibos y promociones" that wrote `promotions`, which gates
// the promotion, announcement, blog and campaign pushes (send-push), not
// email. The app has one switch per category; the web now has the same four,
// with the same labels.
// ============================================================

import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { getButton, press, renderScreen, screenText, waitFor } from '@tricigo/screen-test/dom';
import {
  installFakeSupabase,
  json,
  restRowsResponse,
  type FakeRequest,
  type FakeSupabase,
} from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';

vi.mock('next/link', () => ({
  default: ({ href, children }: { href: string; children?: ReactNode }) => <a href={href}>{children}</a>,
}));

import SettingsPage from '@/app/profile/settings/page';

const USER = 'u-settings-1';

let backend: FakeSupabase;
let prefs: Record<string, boolean>;
let patches: Record<string, unknown>[];
let failPatch: boolean;

function categorySwitch(labelKey: string): HTMLElement {
  return getButton(tr(labelKey));
}

function isOn(el: HTMLElement): boolean {
  return el.getAttribute('aria-checked') === 'true';
}

beforeEach(async () => {
  prefs = { ride_updates: true, chat_messages: false, payment_updates: true, promotions: false, driver_approval: true };
  patches = [];
  failPatch = false;
  backend = installFakeSupabase();
  await backend.signIn({ id: USER });
  backend.onPath('/rest/v1/rpc/ensure_notification_preferences', () =>
    json({ id: 'np1', user_id: USER, ...prefs, created_at: '', updated_at: '' }),
  );
  backend.onPath('/rest/v1/notification_preferences', (req: FakeRequest) => {
    if (req.method !== 'PATCH') return json([]);
    if (failPatch) return json({ message: 'boom' }, { status: 500 });
    const body = req.body as Record<string, unknown>;
    patches.push(body);
    Object.assign(prefs, body);
    return restRowsResponse(req, [{ id: 'np1', user_id: USER, ...prefs }]);
  });
  backend.onPath('/rest/v1/users', (req) =>
    restRowsResponse(req, [{ id: USER, sms_notifications_enabled: false, marketing_opt_in: null }]),
  );
  backend.onPath('/rest/v1/customer_profiles', (req) =>
    restRowsResponse(req, [{ id: 'cp1', user_id: USER, default_payment_method: 'cash' }]),
  );
});

async function openSettings() {
  await renderScreen(SettingsPage);
  // The switches are disabled until the preferences arrive.
  await waitFor(() => {
    if (categorySwitch('profile.notif_rides').hasAttribute('disabled')) throw new Error('still loading');
  });
}

describe('web notification settings', () => {
  it('shows one switch per category, as the server has them', async () => {
    await openSettings();
    expect(isOn(categorySwitch('profile.notif_rides'))).toBe(true);
    expect(isOn(categorySwitch('profile.notif_chat'))).toBe(false);
    expect(isOn(categorySwitch('profile.notif_wallet'))).toBe(true);
    expect(isOn(categorySwitch('profile.notif_promos'))).toBe(false);
  });

  it('no longer shows the coarse push switch or the mislabelled email one', async () => {
    await openSettings();
    const text = screenText();
    expect(text).not.toContain(tr('web.push_notifications'));
    expect(text).not.toContain(tr('web.receipts_promos'));
  });

  it('a switch writes only its own category', async () => {
    await openSettings();
    await press(categorySwitch('profile.notif_chat'));
    expect(isOn(categorySwitch('profile.notif_chat'))).toBe(true);
    await waitFor(() => {
      if (patches.length !== 1) throw new Error(`patches: ${patches.length}`);
    });
    const { updated_at: _ignored, ...written } = patches[0]!;
    expect(written).toEqual({ chat_messages: true });
    expect(isOn(categorySwitch('profile.notif_rides'))).toBe(true);
    expect(isOn(categorySwitch('profile.notif_wallet'))).toBe(true);
  });

  it('turns the switch back when the save fails', async () => {
    await openSettings();
    failPatch = true;
    await press(categorySwitch('profile.notif_promos'));
    await waitFor(() => {
      if (isOn(categorySwitch('profile.notif_promos'))) throw new Error('not reverted yet');
    });
    expect(isOn(categorySwitch('profile.notif_promos'))).toBe(false);
  });
});
