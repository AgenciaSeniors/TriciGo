// TG-273: a company request whose response is lost after the server committed
// must not create a second company, on either web route. Both routes share one
// request id per owner in localStorage and recover a committed request on
// remount through the owner-only receipt lookup (00793).
import { act, type ComponentType, type ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  companyApplicant,
  companyKeyedRequestPath,
  companyRequestServer,
  gate,
  type CompanyRequestServerOptions,
} from '@tricigo/screen-test/corporateRequest';
import { removeWebLocks } from '@tricigo/screen-test/web-locks';
import { getButton, getField, isDisabled, press, renderScreen, screenText, typeInto, waitFor } from '@tricigo/screen-test/dom';
import { tr } from '@tricigo/screen-test/i18n';
import Registration from '@/app/empresas/registro/page';
import Corporate from '@/app/profile/corporate/page';

const router = vi.hoisted(() => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn(), refresh: vi.fn(), prefetch: vi.fn() }));
vi.mock('next/navigation', () => ({
  useRouter: () => router,
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => '/',
}));
vi.mock('next/link', () => ({
  default: ({ href, children }: { href: string; children?: ReactNode }) => <a href={href}>{children}</a>,
}));

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const storageKey = `tricigo:corporate-request:${companyApplicant}`;
const send = () => getButton('Enviar solicitud');

beforeEach(() => {
  window.localStorage.clear();
});

const routes = [
  { route: '/empresas/registro', Page: Registration as ComponentType, name: 'Ej: Hotel Habana Libre', showsResult: true },
  { route: '/profile/corporate', Page: Corporate as ComponentType, name: 'Ej: Hotel Habana Libre', showsResult: false },
];

async function fillAndSend(name: string) {
  await typeInto(await waitFor(() => getField(name)), 'Empresa de prueba');
  await press(getButton('Turismo'));
  await press(getButton('1 – 10'));
  await typeInto(getField('+53 5XXXXXXX o 6XXXXXXX'), '+5350000273');
  await press(send());
}

