// ============================================================
// TriciGo — Offline Mutation Registration
// Registers key mutation handlers for offline queueing.
// ============================================================

import { executeOrQueue, getPendingMutations, registerOfflineMutation } from './offlineQueue';
import { rideService } from '../services/ride.service';
import { driverService } from '../services/driver.service';
import { reviewService } from '../services/review.service';
import { incidentService } from '../services/incident.service';
import { supportService } from '../services/support.service';
import { newCorporateRequestId as newUuid } from '../services/corporate-request-key';
import { createTicketSchema, submitReviewSchema, validate } from '../schemas';

type ReviewParams = Parameters<typeof reviewService.submitReview>[0];
type TicketParams = Parameters<typeof supportService.createTicket>[0];
/** 'sent': the server has it. 'queued': it is on this phone and goes out when there is a connection. */
export type Delivery = 'sent' | 'queued';
const REVIEW = 'review.submit';

let registered = false;

/**
 * Register all critical mutation handlers for offline support.
 * Call this once during app initialization (after initOfflineQueue).
 */
export function registerAllOfflineMutations() {
  if (registered) return;
  registered = true;

  registerOfflineMutation('ride.cancel', async (...args: unknown[]) => {
    const [rideId, userId, reason] = args as [string, string?, string?];
    await rideService.cancelRide(rideId, userId, reason);
  });

  // G2 — a trip completed while the driver was offline (after the in-line
  // retries exhausted). completeRide / complete_ride_and_pay is idempotent
  // (BUG-263 recovery), so replaying on reconnect is safe: if the server
  // already completed it, the RPC's guard short-circuits cleanly.
  registerOfflineMutation('ride.complete', async (...args: unknown[]) => {
    const [params] = args as [Parameters<typeof driverService.completeRide>[0]];
    await driverService.completeRide(params);
  });

  registerOfflineMutation(REVIEW, async (...args: unknown[]) => {
    const [params] = args as [ReviewParams];
    await reviewService.submitReview(params);
  }, {
    owner: (...args) => (args[0] as ReviewParams | undefined)?.reviewer_id,
    // One rating per ride and account, as on the server: the first one counts.
    key: (...args) => (args[0] as ReviewParams | undefined)?.ride_id,
  });

  registerOfflineMutation('incident.sos', async (...args: unknown[]) => {
    const [params] = args as [Parameters<typeof incidentService.createSOSReport>[0]];
    await incidentService.createSOSReport(params);
  });

  registerOfflineMutation('support.createTicket', async (...args: unknown[]) => {
    const [params] = args as [TicketParams];
    await supportService.createTicket(params);
  }, {
    owner: (...args) => (args[0] as TicketParams | undefined)?.user_id,
    // Without a fixed id, sending it again after a lost answer would open a second ticket.
    complete: (...args) => {
      const ticket = args[0] as TicketParams;
      return ticket.id ? undefined : [{ ...ticket, id: newUuid() }];
    },
  });
}

async function sendOrQueue(action: string, params: unknown): Promise<Delivery | 'already'> {
  registerAllOfflineMutations();
  const { executed, already } = await executeOrQueue(action, params);
  return executed ? 'sent' : already ? 'already' : 'queued';
}

/**
 * Send a rating now, or keep it on the phone and send it later (TG-334). 'already': this person
 * has a rating of this ride waiting or on its way, and that one counts.
 * Throws when it is not valid, the server rejected it or the phone could not keep it.
 */
export async function sendReviewOrQueue(params: ReviewParams): Promise<Delivery | 'already'> {
  // Before it is kept: what the server will never take must not wait on the phone.
  validate(submitReviewSchema, params);
  return sendOrQueue(REVIEW, params);
}

/** This person's rating of the ride is waiting on the phone. Not one that failed: that can be written again. */
export function isReviewKept(rideId: string | null | undefined, reviewerId: string | null | undefined): boolean {
  return getPendingMutations().some(({ action, params }) => {
    const review = params[0] as ReviewParams | undefined;
    return action === REVIEW && review?.ride_id === rideId && review?.reviewer_id === reviewerId;
  });
}

/** The last ticket that was neither sent nor kept, with the id it went out with. */
let unsentTicket: { content: string; id: string } | null = null;

/**
 * Open a support ticket now, or keep it on the phone and open it later (TG-334).
 * The id is chosen here, before the first request: if that one was saved and its
 * answer got lost, the repeated one finds the ticket instead of opening another.
 * Throws when the server rejected it or the phone could not keep it.
 *
 * After a throw the form stays open, and the first request may have been saved
 * all the same: the same ticket goes out again with the same id. A ticket that
 * was edited in between is another one. With the id of the first, the server
 * would keep the old text and the new one would be lost without a word.
 */
export async function sendTicketOrQueue(params: Omit<TicketParams, 'id'>): Promise<Delivery> {
  validate(createTicketSchema, params);
  const content = JSON.stringify(params);
  const id = unsentTicket?.content === content ? unsentTicket.id : newUuid();
  unsentTicket = { content, id };
  const delivery = await sendOrQueue('support.createTicket', { ...params, id });
  if (unsentTicket?.id === id) unsentTicket = null;
  // A ticket is never 'already' there: each one has its own id.
  return delivery === 'sent' ? 'sent' : 'queued';
}
