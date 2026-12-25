import { act, useState } from 'react';
import { beforeEach, expect, it, vi } from 'vitest';
import { getButton, press, renderScreen, screenText, waitFor } from '@tricigo/screen-test/dom';
import Business from '@/app/businesses/[id]/page';
import { AdminToastProvider } from '@/components/ui/AdminToast';

const actor = vi.hoisted(() => ({ role: 'admin', id: 'qa', status: 'pending', fleet: false, linked: false }));
const details = vi.hoisted(() => vi.fn());
const result = { contact_name: 'QA Contact', sector: 'tourism', employees_count_range: '1-10',
  estimated_rides_per_month: 0, preferred_payment: 'cash', requires_invoice: false, comments: 'QA Note' };
vi.mock('@/components/FleetReview', () => ({ FleetReview: () => null }));
vi.mock('next/link', () => ({ default: ({ children }: { children: React.ReactNode }) => <span>{children}</span> }));
vi.mock('next/navigation', () => ({ useParams: () => ({ id: actor.id }), useRouter: () => ({}) }));
vi.mock('@/lib/panelRole', () => ({ usePanelRole: () => ({ role: actor.role, loading: false }) }));
vi.mock('@/lib/useAdminUser', () => ({ useAdminUser: () => ({ userId: 'qa-reviewer' }) }));
vi.mock('@tricigo/api', () => ({
  // Not a business of the pilot.
  businessService: { isPilot: async () => false, getPickups: async () => [], getBookers: async () => [] },
  corporateService: {
    getRequestDetails: details,
    getAccount: async () => ({
      id: actor.id, name: 'QA Company', status: actor.status, is_fleet_owner: actor.fleet, created_at: '2026-01-01T12:00:00Z',
      allowed_service_types: [], allowed_hours_start: '08:00', allowed_hours_end: '18:00',
    }),
    getEmployeesPage: async () => ({ rows: [], total: null, hasMore: false }), getAccountEmployeeCount: async () => 0,
    getCorporateRides: async () => [],
  },
  fleetService: { getAccountIdsWithFleet: async () => new Set(actor.linked ? [actor.id] : []) },
  walletService: { getCorporateBalance: async () => ({ available: 0, held: 0 }) },
}));

beforeEach(() => {
  Object.assign(actor, { role: 'admin', id: 'qa', status: 'pending', fleet: false, linked: false });
  details.mockReset().mockResolvedValue(result);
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
  ['approved', false, false],
  ['rejected', false, false],
  ['suspended', false, false],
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
