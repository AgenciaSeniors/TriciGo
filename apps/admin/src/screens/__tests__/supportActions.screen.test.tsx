// ============================================================
// Support's actions on people and rides (TG-139): what each dialog says is what the server does,
// the actions that cannot be taken back ask for a reason, and the page follows the action's answer.
// ============================================================

import { act, type ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  getButton, getField, getSelect, isDisabled, press, queryAllButtons, renderScreen, screenText, selectOption, typeInto, waitFor,
} from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase, json, restRowsResponse, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';

const ID = '33333333-3333-4333-8333-333333333333';
const USER_ID = '11111111-1111-4111-8111-111111111111';

const router = vi.hoisted(() => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn(), refresh: vi.fn(), prefetch: vi.fn() }));
vi.mock('next/navigation', () => ({
  useRouter: () => router,
  useParams: () => ({ id: '33333333-3333-4333-8333-333333333333' }),
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => '/',
}));
vi.mock('next/link', () => ({
  default: ({ href, children }: { href: string; children?: ReactNode }) => <a href={href}>{children}</a>,
}));
vi.mock('@/lib/panelRole', () => ({ usePanelRole: () => ({ role: 'super_admin', loading: false }) }));
vi.mock('@/lib/useAdminUser', () => ({
  useAdminUser: () => ({ user: null, userId: '99999999-9999-4999-8999-999999999999', email: '', loading: false }),
}));

import DriverDetailPage from '@/app/drivers/[id]/page';
import RideAssistPage from '@/app/rides/[id]/assist/page';
import RideDetailPage from '@/app/rides/[id]/page';
import UserDetailPage from '@/app/users/[id]/page';
import { SupportWaitingBanner } from '@/components/support/SupportWaitingBanner';
import { AdminToastProvider } from '@/components/ui/AdminToast';

function withToasts(Page: () => ReactNode, extra?: ReactNode) {
  return function Wrapped() {
    return (
      <AdminToastProvider>
        {extra}
        <Page />
      </AdminToastProvider>
    );
  };
}

let backend: FakeSupabase;
const sent = (rpc: string) => backend.requests.filter((r) => r.path.endsWith(`/rpc/${rpc}`)).map((r) => r.body);
const rpc = (name: string, answer: () => unknown) => backend.onPath(`/rest/v1/rpc/${name}`, () => json(answer()));
/** The re-read after an action fails: what the page shows then comes from the action's answer alone. */
const failed = () => json({ message: 'timeout' }, { status: 500 });

beforeEach(async () => {
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  backend.onPath('/rest/v1/rpc/', () => json(null));
  await backend.signIn({ id: '99999999-9999-4999-8999-999999999999', phone: '+5350000009' });
});

/** Adjusts the balance with the record's next read still on its way, and opens the window again. */
async function adjustTwice(open: () => Promise<void>, table: string) {
  rpc('admin_adjust_wallet_keyed', () => ({ new_balance: 1500 }));
  await open();
  await press(getButton(/Ajustar saldo TriciCoin$/));
  backend.onPath(`/rest/v1/${table}`, () => new Promise<Response>(() => {}));
  await typeInto(document.querySelector<HTMLInputElement>('[role=dialog] input[type=number]')!, '1500');
  await typeInto(document.querySelector<HTMLTextAreaElement>('[role=dialog] textarea')!, 'cobro repetido');
  await press(getButton('Confirmar ajuste'));
  await waitFor(() => expect(document.querySelector('[role=dialog]')).toBeNull());
  expect(sent('admin_adjust_wallet_keyed')).toHaveLength(1);
  await press(getButton(/Ajustar saldo TriciCoin$/));
  // The slow read belongs to the first adjustment: it does not hold the second one.
  expect(isDisabled(getButton('Cancelar'))).toBe(false);
  await press(getButton('Cancelar'));
  expect(document.querySelector('[role=dialog]')).toBeNull();
}

