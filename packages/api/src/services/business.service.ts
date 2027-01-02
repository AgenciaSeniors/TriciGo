// ============================================================
// TriciGo — the businesses of the deliveries pilot (TG-444)
//
// A pilot business is a company of corporate_accounts with a switch (00840).
// Nobody is added to one: they are invited by number and they say yes (00842).
// Its refusals carry a Spanish sentence and a code that starts with CORPORATE_.
// ============================================================

import type { CorporateAccountStatus, CorporateEmployeeRole } from '@tricigo/types';
import { getSupabaseClient } from '../client';
import { AppError } from '../errors';
import { corporateServerRejection } from './_corporate-rides';
import { listCompanyEmployees } from './corporate.service';

/** An invitation as the company sees it. */
export interface BusinessInvitation {
  id: string;
  /** In international form: +5351234567. */
  phone: string;
  role: CorporateEmployeeRole;
  /** An accepted one is in the staff, and one taken back is gone. */
  status: 'pending' | 'declined' | 'expired';
  created_at: string;
  expires_at: string;
}

/** An invitation the signed-in person can answer. */
export interface MyBusinessInvitation {
  id: string;
  business_name: string;
  /** First name and initial of who sent it. */
  invited_by: string | null;
  role: CorporateEmployeeRole;
  expires_at: string;
}

/** A pilot business the signed-in person works in: what they can read of it, without its money (00843). */
export interface MyBusiness {
  id: string;
  name: string;
  status: CorporateAccountStatus;
  role: CorporateEmployeeRole;
  /** They may ask for shipments. A company admin says so, apart from the role. */
  can_book: boolean;
}

/** A place of a business where a driver picks up (00843). */
export interface BusinessPickup {
  id: string;
  name: string;
  /** What the driver reads. */
  address: string;
  lat: number;
  lng: number;
  instructions: string | null;
}

/** Somebody who works in a business, or did: an old shipment can be theirs. */
export interface BusinessPerson {
  id: string;
  /** Empty: nobody has it. */
  name: string;
  works: boolean;
  /** They may be named to follow a shipment: they manage the business, or may ask for shipments (00872). */
  canFollow: boolean;
}

/** Where the rows of a deleted account end up (00657). */
const DELETED_ACCOUNT = '00000000-0000-0000-0000-000000000099';

type RpcError = { code?: string; message?: string; details?: string | null };

interface CallOptions<T> {
  /** It changes nothing: the server runs it as a read. */
  read?: true;
  /** The answer of a server that does not have the function yet. Without one, that is an error like any other. */
  missing?: T;
}

async function call<T>(name: string, args: Record<string, unknown>, { read, missing }: CallOptions<T> = {}): Promise<T> {
  const { data, error } = await getSupabaseClient().rpc(name, args, { get: read }) as { data: T; error: RpcError | null };
  if (!error) return data;
  if (missing !== undefined && error.code === 'PGRST202') return missing;
  throw corporateServerRejection(error) ?? error;
}

/** The database does not have 00843 yet: no table, or no column. */
const isMissing = (error: RpcError) => ['PGRST205', 'PGRST204', '42P01', '42703'].includes(error.code ?? '');

/** RLS turns the write of somebody who no longer manages the business into no row, or into this code. */
const notAdmin = () => new AppError('Ya no administras este negocio.', 'CORPORATE_NOT_ADMIN', 400);

function pickupError(error: RpcError): unknown {
  if (error.code === '23505') return new AppError('Ya tienes un local con ese nombre.', 'CORPORATE_PICKUP_NAME', 400);
  if (error.code === '42501') return notAdmin();
  return corporateServerRejection(error) ?? error;
}

const PICKUP = 'id, name, address, lat, lng, instructions';

