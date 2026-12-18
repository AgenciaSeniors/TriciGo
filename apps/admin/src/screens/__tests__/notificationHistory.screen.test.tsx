import { useState, type ComponentProps } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { i18n } from '@tricigo/i18n';
import { flush, getButton, getField, getSelect, isDisabled, press, renderScreen, screenText, selectOption, typeInto, waitFor } from '@tricigo/screen-test/dom';
import { installFakeSupabase, json, restRowsResponse, type FakeRequest, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import NotificationsPage from '@/app/notifications/page';
import { AdminToastProvider } from '@/components/ui/AdminToast';

const panel = vi.hoisted(() => ({ role: 'super_admin' as string | null, loading: false }));
vi.mock('@/lib/panelRole', () => ({ usePanelRole: () => panel }));
vi.mock('next/link', () => ({ default: (props: ComponentProps<'a'>) => <a {...props} /> }));
const AT = '2026-12-15T12:00:00.000Z';
const USER = '11111111-1111-4111-8111-111111111111';
let backend: FakeSupabase;
let rows: Record<string, unknown>[];
let inboxFails: boolean;
const params = (request: FakeRequest) => new URL(request.path, 'https://screen-test.invalid').searchParams;
const reads = () => backend.requests.filter(r => r.path.startsWith('/rest/v1/notifications?'));
const inbox = () => document.querySelector('[data-testid="notification-inbox"]');
const open = () => renderScreen(() => <AdminToastProvider><NotificationsPage /></AdminToastProvider>);

afterEach(async () => { await i18n.changeLanguage('es'); });

beforeEach(async () => {
  panel.role = 'super_admin'; panel.loading = false;
  inboxFails = false;
  rows = Array.from({ length: 25 }, (_, i) => ({
    id: `saved-${String(i).padStart(3, '0')}`, user_id: USER, title: `Saved inbox ${i}`,
    body: 'Saved content', type: i % 2 ? 'ride_completed' : 'system', read: false, created_at: AT,
  }));
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', request => restRowsResponse(request, []));
  backend.onPath('/rest/v1/users', request => restRowsResponse(request, [{ id: USER, full_name: 'Fixture Recipient', phone: null, email: null }]));
  backend.onPath('/rest/v1/notification_log', request => restRowsResponse(request, [{
    id: 'manual-1', title: 'Manual send only', body: 'Manual content', target_type: 'all', target_user_id: null, sent_count: 73, created_at: AT,
  }]));
  backend.onPath('/rest/v1/notifications', request => {
    if (inboxFails) return json({ message: 'Inbox unavailable', code: 'XX001' }, { status: 500 });
    const query = params(request);
    const lower = query.getAll('created_at').find(v => v.startsWith('gte.'))?.slice(4);
    const upper = query.getAll('created_at').find(v => v.startsWith('lt.'))?.slice(3);
    let matches = rows.filter(row => (!lower || String(row.created_at) >= lower) && (!upper || String(row.created_at) < upper));
    if (query.get('read') === 'eq.false') matches = matches.filter(row => !row.read);
    matches.sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)) ||
      (query.get('order')?.includes('id.desc') ? String(b.id).localeCompare(String(a.id)) : String(a.id).localeCompare(String(b.id))));
    const offset = Number(query.get('offset') ?? 0);
    const limit = Number(query.get('limit') ?? matches.length);
    return json(request.method === 'HEAD' ? null : matches.slice(offset, offset + limit), {
      headers: { 'content-range': `${offset}-${offset + Math.max(0, Math.min(limit, matches.length - offset)) - 1}/${matches.length}` },
    });
  });
  await backend.signIn({ id: 'admin-fixture' });
});

