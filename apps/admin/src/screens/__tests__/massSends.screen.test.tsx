// ============================================================
// Panel: every mass send says how many people it reaches and asks first (TG-140).
// Blog, promotions, announcements, manual notices, campaigns and the WhatsApp invitation.
// The backend is HTTP, so "nothing was sent" means no request reached send-push / send-campaign.
// ============================================================

import { act } from 'react';
import type { ComponentType, ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  getButton,
  getField,
  isDisabled,
  press,
  queryAllButtons,
  renderScreen,
  screenText,
  selectOption,
  typeInto,
} from '@tricigo/screen-test/dom';
import { installFakeSupabase, json, restRowsResponse, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';
import { utcIsoToHavanaLocal } from '@tricigo/utils/date';

vi.mock('next/link', () => ({
  default: ({ href, children }: { href: string; children?: ReactNode }) => <a href={href}>{children}</a>,
}));
const panel = vi.hoisted(() => ({ role: 'super_admin' as string }));
vi.mock('@/lib/panelRole', () => ({ usePanelRole: () => ({ role: panel.role, loading: false }) }));
vi.mock('@/lib/useAdminUser', () => ({
  useAdminUser: () => ({ user: null, userId: 'admin-1', email: 'a@example.com', loading: false }),
}));

import BlogPage from '@/app/blog/page';
import PromotionsPage from '@/app/promotions/page';
import AnnouncementsPage from '@/app/announcements/page';
import NotificationsPage from '@/app/notifications/page';
import CampaignsPage from '@/app/campaigns/page';
import PlatformConfigPage from '@/app/settings/platform-config/page';
import { AdminToastProvider } from '@/components/ui/AdminToast';
import { formatAdminDate } from '@/lib/formatDate';

const open = (Screen: ComponentType) =>
  renderScreen(() => (
    <AdminToastProvider>
      <Screen />
    </AdminToastProvider>
  ));

const NOTIFY = 'Notificar ahora';
const at = (key: string, options: Record<string, unknown> = {}) => tr(key, { ns: 'admin', ...options });
const dialog = () => document.querySelector<HTMLElement>('[role="dialog"]');
const ids = (n: number) => Array.from({ length: n }, (_, i) => `u-${i}`);
/** The table and the phone cards both draw the row, so a row action appears twice in jsdom. */
const rowAction = (name: string) => queryAllButtons(name)[0]!;
const checkboxOf = (text: string) =>
  Array.from(document.querySelectorAll('label'))
    .find((l) => l.textContent === text)!
    .querySelector('input')!;

/** Moves only the clock: the dialog was left open for a while. */
const minutesLater = (n: number) => vi.setSystemTime(Date.now() + n * 60_000);
const inMinutes = (n: number) => new Date(Date.now() + n * 60_000).toISOString();

let backend: FakeSupabase;

function expectActivePushBatches() {
  const batches = backend.calls('send-push').map((call) =>
    (call.body as { user_ids: string[] }).user_ids,
  );
  expect(batches.map((batch) => batch.length)).toEqual([300, 131]);
  expect(batches.flat()).toEqual(ids(431));
}

afterEach(() => {
  vi.useRealTimers();
});

beforeEach(async () => {
  panel.role = 'super_admin';
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => restRowsResponse(req, []));
  backend.onPath('/rest/v1/rpc/get_active_push_user_ids', () => json(ids(431)));
  backend.onFunction('send-push', () => json({ sent: 400, failed: 0 }));
  await backend.signIn({ id: 'admin-1' });
});

