// ============================================================
// Panel: the "Vehículos" section of a driver's page (app/drivers/[id]/page.tsx, 00745).
//
// With ops_vehicles deployed, the page lists every vehicle of the driver: the
// one he works with first, the removed ones folded, each with its review.
// Before 00745 is applied (ops_vehicles missing) it keeps the single
// "Vehículo" card it always showed.
// ============================================================

import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { press, renderScreen, screenText, waitFor } from '@tricigo/screen-test/dom';
import {
  emptyRestResponse,
  installFakeSupabase,
  json,
  restRowsResponse,
  type FakeRequest,
  type FakeSupabase,
} from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';
import type { VehicleReviewCard as VehicleCard } from '@tricigo/api';

vi.mock('next/link', () => ({
  default: ({ href, children }: { href: string; children?: ReactNode }) => <a href={href}>{children}</a>,
}));

vi.mock('next/navigation', () => ({
  useParams: () => ({ id: 'dp-1' }),
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn(), back: vi.fn() }),
}));

const panel = vi.hoisted(() => ({ role: 'operator' as string }));

vi.mock('@/lib/panelRole', () => ({
  usePanelRole: () => ({ role: panel.role, loading: false }),
}));

import DriverDetailPage from '@/app/drivers/[id]/page';
import { AdminToastProvider } from '@/components/ui/AdminToast';

function Page() {
  return (
    <AdminToastProvider>
      <DriverDetailPage />
    </AdminToastProvider>
  );
}

const a = (key: string, options: Record<string, unknown> = {}) => tr(key, { ...options, ns: 'admin' });
const settle = <T,>(check: () => T): Promise<T> => waitFor(check, 3000);

function profile(status = 'approved') {
  return {
    id: 'dp-1',
    user_id: 'u-1',
    status,
    created_at: '2026-06-01T10:00:00Z',
    rating_avg: 4.8,
    total_rides_completed: 12,
    acceptance_rate: 90,
    match_score: 60,
    total_rides_offered: 20,
    is_financially_eligible: true,
    negative_balance_since: null,
    users: { full_name: 'Ana Pérez', phone: '+5355550199', email: null, wallet_accounts: [] },
  };
}

/** The vehicle row getDriverDetail reads (the chosen one). */
const LEGACY_VEHICLE = {
  id: 'veh-chosen',
  driver_id: 'dp-1',
  type: 'auto',
  make: 'Lada',
  model: '2107',
  year: 1988,
  color: 'Blanco',
  plate_number: 'P372819',
  capacity: 4,
  accepts_cargo: false,
  max_cargo_weight_kg: null,
  is_active: true,
};

function card(overrides: Partial<VehicleCard>): VehicleCard {
  return {
    id: 'veh-chosen',
    driver_id: 'dp-1',
    type: 'auto',
    make: 'Lada',
    model: '2107',
    year: 1988,
    color: 'Blanco',
    plate_number: 'P372819',
    has_plate: true,
    capacity: 4,
    photo_url: null,
    accepts_cargo: false,
    is_active: true,
    review_status: 'approved',
    review_reason: null,
    reviewed_at: '2026-06-02T10:00:00Z',
    removed_at: null,
    created_at: '2026-06-01T10:00:00Z',
    plate_confirmed: true,
    review_token: 'token-chosen',
    plate_to_confirm: false,
    driver: { id: 'dp-1', user_id: 'u-1', full_name: 'Ana Pérez', phone: '+5355550199', status: 'approved' },
    documents: [
      {
        id: 'doc-photo',
        document_type: 'vehicle_photo',
        storage_path: 'driver-docs/dp-1/vehicle_photo/a.jpg',
        mime_type: 'image/jpeg',
        uploaded_at: '2026-06-01T10:00:00Z',
        is_verified: true,
        rejection_reason: null,
      },
      {
        id: 'doc-reg',
        document_type: 'vehicle_registration',
        storage_path: 'driver-docs/dp-1/vehicle_registration/b.jpg',
        mime_type: 'image/jpeg',
        uploaded_at: '2026-06-01T10:00:00Z',
        is_verified: true,
        rejection_reason: null,
      },
    ],
    // The driver's license is on file: a motor vehicle is not approved without one (00782).
    license: { id: 'lic-1', storage_path: 'driver-docs/dp-1/drivers_license/c.jpg', mime_type: 'image/jpeg', uploaded_at: '2026-06-01T10:00:00Z', is_verified: true },
    same_plate: [],
    ...overrides,
  };
}

const CHOSEN = card({});
const PENDING = card({
  id: 'veh-new',
  type: 'moto',
  make: 'Suzuki',
  model: 'GN 125',
  plate_number: 'M100100',
  is_active: false,
  review_status: 'pending',
  reviewed_at: null,
  plate_confirmed: false,
  review_token: 'token-new',
  created_at: '2026-12-08T10:00:00Z',
});
const REMOVED = card({
  id: 'veh-old',
  type: 'triciclo',
  make: 'Artesanal',
  model: 'Eléctrico',
  has_plate: false,
  plate_number: 'Sin chapa',
  is_active: false,
  review_status: 'approved',
  plate_confirmed: false,
  review_token: 'token-old',
  removed_at: '2026-11-01T10:00:00Z',
});

let backend: FakeSupabase;
let driverStatus: string;
let vehiclesAnswer: () => Response;
let vehicleRequests: FakeRequest[];
let profileReads: number;
let reviews: FakeRequest[];