describe.each(routes)('Company request at $route', ({ Page, name, showsResult }) => {
  async function firstAttempt(loss: 'before' | 'after' | 'none', options?: CompanyRequestServerOptions) {
    const server = await companyRequestServer(loss, options);
    const screen = await renderScreen(Page);
    await fillAndSend(name);
    await waitFor(() => expect(server.submissions()).toHaveLength(1));
    return { ...server, screen };
  }

  async function retry(loss: 'before' | 'after') {
    const server = await firstAttempt(loss);
    await waitFor(() => expect(isDisabled(send())).toBe(false));
    expect(getField(name).value).toBe('Empresa de prueba');
    expect(server.submissions()[0]!.body).toMatchObject({ p_expected_user_id: companyApplicant });
    expect(server.committed).toHaveLength(loss === 'before' ? 0 : 1);
    await press(send());
    await waitFor(() => expect(server.submissions()).toHaveLength(2));
    expect(server.committed).toHaveLength(1);
    expect(server.submissions()[1]!.body).toEqual(server.submissions()[0]!.body);
    expect(server.writes()).toEqual(server.submissions());
    return server;
  }

  it('creates one account when the first attempt never committed', async () => {
    await retry('before');
  });

  it('keeps one account when the response is lost after commit', async () => {
    const server = await retry('after');
    expect(server.committed).toHaveLength(1);
    const [key] = server.requestKeys();
    expect(key).toMatch(UUID_RE);
    expect(server.requestKeys()).toEqual([key, key]);
    expect(server.submissions().every(req => req.path.startsWith(companyKeyedRequestPath))).toBe(true);
  });

  it('recovers a committed request on remount instead of sending it again', async () => {
    const server = await firstAttempt('after');
    await waitFor(() => expect(isDisabled(send())).toBe(false));
    await server.screen.unmount();
    await renderScreen(Page);
    await waitFor(() => expect(server.lookups()).toHaveLength(1));
    expect(server.lookups()[0]!.body).toEqual({ p_request_id: server.requestKeys()[0] });
    await waitFor(() => expect(screenText()).toContain(tr('web:corporate_request.result_title_pending')));
    expect(screenText()).toContain(tr('web:corporate_request.result_recovered_note'));
    if (showsResult) {
      // The registration page shows the confirmation itself: the pointer goes.
      await waitFor(() => expect(window.localStorage.getItem(storageKey)).toBeNull());
    } else {
      // The profile drops it only when its status read shows that account.
      expect(window.localStorage.getItem(storageKey)).not.toBeNull();
    }
    expect(server.submissions()).toHaveLength(1);
    expect(server.committed).toHaveLength(1);
  });

  // B3 of the review: an answer that arrives after the form was left.
  it('keeps the pointer when the answer arrives after the page was left, and recovers it', async () => {
    const server = await companyRequestServer('none');
    const held = gate();
    server.holds.submit = held;
    const first = await renderScreen(Page);
    await fillAndSend(name);
    await waitFor(() => expect(server.backend.requests.filter(r => r.path.startsWith(companyKeyedRequestPath))).toHaveLength(1));
    const key = window.localStorage.getItem(storageKey);
    expect(key).not.toBeNull();
    await first.unmount();
    held.open();
    await waitFor(() => expect(server.committed).toHaveLength(1));
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(window.localStorage.getItem(storageKey)).toBe(key);
    server.holds.submit = null;
    await renderScreen(Page);
    await waitFor(() => expect(screenText()).toContain(tr('web:corporate_request.result_title_pending')));
    expect(server.committed).toHaveLength(1);
    expect(server.submissions()).toHaveLength(1);
  });

  // B6 of the review: a stored record that cannot be read blocks the send.
  it('does not send, and keeps the record, when the stored request cannot be read', async () => {
    const server = await companyRequestServer('none');
    const broken = '{"id":"844143cf-f748-419d-bf4c-b6431ce7fb3f","sta';
    window.localStorage.setItem(storageKey, broken);
    await renderScreen(Page);
    await waitFor(() => expect(screenText()).toContain(tr('web:corporate_request.storage_corrupt')));
    await fillAndSend(name);
    expect(isDisabled(send())).toBe(true);
    expect(server.submissions()).toHaveLength(0);
    expect(server.lookups()).toHaveLength(0);
    expect(window.localStorage.getItem(storageKey)).toBe(broken);
  });

  // B1 of the review: without navigator.locks two tabs could store two ids.
  it('does not send in a browser without navigator.locks', async () => {
    const server = await companyRequestServer('none');
    await renderScreen(Page);
    removeWebLocks();
    await fillAndSend(name);
    await waitFor(() => expect(screenText()).toContain(tr('web:corporate_request.lock_unavailable')));
    expect(server.submissions()).toHaveLength(0);
    expect(window.localStorage.getItem(storageKey)).toBeNull();
  });

  it('does not send when the request id cannot be stored', async () => {
    const server = await companyRequestServer('none');
    await renderScreen(Page);
    const blocked = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('QuotaExceededError'); });
    try {
      await fillAndSend(name);
      await waitFor(() => expect(screenText()).toContain(tr('web:corporate_request.storage_failed')));
      expect(server.submissions()).toHaveLength(0);
      expect(getField(name).value).toBe('Empresa de prueba');
    } finally {
      blocked.mockRestore();
    }
  });

  it('keeps the draft and never falls back to the unkeyed function when the keyed one is missing', async () => {
    const server = await firstAttempt('none', { keyedUnavailable: true });
    await waitFor(() => expect(isDisabled(send())).toBe(false));
    expect(server.submissions()[0]!.path.startsWith(companyKeyedRequestPath)).toBe(true);
    expect(server.committed).toHaveLength(0);
    expect(getField(name).value).toBe('Empresa de prueba');
    expect(window.localStorage.getItem(storageKey)).not.toBeNull();
  });
});

it('shares the pending request between the two web routes', async () => {
  const server = await companyRequestServer('after');
  const first = await renderScreen(Registration);
  await fillAndSend('Ej: Hotel Habana Libre');
  await waitFor(() => expect(server.submissions()).toHaveLength(1));
  await waitFor(() => expect(isDisabled(send())).toBe(false));
  await first.unmount();
  await renderScreen(Corporate);
  await waitFor(() => expect(server.lookups()).toHaveLength(1));
  expect(server.lookups()[0]!.body).toEqual({ p_request_id: server.requestKeys()[0] });
  expect(server.submissions()).toHaveLength(1);
  expect(server.committed).toHaveLength(1);
});

