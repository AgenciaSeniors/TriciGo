// ============================================================
// "Reportar un problema" from the safety centre, and the support WhatsApp for
// everyone on /support (TG-18, point 8).
//
// The safety centre of the web had no way to report a problem, and /support
// did not read anything from its URL. Now the safety centre links to
// /support?category=ride_issue&ride=<id> and the form opens with that category
// and, once the server shows the ride is the rider's, sends it with the ticket.
// The WhatsApp of support was only for a signed-in visitor.
// ============================================================

import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getButton, getField, press, renderScreen, screenText, typeInto, waitFor } from '@tricigo/screen-test/dom';
import {
  emptyRestResponse,
  installFakeSupabase,
  json,
  restRowsResponse,
  type FakeRequest,
  type FakeSupabase,
} from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';

const WEB = { ns: 'web' };
const USER = '11111111-1111-4111-8111-111111111111';
const RIDE = '33333333-3333-4333-8333-333333333333';
const OTHER_RIDE = '44444444-4444-4444-8444-444444444444';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn() }),
  usePathname: () => '/support',
}));
vi.mock('next/link', () => ({
  default: ({ href, children }: { href: string; children?: ReactNode }) => <a href={href}>{children}</a>,
}));

import SafetyPage from '@/app/profile/safety/page';
import SupportPage from '@/app/support/page';

let backend: FakeSupabase;

/** The rides the rider can read: own rides only, as rides RLS does. */
function ownRides(req: FakeRequest, rows: Array<Record<string, unknown>>): Response {
  const own = rows.filter((r) => req.path.includes(`customer_id=eq.${r.customer_id}`) && (!/[?&]id=eq\./.test(req.path) || req.path.includes(`id=eq.${r.id}`)));
  return restRowsResponse(req, own);
}

const ACTIVE_RIDE = { id: RIDE, customer_id: USER, status: 'in_progress', created_at: '2026-12-12T10:00:00Z' };

beforeEach(() => {
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  backend.onPath('/rest/v1/rpc/', () => json(null));
  backend.onPath('/rest/v1/support_tickets', (req) =>
    req.method === 'POST'
      ? json({ id: 'ticket-1', ...(req.body as object), status: 'open', created_at: '2026-12-12T10:05:00Z' }, { status: 201 })
      : emptyRestResponse(req),
  );
});

afterEach(() => {
  window.history.replaceState({}, '', '/');
});

const linkTo = (text: string) => [...document.querySelectorAll('a')].find((a) => a.textContent?.includes(text));
const sentTickets = () =>
  backend.requests.filter((r) => r.method === 'POST' && r.path.startsWith('/rest/v1/support_tickets')).map((r) => r.body as Record<string, unknown>);

describe('safety centre: report a problem', () => {
  beforeEach(async () => {
    await backend.signIn({ id: USER, phone: '+5355512345' });
  });

  it('during a ride, the link opens the form with the ride', async () => {
    backend.onPath('/rest/v1/rides', (req) => ownRides(req, [ACTIVE_RIDE]));
    await renderScreen(SafetyPage);
    await waitFor(() => expect(screenText()).toContain(tr('web.report_problem_desc_ride')));
    expect(linkTo(tr('web.report_problem'))?.getAttribute('href')).toBe(`/support?category=ride_issue&ride=${RIDE}`);
  });

  it('without a ride, the link opens the form about a ride problem', async () => {
    await renderScreen(SafetyPage);
    await waitFor(() => expect(linkTo(tr('web.report_problem'))).toBeDefined());
    expect(linkTo(tr('web.report_problem'))?.getAttribute('href')).toBe('/support?category=ride_issue');
    expect(screenText()).toContain(tr('web.report_problem_desc'));
  });
});

describe('/support opened from a link', () => {
  beforeEach(async () => {
    await backend.signIn({ id: USER, phone: '+5355512345' });
  });

  async function fillAndSend() {
    await typeInto(getField(tr('support.subject_placeholder', WEB)), 'El conductor no llegó');
    await typeInto(getField(tr('support.description_placeholder', WEB)), 'Esperé 20 minutos en la recogida.');
    await press(getButton(tr('support.submit', WEB)));
    await waitFor(() => expect(sentTickets()).toHaveLength(1));
    return sentTickets()[0]!;
  }

  it('opens the form with the category and sends the rider own ride with the ticket', async () => {
    backend.onPath('/rest/v1/rides', (req) => ownRides(req, [ACTIVE_RIDE]));
    window.history.replaceState({}, '', `/support?category=payment_issue&ride=${RIDE}`);
    await renderScreen(SupportPage);
    await waitFor(() => expect(screenText()).toContain(tr('support.ride_attached', WEB)));
    const select = document.querySelector('select') as HTMLSelectElement;
    expect(select.value).toBe('payment_issue');
    expect(await fillAndSend()).toMatchObject({ user_id: USER, ride_id: RIDE, category: 'payment_issue' });
  });

  it('a ride that is not the rider own is not attached', async () => {
    backend.onPath('/rest/v1/rides', (req) => ownRides(req, [{ ...ACTIVE_RIDE, id: OTHER_RIDE, customer_id: '99999999-9999-4999-8999-999999999999' }]));
    window.history.replaceState({}, '', `/support?category=ride_issue&ride=${OTHER_RIDE}`);
    await renderScreen(SupportPage);
    await waitFor(() => expect(getButton(tr('support.submit', WEB))).toBeTruthy());
    await waitFor(() => expect(backend.requests.some((r) => r.path.startsWith('/rest/v1/rides') && r.path.includes(OTHER_RIDE))).toBe(true));
    expect(screenText()).not.toContain(tr('support.ride_attached', WEB));
    expect((await fillAndSend()).ride_id ?? null).toBeNull();
  });

  it('an unknown category or a malformed ride asks for nothing', async () => {
    window.history.replaceState({}, '', '/support?category=refund_now&ride=../../etc');
    await renderScreen(SupportPage);
    await waitFor(() => expect(screenText()).toContain(tr('support.new_ticket', WEB)));
    expect(screenText()).not.toContain(tr('support.submit', WEB));
    expect(backend.requests.some((r) => r.path.startsWith('/rest/v1/rides'))).toBe(false);
  });
});

describe('/support without a session', () => {
  it('shows the support WhatsApp next to the e-mail and the phone', async () => {
    await renderScreen(SupportPage);
    await waitFor(() => expect(screenText()).toContain(tr('support.login_prompt', WEB)));
    const whatsapp = linkTo('WhatsApp');
    expect(whatsapp?.getAttribute('href')).toMatch(/^https:\/\/wa\.me\/\d{8,15}$/);
  });

  it('a link that asked for the form comes back to it after signing in', async () => {
    window.history.replaceState({}, '', `/support?category=ride_issue&ride=${RIDE}`);
    await renderScreen(SupportPage);
    await waitFor(() => expect(screenText()).toContain(tr('support.login_prompt', WEB)));
    const login = linkTo(tr('support.login_link', WEB));
    expect(new URL(login!.getAttribute('href')!, 'https://tricigo.com').searchParams.get('return')).toBe(`/support?category=ride_issue&ride=${RIDE}`);
  });
});