describe('saved notification history', () => {
  it('pages saved inbox rows independently of the manual send log, preserving exact totals and recipients', async () => {
    await open();
    await waitFor(() => expect(inbox()?.querySelectorAll('tbody tr')).toHaveLength(20));
    expect(inbox()?.textContent).toContain('1 a 20 de 25');
    expect(inbox()?.textContent).toContain('Fixture Recipient');
    expect(inbox()?.textContent).not.toContain('Manual send only');
    expect(screenText()).toContain('Manual send only');
    expect(inbox()?.querySelector('a')?.getAttribute('href')).toBe(`/users/${USER}`);
    const pageRead = reads().find(r => params(r).get('limit') === '21');
    expect(params(pageRead!).get('select')).toBe('id,user_id,type,title,body,read,created_at');
    expect(params(pageRead!).get('order')).toContain('created_at.desc');
    expect(params(pageRead!).get('order')).toContain('id.');
    await press(getButton('Página siguiente'));
    await waitFor(() => expect(inbox()?.querySelectorAll('tbody tr')).toHaveLength(5));
    expect(inbox()?.textContent).toContain('21 a 25 de 25');
    expect(isDisabled(getButton('Página siguiente'))).toBe(true);
    await selectOption(getSelect('Por página'), '50');
    await waitFor(() => expect(inbox()?.querySelectorAll('tbody tr')).toHaveLength(25));
    expect(inbox()?.textContent).toContain('1 a 25 de 25');
  });

  it('surfaces errors without invented zero statistics and retries the inbox', async () => {
    inboxFails = true;
    await open();
    await waitFor(() => expect(inbox()?.textContent).toContain('Inbox unavailable'));
    expect(screenText()).toContain('No disponible');
    inboxFails = false;
    await press(Array.from(inbox()!.querySelectorAll('button')).find(button => /reintentar/i.test(button.textContent ?? ''))!);
    await waitFor(() => expect(inbox()?.querySelectorAll('tbody tr')).toHaveLength(20));
  });

  it('shows a measured empty inbox', async () => {
    rows = [];
    await open();
    await waitFor(() => expect(inbox()?.textContent).toContain('Sin notificaciones guardadas'));
    expect(inbox()?.textContent).toContain('Sin resultados');
  });

  it.each([
    { role: 'operator', loading: false }, { role: 'marketing', loading: false },
    { role: null, loading: true }, { role: null, loading: false },
  ])('does not request a global inbox for $role with loading=$loading', async (state) => {
    Object.assign(panel, state);
    await open();
    expect(reads()).toHaveLength(0);
    expect(inbox()).toBeNull();
    if (state.role === 'operator') expect(screenText()).toContain('Manual send only');
  });


  it('refreshes saved inbox rows after a successful existing manual send', async () => {
    backend.onPath('/rest/v1/user_devices', request => restRowsResponse(request, [{ id: 'device-fixture', user_id: USER }]));
    backend.onFunction('send-push', () => {
      rows.unshift({ id: 'new-saved', user_id: USER, title: 'Fresh saved message', body: 'Saved by send', type: 'system', read: false, created_at: '2026-12-16T03:00:00.000Z' });
      return json({ sent: 1, failed: 0, logged: true });
    });
    await open();
    await waitFor(() => expect(inbox()?.querySelectorAll('tbody tr')).toHaveLength(20));
    const before = reads().length;
    await press(getButton('Nuevo aviso'));
    await selectOption(getSelect('Audiencia'), 'all');
    await typeInto(getField('Lo que aparece en la notificación'), 'New message');
    await typeInto(getField('Mensaje que va a leer el usuario'), 'New body');
    await press(getButton('Enviar push'));
    await press(getButton('Enviar a 1 persona'));
    await waitFor(() => expect(inbox()?.textContent).toContain('Fresh saved message'));
    expect(reads().length).toBeGreaterThan(before);
    expect(backend.calls('send-push')).toHaveLength(1);
  });

  it('clears the inbox when the role changes and ignores late reads', async () => {
    const releases: (() => void)[] = [];
    backend.onPath('/rest/v1/notifications', async request => {
      await new Promise<void>(resolve => { releases.push(resolve); });
      return json(request.method === 'HEAD' ? null : rows, { headers: { 'content-range': '0-24/25' } });
    });
    function Harness() {
      const [, update] = useState(0);
      return <AdminToastProvider><button onClick={() => { panel.role = 'operator'; update(value => value + 1); }}>Use operator</button><NotificationsPage /></AdminToastProvider>;
    }
    await renderScreen(Harness);
    await waitFor(() => expect(reads().length).toBeGreaterThan(0));
    const startedReads = reads().length;
    await press(getButton('Use operator'));
    for (const release of releases) release();
    await flush();
    await waitFor(() => expect(inbox()).toBeNull());
    expect(screenText()).not.toContain('Saved inbox');
    expect(reads()).toHaveLength(startedReads);
  });

  it.each(['admin', 'super_admin'])('allows %s to read saved notifications', async role => {
    panel.role = role;
    await open();
    await waitFor(() => expect(inbox()?.querySelectorAll('tbody tr')).toHaveLength(20));
  });

  it.each([
    { language: 'en', title: 'Notification history', empty: 'No saved notifications' },
    { language: 'pt', title: 'Histórico de notificações', empty: 'Nenhuma notificação salva' },
  ])('renders saved history in $language', async ({ language, title, empty }) => {
    rows = [];
    await i18n.changeLanguage(language);
    await open();
    await waitFor(() => expect(inbox()?.textContent).toContain(empty));
    expect(inbox()?.textContent).toContain(title);
    expect(inbox()?.textContent).not.toContain('notifications.');
  });
});