beforeEach(() => {
  panel.role = 'operator';
  driverStatus = 'approved';
  vehicleRequests = [];
  profileReads = 0;
  reviews = [];
  vehiclesAnswer = () => json({ vehicles: [CHOSEN, PENDING, REMOVED] });
  backend = installFakeSupabase();
  // Anything else the page reads (contract, churn risk, selfies, review summary): nothing.
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  backend.onPath('/rest/v1/driver_profiles', (req) => {
    profileReads++;
    return restRowsResponse(req, [profile(driverStatus)]);
  });
  backend.onPath('/rest/v1/vehicles', (req) => restRowsResponse(req, [LEGACY_VEHICLE]));
  backend.onPath('/rest/v1/rpc/ops_vehicles', (req) => {
    vehicleRequests.push(req);
    return vehiclesAnswer();
  });
  backend.onPath('/rest/v1/rpc/ops_review_vehicle', (req) => {
    reviews.push(req);
    return json({ success: true, review_status: 'approved', chosen: false });
  });
  backend.onPath('/storage/v1/object/sign/driver-documents', (req) => {
    const { paths } = req.body as { paths: string[] };
    return json(paths.map((path) => ({ error: null, path, signedURL: `/object/sign/driver-documents/${path}?token=t` })));
  });
});

function headings(): string[] {
  return Array.from(document.body.querySelectorAll('h2')).map((h) => h.textContent?.trim() ?? '');
}

function cards(): HTMLElement[] {
  return Array.from(document.body.querySelectorAll<HTMLElement>('article'));
}

describe('panel: the vehicles of a driver', () => {
  it('lists every vehicle, the one he works with first, and folds the removed ones', async () => {
    await renderScreen(Page);
    await settle(() => expect(headings()).toContain(a('vehicle_review.section_title')));

    expect(vehicleRequests[0]!.body).toEqual({ p_driver_id: 'dp-1' });
    // The single card of before is gone.
    expect(headings()).not.toContain(a('drivers.vehicle_section'));
    expect(screenText()).toContain(a('vehicle_review.section_count', { n: 2 }));

    const shown = cards();
    expect(shown.map((c) => c.getAttribute('aria-label'))).toEqual(['Auto P372819', 'Moto M100100']);
    expect(shown[0]!.textContent).toContain(a('vehicle_review.chosen'));
    expect(shown[1]!.textContent).not.toContain(a('vehicle_review.chosen'));
    expect(shown[1]!.textContent).toContain(a('vehicle_review.status_pending'));

    // The removed one waits behind its toggle.
    const toggle = Array.from(document.body.querySelectorAll<HTMLElement>('button')).find(
      (b) => b.textContent?.trim() === a('vehicle_review.section_removed', { n: 1 }),
    )!;
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    await press(toggle);
    const removed = cards().find((c) => c.getAttribute('aria-label') === `Triciclo ${a('vehicle_review.no_plate')}`)!;
    expect(removed.textContent).toContain(a('vehicle_review.removed', { date: '' }).trim());
    expect(removed.querySelectorAll('button')).toHaveLength(0);
  });

  it('reviews a pending vehicle from the page and reads the driver again', async () => {
    await renderScreen(Page);
    await settle(() => expect(cards()).toHaveLength(2));
    const readsBefore = profileReads;

    // Only the vehicle in review has actions; the one he works with is approved.
    expect(cards()[0]!.querySelectorAll('button')).toHaveLength(0);
    const approve = Array.from(cards()[1]!.querySelectorAll<HTMLElement>('button')).find(
      (b) => b.textContent?.trim() === a('vehicle_review.approve'),
    )!;
    await press(approve);

    await settle(() => expect(vehicleRequests).toHaveLength(2));
    expect(reviews[0]!.body).toEqual({
      p_vehicle_id: 'veh-new',
      p_decision: 'approve',
      p_expected_token: 'token-new',
      p_reason: null,
    });
    expect(profileReads).toBeGreaterThan(readsBefore);
  });

  it('a driver in review has his vehicle reviewed with his profile, not from the card', async () => {
    driverStatus = 'under_review';
    const inReview = { ...CHOSEN.driver, status: 'under_review' as const };
    vehiclesAnswer = () =>
      json({ vehicles: [card({ is_active: true, review_status: 'pending', plate_confirmed: false, driver: inReview })] });
    await renderScreen(Page);
    await settle(() => expect(cards()).toHaveLength(1));

    expect(cards()[0]!.querySelectorAll('button')).toHaveLength(0);
    expect(cards()[0]!.textContent).toContain(a('vehicle_review.review_with_profile'));
  });

  it('keeps the single vehicle card while 00745 is not applied', async () => {
    vehiclesAnswer = () =>
      json(
        { code: 'PGRST202', details: null, hint: null, message: 'Could not find the function public.ops_vehicles(p_driver_id) in the schema cache' },
        { status: 404 },
      );
    await renderScreen(Page);
    await settle(() => expect(headings()).toContain(a('drivers.vehicle_section')));

    expect(headings()).not.toContain(a('vehicle_review.section_title'));
    expect(cards()).toHaveLength(0);
    expect(screenText()).toContain('P372819');
    expect(screenText()).toContain('Lada 2107');
  });

  it('keeps the single card and says so when the vehicles cannot be read', async () => {
    vehiclesAnswer = () => json({ code: '57014', details: null, hint: null, message: 'canceling statement' }, { status: 500 });
    await renderScreen(Page);
    await settle(() => expect(headings()).toContain(a('drivers.vehicle_section')));

    expect(screenText()).toContain(a('vehicle_review.section_error'));
    expect(cards()).toHaveLength(0);

    // "Reintentar" reads them again.
    vehiclesAnswer = () => json({ vehicles: [CHOSEN] });
    const retry = Array.from(document.body.querySelectorAll<HTMLElement>('button')).find(
      (b) => b.textContent?.trim() === a('vehicle_review.retry'),
    )!;
    await press(retry);
    await settle(() => expect(cards()).toHaveLength(1));
    expect(headings()).not.toContain(a('drivers.vehicle_section'));
  });
});