describe('blog', () => {
  const post = (over: Record<string, unknown>) => ({
    id: 'p-1', slug: 'nota', title_es: 'Nota nueva', title_en: '', excerpt_es: 'Resumen', excerpt_en: '', body_es: '',
    body_en: '', cover_image_url: null, is_published: false, published_at: null, notify_on_publish: true,
    notified_at: null, author_id: null, created_at: '2026-12-01T00:00:00Z', ...over,
  });
  const serve = (row: unknown) => backend.onPath('/rest/v1/blog_posts', (req) => restRowsResponse(req, [row]));

  it('a draft has no "Notificar ahora", and one verb to publish it', async () => {
    serve(post({}));
    await open(BlogPage);
    expect(screenText()).toContain('Nota nueva');
    expect(queryAllButtons(NOTIFY)).toHaveLength(0);
    expect(queryAllButtons('Publicar').length).toBeGreaterThan(0);
    expect(queryAllButtons('Despublicar')).toHaveLength(0);
  });

  it('a published post says how many people it reaches, and sends only after confirming', async () => {
    serve(post({ is_published: true }));
    await open(BlogPage);
    await press(rowAction(NOTIFY));
    expect(dialog()!.textContent).toContain('431 personas');
    expect(dialog()!.textContent).toContain('Nota nueva');
    expect(backend.calls('send-push')).toHaveLength(0);

    await press(getButton('Enviar a 431 personas'));
    expectActivePushBatches();
    expect(dialog()).toBeNull();
  });

  it('R1-01: distinguishes device deliveries from people when recipients have multiple devices', async () => {
    backend.onPath('/rest/v1/rpc/get_active_push_user_ids', () => json(ids(301)));
    let batches = 0;
    // The first 300 recipients each have two devices accepted by Expo.
    backend.onFunction('send-push', () => ++batches === 1
      ? json({ sent: 600, failed: 0 })
      : json({ error: 'Unavailable' }, { status: 500 }));
    serve(post({ is_published: true }));
    await open(BlogPage);
    await press(rowAction(NOTIFY));
    await press(getButton('Enviar a 301 personas'));
    expect(backend.calls('send-push')).toHaveLength(2);
    expect(Array.from(document.querySelectorAll('[role="alert"]')).some((toast) =>
      toast.textContent?.includes('El envío se detuvo por un error. Se confirmaron 600 envíos a dispositivos de una audiencia de 301 personas. No lo repitas: quienes ya lo recibieron lo recibirían otra vez.'),
    )).toBe(true);
  });

  it('publishing a post with "Notificar al publicar" asks instead of sending', async () => {
    serve(post({}));
    await open(BlogPage);
    await press(rowAction('Publicar'));
    expect(dialog()!.textContent).toContain(at('audience_confirm.published_title'));
    expect(dialog()!.textContent).toContain('431 personas');
    await press(getButton(at('audience_confirm.cancel')));
    expect(dialog()).toBeNull();
    expect(backend.calls('send-push')).toHaveLength(0);
  });

  it('nobody to notify: the send stays disabled', async () => {
    backend.onPath('/rest/v1/rpc/get_active_push_user_ids', () => json([]));
    serve(post({ is_published: true }));
    await open(BlogPage);
    await press(rowAction(NOTIFY));
    expect(dialog()!.textContent).toContain(at('audience_confirm.nobody'));
    expect(isDisabled(getButton(at('audience_confirm.send')))).toBe(true);
  });

  it('a failed "already notified" stamp does not leave the send ready to repeat', async () => {
    backend.onPath('/rest/v1/blog_posts', (req) =>
      req.method === 'PATCH'
        ? json({ message: 'boom' }, { status: 400 })
        : restRowsResponse(req, [post({ is_published: true })]),
    );
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    await open(BlogPage);
    await press(rowAction(NOTIFY));
    await press(getButton('Enviar a 431 personas'));
    expectActivePushBatches();
    expect(dialog()).toBeNull();
    warn.mockRestore();
  });
});

