// ============================================================
// TriciGo — one fleet request form session
// corporate_accounts has no uniqueness on created_by, so creating the
// account on every attempt left one more behind each time a later step
// failed and the owner retried. The account is created once and every
// retry reuses it, first bringing it up to date with the form (the
// owner may have fixed the name or the email), while
// fleetService.submitFleetRequest upserts the fleet and its drivers. A
// new form (the screen mounted again) starts a new session.
//
// That covers a retry only once the server answered. When the answer to
// the registration itself was lost, nobody knows the account: 00863 gives
// it back to an identical request within 10 minutes, and the owner who
// corrects the name creates a second company. A form that passes a
// `requestId` registers it with that id (00793) instead, so every try, a
// corrected or a late one too, is the same company. The web does (TG-18);
// without one, as in the apps, nothing changes.
//
// The account is not flagged is_fleet_owner here: since 00418/00434
// only an admin can set that flag, so for any other user that update
// was a no-op that returned no error.
//
// buildFleetRequest turns what the form holds into the two requests,
// so every field the owner fills in is covered by a test: the city the
// form requires used to be dropped here without anyone noticing.
// ============================================================

import { CORPORATE_REQUEST_KEY_CONFLICT, corporateService } from './corporate.service';
import { fleetService } from './fleet.service';
import type { CorporateAccountStatus, FleetMemberInput } from '@tricigo/types';
import { normalizeCubanPhone } from '@tricigo/utils';
import { canAddFleetDrivers } from '@tricigo/utils/fleet/corporateScreen';

type AccountRequest = Parameters<typeof corporateService.registerAccount>[0];
type FleetRequest = Omit<Parameters<typeof fleetService.submitFleetRequest>[0], 'corporate_account_id'>;

/** The fleet request form as the owner filled it in. */
export interface FleetRequestFormValues {
  ownerUserId: string;
  ownerPhone: string;
  fleetName: string;
  taxId: string;
  city: string;
  responsibleName: string;
  responsibleEmail: string;
  vehicleTypes: string[];
  vehicleCount: string;
  /** Comma-separated, as typed. */
  zones: string;
  hoursStart: string;
  hoursEnd: string;
  ridesPerDay: string;
  /** The drivers the form counts as valid (name and phone filled in). */
  members: FleetMemberInput[];
}

/** The account and fleet requests submit() takes, trimmed, empty fields left out. */
export function buildFleetRequest(form: FleetRequestFormValues): { account: AccountRequest; fleet: FleetRequest } {
  const name = form.fleetName.trim();
  const responsible = form.responsibleName.trim();
  return {
    account: {
      name,
      contact_phone: form.ownerPhone,
      contact_email: form.responsibleEmail.trim() || undefined,
      tax_id: form.taxId.trim() || undefined,
      created_by: form.ownerUserId,
    },
    fleet: {
      name,
      city: form.city.trim() || undefined,
      vehicle_count_estimate: form.vehicleCount ? parseInt(form.vehicleCount, 10) : undefined,
      vehicle_types: form.vehicleTypes,
      operating_zones: form.zones
        .split(',')
        .map((z) => z.trim())
        .filter(Boolean),
      estimated_rides_per_day_per_vehicle: form.ridesPerDay ? parseInt(form.ridesPerDay, 10) : undefined,
      operating_hours_start: form.hoursStart.trim() || undefined,
      operating_hours_end: form.hoursEnd.trim() || undefined,
      notes: responsible ? `Responsable: ${responsible}` : undefined,
      members: form.members.map((m) => ({
        driver_name: m.driver_name.trim(),
        // E.164, or the driver who signs up with this number never links.
        driver_phone: normalizeCubanPhone(m.driver_phone),
        driver_email: m.driver_email?.trim() || undefined,
        driver_license_number: m.driver_license_number?.trim() || undefined,
        driver_id_number: m.driver_id_number?.trim() || undefined,
      })),
    },
  };
}

/** The id that names one request in the server, kept by whoever shows the form. */
export interface FleetRequestId {
  current(): string;
  /** The request of that id was already decided: this one is another. */
  renew(): string;
}

const contactOf = (account: AccountRequest) => ({
  name: account.name,
  contact_phone: account.contact_phone,
  contact_email: account.contact_email ?? null,
  tax_id: account.tax_id ?? null,
});

/**
 * The company of this request: the one the server has for its id, or a new one.
 * Asked on every try, so that one TriciGo rejected meanwhile is not used again.
 */
async function companyOf(requestId: FleetRequestId, account: AccountRequest): Promise<{ id: string; asTyped: boolean }> {
  const register = async (id: string) => {
    try {
      const kept = await corporateService.submitClientRequest({ ...account, request_id: id });
      const typed = contactOf(account);
      const asTyped = (Object.keys(typed) as (keyof typeof typed)[]).every((field) => (kept[field] ?? null) === typed[field]);
      return { id: kept.id, status: kept.status, asTyped };
    } catch (err) {
      if ((err as { code?: string } | null)?.code !== CORPORATE_REQUEST_KEY_CONFLICT) throw err;
      // It arrived before, with what the form said then.
      const kept = await corporateService.findClientRequestByKey(id);
      if (!kept) throw err;
      return { id: kept.account_id, status: kept.status as CorporateAccountStatus, asTyped: false };
    }
  };
  const company = await register(requestId.current());
  return canAddFleetDrivers(company.status) ? company : register(requestId.renew());
}

export function createFleetRequestSubmission(requestId?: FleetRequestId) {
  let accountId: string | null = null;

  return {
    /** The company of this request, once the server said which. */
    get accountId() {
      return accountId;
    },
    /** Answers the id of the company the fleet was saved on. */
    async submit(account: AccountRequest, fleet: FleetRequest): Promise<string> {
      const company = requestId
        ? await companyOf(requestId, account)
        : accountId
          ? { id: accountId, asTyped: false }
          : { id: (await corporateService.registerAccount(account)).id, asTyped: true };
      accountId = company.id;
      if (!company.asTyped) {
        // Goes through the corp-admin row registerAccount creates; without
        // it RLS makes this a no-op and the first values stay.
        await corporateService.updateAccount(accountId, contactOf(account));
      }
      await fleetService.submitFleetRequest({ ...fleet, corporate_account_id: accountId });
      return accountId;
    },
  };
}
