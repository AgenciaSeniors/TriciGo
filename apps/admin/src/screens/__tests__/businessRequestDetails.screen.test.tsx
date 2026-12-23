import { act, useState } from 'react';
import { beforeEach, expect, it, vi } from 'vitest';
import { getButton, press, renderScreen, screenText, typeInto, waitFor } from '@tricigo/screen-test/dom';
import Business from '@/app/businesses/[id]/page';
import { AdminToastProvider } from '@/components/ui/AdminToast';

const actor = vi.hoisted(() => ({ role: 'admin', id: 'qa', status: 'pending', fleet: false, linked: false }));
const details = vi.hoisted(() => vi.fn());
const account = vi.hoisted(() => ({ contact_phone: '+5351234567', contact_email: 'qa@example.invalid' }));
const decide = vi.hoisted(() => ({ approve: vi.fn(), reject: vi.fn() }));
const Refusal = vi.hoisted(() => class AppError extends Error {
  constructor(message: string, readonly code: string) { super(message); }
});
const result = { contact_name: 'QA Contact', sector: 'tourism', employees_count_range: '1-10',
  estimated_rides_per_month: 0, preferred_payment: 'cash', requires_invoice: false, comments: 'QA Note' };
vi.mock('@/components/FleetReview', () => ({ FleetReview: () => null }));
vi.mock('next/link', () => ({ default: ({ children }: { children: React.ReactNode }) => <span>{children}</span> }));
vi.mock('next/navigation', () => ({ useParams: () => ({ id: actor.id }), useRouter: () => ({}) }));
vi.mock('@/lib/panelRole', () => ({ usePanelRole: () => ({ role: actor.role, loading: false }) }));
vi.mock('@/lib/useAdminUser', () => ({ useAdminUser: () => ({ userId: 'qa-reviewer' }) }));
vi.mock('@tricigo/api', () => ({
  AppError: Refusal,
  corporateService: {
    getRequestDetails: details, approveAccount: decide.approve, rejectAccount: decide.reject,
    getAccount: async () => ({
      id: actor.id, name: 'QA Company', status: actor.status, is_fleet_owner: actor.fleet, ...account, created_at: '2026-01-01T12:00:00Z',
      allowed_service_types: [], allowed_hours_start: '08:00', allowed_hours_end: '18:00',
    }),
    getEmployees: async () => [], getCorporateRides: async () => [],
  },
  fleetService: { getAccountIdsWithFleet: async () => new Set(actor.linked ? [actor.id] : []) },
  walletService: { getCorporateBalance: async () => ({ available: 0, held: 0 }) },
}));

beforeEach(() => {
  Object.assign(actor, { role: 'admin', id: 'qa', status: 'pending', fleet: false, linked: false });
  Object.assign(account, { contact_phone: '+5351234567', contact_email: 'qa@example.invalid' });
  details.mockReset().mockResolvedValue(result);
  decide.approve.mockReset().mockResolvedValue(undefined);
  decide.reject.mockReset().mockResolvedValue(undefined);
});

it.each(['admin', 'super_admin', 'operator', 'marketing'])('TG251 review display for %s', async (role) => {
  actor.role = role;
  const reviewer = role === 'admin' || role === 'super_admin';
  await renderScreen(() => <AdminToastProvider><Business /></AdminToastProvider>);
  await waitFor(() => expect(screenText()).toContain('QA Company'));
  expect(screenText()).toContain('08:00 - 18:00');
  expect(details).toHaveBeenCalledTimes(reviewer ? 1 : 0);
  if (reviewer) {
    await waitFor(() => expect(screenText()).toContain('QA Contact'));
    expect(details).toHaveBeenCalledWith('qa');
    expect(screenText()).toContain('Turismo');
    expect(screenText()).toContain('1-10');
    expect(screenText()).toContain('Efectivo');
    expect(screenText()).toContain('No');
    expect(document.querySelector('[data-testid="request-rides"]')?.textContent).toBe('0');
  }
  expect.soft(screenText().includes('QA Note')).toBe(reviewer);
});

it('TG251 isolates a failed read and retries without disabling the page', async () => {
  details.mockRejectedValueOnce(new Error('internal'));
  await renderScreen(() => <AdminToastProvider><Business /></AdminToastProvider>);
  const retry = await waitFor(() => getButton('Reintentar'));
  expect(screenText()).toContain('QA Company');
  expect(screenText()).not.toContain('internal');
  await press(retry);
  await waitFor(() => expect(screenText()).toContain('QA Note'));
  expect(details).toHaveBeenCalledTimes(2);
});

it('TG251 distinguishes an older application with no details', async () => {
  details.mockResolvedValueOnce(null);
  await renderScreen(() => <AdminToastProvider><Business /></AdminToastProvider>);
  await waitFor(() => expect(screenText()).toContain('Esta solicitud no tiene datos adicionales.'));
  expect(screenText()).not.toContain('Reintentar');
});

it.each([
  ['pending', true, false],
  ['pending', false, true],
  ['approved', true, false],
  ['rejected', false, true],
] as const)('skips private data for %s, fleet %s, linked %s', async (status, fleet, linked) => {
  Object.assign(actor, { status, fleet, linked });
  await renderScreen(() => <AdminToastProvider><Business /></AdminToastProvider>);
  await waitFor(() => expect(screenText()).toContain('QA Company'));
  expect(details).not.toHaveBeenCalled();
  expect(screenText()).not.toContain('QA Note');
});