describe('promotions', () => {
  const promo = (over: Record<string, unknown>) => ({
    id: 'pr-1', code: 'VERANO', type: 'percentage_discount', discount_percent: 10, discount_fixed_cup: null, max_uses: null,
    current_uses: 0, is_active: true, valid_from: '2026-01-01T00:00:00Z', valid_until: null, title_es: 'Verano', body_es: null,
    image_url: null, notify_on_publish: false, notified_at: null, first_ride_only: false, is_public: true, grant_only: false,
    revision: 1, created_at: '2026-12-01T00:00:00Z', ...over,
  });
  const serve = (row: unknown) => backend.onPath('/rest/v1/promotions', (req) => restRowsResponse(req, [row]));

  it.each([
    ['private', { is_public: false }],
    ['an apology coupon', { is_public: false, grant_only: true }],
    ['off', { is_active: false }],
    ['expired', { valid_until: '2026-01-02T00:00:00Z' }],
    ['not started', { valid_from: '2099-01-01T15:00:00Z' }],
    ['used up', { max_uses: 10, current_uses: 10 }],
  ])('no "Notificar ahora" when it is %s', async (_what, over) => {
    serve(promo(over));
    await open(PromotionsPage);
    expect(screenText()).toContain('VERANO');
    expect(queryAllButtons(NOTIFY)).toHaveLength(0);
  });

  it.each([
    ['without a limit', {}],
    ['with uses left', { max_uses: 10, current_uses: 9 }],
  ])('a public active one %s counts and asks', async (_what, over) => {
    serve(promo(over));
    await open(PromotionsPage);
    expect(queryAllButtons('Activar')).toHaveLength(0);
    await press(rowAction(NOTIFY));
    expect(dialog()!.textContent).toContain('431 personas');
    expect(backend.calls('send-push')).toHaveLength(0);
  });

  it('one that ends while the dialog is open is not announced', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    serve(promo({ valid_until: inMinutes(5) }));
    await open(PromotionsPage);
    await press(rowAction(NOTIFY));
    minutesLater(6);
    await press(getButton('Enviar a 431 personas'));
    expect(backend.calls('send-push')).toHaveLength(0);
    expect(dialog()).toBeNull();
    expect(screenText()).toContain(at('audience_confirm.ended_meanwhile'));
  });

  it('activating one that starts later says when to notify, and asks or sends nothing', async () => {
    serve(promo({ is_active: false, notify_on_publish: true, valid_from: '2099-01-01T15:00:00Z' }));
    await open(PromotionsPage);
    await press(rowAction('Activar'));
    expect(screenText()).toContain(at('audience_confirm.starts_later', { when: formatAdminDate('2099-01-01T15:00:00Z') }));
    expect(dialog()).toBeNull();
    expect(backend.calls('send-push')).toHaveLength(0);
  });

  it('a new one does not come with "Notificar al publicar" checked', async () => {
    await open(PromotionsPage);
    await press(queryAllButtons('Nueva promoción')[0]!);
    expect(checkboxOf(at('promotions.notify_on_publish_help')).checked).toBe(false);
  });
});

describe('announcements', () => {
  const ad = (over: Record<string, unknown>) => ({
    id: 'a-1', title_es: 'Aviso del inicio', body_es: 'Cuerpo', image_url: null, cta_label_es: null, cta_url: null, is_active: true,
    starts_at: null, ends_at: null, city_id: null, priority: 0, notify_on_publish: true, notified_at: null,
    created_at: '2026-12-01T00:00:00Z', ...over,
  });

  it('activating one with "Notificar al publicar" asks instead of sending', async () => {
    backend.onPath('/rest/v1/home_announcements', (req) => restRowsResponse(req, [ad({ is_active: false })]));
    await open(AnnouncementsPage);
    expect(queryAllButtons(NOTIFY)).toHaveLength(0);
    await press(rowAction('Activar'));
    expect(dialog()!.textContent).toContain('431 personas');
    expect(backend.calls('send-push')).toHaveLength(0);
    await press(getButton('Enviar a 431 personas'));
    expectActivePushBatches();
  });

  it.each([
    ['has ended', { ends_at: '2026-01-02T00:00:00Z' }],
    ['starts later', { starts_at: '2099-01-01T15:00:00Z' }],
  ])('no "Notificar ahora" when it %s', async (_what, over) => {
    backend.onPath('/rest/v1/home_announcements', (req) => restRowsResponse(req, [ad(over)]));
    await open(AnnouncementsPage);
    expect(screenText()).toContain('Aviso del inicio');
    expect(queryAllButtons(NOTIFY)).toHaveLength(0);
  });

  it('one that ends while the dialog is open is not announced', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    backend.onPath('/rest/v1/home_announcements', (req) => restRowsResponse(req, [ad({ ends_at: inMinutes(5) })]));
    await open(AnnouncementsPage);
    await press(rowAction(NOTIFY));
    minutesLater(6);
    await press(getButton('Enviar a 431 personas'));
    expect(backend.calls('send-push')).toHaveLength(0);
    expect(dialog()).toBeNull();
    expect(screenText()).toContain(at('audience_confirm.ended_meanwhile'));
  });

  it('activating one that starts later says when to notify, and asks or sends nothing', async () => {
    backend.onPath('/rest/v1/home_announcements', (req) =>
      restRowsResponse(req, [ad({ is_active: false, starts_at: '2099-01-01T15:00:00Z' })]),
    );
    await open(AnnouncementsPage);
    await press(rowAction('Activar'));
    expect(screenText()).toContain(at('audience_confirm.starts_later', { when: formatAdminDate('2099-01-01T15:00:00Z') }));
    expect(dialog()).toBeNull();
    expect(backend.calls('send-push')).toHaveLength(0);
  });

  it('a new one does not come with "Notificar al publicar" checked', async () => {
    await open(AnnouncementsPage);
    await press(queryAllButtons('Nuevo anuncio')[0]!);
    expect(checkboxOf(at('announcements.notify_on_publish_help')).checked).toBe(false);
  });
});