it('shows the sent state on /empresas/registro after recovering a lost response', async () => {
  const server = await companyRequestServer('after');
  const first = await renderScreen(Registration);
  await fillAndSend('Ej: Hotel Habana Libre');
  await waitFor(() => expect(server.submissions()).toHaveLength(1));
  await waitFor(() => expect(isDisabled(send())).toBe(false));
  await first.unmount();
  await renderScreen(Registration);
  await waitFor(() => expect(screenText()).toContain(tr('web:company_signup.sent_title')));
  expect(server.submissions()).toHaveLength(1);
});

// B2 of the review: the request is recovered in another tab while the first
// tab still shows the filled form.
it('a form left open in another tab replays its own id after the other tab confirmed it', async () => {
  const server = await companyRequestServer('after');
  await renderScreen(Registration);
  await fillAndSend('Ej: Hotel Habana Libre');
  await waitFor(() => expect(server.submissions()).toHaveLength(1));
  await waitFor(() => expect(isDisabled(send())).toBe(false));
  // Tab B opens the page, recovers the committed request and drops the pointer.
  await renderScreen(Registration);
  await waitFor(() => expect(server.lookups()).toHaveLength(1));
  await waitFor(() => expect(window.localStorage.getItem(storageKey)).toBeNull());
  // Tab A, still filled, sends again.
  await press(send());
  await waitFor(() => expect(server.submissions()).toHaveLength(2));
  await waitFor(() => expect(screenText()).not.toContain(tr('web:corporate_form.submit')));
  const [first, second] = server.requestKeys();
  expect(second).toBe(first);
  expect(server.committed).toHaveLength(1);
});

// B5 of the review: the confirmation shows what the server has.
describe('/empresas/registro confirms only what the server accepted', () => {
  it('a changed name after a lost response shows the original request and says nothing changed', async () => {
    const server = await companyRequestServer('after');
    await renderScreen(Registration);
    await fillAndSend('Ej: Hotel Habana Libre');
    await waitFor(() => expect(server.submissions()).toHaveLength(1));
    await waitFor(() => expect(isDisabled(send())).toBe(false));
    await typeInto(getField('Ej: Hotel Habana Libre'), 'Empresa B');
    await press(send());
    await waitFor(() => expect(screenText()).toContain(tr('web:corporate_request.result_conflict_note')));
    expect(screenText()).toContain(tr('web:corporate_request.result_name', { name: 'Empresa de prueba' }));
    expect(screenText()).not.toContain('Empresa B');
    expect(server.committed).toHaveLength(1);
  });

  it('is not editable while a slow lookup of the stored request runs', async () => {
    const server = await companyRequestServer('after');
    const first = await renderScreen(Registration);
    await fillAndSend('Ej: Hotel Habana Libre');
    await waitFor(() => expect(server.submissions()).toHaveLength(1));
    await waitFor(() => expect(isDisabled(send())).toBe(false));
    await first.unmount();
    const held = gate();
    server.holds.lookup = held;
    await renderScreen(Registration);
    await waitFor(() => expect(screenText()).toContain(tr('web:corporate_request.checking')));
    expect(document.querySelector('input#name')).toBeNull();
    held.open();
    await waitFor(() => expect(screenText()).toContain(tr('web:corporate_request.result_name', { name: 'Empresa de prueba' })));
    expect(document.querySelector('input#name')).toBeNull();
    expect(server.committed).toHaveLength(1);
  });

  // R1 of the review: a recovered request says its real status.
  it.each([
    ['pending', 'result_title_pending', 'result_pending_desc'],
    ['approved', 'result_title_approved', 'result_approved_desc'],
    ['rejected', 'result_title_rejected', 'result_rejected_desc'],
  ])('a recovered %s request shows its status', async (status, title, desc) => {
    const server = await companyRequestServer('after');
    const first = await renderScreen(Registration);
    await fillAndSend('Ej: Hotel Habana Libre');
    await waitFor(() => expect(server.submissions()).toHaveLength(1));
    await waitFor(() => expect(isDisabled(send())).toBe(false));
    await first.unmount();
    server.setStatus(server.committed[0]!, status);
    await renderScreen(Registration);
    await waitFor(() => expect(screenText()).toContain(tr(`web:corporate_request.${title}`)));
    expect(screenText()).toContain(tr(`web:corporate_request.${desc}`));
    for (const other of ['result_pending_desc', 'result_approved_desc', 'result_rejected_desc'].filter((k) => k !== desc)) {
      expect(screenText()).not.toContain(tr(`web:corporate_request.${other}`));
    }
    expect(screenText()).toContain(tr('web:company_signup.view_request'));
  });
});

