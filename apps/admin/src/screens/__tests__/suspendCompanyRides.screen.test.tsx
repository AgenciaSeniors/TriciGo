// ============================================================
// Suspending a company (TG-492): its rides without a driver are canceled with
// it, and it still pays the ones with a driver (00855). The window says how many
// of each before the button.
// ============================================================

import { act } from 'react';
import { beforeEach, expect, it, vi } from 'vitest';
import { getButton, getField, isDisabled, press, renderScreen, screenText, typeInto, waitFor } from '@tricigo/screen-test/dom';
import Business from '@/app/businesses/[id]/page';
import { AdminToastProvider } from '@/components/ui/AdminToast';

const api = vi.hoisted(() => ({ getOpenRides: vi.fn(), suspendAccount: vi.fn() }));
vi.mock('@/components/FleetReview', () => ({ FleetReview: () => null }));
vi.mock('next/link', () => ({ default: ({ children }: { children: React.ReactNode }) => <span>{children}</span> }));
vi.mock('next/navigation', () => ({ useParams: () => ({ id: 'qa' }), useRouter: () => ({}) }));
vi.mock('@/lib/panelRole', () => ({ usePanelRole: () => ({ role: 'admin', loading: false }) }));
vi.mock('@/lib/useAdminUser', () => ({ useAdminUser: () => ({ userId: 'qa-reviewer' }) }));
vi.mock('@tricigo/api', () => ({
  corporateService: {
    ...api,
    getAccount: async () => ({ id: 'qa', name: 'QA Company', status: 'approved', is_fleet_owner: false, created_at: '2026-01-01T12:00:00Z', allowed_service_types: [] }),
    getEmployees: async () => [], getCorporateRides: async () => [], getRequestDetails: async () => null,
  },
  fleetService: { getAccountIdsWithFleet: async () => new Set() },
  walletService: { getCorporateBalance: async () => ({ available: 0, held: 0 }) },
}));

const dialog = () => document.querySelector('[role="dialog"]')?.textContent ?? '';

beforeEach(() => {
  api.getOpenRides.mockReset().mockResolvedValue({ to_cancel: 2, to_pay: 1 });
  api.suspendAccount.mockReset().mockResolvedValue(undefined);
});

async function openWindow() {
  await renderScreen(() => <AdminToastProvider><Business /></AdminToastProvider>);
  await press(await waitFor(() => getButton('Suspender')));
}

it('says how many rides are canceled and how many the company still pays', async () => {
  await openWindow();
  await waitFor(() => expect(dialog()).toContain('2 viajes sin conductor se cancelan, y avisamos a quienes los pidieron.'));
  expect(dialog()).toContain('1 viaje con conductor sigue, y lo paga la empresa.');
  expect(dialog()).not.toContain('No tiene viajes');
  expect(api.getOpenRides).toHaveBeenCalledWith('qa');
  expect(api.suspendAccount).not.toHaveBeenCalled();
});

it('says so when it has none', async () => {
  api.getOpenRides.mockResolvedValue({ to_cancel: 0, to_pay: 0 });
  await openWindow();
  await waitFor(() => expect(dialog()).toContain('No tiene viajes en curso ni programados.'));
});

it('a count that failed is not "none", and does not stop the suspension', async () => {
  api.getOpenRides.mockRejectedValue(new Error('internal'));
  await openWindow();
  await waitFor(() => expect(dialog()).toContain('No pudimos contar sus viajes. Si la suspendes, los que no tienen conductor se cancelan'));
  expect(dialog()).not.toContain('internal');
  await typeInto(getField('Motivo de la suspensión'), 'no pagó');
  const buttons = [...document.querySelectorAll<HTMLButtonElement>('[role="dialog"] button')];
  const suspend = buttons.find((b) => b.textContent === 'Suspender')!;
  expect(isDisabled(suspend)).toBe(false);
  await press(suspend);
  await waitFor(() => expect(api.suspendAccount).toHaveBeenCalledWith('qa', 'qa-reviewer', 'no pagó'));
});

it('promises nothing on a server without the rule', async () => {
  api.getOpenRides.mockResolvedValue(null);
  await openWindow();
  await waitFor(() => expect(dialog()).not.toContain('Contando'));
  expect(dialog()).not.toContain('viaje');
});

it('counts again each time it opens, and an answer that comes after leaving is ignored', async () => {
  let late!: (rides: unknown) => void;
  api.getOpenRides.mockReturnValueOnce(new Promise((resolve) => { late = resolve; }));
  await openWindow();
  expect(dialog()).toContain('Contando sus viajes…');
  await press(getButton('Cancelar'));
  await press(getButton('Suspender'));
  await waitFor(() => expect(dialog()).toContain('2 viajes sin conductor'));
  await act(async () => { late({ to_cancel: 9, to_pay: 0 }); });
  expect(dialog()).toContain('2 viajes sin conductor');
  expect(screenText()).not.toContain('9 viajes');
});