describe('manual notices', () => {
  const audience = () => document.querySelector<HTMLSelectElement>(`select[aria-label="${at('notifications.field_audience')}"]`);
  const send = () => getButton(at('notifications.send_push'));
  const fill = async () => {
    await typeInto(getField(at('notifications.placeholder_title')), 'Hola');
    await typeInto(getField(at('notifications.placeholder_body')), 'Mensaje');
  };

  it('the form is closed until "Nuevo aviso", and no audience comes chosen', async () => {
    await open(NotificationsPage);
    expect(audience()).toBeNull();
    await press(getButton('Nuevo aviso'));
    expect(audience()!.value).toBe('');
    await fill();
    expect(isDisabled(send())).toBe(true);
  });

  it('a group says how many people it is before sending', async () => {
    backend.onPath('/rest/v1/user_devices', () => json([{ user_id: 'd-1' }, { user_id: 'd-1' }, { user_id: 'd-2' }]));
    await open(NotificationsPage);
    await press(getButton('Nuevo aviso'));
    await selectOption(audience()!, 'drivers');
    await fill();
    await press(send());
    expect(dialog()!.textContent).toContain('2 personas');
    expect(backend.calls('send-push')).toHaveLength(0);

    await press(getButton('Enviar a 2 personas'));
    expect((backend.calls('send-push')[0]!.body as { user_ids: string[] }).user_ids).toEqual(['d-1', 'd-2']);
    expect(dialog()).toBeNull();
    // Closed again: the next notice starts without an audience.
    expect(audience()).toBeNull();
  });

  it('reloads history after a partial send and keeps the partial-send toast', async () => {
    backend.onPath('/rest/v1/user_devices', () => json(ids(301).map((user_id) => ({ user_id }))));
    let batches = 0;
    backend.onFunction('send-push', () => ++batches === 1
      ? json({ sent: 300, failed: 0 })
      : json({ error: 'Unavailable' }, { status: 503 }));
    let saved: Record<string, unknown> | null = null;
    let historyReads = 0;
    backend.onPath('/rest/v1/notification_log', (req) => {
      if (req.method === 'POST') {
        saved = req.body as Record<string, unknown>;
        return json(null, { status: 201 });
      }
      historyReads++;
      return restRowsResponse(req, saved ? [{
        ...saved, id: 'log-1', created_at: '2026-12-01T00:00:00Z',
      }] : []);
    });
    await open(NotificationsPage);
    expect(historyReads).toBe(1);
    await press(getButton('Nuevo aviso'));
    await selectOption(audience()!, 'all');
    await fill();
    await press(send());
    await press(getButton('Enviar a 301 personas'));

    expect(backend.calls('send-push')).toHaveLength(2);
    expect(historyReads).toBe(2);
    expect(saved).toMatchObject({ sent_count: 300, target_type: 'all', sent_by: 'admin-1' });
    expect(document.querySelector('tbody')?.textContent).toContain('Hola');
    expect(screenText()).toContain(at('notifications.partial_send_error', { sent: 300, targeted: 301 }));
  });

  it('an operator only writes to one person', async () => {
    panel.role = 'operator';
    await open(NotificationsPage);
    await press(getButton('Nuevo aviso'));
    expect(Array.from(audience()!.options).map((o) => o.value)).toEqual(['user']);
    await fill();
    expect(isDisabled(send())).toBe(true);
  });
});