// ── /drivers/[id] ─────────────────────────────────────────────
describe('driver page', () => {
  const driver = (extra: Record<string, unknown>) => ({
    id: ID, user_id: USER_ID, status: 'approved', is_online: true, created_at: '2026-07-01T12:00:00Z',
    suspended_at: null, suspended_reason: null,
    users: { full_name: 'Pedro Chofer', phone: '+5350000001', email: null, is_active: true, wallet_accounts: [] },
    ...extra,
  });
  const vehicle = { id: 'v-1', driver_id: ID, type: 'triciclo', make: 'X', model: 'Y', color: 'rojo', plate_number: 'T1', is_active: true };
  const serve = (extra: Record<string, unknown> = {}) => {
    backend.onPath('/rest/v1/driver_profiles', (req) => restRowsResponse(req, [driver(extra)]));
    backend.onPath('/rest/v1/vehicles', (req) => restRowsResponse(req, [vehicle]));
  };
  const open = async () => {
    await renderScreen(withToasts(DriverDetailPage));
    await waitFor(() => expect(screenText()).toContain('Pedro Chofer'));
  };

  it('a balance adjusted does not hold the window while the record is read again', async () => {
    serve();
    await adjustTwice(open, 'driver_profiles');
  });

  it('approves a suspended driver again without the five documents, and says they are missing', async () => {
    serve({ status: 'suspended', is_online: false });
    rpc('ops_set_driver_status', () => ({ success: true, status: 'approved', bonus: null }));
    await open();
    expect(isDisabled(getButton('Volver a aprobar'))).toBe(false);
    await press(getButton('Volver a aprobar'));
    expect(screenText()).toContain('Le faltan documentos verificados:');
    expect(sent('ops_set_driver_status')).toHaveLength(0);
    await press(queryAllButtons('Volver a aprobar').at(-1)!);
    await waitFor(() => expect(sent('ops_set_driver_status')).toHaveLength(1));
    expect(sent('ops_set_driver_status')[0]).toMatchObject({ p_status: 'approved', p_expected_status: 'suspended' });
  });

  it('a read from before the last decision does not bring the old status back', async () => {
    let status = 'suspended';
    let hold = false;
    const held: (() => void)[] = [];
    serve();
    backend.onPath('/rest/v1/driver_profiles', (req) => {
      const answer = restRowsResponse(req, [driver({ status, suspended_reason: status === 'suspended' ? 'Quejas' : null })]);
      return hold ? new Promise<Response>((resolve) => held.push(() => resolve(answer))) : answer;
    });
    rpc('ops_set_driver_status', () => {
      status = sent('ops_set_driver_status').length === 1 ? 'approved' : 'suspended';
      return { success: true, status, bonus: null };
    });
    await open();
    await press(getButton('Volver a aprobar'));
    // The re-read after the approval takes long.
    hold = true;
    await press(queryAllButtons('Volver a aprobar').at(-1)!);
    await waitFor(() => expect(held.length).toBeGreaterThan(0));
    await waitFor(() => expect(screenText()).not.toContain('Conductor suspendido: no recibe viajes.'));
    hold = false;

    await press(getButton('Más acciones'));
    await press(getButton(/^Suspender/));
    await typeInto(getField(/motivo/i), 'Otra queja');
    await press(queryAllButtons(/^Suspender/).at(-1)!);
    await waitFor(() => expect(screenText()).toContain('Conductor suspendido: no recibe viajes.'));
    await act(async () => {
      held.forEach((release) => release());
      await new Promise((resolve) => setTimeout(resolve, 50));
    });
    expect(screenText()).toContain('Conductor suspendido: no recibe viajes.');
    await press(getButton('Más acciones'));
    expect(queryAllButtons('Volver a aprobar')).toHaveLength(1);
  });

  it('still asks a new applicant for the documents', async () => {
    serve({ status: 'under_review' });
    await open();
    expect(isDisabled(getButton(/^Aprobar/))).toBe(true);
  });

  it('the suspend dialog promises only what happens, shows the ride in progress, and the page follows the answer', async () => {
    serve();
    backend.onPath('/rest/v1/rides', (req) =>
      restRowsResponse(req, req.path.includes('driver_id=')
        ? [{ id: 'r-9', status: 'in_progress', pickup_address: 'Capitolio', dropoff_address: 'Vedado' }] : []));
    rpc('ops_set_driver_status', () => ({ success: true, status: 'suspended' }));
    await open();
    await press(getButton('Más acciones'));
    await press(getButton(/^Suspender/));
    await waitFor(() => expect(screenText()).toContain('Como conductor'));
    expect(screenText()).toContain('Capitolio → Vedado');
    expect(screenText()).toContain('no se cancela');
    expect(screenText()).not.toContain('serán cancelados');
    expect(screenText()).not.toContain('restringida');

    await typeInto(getField(/motivo/i), 'Cobró de más');
    backend.onPath('/rest/v1/driver_profiles', failed);
    await press(queryAllButtons(/^Suspender/).at(-1)!);
    await waitFor(() => expect(screenText()).toContain('Conductor suspendido: no recibe viajes.'));
    expect(screenText()).toContain('Motivo: Cobró de más');
  });

  it('says who suspended them, and that the account is blocked', async () => {
    serve({
      status: 'suspended', suspended_at: '2026-12-01T15:00:00Z', suspended_reason: 'Quejas',
      users: { full_name: 'Pedro Chofer', phone: '1', email: null, is_active: false, wallet_accounts: [] },
    });
    rpc('ops_account_history', () => [
      { action: 'block_user', reason: 'Amenazas', created_at: '2026-12-02T15:00:00Z', actor_name: 'Ana Admin' },
      { action: 'suspend_driver', reason: 'Quejas', created_at: '2026-12-01T15:00:00Z', actor_name: 'Lete' },
    ]);
    await renderScreen(withToasts(DriverDetailPage));
    await waitFor(() => expect(screenText()).toContain('Por Lete'));
    expect(screenText()).toContain('Motivo: Quejas');
    expect(screenText()).toContain('Bloqueado');
    expect(screenText()).toContain('Motivo: Amenazas');
  });
});

