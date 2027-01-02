// ============================================================
// TriciGo — Driver Fleet Service
// Wraps driver_fleets + fleet_members tables (migration 00235).
// Workflow: a driver registers a fleet via this service, admin
// reviews via the admin UI, drivers auto-link by phone on signup.
// ============================================================

import type {
  CorporateAccount,
  CorporateAccountStatus,
  DriverFleet,
  FleetDetailsPatch,
  FleetInviteSend,
  FleetMember,
  FleetMemberInput,
  FleetMemberStatus,
  FleetMembership,
  FleetWithMembers,
  ReviewedFleetMember,
} from '@tricigo/types';
import { normalizeCubanPhone } from '@tricigo/utils';
import { getSupabaseClient } from '../client';
import { AppError, AuthError, isPostgrestTransportError, isServerUnavailable, NetworkError } from '../errors';
import { newCorporateRequestId } from './corporate-request-key';
import { storageSafeFileName, uploadFileFromBlob, uploadFileFromUri } from './_storage-upload';
import { onboardingService } from './onboarding.service';

type OwnerAccount = Pick<CorporateAccount, 'id' | 'name' | 'status' | 'commission_percent' | 'suspended_reason'>;

// A rejected or suspended company keeps its pending drivers, but they are no
// work for the team: the same two statuses the owner can add drivers in.
const REVIEWABLE_ACCOUNT_STATUSES: CorporateAccountStatus[] = ['pending', 'approved'];

/** The company of a request for a fleet, and the person who asks. */
export interface FleetRequestCompany {
  name: string;
  contact_phone: string;
  contact_email?: string;
  tax_id?: string;
  created_by: string;
}

/** The fleet of a request, with its drivers. */
export interface FleetRequestDetails {
  name: string;
  /** 00602: main city / municipality. */
  city?: string;
  vehicle_count_estimate?: number;
  vehicle_types?: string[];
  operating_zones?: string[];
  estimated_rides_per_day_per_vehicle?: number;
  operating_hours_start?: string;
  operating_hours_end?: string;
  notes?: string;
  members: FleetMemberInput[];
}

/**
 * What the server says of a request for a fleet (00885). 'sent': it has it, now or from a try before.
 * 'sent_before': the person has a fleet already, from this request with other data or from another one,
 * and nothing was written. 'over': TriciGo rejected that request, or its company is gone, so the next one
 * needs another id.
 */
export type FleetRequestAnswer = { status: 'sent' | 'sent_before'; account_id: string } | { status: 'over' };

/**
 * Calls one of the functions that know what they are asked by its id (00885). With no answer, nobody
 * knows whether it was done, and asking again tells: what arrived is not done twice.
 */
async function askUntilAnswered<T>(fn: string, args: Record<string, unknown>): Promise<T> {
  const ask = () => getSupabaseClient().rpc(fn, args);
  const unanswered = ({ error, status }: Awaited<ReturnType<typeof ask>>) =>
    !!error && (isPostgrestTransportError(error) || isServerUnavailable(error, status));
  let answer = await ask();
  if (unanswered(answer)) answer = await ask();
  if (isPostgrestTransportError(answer.error)) throw new NetworkError();
  if (answer.error) throw answer.error;
  return answer.data as T;
}

const driverFields = (driver: FleetMemberInput) => ({
  driver_name: driver.driver_name,
  driver_phone: normalizeCubanPhone(driver.driver_phone),
  driver_email: driver.driver_email ?? null,
  driver_license_number: driver.driver_license_number ?? null,
  driver_id_number: driver.driver_id_number ?? null,
});

/** The driver_fleets columns updateFleet writes. Never id or corporate_account_id (00609). */
const FLEET_DETAIL_COLUMNS = [
  'name',
  'city',
  'vehicle_count_estimate',
  'vehicle_types',
  'operating_zones',
  'estimated_rides_per_day_per_vehicle',
  'operating_hours_start',
  'operating_hours_end',
  'notes',
] as const satisfies readonly (keyof FleetDetailsPatch)[];

/** A name of its own per upload: the Edge Function never replaces a file under fleet-docs/. */
function memberLicensePath(p: { corporate_account_id: string; fleet_member_id: string; file_name: string }): string {
  return `fleet-docs/${p.corporate_account_id}/${p.fleet_member_id}/${Date.now()}-${storageSafeFileName(p.file_name)}`;
}

