// ============================================================
// TriciGo — the businesses of the deliveries pilot (TG-444)
//
// A pilot business is a company of corporate_accounts with a switch (00840).
// Nobody is added to one: they are invited by number and they say yes (00842).
// Its refusals carry a Spanish sentence and a code that starts with CORPORATE_.
// ============================================================

import type { CorporateEmployeeRole } from '@tricigo/types';
import { getSupabaseClient } from '../client';
import { corporateServerRejection } from './_corporate-rides';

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

export const businessService = {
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
};