// B4 of the review: the profile keeps the confirmation when the status read fails.
describe('/profile/corporate after the status read fails', () => {
  const field = 'Ej: Hotel Habana Libre';

  it('keeps the confirmation after a replay, and drops the pointer only when the status shows it', async () => {
    const server = await companyRequestServer('after');
    await renderScreen(Corporate);
    await fillAndSend(field);
    await waitFor(() => expect(server.submissions()).toHaveLength(1));
    await waitFor(() => expect(isDisabled(send())).toBe(false));
    await press(send());
    await waitFor(() => expect(screenText()).toContain(tr('web:corporate_request.result_status_unavailable')));
    expect(document.querySelector(`input[placeholder="${field}"]`)).toBeNull();
    expect(window.localStorage.getItem(storageKey)).not.toBeNull();
    await press(getButton(tr('web:corporate_request.result_refresh')));
    await waitFor(() => expect(screenText()).toContain(tr('web:corporate_request.result_title_pending')));
    expect(document.querySelector(`input[placeholder="${field}"]`)).toBeNull();
    expect(window.localStorage.getItem(storageKey)).not.toBeNull();
    server.statusReads.mode = 'rows';
    await press(getButton(tr('web:corporate_request.result_refresh')));
    await waitFor(() => expect(window.localStorage.getItem(storageKey)).toBeNull());
    expect(server.committed).toHaveLength(1);
    expect(server.submissions()).toHaveLength(2);
  });

  it('keeps the confirmation of a recovered request', async () => {
    const server = await companyRequestServer('after');
    const first = await renderScreen(Corporate);
    await fillAndSend(field);
    await waitFor(() => expect(server.submissions()).toHaveLength(1));
    await waitFor(() => expect(isDisabled(send())).toBe(false));
    await first.unmount();
    await renderScreen(Corporate);
    await waitFor(() => expect(screenText()).toContain(tr('web:corporate_request.result_status_unavailable')));
    expect(document.querySelector(`input[placeholder="${field}"]`)).toBeNull();
    expect(window.localStorage.getItem(storageKey)).not.toBeNull();
    expect(server.committed).toHaveLength(1);
  });
});

// Round 2, B3: an answer that arrives after another account signed in, with
// the page still mounted. It is never shown to, or confirmed for, the new
// account, and the first account's pointer stays for it to recover.
const otherApplicant = '00000000-0000-4000-8000-000000000274';
async function switchTo(server: Awaited<ReturnType<typeof companyRequestServer>>, id: string) {
  await act(async () => {
    await server.backend.signIn({ id });
  });
  await waitFor(() => undefined);
}