/**
 * Uploads a licence to `path` and points the driver's row at it.
 *
 * The upload retries once after a timeout. With upsert false, a retry whose
 * first attempt did land comes back as Storage's 409 (upload_failed: The
 * resource already exists), and that one case is a success: the file is there.
 * member_reviewed (also a 409) is not: the owner can no longer add a license,
 * and it becomes AppError FLEET_MEMBER_REVIEWED. Saving license_doc_path asks
 * for the touched row, and 0 rows is an error. So is a row that kept another
 * path: once TriciGo reviewed the driver the server puts the old one back and
 * answers OK (00600), and the review can land between the upload and this.
 */
async function saveMemberLicense(
  fleetMemberId: string,
  path: string,
  upload: () => Promise<void>,
): Promise<{ storage_path: string }> {
  try {
    await upload();
  } catch (err) {
    const message = err instanceof Error ? err.message : '';
    if (message === 'member_reviewed') throw memberReviewed();
    if (!/^upload_failed\b.*already exists/i.test(message)) throw err;
  }

  const { data, error } = await getSupabaseClient()
    .from('fleet_members')
    .update({ license_doc_path: path })
    .eq('id', fleetMemberId)
    .select('id, status, license_doc_path');
  if (error) throw new Error(`Updating license_doc_path failed: ${error.message}`);
  const saved = (data as Pick<FleetMember, 'status' | 'license_doc_path'>[] | null)?.[0];
  if (saved && saved.license_doc_path !== path && saved.status !== 'pending_review') throw memberReviewed();
  if (saved?.license_doc_path !== path) {
    throw new AppError('No se pudo guardar la licencia. Inténtalo de nuevo.', 'FLEET_LICENSE_NOT_SAVED');
  }
  return { storage_path: path };
}

function memberReviewed(): AppError {
  return new AppError(
    'Esta invitación ya fue revisada y no se puede cambiar. Quita al conductor y vuelve a invitarlo.',
    'FLEET_MEMBER_REVIEWED',
    409,
  );
}

/** What resend_fleet_invite and leave_fleet answer: { success: true } or { error, ... }. */
type FleetRpcAnswer = { success?: boolean; error?: string; retry_at?: string } | null;

/** The relation is not there yet: the migration that creates it is not applied (PostgREST / Postgres). */
function isMissingRelation(err: { code?: string } | null | undefined): boolean {
  return err?.code === 'PGRST205' || err?.code === '42P01';
}

/** The function is not there yet: the migration that creates it is not applied. */
function isMissingFunction(err: { code?: string } | null | undefined): boolean {
  return err?.code === 'PGRST202';
}

// Which fleet an owner with several corporate accounts sees (lower first).
const OWNER_STATUS_RANK: Record<CorporateAccountStatus, number> = {
  approved: 0,
  pending: 1,
  suspended: 2,
  rejected: 3,
};