describe('campaigns', () => {
  let created: unknown[];
  const fill = async () => {
    await press(queryAllButtons('Nueva campaña')[0]!);
    await typeInto(getField(at('campaigns.placeholder_name')), 'Vuelta');
    await typeInto(getField(at('campaigns.placeholder_title')), 'Te extrañamos');
    await typeInto(getField(at('campaigns.placeholder_body')), 'Vuelve a viajar');
  };
  const audienceSelect = () =>
    Array.from(document.querySelectorAll('select')).find((s) => Array.from(s.options).some((o) => o.value === 'driver'))!;

  beforeEach(() => {
    created = [];
    backend.onPath('/rest/v1/campaigns', (req) => {
      if (req.method === 'POST') {
        created.push(req.body);
        return json({ id: 'c-1' }, { status: 201 });
      }
      return json([]);
    });
    backend.onFunction('send-campaign', () =>
      json({
        id: 'c-1', status: 'sent', recipient_count: 57, push_sent: 40, email_sent: 0, sent_count: 40, last_error: null,
        channels: [{ channel: 'push', ok: true, sent: 40 }],
      }),
    );
  });

  it('D11 clean control closes immediately and never submits', async () => {
    await open(CampaignsPage);
    await press(queryAllButtons('Nueva campaña')[0]!);
    await press(getButton(at('campaigns.cancel')));
    expect(dialog()).toBeNull();
    expect(queryAllButtons(at('campaigns.cancel'))).toHaveLength(0);
    expect(created).toHaveLength(0);
    expect(backend.calls('send-campaign')).toHaveLength(0);
  });

  it('D11 asks before dropping a changed draft with a hidden time', async () => {
    await open(CampaignsPage);
    await fill();
    const toggle = () => checkboxOf(at('campaigns.send_now'));
    const date = () => document.querySelector<HTMLInputElement>('input[type="datetime-local"]')!;
    await press(toggle());
    await typeInto(date(), '2021-06-05T12:00');
    await press(getButton(at('campaigns.schedule_btn')));
    expect(screenText()).toContain(at('campaigns.future_error'));
    await press(toggle());
    expect(date()).toBeNull();
    await press(getButton(at('campaigns.cancel')));
    const warned = !!dialog();
    if (!warned) {
      await press(queryAllButtons('Nueva campaña')[0]!);
      await press(toggle());
      expect(date().value).toBe('2021-06-05T12:00');
      expect(screenText()).toContain(at('campaigns.future_error'));
      expect(getField(at('campaigns.placeholder_name')).value).toBe('Vuelta');
    }
    expect(created).toHaveLength(0);
    expect(backend.calls('send-campaign')).toHaveLength(0);
    expect(warned).toBe(true);
  });

  it('D11 keeps the draft on Escape and resets it only on explicit discard', async () => {
    await open(CampaignsPage);
    await fill();
    await press(getButton(at('campaigns.cancel')));
    expect(dialog()).not.toBeNull();
    await act(async () => {
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    });
    expect(dialog()).toBeNull();
    expect(getField(at('campaigns.placeholder_name')).value).toBe('Vuelta');
    await press(getButton(at('campaigns.cancel')));
    await press(getButton(at('campaigns.discard_submit')));
    await waitFor(() => expect(queryAllButtons(at('campaigns.cancel'))).toHaveLength(0));
    await press(queryAllButtons('Nueva campaña')[0]!);
    expect(getField(at('campaigns.placeholder_name')).value).toBe('');
    expect(created).toHaveLength(0);
    expect(backend.calls('send-campaign')).toHaveLength(0);
  });

  it('D11 blocks closing the draft while creation is pending', async () => {
    const hold = deferred();
    backend.onPath('/rest/v1/rpc/admin_campaign_audience_count', () => json(57));
    backend.onPath('/rest/v1/campaigns', req => {
      if (req.method !== 'POST') return json([]);
      created.push(req.body);
      return hold.promise;
    });
    await open(CampaignsPage);
    await fill();
    await press(checkboxOf(at('campaigns.send_now')));
    await typeInto(document.querySelector<HTMLInputElement>('input[type="datetime-local"]')!,
      utcIsoToHavanaLocal(inMinutes(60)));
    const schedule = at('campaigns.schedule_btn');
    await press(getButton(schedule));
    await press(Array.from(dialog()!.querySelectorAll('button'))
      .find(b => b.textContent === schedule)!);
    expect(created).toHaveLength(1);
    const close = getButton(at('campaigns.cancel'));
    const locked = isDisabled(close);
    if (!locked) {
      await press(close);
      await press(queryAllButtons('Nueva campaña')[0]!);
      await typeInto(getField(at('campaigns.placeholder_name')), 'Second');
      expect(getField(at('campaigns.placeholder_name')).value).toBe('Second');
    }
    hold.release(json({ id: 'c-1' }, { status: 201 }));
    await waitFor(() => expect(queryAllButtons(at('campaigns.cancel'))).toHaveLength(0));
    await press(queryAllButtons('Nueva campaña')[0]!);
    expect(getField(at('campaigns.placeholder_name')).value).toBe('');
    expect(created).toHaveLength(1);
    expect(backend.calls('send-campaign')).toHaveLength(0);
    expect(locked).toBe(true);
  });

  it('counts the audience and saves or sends nothing until it is confirmed', async () => {
    backend.onPath('/rest/v1/rpc/admin_campaign_audience_count', () => json(57));
    await open(CampaignsPage);
    await fill();
    await selectOption(audienceSelect(), 'driver');
    await press(getButton(at('campaigns.send_now_btn')));
    expect(created).toHaveLength(0);
    expect(backend.calls('send-campaign')).toHaveLength(0);
    expect(dialog()!.textContent).toContain('hoy son 57 personas');
    const count = backend.requests.find((r) => r.path.includes('admin_campaign_audience_count'))!;
    expect(count.body).toEqual({ p_segment: 'new_users', p_audience: 'driver', p_city_id: null });

    await press(getButton('Enviar a 57 personas'));
    expect(created).toHaveLength(1);
    expect(backend.calls('send-campaign')).toHaveLength(1);
  });

  // The server sends a campaign with a past time right away (00649).
  it.each([
    ['still ahead: it is scheduled', 1, 1],
    ['passed while the dialog was open: nothing is saved or sent, and the form stays', 6, 0],
  ])('the chosen time %s', async (_what, minutes, saved) => {
    vi.useFakeTimers({ toFake: ['Date'] });
    backend.onPath('/rest/v1/rpc/admin_campaign_audience_count', () => json(57));
    await open(CampaignsPage);
    await fill();
    await press(checkboxOf(at('campaigns.send_now')));
    const when = inMinutes(5);
    await typeInto(document.querySelector<HTMLInputElement>('input[type="datetime-local"]')!, utcIsoToHavanaLocal(when));
    await press(getButton(at('campaigns.schedule_btn')));
    expect(dialog()).not.toBeNull();

    minutesLater(minutes);
    await press(Array.from(dialog()!.querySelectorAll('button')).find((b) => b.textContent === at('campaigns.schedule_btn'))!);
    expect(created).toHaveLength(saved);
    expect(backend.calls('send-campaign')).toHaveLength(0);
    expect(dialog()).toBeNull();
    if (saved) return;
    expect(screenText()).toContain(at('campaigns.schedule_passed'));
    expect(screenText()).toContain(at('campaigns.future_error'));
    expect(getField(at('campaigns.placeholder_title')).value).toBe('Te extrañamos');
  });

  it('going back keeps the form and sends nothing', async () => {
    backend.onPath('/rest/v1/rpc/admin_campaign_audience_count', () => json(57));
    await open(CampaignsPage);
    await fill();
    await press(getButton(at('campaigns.send_now_btn')));
    await press(getButton(at('campaigns.confirm_back')));
    expect(dialog()).toBeNull();
    expect(getField(at('campaigns.placeholder_title')).value).toBe('Te extrañamos');
    expect(created).toHaveLength(0);
  });

  describe('before migration 00735', () => {
    beforeEach(() => {
      backend.onPath('/rest/v1/rpc/admin_campaign_audience_count', () =>
        json({ code: 'PGRST202', message: 'Could not find the function', details: null, hint: null }, { status: 404 }),
      );
      backend.onPath('/rest/v1/rpc/admin_segment_users', () => json([{ id: 'u-1', total_count: 862 }]));
    });

    it('passengers are counted with the Segments RPC', async () => {
      await open(CampaignsPage);
      await fill();
      await press(getButton(at('campaigns.send_now_btn')));
      expect(dialog()!.textContent).toContain('hoy son 862 personas');
    });

    it('drivers cannot be counted: it says so and still asks', async () => {
      await open(CampaignsPage);
      await fill();
      await selectOption(audienceSelect(), 'driver');
      await press(getButton(at('campaigns.send_now_btn')));
      expect(dialog()!.textContent).toContain(at('audience_confirm.unknown'));
      expect(created).toHaveLength(0);
      await press(getButton(at('audience_confirm.send')));
      expect(created).toHaveLength(1);
    });
  });
});