describe.each(routes)('Session change on $route', ({ Page, name, showsResult }) => {
  it('does not show the first account\'s late answer and keeps its pointer', async () => {
    const server = await companyRequestServer('none');
    const held = gate();
    server.holds.submit = held;
    const page = await renderScreen(Page);
    await fillAndSend(name);
    await waitFor(() => expect(server.backend.requests.filter(r => r.path.startsWith(companyKeyedRequestPath))).toHaveLength(1));
    const key = window.localStorage.getItem(storageKey);
    expect(key).not.toBeNull();
    await switchTo(server, otherApplicant);
    held.open();
    await waitFor(() => expect(server.committed).toHaveLength(1));
    await new Promise((resolve) => setTimeout(resolve, 50));
    await waitFor(() => undefined);
    expect(screenText()).not.toContain(tr('web:corporate_request.result_title_pending'));
    expect(window.localStorage.getItem(storageKey)).toBe(key);
    server.holds.submit = null;
    // The first account recovers it when it signs in again and opens the page.
    await page.unmount();
    await switchTo(server, companyApplicant);
    await renderScreen(Page);
    await waitFor(() => expect(screenText()).toContain(tr('web:corporate_request.result_title_pending')));
    expect(server.committed).toHaveLength(1);
  });

  // #2063: they came back to the filled form, as if nothing had been sent.
  it('shows the request that arrived meanwhile when its account comes back, without a new send', async () => {
    const server = await companyRequestServer('none');
    const held = gate();
    server.holds.submit = held;
    await renderScreen(Page);
    await fillAndSend(name);
    await waitFor(() => expect(server.backend.requests.filter(r => r.path.startsWith(companyKeyedRequestPath))).toHaveLength(1));
    await switchTo(server, otherApplicant);
    held.open();
    await waitFor(() => expect(server.committed).toHaveLength(1));
    await switchTo(server, companyApplicant);
    await waitFor(() => expect(screenText()).toContain(tr('web:corporate_request.result_title_pending')));
    expect(document.querySelector('form')).toBeNull();
    expect(server.committed).toHaveLength(1);
  });

  it('hides a confirmation already visible when another account signs in', async () => {
    const server = await companyRequestServer('none');
    await renderScreen(Page);
    await fillAndSend(name);
    await waitFor(() => expect(screenText()).toContain(tr('web:corporate_request.result_title_pending')));
    const key = window.localStorage.getItem(storageKey);
    if (!showsResult) expect(key).not.toBeNull();
    await switchTo(server, otherApplicant);
    await waitFor(() => expect(screenText()).not.toContain(tr('web:corporate_request.result_title_pending')));
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(window.localStorage.getItem(storageKey)).toBe(key);
  });
});

// Round 2, B4: the status read says approved while the account list is still
// empty. The confirmation stays (approved), the pointer stays, no new form,
// and every retry keeps one account.
describe.each(['replay', 'recover'] as const)('/profile/corporate, approved before the list has it (%s)', (path) => {
  const field = 'Ej: Hotel Habana Libre';
  it('keeps the confirmation and the pointer, never a new form', async () => {
    const server = await companyRequestServer('after');
    const first = await renderScreen(Corporate);
    await fillAndSend(field);
    await waitFor(() => expect(server.submissions()).toHaveLength(1));
    await waitFor(() => expect(isDisabled(send())).toBe(false));
    if (path === 'replay') {
      await press(send());
    } else {
      await first.unmount();
      await renderScreen(Corporate);
    }
    await waitFor(() => expect(screenText()).toContain(tr('web:corporate_request.result_status_unavailable')));
    server.setStatus(server.committed[0]!, 'approved');
    server.statusReads.mode = 'rows';
    for (let i = 0; i < 2; i++) {
      await press(getButton(tr('web:corporate_request.result_refresh')));
      await waitFor(() => expect(screenText()).toContain(tr('web:corporate_request.result_title_approved')));
      await new Promise((resolve) => setTimeout(resolve, 50));
      await waitFor(() => undefined);
      expect(document.querySelector(`input[placeholder="${field}"]`)).toBeNull();
      expect(window.localStorage.getItem(storageKey)).not.toBeNull();
    }
    expect(server.committed).toHaveLength(1);
  });
});