// ── /users/[id] ───────────────────────────────────────────────
describe('user page', () => {
  const serve = (isActive: boolean) => {
    let active = isActive;
    backend.onPath('/rest/v1/users', (req) => restRowsResponse(req, [{
      id: ID, full_name: 'Rita Pasajera', phone: '+5350000002', email: null, role: 'customer', level: 'bronce',
      is_active: active, preferred_language: 'es', created_at: '2026-07-01T12:00:00Z',
    }]));
    rpc('admin_set_user_active', () => {
      active = !isActive;
      return { is_active: active };
    });
  };
  const serveOpenRide = () =>
    backend.onPath('/rest/v1/rides', (req) =>
      restRowsResponse(req, req.path.includes('final_fare_cup') ? [] : [{ id: 'r-7', status: 'searching', pickup_address: 'Capitolio', dropoff_address: 'Vedado' }]));
  const open = async () => {
    await renderScreen(withToasts(UserDetailPage));
    await waitFor(() => expect(screenText()).toContain('Rita Pasajera'));
  };
  /** Blocking lives in the menu of actions that stop the account, apart from the wallet button (TG-140). */
  const openBlock = async () => {
    await press(getButton('Más acciones'));
    await press(getButton('Bloquear usuario'));
  };

  it('a balance adjusted does not hold the window while the record is read again', async () => {
    serve(true);
    await adjustTwice(open, 'users');
  });

  it('shows a blocked account in those words, with who, why, and asks for a reason to unblock', async () => {
    serve(false);
    rpc('ops_account_history', () => [{ action: 'block_user', reason: 'Amenazas', created_at: '2026-12-02T15:00:00Z', actor_name: 'Ana Admin' }]);
    await open();
    await waitFor(() => expect(screenText()).toContain('Motivo: Amenazas'));
    expect(screenText()).toContain('Por Ana Admin');
    expect(screenText()).toContain('Bloqueado');
    expect(screenText()).not.toContain('Inactivo');

    await press(getButton('Desbloquear usuario'));
    expect(sent('admin_set_user_active')).toHaveLength(0);
    expect(isDisabled(getButton('Confirmar'))).toBe(true);
    await typeInto(getField('Motivo del desbloqueo'), 'Fue un error');
    await press(getButton('Confirmar'));
    await waitFor(() => expect(sent('admin_set_user_active')).toHaveLength(1));
    expect(sent('admin_set_user_active')[0]).toEqual({ p_user_id: ID, p_active: true, p_reason: 'Fue un error' });
  });

  it('tells about the ride in progress and cancels it only when asked, without the block reason', async () => {
    serve(true);
    serveOpenRide();
    rpc('admin_cancel_ride', () => ({ success: true, previous_status: 'searching' }));
    await open();
    await openBlock();
    await waitFor(() => expect(screenText()).toContain('Capitolio → Vedado'));
    await press(document.querySelector<HTMLElement>('[role=dialog] input[type=checkbox]')!);
    await typeInto(getField('Motivo del bloqueo'), 'Amenazas');
    await press(getButton('Confirmar'));
    await waitFor(() => expect(screenText()).toContain('Usuario bloqueado y viaje cancelado.'));
    expect(sent('admin_cancel_ride')).toEqual([{ p_ride_id: 'r-7', p_reason: 'Cancelado por soporte' }]);
  });

  it('leaves the ride alone by default', async () => {
    serve(true);
    serveOpenRide();
    await open();
    await openBlock();
    await waitFor(() => expect(screenText()).toContain('Capitolio → Vedado'));
    await typeInto(getField('Motivo del bloqueo'), 'Amenazas');
    await press(getButton('Confirmar'));
    await waitFor(() => expect(sent('admin_set_user_active')).toHaveLength(1));
    expect(sent('admin_cancel_ride')).toHaveLength(0);
  });

  it('keeps the block and says so when the ride could not be canceled', async () => {
    serve(true);
    serveOpenRide();
    rpc('admin_cancel_ride', () => ({ error: 'ride_owned_by_other' }));
    await open();
    await openBlock();
    await waitFor(() => expect(screenText()).toContain('Capitolio → Vedado'));
    await press(document.querySelector<HTMLElement>('[role=dialog] input[type=checkbox]')!);
    await typeInto(getField('Motivo del bloqueo'), 'Amenazas');
    await press(getButton('Confirmar'));
    await waitFor(() => expect(screenText()).toContain('no pudimos cancelar su viaje'));
    expect(screenText()).toContain('Cuenta bloqueada: no puede iniciar sesión.');
  });

  it('a ride that someone else closed meanwhile is not a failure', async () => {
    serve(true);
    serveOpenRide();
    rpc('admin_cancel_ride', () => ({ error: 'ride_already_closed', status: 'canceled' }));
    await open();
    await openBlock();
    await waitFor(() => expect(screenText()).toContain('Capitolio → Vedado'));
    await press(document.querySelector<HTMLElement>('[role=dialog] input[type=checkbox]')!);
    await typeInto(getField('Motivo del bloqueo'), 'Amenazas');
    await press(getButton('Confirmar'));
    await waitFor(() => expect(screenText()).toContain('Usuario bloqueado. Su viaje ya había terminado.'));
    expect(screenText()).not.toContain('no pudimos cancelar su viaje');
    expect(screenText()).toContain('Cuenta bloqueada: no puede iniciar sesión.');
  });

  it('a read from before the block does not show the account active again', async () => {
    serve(true);
    rpc('admin_set_user_level', () => ({ level: 'plata' }));
    await open();
    const row = (isActive: boolean) => [{
      id: ID, full_name: 'Rita Pasajera', phone: '+5350000002', email: null, role: 'customer', level: 'plata',
      is_active: isActive, preferred_language: 'es', created_at: '2026-07-01T12:00:00Z',
    }];
    // The re-read after the level change takes long.
    const held: (() => void)[] = [];
    backend.onPath('/rest/v1/users', (req) =>
      new Promise<Response>((resolve) => held.push(() => resolve(restRowsResponse(req, row(true))))));
    await selectOption(getSelect(/nivel/i), 'plata');
    await press(getButton(/^(Guardar|Cambiar nivel)/));
    await press(getButton('Confirmar'));
    await waitFor(() => expect(held.length).toBeGreaterThan(0));
    backend.onPath('/rest/v1/users', (req) => restRowsResponse(req, row(false)));

    await openBlock();
    await typeInto(getField('Motivo del bloqueo'), 'Amenazas');
    await press(getButton('Confirmar'));
    await waitFor(() => expect(screenText()).toContain('Cuenta bloqueada: no puede iniciar sesión.'));
    await act(async () => {
      held.forEach((release) => release());
      await new Promise((resolve) => setTimeout(resolve, 50));
    });
    expect(screenText()).toContain('Cuenta bloqueada: no puede iniciar sesión.');
  });
});

