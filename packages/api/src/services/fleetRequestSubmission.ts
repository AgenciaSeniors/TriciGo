// ============================================================
// TriciGo — one fleet request form session
// corporate_accounts has no uniqueness on created_by, so a registration
// that runs twice leaves two companies. Every try of a request carries the
// same id, and the server keeps one request per id (00885): the company, the
// fleet and its drivers are saved together or not at all, and what arrived is
// never written again. So whatever happened to the try before (it failed, its
// answer was lost, the app was closed, the owner corrected something), the
// next one is either the first to arrive or learns that one had arrived.
//
// The id is stored before the first send, per account, with the rules of a
// company's request (corporate-request-key.ts): where it cannot be stored,
// nothing is sent. A request that TriciGo already decided against is over, so
// the next one gets another id.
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
import { sessionChangedError } from './corporate.service';
import { fleetService, type FleetRequestCompany, type FleetRequestDetails } from './fleet.service';
import type { FleetMemberInput } from '@tricigo/types';
import { normalizeCubanPhone } from '@tricigo/utils';
import { AppError } from '../errors';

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
export function buildFleetRequest(form: FleetRequestFormValues): { account: FleetRequestCompany; fleet: FleetRequestDetails } {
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

/**
 * One form. `store` is where the id lives (the phone's or the browser's), and
 * `lock` must cover everybody who uses it: processLock() in an app, webLocks()
 * in a browser, where tabs share the store.
 */
export function createFleetRequestSubmission(store: CorporateRequestKeyStore, lock: CorporateRequestKeyLock) {
  const keys = corporateRequestKeys(store, lock, (ownerId) => `tricigo:fleet-request:${ownerId}`);
  /** The form keeps its id from the first try, whatever happens to the stored one. */
  let requestId: string | undefined;
  let running: Promise<string> | null = null;

  const send = async (account: FleetRequestCompany, fleet: FleetRequestDetails): Promise<string> => {
    requestId = await keys.claim(account.created_by, requestId);
    let answer = await fleetService.submitFleetRequest(requestId, account, fleet);
    // Twice: the id another tab stored meanwhile can be over too.
    for (let left = 2; answer.status === 'over' && left > 0; left -= 1) {
      requestId = await keys.replace(account.created_by, requestId);
      answer = await fleetService.submitFleetRequest(requestId, account, fleet);
    }
    // Another tab, another screen of the app or a try whose answer was lost: with other data than now.
    if (answer.status !== 'sent') {
      throw new AppError('Esta solicitud ya había llegado. Corrige lo que falte en tu flota.', 'FLEET_REQUEST_ALREADY_SENT', 409);
    }
    return answer.account_id;
  };

  return {
    /**
     * Answers the id of the company. Throws FLEET_REQUEST_ALREADY_SENT when the server has this request with
     * other data: it stays as it arrived, and is corrected in the fleet. A second press meanwhile is the same try.
     */
    submit(account: FleetRequestCompany, fleet: FleetRequestDetails): Promise<string> {
      running ??= send(account, fleet)
        .catch((err) => {
          throw (err as { details?: unknown } | null)?.details === 'corporate_request_session_changed' ? sessionChangedError() : err;
        })
        .finally(() => { running = null; });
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