export const businessService = {
  /** The pilot businesses the signed-in person works in. */
  getMine: async (): Promise<MyBusiness[]> => (await call('get_my_businesses', {}, { read: true, missing: [] })) ?? [],

  /** Whether the signed-in person's company is in the pilot: its people are invited, not added. */
  isPilot: async (accountId: string): Promise<boolean> =>
    (await call('is_pilot_business', { p_account_id: accountId }, { read: true, missing: false })) === true,

  /** The invitations of a company that still say something, newest first. For its admins. */
  getInvitations: (accountId: string): Promise<BusinessInvitation[]> => call('get_business_invitations', { p_account_id: accountId }, { read: true }),

  /**
   * Invites a number. The answer is the same whether or not it has an account.
   * Asked again, it gives back the invitation there is.
   */
  invite: (accountId: string, phone: string, role: CorporateEmployeeRole): Promise<BusinessInvitation> =>
    call('create_business_invitation', { p_account_id: accountId, p_phone: phone, p_role: role }),

  /** Takes an invitation back, or clears one that was turned down or is over. */
  revokeInvitation: async (invitationId: string): Promise<void> => { await call('revoke_business_invitation', { p_invitation_id: invitationId }); },

  /** The open invitations for the number the signed-in person confirmed. */
  getMyInvitations: (): Promise<MyBusinessInvitation[]> => call('get_my_business_invitations', {}, { read: true, missing: [] }),

  /** Says yes or no. A yes makes them staff of that company, and nothing else. */
  answerInvitation: (invitationId: string, accept: boolean): Promise<{ status: 'accepted' | 'declined'; corporate_account_id: string }> =>
    call('answer_business_invitation', { p_invitation_id: invitationId, p_accept: accept }),

  // ── The places where a driver picks up ──

  /** The ones in use, by name. Null: the server does not have them yet. */
  async getPickups(accountId: string): Promise<BusinessPickup[] | null> {
    const { data, error } = await getSupabaseClient().from('business_pickups').select(PICKUP)
      .eq('corporate_account_id', accountId).eq('is_active', true).order('name').order('id');
    if (!error) return data as BusinessPickup[];
    if (isMissing(error)) return null;
    throw error;
  },

  /** Adds a place, or changes the one of that id. */
  async savePickup(accountId: string, id: string | null, place: Omit<BusinessPickup, 'id'>): Promise<BusinessPickup> {
    const table = getSupabaseClient().from('business_pickups');
    const { data, error } = await (id
      ? table.update(place).eq('id', id).select(PICKUP)
      : table.insert({ ...place, corporate_account_id: accountId }).select(PICKUP));
    if (error) throw pickupError(error);
    if (!data?.length) throw notAdmin();
    return data[0] as BusinessPickup;
  },

  /** Takes a place out of use. Its row stays: a shipment can point to it. */
  async removePickup(id: string): Promise<void> {
    const { data, error } = await getSupabaseClient().from('business_pickups').update({ is_active: false }).eq('id', id).select('id');
    if (error) throw pickupError(error);
    if (!data?.length) throw notAdmin();
  },

  // ── Who may ask for shipments ──

  /** The people of a business with the permission, for its admins and the panel. Null: the server does not have it yet. */
  async getBookers(accountId: string): Promise<string[] | null> {
    const ids: string[] = [];
    // The server gives 1,000 at most and does not say when it cut the answer.
    for (;;) {
      const { data, error } = await getSupabaseClient().from('corporate_employees').select('user_id')
        .eq('corporate_account_id', accountId).eq('can_book', true).order('user_id').range(ids.length, ids.length + 999);
      if (error) {
        if (isMissing(error)) return null;
        throw error;
      }
      ids.push(...data.map((row) => row.user_id as string));
      if (data.length < 1000) return ids;
    }
  },

  /** Everybody who works there or did, for its admins. Nobody, for somebody who does not manage it. */
  async getPeople(accountId: string): Promise<BusinessPerson[]> {
    const [people, bookers] = await Promise.all([listCompanyEmployees(accountId), businessService.getBookers(accountId)]);
    return (people ?? []).filter((one) => one.user_id !== DELETED_ACCOUNT).map((one) => ({
      id: one.user_id,
      name: one.users.full_name,
      works: one.is_active,
      canFollow: one.is_active && (one.role === 'admin' || (bookers ?? []).includes(one.user_id)),
    })).sort((a, b) => a.name.localeCompare(b.name));
  },

  /** Gives the permission to somebody who works there now, or takes it away. */
  async setCanBook(accountId: string, userId: string, allowed: boolean): Promise<void> {
    const { data, error } = await getSupabaseClient().from('corporate_employees').update({ can_book: allowed })
      .eq('corporate_account_id', accountId).eq('user_id', userId).eq('is_active', true).select('can_book');
    if (error) throw corporateServerRejection(error) ?? error;
    if (data?.[0]?.can_book !== allowed) {
      throw new AppError('No se pudo cambiar el permiso: esa persona ya no está en el negocio o ya no lo administras.', 'CORPORATE_PERMISSION_NOT_SAVED', 400);
    }
  },
};