// ── /rides/[id] ───────────────────────────────────────────────
describe('canceling a ride', () => {
  it('needs a reason, and the button goes with the answer, without the re-read', async () => {
    backend.onPath('/rest/v1/rides', (req) => restRowsResponse(req, [{
      id: ID, customer_id: USER_ID, driver_id: null, status: 'searching', service_type: 'triciclo_basico', ride_mode: 'passenger',
      payment_method: 'cash', pickup_address: 'Capitolio', dropoff_address: 'Vedado', estimated_fare_cup: 1250, final_fare_cup: null,
      estimated_distance_m: 2600, actual_distance_m: null, estimated_duration_s: 600, actual_duration_s: null,
      created_at: '2026-12-08T15:00:00Z', canceled_at: null, cancellation_reason: null,
    }]));
    rpc('admin_cancel_ride', () => ({ success: true, previous_status: 'searching' }));
    await renderScreen(withToasts(RideDetailPage));
    await waitFor(() => expect(screenText()).toContain('Capitolio'));
    await press(getButton('Cancelar viaje'));
    expect(isDisabled(getButton('Sí, cancelar viaje'))).toBe(true);
    await typeInto(getField('Motivo (obligatorio)'), 'Lo pidió por teléfono');
    backend.onPath('/rest/v1/rides', failed);
    await press(getButton('Sí, cancelar viaje'));
    await waitFor(() => expect(queryAllButtons('Cancelar viaje')).toHaveLength(0));
    expect(screenText()).toContain('Lo pidió por teléfono');
    expect(sent('admin_cancel_ride')).toEqual([{ p_ride_id: ID, p_reason: 'Lo pidió por teléfono' }]);
  });
});