export const fleetService = {
  /**
   * Sends a request for a fleet: the company, the fleet and its drivers, in one
   * transaction (submit_fleet_request, 00885). It is saved whole or not at all,
   * and `request_id` is the request: what arrived is never written again, so a
   * try that failed can always be made again, also with corrections.
   *
   * Only while the signed-in user is the one who filled the form in
   * (created_by): the server refuses it otherwise. The account stays pending
   * with is_fleet_owner = false: only an admin can set that flag, and
   * corporateService.approveAccount sets it.
   */
  async submitFleetRequest(requestId: string, company: FleetRequestCompany, fleet: FleetRequestDetails): Promise<FleetRequestAnswer> {
    const { members, ...details } = fleet;
    return askUntilAnswered<FleetRequestAnswer>('submit_fleet_request', {
      p_expected_user_id: company.created_by,
      p_request_id: requestId,
      p_company: {
        name: company.name,
        contact_phone: company.contact_phone,
        contact_email: company.contact_email ?? null,
        tax_id: company.tax_id ?? null,
      },
      p_fleet: details,
      p_drivers: members.map(driverFields),
    });
  },

  /**
   * Invites a driver to a fleet already sent, to be reviewed by TriciGo
   * (invite_fleet_driver, 00885). `invitationId` is the invitation: sent again
   * with it, also with another name or number, it is the same one corrected
   * while nobody reviewed it. So a form keeps one id and can always be sent
   * again. A rejected or inactive invitation of the same number leaves in the
   * same step: if the new one cannot be saved, the old one stays.
   *
   * A number that has a place in the fleet is refused with AppError
   * FLEET_MEMBER_EXISTS, and a correction of an invitation that was reviewed
   * meanwhile with FLEET_MEMBER_REVIEWED.
   */
  async addMember(fleetId: string, member: FleetMemberInput, invitationId: string = newCorporateRequestId()): Promise<{ id: string }> {
    const answer = await askUntilAnswered<{ id?: string; error?: string } | null>('invite_fleet_driver', {
      p_fleet_id: fleetId,
      p_member_id: invitationId,
      p_driver: driverFields(member),
    });
    if (answer?.error === 'exists') throw new AppError('Ese teléfono ya está en tu flota.', 'FLEET_MEMBER_EXISTS');
    if (answer?.error === 'reviewed') throw memberReviewed();
    if (!answer?.id) throw new AppError('No se pudo agregar al conductor.', 'FLEET_MEMBER_NOT_ADDED', 400, { reason: answer?.error });
    return { id: answer.id };
  },

  /**
   * Take an invitation off the fleet. RLS answers OK with 0 rows to a caller
   * who cannot delete it (or when it is already gone), so the delete asks for
   * the removed rows and 0 is an error, never a silent success.
   */
  async removeMember(memberId: string): Promise<void> {
    const supabase = getSupabaseClient();
    const { data, error } = await supabase.from('fleet_members').delete().eq('id', memberId).select('id');
    if (error) throw new Error(`Fleet member removal failed: ${error.message}`);
    if (!data || data.length === 0) {
      throw new AppError('No se pudo quitar al conductor. Actualiza la lista e inténtalo de nuevo.', 'FLEET_MEMBER_NOT_REMOVED');
    }
  },

  /**
   * Invite a rejected or inactive driver again, with the data the row already
   * has: a new invitation takes the place of that one, in one step.
   */
  async reinviteMember(member: FleetMember): Promise<{ id: string }> {
    return fleetService.addMember(member.fleet_id, {
      driver_name: member.driver_name,
      driver_phone: member.driver_phone,
      driver_email: member.driver_email ?? undefined,
      driver_license_number: member.driver_license_number ?? undefined,
      driver_id_number: member.driver_id_number ?? undefined,
    });
  },

  /**
   * Edit the details of the fleet. Writes driver_fleets and, when the patch
   * carries a name, leaves its corporate account with that name too:
   * tg_corporate_accounts_protect_admin_fields does not revert `name`, and the
   * company shows under it in the panel. Both writes ask for the touched rows:
   * RLS answers OK with 0 rows, and 0 is an error (AppError FLEET_NOT_UPDATED),
   * never a silent success. The id and the account of the fleet are never
   * written (00609 freezes them).
   *
   * Two writes can stop half way, so what the company is called now decides
   * whether it is written, never the name of the fleet: with that, a rename
   * that failed and was put back left the company with the name nobody wanted.
   * No screen gives a company another name than its fleet's.
   */
  async updateFleet(
    fleet: Pick<DriverFleet, 'id' | 'corporate_account_id'>,
    patch: FleetDetailsPatch,
  ): Promise<void> {
    const supabase = getSupabaseClient();
    const notUpdated = () =>
      new AppError('No se pudieron guardar los cambios de la flota. Actualiza e inténtalo de nuevo.', 'FLEET_NOT_UPDATED');

    const values: Record<string, unknown> = {};
    for (const column of FLEET_DETAIL_COLUMNS) {
      if (patch[column] !== undefined) values[column] = patch[column];
    }
    if (Object.keys(values).length === 0) return;

    // Ids are primary keys, so maybeSingle() can only see 0 or 1 rows.
    const { data: current, error: readErr } = await supabase
      .from('driver_fleets')
      .select('id')
      .eq('id', fleet.id)
      .maybeSingle();
    if (readErr) throw new Error(`Fleet lookup failed: ${readErr.message}`);
    if (!current) throw notUpdated();

    if (patch.name !== undefined) {
      const { data: company, error: companyErr } = await supabase
        .from('corporate_accounts')
        .select('name')
        .eq('id', fleet.corporate_account_id)
        .maybeSingle();
      if (companyErr) throw new Error(`Company lookup failed: ${companyErr.message}`);
      if (!company) throw notUpdated();
      if ((company as { name: string }).name !== patch.name) {
        const { data: renamed, error: renameErr } = await supabase
          .from('corporate_accounts')
          .update({ name: patch.name })
          .eq('id', fleet.corporate_account_id)
          .select('id');
        if (renameErr) throw new Error(`Company rename failed: ${renameErr.message}`);
        if (!renamed || renamed.length === 0) throw notUpdated();
      }
    }

    const { data: updated, error: updateErr } = await supabase
      .from('driver_fleets')
      .update(values)
      .eq('id', fleet.id)
      .select('id');
    if (updateErr) throw new Error(`Fleet update failed: ${updateErr.message}`);
    if (!updated || updated.length === 0) throw notUpdated();
  },

  /**
   * The sends of the fleet (00676), newest first. Returns [] while the table
   * does not exist, because the migration is not applied yet. Any other error
   * throws, so a failed read is never taken for "nothing was sent".
   */
  async getInviteSends(fleetId: string): Promise<FleetInviteSend[]> {
    return (await fleetService.readInviteSends(fleetId)) ?? [];
  },

  /**
   * The same, for a screen that tells "nothing was sent" from "nobody knows":
   * null while the table does not answer (not created yet, or PostgREST still
   * without it). Any other error throws.
   */
  async readInviteSends(fleetId: string): Promise<FleetInviteSend[] | null> {
    const supabase = getSupabaseClient();
    const { data, error } = await supabase
      .from('fleet_invite_sends')
      .select('*')
      .eq('fleet_id', fleetId)
      .order('sent_at', { ascending: false });
    if (isMissingRelation(error)) return null;
    if (error) throw new Error(`Invite sends lookup failed: ${error.message}`);
    return (data ?? []) as FleetInviteSend[];
  },

  /**
   * The owner sends the invitation SMS again (resend_fleet_invite, 00676). The
   * function answers a { error } body, not a PostgREST error, so the body is
   * read: too_soon becomes AppError FLEET_INVITE_TOO_SOON (details.retry_at),
   * limit_reached FLEET_INVITE_LIMIT, and anything else, or a failed call,
   * FLEET_INVITE_FAILED (details.reason). The screens show their own text by code.
   */
  async resendInvite(memberId: string): Promise<void> {
    const supabase = getSupabaseClient();
    const { data, error } = await supabase.rpc('resend_fleet_invite', { p_member_id: memberId });
    if (error) {
      throw new AppError('No se pudo reenviar la invitación. Inténtalo de nuevo.', 'FLEET_INVITE_FAILED', 400, {
        reason: error.message,
      });
    }
    const answer = data as FleetRpcAnswer;
    if (answer?.error === 'too_soon') {
      throw new AppError('Ya enviamos la invitación hace poco. Espera un poco antes de reenviarla.', 'FLEET_INVITE_TOO_SOON', 400, {
        retry_at: answer.retry_at,
      });
    }
    if (answer?.error === 'limit_reached') {
      throw new AppError('Llegaste al límite de reenvíos. Inténtalo más tarde.', 'FLEET_INVITE_LIMIT');
    }
    if (answer?.error) {
      throw new AppError('No se pudo reenviar la invitación. Inténtalo de nuevo.', 'FLEET_INVITE_FAILED', 400, {
        reason: answer.error,
      });
    }
  },

  /**
   * The fleets the signed-in driver is in. Reads get_my_fleet_memberships
   * (00676), which also brings the fleet and owner names. While it is not
   * applied (PGRST202) it falls back to getMembershipsForDriver for the session
   * user, with fleet_name and owner_label null. Any other error throws.
   */
  async getMyMemberships(): Promise<FleetMembership[]> {
    const supabase = getSupabaseClient();
    const { data, error } = await supabase.rpc('get_my_fleet_memberships');
    if (error && !isMissingFunction(error)) throw new Error(`Fleet memberships lookup failed: ${error.message}`);
    if (!error) return (data ?? []) as FleetMembership[];

    const { data: sessionData } = await supabase.auth.getSession();
    const userId = sessionData.session?.user.id;
    if (!userId) throw new AuthError();
    const rows = await fleetService.getMembershipsForDriver(userId);
    return rows.map((m) => ({
      member_id: m.id,
      fleet_id: m.fleet_id,
      fleet_name: null,
      owner_label: null,
      status: m.status,
      driver_name: m.driver_name,
      driver_phone: m.driver_phone,
      signed_up_at: m.signed_up_at,
    }));
  },

  /**
   * The driver leaves a fleet (leave_fleet, 00676). Like resendInvite, the
   * function answers an { error } body: it becomes AppError FLEET_LEAVE_FAILED
   * with details.reason.
   */
  async leaveFleet(memberId: string): Promise<void> {
    const supabase = getSupabaseClient();
    const { data, error } = await supabase.rpc('leave_fleet', { p_member_id: memberId });
    const reason = error ? error.message : (data as FleetRpcAnswer)?.error;
    if (reason) {
      throw new AppError('No se pudo salir de la flota. Inténtalo de nuevo.', 'FLEET_LEAVE_FAILED', 400, { reason });
    }
  },

  /** A 5-minute signed URL for a license under fleet-docs/ in the driver-documents bucket. */
  async getMemberLicenseUrl(path: string): Promise<string> {
    const supabase = getSupabaseClient();
    const { data, error } = await supabase.storage.from('driver-documents').createSignedUrl(path, 300);
    if (error || !data) throw new Error(`License URL failed: ${error?.message ?? 'unknown'}`);
    return data.signedUrl;
  },

  /**
   * Owner-side query: the fleet (with members) of a corporate account the
   * user created, or NULL when none of their accounts has a fleet.
   *
   * The driver_fleets row is what makes an account a fleet, not
   * is_fleet_owner: since 00418/00434 only an admin can set that flag, so a
   * request sent from the app carries it only once approved. A user can hold
   * several accounts (a corporate client request, a retried fleet request),
   * so the fleet shown is the approved one, else pending, suspended,
   * rejected; the newest wins within a status and the account id breaks a
   * full tie. The account carries the admin's reason when it was rejected
   * or suspended.
   * Throws when a lookup fails, so a failed read is never taken for "no fleet".
   */
  async getFleetByOwner(userId: string): Promise<FleetWithMembers | null> {
    const supabase = getSupabaseClient();

    const { data: accountRows, error: accountsErr } = await supabase
      .from('corporate_accounts')
      .select('id, name, status, commission_percent, suspended_reason')
      .eq('created_by', userId)
      .order('created_at', { ascending: false })
      .order('id', { ascending: true });
    if (accountsErr) throw new Error(`Fleet owner lookup failed: ${accountsErr.message}`);
    const accounts = (accountRows ?? []) as OwnerAccount[];
    if (accounts.length === 0) return null;

    const { data: fleetRows, error: fleetsErr } = await supabase
      .from('driver_fleets')
      .select('*')
      .in('corporate_account_id', accounts.map((a) => a.id));
    if (fleetsErr) throw new Error(`Fleet lookup failed: ${fleetsErr.message}`);
    const fleetByAccount = new Map(
      ((fleetRows ?? []) as DriverFleet[]).map((f) => [f.corporate_account_id, f]),
    );

    // accounts come newest first, so the first one seen at each status is
    // the one to keep; only a better status replaces it.
    let owned: { account: OwnerAccount; fleet: DriverFleet } | null = null;
    for (const account of accounts) {
      const fleet = fleetByAccount.get(account.id);
      if (!fleet) continue;
      if (!owned || OWNER_STATUS_RANK[account.status] < OWNER_STATUS_RANK[owned.account.status]) {
        owned = { account, fleet };
      }
    }
    if (!owned) return null;

    const { data: members, error: membersErr } = await supabase
      .from('fleet_members')
      .select('*')
      .eq('fleet_id', owned.fleet.id)
      .order('added_at', { ascending: true });
    if (membersErr) throw new Error(`Fleet members lookup failed: ${membersErr.message}`);

    return {
      fleet: owned.fleet,
      members: (members ?? []) as FleetMember[],
      account: {
        id: owned.account.id,
        name: owned.account.name,
        status: owned.account.status,
        commission_percent: owned.account.commission_percent,
        suspended_reason: owned.account.suspended_reason,
      },
    };
  },

  /**
   * The ids, among accountIds, of the corporate accounts that have a
   * driver_fleets row. That row is what tells a fleet request sent from the
   * driver app from a corporate client request until an admin approves it:
   * the app cannot set is_fleet_owner (00418/00434). RLS shows a fleet row
   * only to an admin and to the account's creator, the two callers this
   * serves; for anyone else a missing id proves nothing. Throws when the
   * lookup fails, so a failed read is never taken for "not a fleet".
   */
  async getAccountIdsWithFleet(accountIds: string[]): Promise<Set<string>> {
    if (accountIds.length === 0) return new Set();
    const supabase = getSupabaseClient();
    const { data, error } = await supabase
      .from('driver_fleets')
      .select('corporate_account_id')
      .in('corporate_account_id', accountIds);
    if (error) throw new Error(`Fleet lookup failed: ${error.message}`);
    return new Set(
      ((data ?? []) as Pick<DriverFleet, 'corporate_account_id'>[]).map((f) => f.corporate_account_id),
    );
  },

  /**
   * How many drivers wait for review in each of the accounts, for the admin
   * list. Nothing else tells the team about a driver added to a company it
   * already approved. A company with none, or one that is rejected or
   * suspended, is left out. Throws when a read fails, so a failed read is
   * never taken for "nothing to review".
   */
  async getPendingMemberCounts(
    accounts: Pick<CorporateAccount, 'id' | 'status'>[],
  ): Promise<Map<string, number>> {
    const counts = new Map<string, number>();
    const accountIds = accounts.filter((a) => REVIEWABLE_ACCOUNT_STATUSES.includes(a.status)).map((a) => a.id);
    if (accountIds.length === 0) return counts;
    const supabase = getSupabaseClient();

    const { data: fleets, error: fleetsErr } = await supabase
      .from('driver_fleets')
      .select('id, corporate_account_id')
      .in('corporate_account_id', accountIds);
    if (fleetsErr) throw new Error(`Fleet lookup failed: ${fleetsErr.message}`);
    const accountByFleet = new Map(
      ((fleets ?? []) as Pick<DriverFleet, 'id' | 'corporate_account_id'>[]).map((f) => [f.id, f.corporate_account_id]),
    );
    if (accountByFleet.size === 0) return counts;

    const { data: pending, error: pendingErr } = await supabase
      .from('fleet_members')
      .select('fleet_id')
      .in('fleet_id', [...accountByFleet.keys()])
      .eq('status', 'pending_review');
    if (pendingErr) throw new Error(`Fleet members lookup failed: ${pendingErr.message}`);

    for (const { fleet_id } of (pending ?? []) as Pick<FleetMember, 'fleet_id'>[]) {
      const accountId = accountByFleet.get(fleet_id);
      if (accountId) counts.set(accountId, (counts.get(accountId) ?? 0) + 1);
    }
    return counts;
  },

  /**
   * Driver-side query: the fleets the driver belongs to, one entry per
   * fleet, active ones first. Never assumes a single row: the signup
   * auto-link and the admin relink link every invitation that matches the
   * driver's phone, and one fleet can hold the number twice in two formats
   * (unique on the raw phone, matched on the normalized one). A fleet shows
   * through its active row, else its latest signup. Throws when the lookup
   * fails, so a failed read is never taken for "no fleet".
   */
  async getMembershipsForDriver(driverId: string): Promise<FleetMember[]> {
    const supabase = getSupabaseClient();
    const { data, error } = await supabase
      .from('fleet_members')
      .select('*')
      .eq('driver_id', driverId)
      .in('status', ['active', 'approved'])
      .order('signed_up_at', { ascending: false, nullsFirst: false })
      .order('added_at', { ascending: false })
      .order('id', { ascending: true });
    if (error) throw new Error(`Fleet membership lookup failed: ${error.message}`);

    const rows = (data ?? []) as FleetMember[];
    const activeFirst = [
      ...rows.filter((m) => m.status === 'active'),
      ...rows.filter((m) => m.status !== 'active'),
    ];
    const seenFleets = new Set<string>();
    return activeFirst.filter((m) => {
      if (seenFleets.has(m.fleet_id)) return false;
      seenFleets.add(m.fleet_id);
      return true;
    });
  },

  /**
   * Upload a license document for a fleet_member into the
   * 'driver-documents' bucket under the fleet-docs/ prefix, via the
   * storage-upload Edge Function. The path includes the corporate account
   * so the EF can enforce ownership (creator / active corp admin).
   *
   * For the owner, a licence can only be added while the member is
   * pending_review. Once the admin has reviewed it, the EF refuses the
   * upload (409 member_reviewed) and the database keeps the reviewed
   * license_doc_path (00600). The EF never replaces a file under fleet-docs/,
   * so each upload gets a name of its own (the time, then the original
   * name). To replace a reviewed member's licence, delete the member and
   * invite again. The errors are those of saveMemberLicense.
   */
  async uploadMemberLicense(params: {
    fleet_member_id: string;
    corporate_account_id: string;
    file: Blob | File;
    file_name: string;
    mime_type: string;
  }): Promise<{ storage_path: string }> {
    // A6-01: direct authenticated Storage uploads fail RLS since the ES256
    // signing-key migration, and fleet-docs/ has no client policy at all. The
    // storage-upload EF does it (gotrue auth + per-path authz + service-role
    // upload), like every other upload.
    const path = memberLicensePath(params);
    return saveMemberLicense(params.fleet_member_id, path, () =>
      uploadFileFromBlob('driver-documents', path, params.file, {
        fileName: params.file_name,
        mimeType: params.mime_type,
        upsert: false,
      }),
    );
  },

  /**
   * uploadMemberLicense for a file picked on the phone (a file:// or content://
   * URI), through the same storage-upload Edge Function and the same path rules.
   */
  async uploadMemberLicenseFromUri(params: {
    fleet_member_id: string;
    corporate_account_id: string;
    uri: string;
    file_name: string;
    mime_type: string;
  }): Promise<{ storage_path: string }> {
    const path = memberLicensePath(params);
    return saveMemberLicense(params.fleet_member_id, path, () =>
      uploadFileFromUri('driver-documents', path, params.uri, {
        fileName: params.file_name,
        mimeType: params.mime_type,
        upsert: false,
      }),
    );
  },

  /**
   * Approve a fleet invitation as the reviewer saw it, through ops_review_fleet_member (00672),
   * which admins and operators share. Approves nothing and throws AppError FLEET_MEMBER_CHANGED
   * when the invitation changed, was reviewed or was removed since it was loaded. If an active
   * account has already confirmed the phone shown by OTP, the database links it in this same
   * update and the row ends up 'active' (00598).
   */
  async approveMember(shown: ReviewedFleetMember): Promise<void> {
    await onboardingService.reviewFleetMember(shown, 'approved');
  },

  /**
   * Reject a fleet invitation as the reviewer saw it, with a reason for the owner. Throws AppError
   * FLEET_MEMBER_CHANGED like approveMember.
   */
  async rejectMember(shown: ReviewedFleetMember, reason: string): Promise<void> {
    await onboardingService.reviewFleetMember(shown, 'rejected', reason);
  },

  /**
   * Manual fallback: link the approved invitations for `phone` to the given
   * account. The database already links on its own at signup, at approval
   * and when an account confirms its phone later (00598), always to the one
   * active account whose number is OTP-confirmed. This is for the cases that
   * rule leaves out, such as a number that was never confirmed or an account
   * reactivated after the approval. No screen calls it yet.
   */
  async relinkExistingDriver(driverId: string, phone: string): Promise<number> {
    const supabase = getSupabaseClient();
    const { data, error } = await supabase
      .rpc('relink_fleet_member_for_existing_driver', {
        p_driver_id: driverId,
        p_phone: phone,
      });
    if (error) throw new Error(`Relink failed: ${error.message}`);
    return (data as number) ?? 0;
  },
};
