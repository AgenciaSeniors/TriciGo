// ============================================================
// TriciGo — one fleet request form session
// corporate_accounts has no uniqueness on created_by, so a registration
// that runs twice leaves two companies. Every try of a request carries the
// same id, and the server gives the same company back for it (00793): also
// when the answer was lost and nobody knows the company, when the owner
// corrects the name before trying again, or after the app was closed half
// way. The company is brought up to date with the form, and
// fleetService.submitFleetRequest upserts the fleet and its drivers.
//
// The id is stored before the first send, per account, with the rules of a
// company's request (corporate-request-key.ts): where it cannot be stored,
// nothing is sent. A request that TriciGo already rejected is over, so the
// next one gets another id.
//
// Everything a try writes is written over by the next one, except the
// drivers: they go last, in one statement, and are only ever added. So a
// company that already has them was sent whole, and nothing of it is written
// again: a correction would be confirmed and not saved. It is the request of
// this form when its answer was the one that was lost, and then it must send
// the same (`unanswered`); otherwise another tab, or another screen of the
// app, sent it first, and the owner corrects it in the fleet.
//
// The account is not flagged is_fleet_owner here: since 00418/00434
// only an admin can set that flag, so for any other user that update
// was a no-op that returned no error.
//
// buildFleetRequest turns what the form holds into the two requests,
// so every field the owner fills in is covered by a test: the city the
// form requires used to be dropped here without anyone noticing.
// ============================================================

import { corporateRequestKeys, type CorporateRequestKeyLock, type CorporateRequestKeyStore } from './corporate-request-key';
import { CORPORATE_REQUEST_KEY_CONFLICT, corporateService } from './corporate.service';
import { fleetService } from './fleet.service';
import type { CorporateAccountStatus, FleetMemberInput } from '@tricigo/types';
import { normalizeCubanPhone } from '@tricigo/utils';
import { AppError } from '../errors';
import { canAddFleetDrivers } from '@tricigo/utils/fleet/corporateScreen';

type AccountRequest = Pick<
  Parameters<typeof corporateService.submitClientRequest>[0],
  'name' | 'contact_phone' | 'contact_email' | 'tax_id' | 'created_by'
>;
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

const contactOf = (account: AccountRequest) => ({
  name: account.name,
  contact_phone: account.contact_phone,
  contact_email: account.contact_email ?? null,
  tax_id: account.tax_id ?? null,
});

/** The company the server has for this id, made now if it had none. */
async function companyOf(
  requestId: string,
  account: AccountRequest,
): Promise<{ id: string; status: CorporateAccountStatus; asTyped: boolean }> {
  try {
    const kept = await corporateService.submitClientRequest({ ...account, request_id: requestId });
    const typed = contactOf(account);
    const asTyped = (Object.keys(typed) as (keyof typeof typed)[]).every((field) => (kept[field] ?? null) === typed[field]);
    return { id: kept.id, status: kept.status, asTyped };
  } catch (err) {
    if ((err as { code?: string } | null)?.code !== CORPORATE_REQUEST_KEY_CONFLICT) throw err;
    // It arrived before, with what the form said then.
    const kept = await corporateService.findClientRequestByKey(requestId);
    if (!kept) throw err;
    return { id: kept.account_id, status: kept.status as CorporateAccountStatus, asTyped: false };
  }
}

/**
 * One form. `store` is where the id lives (the phone's or the browser's), and
 * `lock` must cover everybody who uses it: processLock() in an app, webLocks()
 * in a browser, where tabs share the store.
 */
export function createFleetRequestSubmission(store: CorporateRequestKeyStore, lock: CorporateRequestKeyLock) {
  const keys = corporateRequestKeys(store, lock, (ownerId) => `tricigo:fleet-request:${ownerId}`);
  let accountId: string | null = null;
  /** The form keeps its id from the first try, whatever happens to the stored one. */
  let requestId: string | undefined;
  /** What was sent, while nobody knows whether its drivers were saved. */
  let unanswered: string | null = null;
  let running: Promise<string> | null = null;

  const send = async (account: AccountRequest, fleet: FleetRequest): Promise<string> => {
    const ownerId = account.created_by;
    requestId = await keys.claim(ownerId, requestId);
    let company = await companyOf(requestId, account);
    if (!canAddFleetDrivers(company.status)) {
      requestId = await keys.replace(ownerId, requestId);
      company = await companyOf(requestId, account);
    }

    const said = JSON.stringify([account, fleet]);
    const sentBefore = await fleetService.hasDrivers(company.id);
    const mine = unanswered === said;
    unanswered = null;
    if (sentBefore && !mine) {
      accountId = null;
      throw new AppError('Esta solicitud ya había llegado. Corrige lo que falte en tu flota.', 'FLEET_REQUEST_ALREADY_SENT', 409);
    }
    accountId = company.id;
    if (sentBefore) return company.id;

    if (!company.asTyped) {
      // Goes through the corp-admin row of the registration; without it RLS
      // makes this a no-op and the first values stay.
      await corporateService.updateAccount(company.id, contactOf(account));
    }
    try {
      await fleetService.submitFleetRequest({ ...fleet, corporate_account_id: company.id });
    } catch (err) {
      if ((err as { code?: string } | null)?.code === 'FLEET_ANSWER_LOST') unanswered = said;
      throw err;
    }
    return company.id;
  };

  return {
    /** The company whose fleet this form is saving, once the server said which. */
    get accountId() {
      return accountId;
    },
    /** Nobody knows whether the last try was saved: until it is, the form sends the same and nothing in it changes. */
    get unanswered() {
      return unanswered !== null;
    },
    /** Answers the id of the company the fleet was saved on. A second press meanwhile is the same try. */
    submit(account: AccountRequest, fleet: FleetRequest): Promise<string> {
      // One form at a time: two that ask together whether the drivers are there would both send theirs.
      running ??= lock.run(`tricigo:fleet-request-send:${account.created_by}`, () => send(account, fleet)).finally(() => { running = null; });
      return running;
    },
    /**
     * Drops the stored id, once the request was sent whole. Not where another
     * form of the same account can still be open, as in the tabs of a browser:
     * it would send a second request with an id of its own. A stored id that
     * stays does no harm.
     */
    async forget(ownerId: string): Promise<void> {
      if (requestId) await keys.clear(ownerId, requestId);
    },
  };
}
