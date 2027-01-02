// What submit_fleet_request and change_fleet do (00885), for the fake servers of the fleet screens.
// The real ones are checked by supabase/tests/00885.

import { json } from './fakeSupabase';

export interface FakeCompany { id: string; name: string; status: string; created_by: string; created_at: string }
export interface FakeFleet { id: string; corporate_account_id: string; name: string; last_change: string }
export interface FakeDriver { id: string; fleet_id: string; driver_name: string; driver_phone: string; status: string; license_doc_path?: string | null }
export interface FleetTables {
  /** Newest first, as the service asks for them. */
  companies: FakeCompany[];
  fleets: FakeFleet[];
  drivers: FakeDriver[];
  /** By `owner/request id`: the company it made, and what it said. */
  receipts: Map<string, { company: string; said: string }>;
}

interface SubmitBody {
  p_expected_user_id: string;
  p_request_id: string;
  p_company: { name: string; contact_phone: string; contact_email: string | null; tax_id: string | null };
  p_fleet: { name: string };
  p_drivers: { driver_name: string; driver_phone: string }[];
}
interface ChangeBody { p_fleet_id: string; p_change: string; p_seen: string[]; p_kind: 'details' | 'invite' | 'license' | 'remove'; p_member_id: string; p_data: Record<string, unknown> }

const inReview = { status: 'pending_review', driver_id: null, license_doc_path: null, added_at: '2026-12-20T12:00:00Z', reviewed_at: null, reviewed_by: null, rejected_reason: null, signed_up_at: null };

/** The request whole, or nothing. What arrived is never written again. */
export function submitFleetRequest(tables: FleetTables, owner: string, body: unknown): unknown {
  const asked = body as SubmitBody;
  if (asked.p_expected_user_id !== owner) {
    return json({ code: '42501', message: 'Tu sesión cambió mientras llenabas la solicitud. No enviamos nada.', details: 'corporate_request_session_changed' }, { status: 403 });
  }
  const key = `${owner}/${asked.p_request_id}`;
  const said = JSON.stringify([asked.p_company, asked.p_fleet, asked.p_drivers]);
  const receipt = tables.receipts.get(key);
  if (receipt) {
    const company = tables.companies.find((c) => c.id === receipt.company);
    if (!company || company.status === 'rejected') return { status: 'over' };
    return { status: receipt.said === said ? 'sent' : 'sent_before', account_id: company.id };
  }
  const has = tables.companies.find((c) => c.created_by === owner && c.status !== 'rejected' && tables.fleets.some((f) => f.corporate_account_id === c.id));
  if (has) return { status: 'sent_before', account_id: has.id };

  const company = { ...asked.p_company, id: crypto.randomUUID(), status: 'pending', created_by: owner, created_at: new Date().toISOString(), commission_percent: null, suspended_reason: null };
  const fleet = { city: null, operating_zones: [], vehicle_types: [], ...asked.p_fleet, id: crypto.randomUUID(), corporate_account_id: company.id, last_change: crypto.randomUUID() };
  tables.companies = [company, ...tables.companies];
  tables.fleets = [...tables.fleets, fleet];
  for (const driver of asked.p_drivers) {
    if (tables.drivers.some((d) => d.fleet_id === fleet.id && d.driver_phone === driver.driver_phone)) continue;
    tables.drivers = [...tables.drivers, { ...driver, ...inReview, id: crypto.randomUUID(), fleet_id: fleet.id }];
  }
  tables.receipts.set(key, { company: company.id, said });
  return { status: 'sent', account_id: company.id };
}

/** A change of the owner, written only on a version of the fleet it knows. A copy of an old one writes nothing. */
export function changeFleet(tables: FleetTables, owner: string, body: unknown): { success?: true; id?: string; error?: string; last_change?: string } {
  const { p_fleet_id: fleetId, p_change: change, p_seen: seen, p_kind: kind, p_member_id: id, p_data: data } = body as ChangeBody;
  const fleet = tables.fleets.find((f) => f.id === fleetId);
  const company = tables.companies.find((c) => c.id === fleet?.corporate_account_id && c.created_by === owner);
  if (!fleet || !company) return { error: 'forbidden' };
  if (fleet.last_change === change) {
    const refused = kind === 'invite' && !tables.drivers.some((d) => d.id === id && d.driver_phone === data.driver_phone);
    return refused ? { error: 'exists' } : { success: true, id };
  }
  if (!seen.includes(fleet.last_change)) return { error: 'changed', last_change: fleet.last_change };
  const done = (details: object = {}) => {
    tables.fleets = tables.fleets.map((f) => (f.id === fleetId ? { ...f, ...details, last_change: change } : f));
    return { success: true, id } as const;
  };
  const now = tables.drivers.find((d) => d.id === id && d.fleet_id === fleetId);
  if (kind === 'details') {
    if (typeof data.name === 'string') tables.companies = tables.companies.map((c) => (c === company ? { ...c, name: data.name as string } : c));
    return done(data);
  }
  if (kind === 'remove' || kind === 'license') {
    if (!now) return { error: 'gone' };
    if (kind === 'license' && now.status !== 'pending_review') return { error: 'reviewed' };
    tables.drivers = kind === 'remove' ? tables.drivers.filter((d) => d !== now) : tables.drivers.map((d) => (d === now ? { ...d, ...data } : d));
    return done();
  }
  const driver = data as unknown as Pick<FakeDriver, 'driver_name' | 'driver_phone'>;
  const samePerson = now?.driver_name === driver.driver_name && now.driver_phone === driver.driver_phone;
  if (now && now.status !== 'pending_review') return samePerson && !['rejected', 'inactive'].includes(now.status) ? { success: true, id } : { error: 'reviewed' };
  const same = tables.drivers.filter((d) => d.fleet_id === fleetId && d.id !== id && d.driver_phone === driver.driver_phone);
  if (same.some((d) => !['rejected', 'inactive'].includes(d.status))) {
    done();
    return { error: 'exists' };
  }
  const saved = { ...inReview, ...now, ...driver, ...(samePerson ? {} : { license_doc_path: null }), id, fleet_id: fleetId };
  tables.drivers = [...tables.drivers.filter((d) => d.id !== id && !same.includes(d)), saved];
  return done();
}
