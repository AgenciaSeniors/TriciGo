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
import { act } from 'react';
import { flush, getButton, press, renderScreen, screenText, waitFor } from '@tricigo/screen-test/dom';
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
/** While true, a PATCH waits for `settle` instead of answering at once. */
let holdPatches: boolean;
let patchRequests: number;
let pending: Array<(status: number) => void>;
let smsRequests: number;
let pendingSms: Array<(status: number) => void>;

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
  holdPatches = false;
  patchRequests = 0;
  pending = [];
  smsRequests = 0;
  pendingSms = [];
  backend = installFakeSupabase();
  await backend.signIn({ id: USER });
  backend.onPath('/rest/v1/rpc/ensure_notification_preferences', () =>
    json({ id: 'np1', user_id: USER, ...prefs, created_at: '', updated_at: '' }),
  );
  backend.onPath('/rest/v1/notification_preferences', (req: FakeRequest) => {
    if (req.method !== 'PATCH') return json([]);
    patchRequests += 1;
    if (holdPatches) {
      const body = req.body as Record<string, unknown>;
      return new Promise<Response>((resolve) => {
        pending.push((status) => {
          if (status >= 400) return resolve(json({ message: 'boom' }, { status }));
          patches.push(body);
          Object.assign(prefs, body);
          resolve(restRowsResponse(req, [{ id: 'np1', user_id: USER, ...prefs }]));
        });
      });
    }
    if (failPatch) return json({ message: 'boom' }, { status: 500 });
    const body = req.body as Record<string, unknown>;
    patches.push(body);
    Object.assign(prefs, body);
    return restRowsResponse(req, [{ id: 'np1', user_id: USER, ...prefs }]);
  });
  backend.onPath('/rest/v1/users', (req) => {
    if (req.method === 'PATCH' && holdPatches) {
      smsRequests += 1;
      return new Promise<Response>((resolve) => {
        pendingSms.push((status) =>
          resolve(status >= 400 ? json({ message: 'boom' }, { status }) : restRowsResponse(req, [{ id: USER }])),
        );
      });
    }
    return restRowsResponse(req, [{ id: USER, sms_notifications_enabled: false, marketing_opt_in: null }]);
  });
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

  // TG18-01: a click used to flip the switch and a failure restored the value
  // from before that click, so two quick clicks could leave the switch showing
  // the opposite of what is saved.
  describe('while a save is pending', () => {
    async function settle(queue: Array<(status: number) => void>, status: number) {
      await act(async () => {
        queue.shift()!(status);
      });
      await flush();
    }

    it('takes one save per switch and shows the stored value when it fails', async () => {
      await openSettings();
      holdPatches = true;
      await press(categorySwitch('profile.notif_chat'));
      await press(categorySwitch('profile.notif_chat'));
      expect(patchRequests).toBe(1);
      expect(categorySwitch('profile.notif_chat').hasAttribute('disabled')).toBe(true);
      await settle(pending, 500);
      await waitFor(() => {
        if (categorySwitch('profile.notif_chat').hasAttribute('disabled')) throw new Error('still saving');
      });
      expect(isOn(categorySwitch('profile.notif_chat'))).toBe(prefs.chat_messages);
      expect(prefs.chat_messages).toBe(false);
      // It is usable again.
      await press(categorySwitch('profile.notif_chat'));
      expect(patchRequests).toBe(2);
    });

    it('keeps the other categories usable and saved on their own', async () => {
      await openSettings();
      holdPatches = true;
      await press(categorySwitch('profile.notif_chat'));
      expect(categorySwitch('profile.notif_promos').hasAttribute('disabled')).toBe(false);
      await press(categorySwitch('profile.notif_promos'));
      expect(patchRequests).toBe(2);
      await settle(pending, 200);
      await settle(pending, 200);
      await waitFor(() => {
        if (categorySwitch('profile.notif_chat').hasAttribute('disabled')) throw new Error('still saving');
      });
      expect(isOn(categorySwitch('profile.notif_chat'))).toBe(prefs.chat_messages);
      expect(isOn(categorySwitch('profile.notif_promos'))).toBe(prefs.promotions);
      expect(prefs.chat_messages).toBe(true);
      expect(prefs.promotions).toBe(true);
    });

    it('does the same for the SMS switch', async () => {
      await openSettings();
      const smsButton = () => {
        const row = Array.from(document.body.querySelectorAll('p'))
          .find((p) => p.textContent === tr('web.sms'))
          ?.closest('div')?.parentElement;
        const button = row?.querySelector('button');
        if (!button) throw new Error('no SMS switch');
        return button as HTMLElement;
      };
      holdPatches = true;
      await press(smsButton());
      await press(smsButton());
      expect(smsRequests).toBe(1);
      expect(smsButton().hasAttribute('disabled')).toBe(true);
      await settle(pendingSms, 500);
      await waitFor(() => {
        if (smsButton().hasAttribute('disabled')) throw new Error('still saving');
      });
      // The 500 rolls the switch back to the value saved in the fixture (off).
      expect(smsButton().getAttribute('aria-checked')).toBe('false');
    });
  });
});