// ── /rides/[id]/assist ────────────────────────────────────────
describe('assisting a ride', () => {
  const ago = (s: number) => new Date(Date.now() - s * 1000).toISOString();
  const candidate = (id: string, name: string, extra: Record<string, unknown> = {}) => ({
    driver_profile_id: id, full_name: name, phone: null, vehicle_type: 'triciclo', vehicle_label: 'X', is_online: true,
    last_heartbeat_at: ago(20), distance_m: 900, busy_ride_id: null, can_afford: true, offer_status: null, offer_expires_at: null, ...extra,
  });
  let status: string;
  let isTest: boolean;
  let offers: unknown[];
  let rideExtra: Record<string, unknown>;
  const serve = (candidates: unknown[], testIds: string[] = []) => {
    rpc('admin_ride_assist_context', () => ({
      ride: {
        id: ID, code: 'ABC', status, service_type: 'triciclo_basico', ride_mode: 'passenger', estimated_fare_cup: 1250,
        discount_amount_cup: 0, payment_method: 'cash', passenger_count: 1, shared_ride: false, is_corporate: false, has_waypoints: false,
        pickup_address: 'Capitolio', dropoff_address: 'Vedado', created_at: ago(100), wait_s: 100, customer_id: USER_ID,
        customer_name: 'Rita', customer_phone: null, customer_is_test: isTest, ...rideExtra,
      },
      help_requested_at: null, offers, proposal: null, owner: null,
    }));
    rpc('admin_ride_assist_candidates', () => candidates);
    backend.onPath('/rest/v1/driver_profiles', (req) =>
      restRowsResponse(req, (candidates as { driver_profile_id: string }[]).map((c) => ({
        id: c.driver_profile_id, users: { is_test: testIds.includes(c.driver_profile_id) },
      }))));
    rpc('admin_offer_ride_to_driver', () => ({ success: true, mode: 'created', expires_at: ago(-120) }));
  };
  const row = (name: string) => [...document.querySelectorAll('li')].find((li) => li.textContent?.includes(name))!;
  const inRow = (name: string, label: string) =>
    [...row(name).querySelectorAll('button')].find((b) => b.textContent?.trim() === label)!;

  beforeEach(() => {
    status = 'searching';
    isTest = false;
    offers = [];
    rideExtra = {};
  });

  it('a scheduled ride for later says its hour, and offering or assigning it says first that the driver is busy until then', async () => {
    const hour = new Date(Date.now() + 90 * 60_000).toISOString();
    rideExtra = { scheduled_at: hour, search_open: false, support_from: ago(10 * 60) };
    rpc('admin_assign_ride_to_driver', () => ({ success: true, ride_id: ID, driver_profile_id: 'd-1' }));
    serve([candidate('d-1', 'Con Señal')]);
    await renderScreen(withToasts(RideAssistPage));
    await waitFor(() => expect(screenText()).toContain('Con Señal'));
    expect(screenText()).toContain('Viaje programado para el');

    await press(inRow('Con Señal', 'Enviar oferta'));
    expect(sent('admin_offer_ride_to_driver')).toHaveLength(0);
    expect(screenText()).toContain('no para ahora');
    expect(screenText()).toContain('queda ocupado con él hasta esa hora');
    await press(getButton('Enviar de todos modos'));
    await waitFor(() => expect(sent('admin_offer_ride_to_driver')).toHaveLength(1));

    await press(inRow('Con Señal', 'Asignar directo'));
    expect(screenText()).toContain('no para ahora');
    expect(sent('admin_assign_ride_to_driver')).toHaveLength(0);
  });

  it('a ride for now asks nothing more than before', async () => {
    serve([candidate('d-1', 'Con Señal')]);
    await renderScreen(withToasts(RideAssistPage));
    await waitFor(() => expect(screenText()).toContain('Con Señal'));
    expect(screenText()).not.toContain('Viaje programado para el');
    await press(inRow('Con Señal', 'Enviar oferta'));
    await waitFor(() => expect(sent('admin_offer_ride_to_driver')).toHaveLength(1));
    expect(screenText()).not.toContain('no para ahora');
  });

  it('an online driver without signal says so, cannot be assigned, and an offer asks first', async () => {
    serve([candidate('d-1', 'Con Señal'), candidate('d-2', 'Sin Señal', { last_heartbeat_at: ago(11 * 60) })]);
    await renderScreen(withToasts(RideAssistPage));
    await waitFor(() => expect(screenText()).toContain('Con Señal'));
    expect(isDisabled(inRow('Con Señal', 'Asignar directo'))).toBe(false);
    expect(row('Sin Señal').textContent).toContain('En línea · sin señal hace 11 min');
    expect(row('Sin Señal').textContent).toContain('su app no responde');
    expect(isDisabled(inRow('Sin Señal', 'Asignar directo'))).toBe(true);

    await press(inRow('Sin Señal', 'Enviar oferta'));
    expect(screenText()).toContain('puede que no vea la oferta');
    expect(sent('admin_offer_ride_to_driver')).toHaveLength(0);
    await press(getButton('Enviar de todos modos'));
    await waitFor(() => expect(sent('admin_offer_ride_to_driver')).toHaveLength(1));

    await press(inRow('Con Señal', 'Enviar oferta'));
    await waitFor(() => expect(sent('admin_offer_ride_to_driver')).toHaveLength(2));
  });

  it('a test ride marks real drivers and asks before offering or assigning', async () => {
    isTest = true;
    serve([candidate('d-1', 'Chofer Real'), candidate('d-2', 'QA Moto')], ['d-2']);
    await renderScreen(withToasts(RideAssistPage));
    await waitFor(() => expect(screenText()).toContain('Chofer Real'));
    expect(row('Chofer Real').textContent).toContain('Conductor real');
    expect(row('QA Moto').textContent).not.toContain('Conductor real');
    await press(inRow('Chofer Real', 'Enviar oferta'));
    expect(sent('admin_offer_ride_to_driver')).toHaveLength(0);
    expect(screenText()).toContain('Chofer Real es un conductor real');
    await press(getButton('Cancelar'));
    await press(inRow('Chofer Real', 'Asignar directo'));
    expect(screenText()).toContain('Chofer Real es un conductor real');
  });

  it('marks a driver on "Solo mensajería" and does not let support send them a passenger ride (TG-4)', async () => {
    serve([candidate('d-1', 'Con Viajes'), candidate('d-2', 'Solo Paquetes')]);
    backend.onPath('/rest/v1/driver_profiles', (req) =>
      json(['d-1', 'd-2'].map((id) => (req.path.includes('cargo_only') ? { id, cargo_only: id === 'd-2' } : { id, users: { is_test: false } }))),
    );
    await renderScreen(withToasts(RideAssistPage));
    await waitFor(() => expect(row('Solo Paquetes')?.textContent).toContain('Solo mensajería'));
    expect(isDisabled(inRow('Solo Paquetes', 'Enviar oferta'))).toBe(true);
    expect(isDisabled(inRow('Solo Paquetes', 'Asignar directo'))).toBe(true);
    expect(row('Con Viajes').textContent).not.toContain('Solo mensajería');
    expect(isDisabled(inRow('Con Viajes', 'Enviar oferta'))).toBe(false);
  });

  it('takes a driver it could not check for a real one', async () => {
    isTest = true;
    serve([candidate('d-1', 'Sin Dato')], ['d-1']);
    backend.onPath('/rest/v1/driver_profiles', () => json({ message: 'timeout' }, { status: 500 }));
    await renderScreen(withToasts(RideAssistPage));
    await waitFor(() => expect(screenText()).toContain('Sin Dato'));
    expect(row('Sin Dato').textContent).toContain('Conductor real');
  });

  it('folds the offline drivers, and opens them when nobody is online', async () => {
    const off = candidate('d-2', 'Desconectado Uno', { is_online: false, last_heartbeat_at: ago(7200) });
    serve([candidate('d-1', 'Con Señal'), off]);
    const first = await renderScreen(withToasts(RideAssistPage));
    await waitFor(() => expect(screenText()).toContain('Con Señal'));
    expect(screenText()).not.toContain('Desconectado Uno');
    await press(getButton('Ver desconectados (1)'));
    expect(screenText()).toContain('Desconectado Uno');
    await first.unmount();

    serve([off]);
    await renderScreen(withToasts(RideAssistPage));
    await waitFor(() => expect(screenText()).toContain('Desconectado Uno'));
  });

  it('the row turns to expired on time, between refreshes', async () => {
    serve([candidate('d-1', 'Con Oferta', { offer_status: 'pending', offer_expires_at: ago(-2) })]);
    await renderScreen(withToasts(RideAssistPage));
    await waitFor(() => expect(row('Con Oferta')?.textContent).toContain('Pendiente'));
    await waitFor(() => expect(row('Con Oferta').textContent).toContain('Vencida'));
  });

  it('says when the offer was last sent', async () => {
    offers = [{
      driver_profile_id: 'd-1', driver_name: 'Pedro', status: 'expired', offered_at: '2026-12-08T15:00:00Z',
      last_sent_at: '2026-12-08T15:27:00Z', expires_at: '2026-12-08T15:29:00Z', responded_at: null,
    }];
    serve([]);
    await renderScreen(withToasts(RideAssistPage));
    await waitFor(() => expect(screenText()).toMatch(/Último envío: .*:27/));
  });

  it('assigning takes the ride off the waiting banner at once', async () => {
    serve([candidate('d-1', 'Con Señal')]);
    rpc('admin_support_waiting_rides_v2', () => status !== 'searching' ? [] : [{
      ride_id: ID, code: 'ABC', waiting_since: ago(100), wait_s: 100, help_requested_at: null, service_type: 'triciclo_basico',
      estimated_fare_cup: 1250, pickup_address: 'Capitolio', dropoff_address: 'Vedado', pending_offers: 0, is_test: false,
      owner_id: null, owner_name: null, owner_on_shift: null, owner_assigned_at: null, owner_opened_at: null,
    }]);
    rpc('admin_assign_ride_to_driver', () => {
      status = 'accepted';
      return { success: true };
    });
    await renderScreen(withToasts(RideAssistPage, <SupportWaitingBanner />));
    await waitFor(() => expect(screenText()).toContain('1 viaje esperando conductor'));
    await waitFor(() => expect(screenText()).toContain('Con Señal'));
    await press(inRow('Con Señal', 'Asignar directo'));
    await typeInto(getField('Motivo (obligatorio)'), 'Lo hablé por teléfono');
    await press(getButton('Asignar'));
    await waitFor(() => expect(screenText()).not.toContain('1 viaje esperando conductor'), 3000);
  });

  it('assigning a ride whose company stopped paying it says why (TG-492)', async () => {
    serve([candidate('d-1', 'Con Señal')]);
    // A trigger of the database refuses it, not the function: it comes as an error.
    backend.onPath('/rest/v1/rpc/admin_assign_ride_to_driver', () => json(
      { code: 'P0001', message: 'La empresa ya no paga este viaje.', details: 'corporate_no_longer_pays', hint: null }, { status: 400 }));
    await renderScreen(withToasts(RideAssistPage));
    await waitFor(() => expect(screenText()).toContain('Con Señal'));
    await press(inRow('Con Señal', 'Asignar directo'));
    await typeInto(getField('Motivo (obligatorio)'), 'Lo hablé por teléfono');
    await press(getButton('Asignar'));
    await waitFor(() => expect(screenText()).toContain('La empresa ya no paga este viaje, así que no se le puede dar a otro conductor.'));
  });

  it('assigning it to a driver who has just changed his vehicle says why (TG-478)', async () => {
    serve([candidate('d-1', 'Con Señal')]);
    backend.onPath('/rest/v1/rpc/admin_assign_ride_to_driver', () => json(
      { code: 'P0001', message: 'En el vehículo elegido no caben…', details: 'vehicle_cannot_carry', hint: null }, { status: 400 }));
    await renderScreen(withToasts(RideAssistPage));
    await waitFor(() => expect(screenText()).toContain('Con Señal'));
    await press(inRow('Con Señal', 'Asignar directo'));
    await typeInto(getField('Motivo (obligatorio)'), 'Lo hablé por teléfono');
    await press(getButton('Asignar'));
    await waitFor(() => expect(screenText()).toContain('El vehículo con el que trabaja este conductor no lleva este viaje'));
  });

  it('a finished ride says so, in Spanish', async () => {
    status = 'completed';
    serve([]);
    await renderScreen(withToasts(RideAssistPage));
    await waitFor(() => expect(screenText()).toContain('Este viaje ya terminó (estado: Completado).'));
  });
});