it('TG251 ignores a late response after navigation and clears private text on loss of access', async () => {
  // Not Promise.withResolvers: CI runs Node 20.
  let answerFirst!: (value: typeof result) => void;
  const first = new Promise<typeof result>(resolve => { answerFirst = resolve; });
  details.mockReturnValueOnce(first).mockResolvedValueOnce({
    ...result, contact_name: 'Second contact', requires_invoice: null, comments: '<b>text</b>',
  });
  let refresh!: () => void;
  function Host() {
    const [, setCount] = useState(0);
    refresh = () => setCount(count => count + 1);
    return <AdminToastProvider><Business /></AdminToastProvider>;
  }
  await renderScreen(Host);
  await waitFor(() => expect(details).toHaveBeenCalledWith('qa'));
  await act(async () => { actor.id = 'second'; refresh(); });
  await waitFor(() => expect(screenText()).toContain('Second contact'));
  await act(async () => { answerFirst(result); });
  expect(screenText()).not.toContain('QA Contact');
  expect(screenText()).toContain('<b>text</b>');
  expect(document.querySelector('[data-testid="request-invoice"]')?.textContent).toBe('Sin especificar');
  await act(async () => { actor.role = 'operator'; refresh(); });
  expect(screenText()).not.toContain('Second contact');
  expect(details).toHaveBeenCalledTimes(2);
});

const page = () => renderScreen(() => <AdminToastProvider><Business /></AdminToastProvider>);
const decision = (over: object = {}) => ({
  resolution: 'approved', resolved_at: '2026-12-23T15:00:00Z', resolved_by_name: 'Carla Ops', contact_erased: false, ...over,
});

it('00812 says who approved a request and that its form went, and keeps the contact', async () => {
  actor.status = 'approved';
  details.mockResolvedValue(decision());
  await page();
  await waitFor(() => expect(screenText()).toMatch(/Aprobada el 23 dic\.? 2026.* por Carla Ops\./));
  expect(screenText()).toContain('Los datos del formulario se borraron al resolverla. El teléfono y el correo quedaron como contacto de la empresa.');
  expect(screenText()).toContain('+5351234567');
  expect(screenText()).not.toContain('Se borró al resolver la solicitud.');
  expect(screenText()).not.toContain('Nombre del responsable');
});

it('00812 says that the contact of a rejected company was erased instead of leaving it blank', async () => {
  actor.status = 'rejected';
  Object.assign(account, { contact_phone: '', contact_email: null });
  details.mockResolvedValue(decision({ resolution: 'rejected', resolved_by_name: null, contact_erased: true }));
  await page();
  await waitFor(() => expect(screenText()).toMatch(/Rechazada el 23 dic\.? 2026[^.]*\./));
  expect(screenText()).toContain('Los datos del formulario, el teléfono y el correo se borraron al resolverla.');
  expect(screenText()).toContain('Se borró al resolver la solicitud.');
  expect(screenText()).not.toContain('por null');
});

it('00812 shows nothing of the request of a decided company when the server has nothing', async () => {
  actor.status = 'approved';
  details.mockResolvedValue(null);
  await page();
  await waitFor(() => expect(details).toHaveBeenCalledTimes(1));
  expect(screenText()).toContain('QA Company');
  expect(screenText()).not.toContain('Datos de la solicitud');
});

it('00812 warns before deciding, and shows the decision once it is made', async () => {
  await page();
  await waitFor(() => expect(screenText()).toContain('Estos datos se borran al aprobar o rechazar la solicitud.'));
  await press(getButton('Rechazar'));
  expect(document.querySelector('[role="dialog"]')!.textContent)
    .toContain('Al rechazar se borran los datos del formulario, el teléfono y el correo de la empresa. No se puede deshacer.');
  await typeInto(document.querySelector<HTMLTextAreaElement>('[role="dialog"] textarea')!, 'Faltan papeles');
  decide.reject.mockImplementation(async () => {
    actor.status = 'rejected';
    Object.assign(account, { contact_phone: '', contact_email: null });
    details.mockResolvedValue(decision({ resolution: 'rejected', contact_erased: true }));
  });
  await press(Array.from(document.querySelectorAll<HTMLElement>('[role="dialog"] button')).at(-1)!);
  expect(decide.reject).toHaveBeenCalledWith('qa', 'qa-reviewer', 'Faltan papeles');
  await waitFor(() => expect(screenText()).toContain('por Carla Ops.'));
  expect(screenText()).not.toContain('QA Contact');
  expect(document.querySelector('[role="dialog"]')).toBeNull();
});

it('00812 loads the page again when somebody else decided first', async () => {
  await page();
  await waitFor(() => expect(screenText()).toContain('QA Contact'));
  decide.approve.mockImplementation(async () => {
    actor.status = 'rejected';
    details.mockResolvedValue(decision({ resolution: 'rejected', contact_erased: true }));
    throw new Refusal('changed', 'account_changed');
  });
  await press(getButton('Aprobar'));
  await waitFor(() => expect(screenText()).toContain('La cuenta cambió mientras la revisabas.'));
  await waitFor(() => expect(screenText()).toContain('Rechazada el'));
  expect(screenText()).not.toContain('QA Contact');
});