describe('WhatsApp group invitation', () => {
  it('R2-01: warns against repeating an invitation after its second batch fails', async () => {
    backend.onPath('/rest/v1/platform_config', () =>
      json([{ key: 'driver_whatsapp_group_url', value: 'https://chat.whatsapp.com/abc' }]),
    );
    backend.onPath('/rest/v1/driver_profiles', () => json(ids(701).map((user_id) => ({ user_id }))));
    let batches = 0;
    backend.onFunction('send-push', () => ++batches === 1
      ? json({ sent: 300, failed: 0 })
      : json({ error: 'Unavailable' }, { status: 500 }));
    await open(PlatformConfigPage);
    await press(getButton(at('platform_config.whatsapp_invite_button')));
    await press(getButton('Enviar a 701 personas'));
    expect(backend.calls('send-push')).toHaveLength(2);
    expect(Array.from(document.querySelectorAll('[role="alert"]')).some((toast) =>
      toast.textContent?.includes('El envío se detuvo por un error. Se confirmaron 300 envíos a dispositivos de una audiencia de 701 personas. No lo repitas: quienes ya lo recibieron lo recibirían otra vez.'),
    )).toBe(true);
  });

  it('says how many approved drivers get it, and asks in the page', async () => {
    backend.onPath('/rest/v1/platform_config', () =>
      json([{ key: 'driver_whatsapp_group_url', value: 'https://chat.whatsapp.com/abc' }]),
    );
    backend.onPath('/rest/v1/driver_profiles', () => json([{ user_id: 'd-1' }, { user_id: 'd-2' }, { user_id: 'd-3' }]));
    await open(PlatformConfigPage);
    await press(getButton(at('platform_config.whatsapp_invite_button')));
    expect(dialog()!.textContent).toContain('3 personas');
    expect(backend.calls('send-push')).toHaveLength(0);
    await press(getButton('Enviar a 3 personas'));
    expect(backend.calls('send-push')).toHaveLength(1);
  });
});

import { deferred } from './pagingFixture';
import { waitFor } from '@tricigo/screen-test/dom';