// Round 3, B1: the status read said approved for A while the account list was
// still empty. Another account (or no session) must never see A's approval or
// company name, A's pointer stays, and A sees its own request again.
describe.each(['other account', 'signed out'] as const)('/profile/corporate, approved for A, then %s', (change) => {
  const field = 'Ej: Hotel Habana Libre';
  it('hides the approval and the company name, keeps the key, and A recovers it', async () => {
    const server = await companyRequestServer('after');
    const first = await renderScreen(Corporate);
    await fillAndSend(field);
    await waitFor(() => expect(server.submissions()).toHaveLength(1));
    await waitFor(() => expect(isDisabled(send())).toBe(false));
    await first.unmount();
    server.setStatus(server.committed[0]!, 'approved');
    server.statusReads.mode = 'rows';
    await renderScreen(Corporate);
    await waitFor(() => expect(screenText()).toContain(tr('web:corporate_request.result_title_approved')));
    expect(screenText()).toContain('Empresa de prueba');
    const key = window.localStorage.getItem(storageKey);
    expect(key).not.toBeNull();
    if (change === 'other account') {
      await switchTo(server, otherApplicant);
    } else {
      await act(async () => {
        await server.backend.client.auth.signOut({ scope: 'local' });
      });
      await waitFor(() => undefined);
    }
    await waitFor(() => expect(screenText()).not.toContain(tr('web:corporate_request.result_title_approved')));
    await new Promise((resolve) => setTimeout(resolve, 50));
    await waitFor(() => undefined);
    expect(screenText()).not.toContain(tr('web:corporate_request.result_title_approved'));
    expect(screenText()).not.toContain('Empresa de prueba');
    expect(screenText()).toContain(tr('web:corporate_request.page_session_changed'));
    expect(window.localStorage.getItem(storageKey)).toBe(key);
    // A signs in again with the page still open: its own request is back.
    await switchTo(server, companyApplicant);
    await waitFor(() => expect(screenText()).toContain(tr('web:corporate_request.result_title_approved')));
    expect(screenText()).toContain('Empresa de prueba');
    expect(window.localStorage.getItem(storageKey)).toBe(key);
    expect(server.committed).toHaveLength(1);
  });
});

function contactField() {
  const label = Array.from(document.querySelectorAll('label'))
    .find(node => node.textContent === tr('web:corporate_form.contact_name_label'));
  expect(label).toBeDefined();
  return document.getElementById(label!.htmlFor) as HTMLInputElement;
}

it.each(routes)('TG251 warns when only the contact changed at $route', async ({ Page, name }) => {
  const server = await companyRequestServer('after');
  await renderScreen(Page);
  await waitFor(() => getField(name));
  const field = contactField();
  await typeInto(field, '  QA A  ');
  expect(field.value).toBe('  QA A  ');
  await fillAndSend(name);
  await waitFor(() => expect(server.submissions()).toHaveLength(1));
  await waitFor(() => expect(isDisabled(send())).toBe(false));
  await typeInto(field, 'QA B');
  expect(field.value).toBe('QA B');
  await press(send());
  await waitFor(() => expect(screenText()).toContain(tr('web:corporate_request.result_title_pending')));
  expect(server.committed).toHaveLength(1);
  expect(server.submissions().map(req => (req.body as { p_request: { contact_name: string } }).p_request.contact_name))
    .toEqual(['QA A', 'QA B']);
  expect(server.requestKeys()).toEqual([server.requestKeys()[0], server.requestKeys()[0]]);
  expect(screenText()).toContain(tr('web:corporate_request.result_conflict_note'));
});

it.each(routes)('TG251 accepts an edited contact after interruption before commit at $route', async ({ Page, name }) => {
  const server = await companyRequestServer('before');
  await renderScreen(Page);
  await waitFor(() => getField(name));
  const field = contactField();
  await typeInto(field, '   ');
  await fillAndSend(name);
  await waitFor(() => expect(server.submissions()).toHaveLength(1));
  await waitFor(() => expect(isDisabled(send())).toBe(false));
  expect(server.committed).toHaveLength(0);
  expect(server.submissions()[0]!.body).not.toHaveProperty('p_request.contact_name');
  await typeInto(field, '  Ángela  ');
  await press(send());
  await waitFor(() => expect(screenText()).toContain(tr('web:corporate_request.result_title_pending')));
  expect(server.submissions()[1]!.body).toHaveProperty('p_request.contact_name', 'Ángela');
  expect(screenText()).not.toContain(tr('web:corporate_request.result_conflict_note'));
  expect(server.committed).toHaveLength(1);
});

it.each(routes)('TG251 sends the monthly rides as a whole number at $route', async ({ Page, name }) => {
  const server = await companyRequestServer('none');
  await renderScreen(Page);
  await waitFor(() => getField(name));
  const field = Array.from(document.querySelectorAll('input')).find(input => /^Ej: (80|200)$/.test(input.placeholder))!;
  await typeInto(field, '1.500');
  expect(field.value).toBe('1500');
  await fillAndSend(name);
  await waitFor(() => expect(server.submissions()).toHaveLength(1));
  expect(server.submissions()[0]!.body).toHaveProperty('p_request.estimated_rides_per_month', 1500);
});
