// The driver assistant, La Piquera (TG-38): the four characters, and what each one opens with.
// The greeting is made here from the account, without asking the model anything.
import type { AssistantCharacter, AssistantFacts, AssistantMood, AssistantScreen, RiderAssistantCharacter } from '@tricigo/types';

/** In the order they stand in the street. Names and places are proper names: they are not translated. */
export const ASSISTANT_CHARACTERS: ReadonlyArray<{ id: AssistantCharacter; name: string; place: string }> = [
  { id: 'pancho', name: 'Pancho', place: 'La Habana Vieja' },
  { id: 'yani', name: 'Yani', place: 'Santa Clara' },
  { id: 'rafa', name: 'Rafa', place: 'Camagüey' },
  { id: 'mariela', name: 'Mariela', place: 'Santiago de Cuba' },
];
export const isAssistantCharacter = (value: unknown): value is AssistantCharacter =>
  ASSISTANT_CHARACTERS.some((character) => character.id === value);

/** The passenger assistant: the four who wait in La Parada, in the order they stand. */
export const RIDER_CHARACTERS: ReadonlyArray<{ id: RiderAssistantCharacter; name: string; place: string }> = [
  { id: 'nena', name: 'Nena', place: 'Matanzas' },
  { id: 'yoel', name: 'Yoel', place: 'Holguín' },
  { id: 'keyla', name: 'Keyla', place: 'Cienfuegos' },
  { id: 'chago', name: 'Chago', place: 'Viñales' },
];
export const isRiderCharacter = (value: unknown): value is RiderAssistantCharacter =>
  RIDER_CHARACTERS.some((character) => character.id === value);

export type AssistantHeadlineKind =
  | 'suspended' | 'rejected' | 'not_sent' | 'not_sent_ready' | 'document_rejected' | 'document_missing' | 'under_review'
  | 'vehicle_rejected' | 'vehicle_in_review' | 'wallet_frozen' | 'balance_short' | 'paused' | 'offline' | 'no_alerts' | 'last_trip' | 'ready' | 'unknown';

/** Questions with one tap (`driver:assistant.ask_<key>`). */
export type AssistantQuestionKey =
  | 'why_suspended' | 'why_rejected' | 'which_documents' | 'how_photo' | 'how_long' | 'how_commission'
  | 'why_no_trips' | 'how_recharge' | 'how_pause' | 'last_movement' | 'my_rating' | 'charge_problem';

export interface AssistantHeadline {
  /** `driver:assistant.headline_<kind>` */
  kind: AssistantHeadlineKind;
  mood: AssistantMood;
  /** Document types to name, for the texts that need them. */
  documents: string[];
  /** Numbers for the text: TriciCoin, minutes, or what a trip left. */
  amount: number | null;
  /** How that trip was paid: `amount` is read in its currency (driverRideAmount). */
  payment: string | null;
  /** What the team wrote. */
  reason: string | null;
  /** The main button: a screen, the registration, a person, or a review. */
  action: AssistantScreen | 'registration' | 'ticket' | 'review' | null;
  questions: AssistantQuestionKey[];
}

const DAY_MS = 24 * 60 * 60 * 1000;

/** The one thing worth saying first, in the order a driver has to solve it. */
export function assistantHeadline(facts: Partial<AssistantFacts>, now: number = Date.now()): AssistantHeadline {
  const { approval, balance, trips, reputation } = facts;
  const say = (kind: AssistantHeadlineKind, mood: AssistantMood, action: AssistantHeadline['action'], questions: AssistantQuestionKey[],
    extra: Partial<Pick<AssistantHeadline, 'documents' | 'amount' | 'payment' | 'reason'>> = {}): AssistantHeadline =>
    ({ kind, mood, action, questions, documents: [], amount: null, payment: null, reason: null, ...extra });

  if (!approval) return say('unknown', 'normal', null, ['why_no_trips', 'how_recharge', 'how_commission']);
  const rejected = Object.keys(approval.rejected ?? {});
  const missing = approval.missing ?? [];

  if (approval.status === 'suspended') return say('suspended', 'serious', 'ticket', ['why_suspended', 'charge_problem'], { reason: approval.reason });
  if (approval.status === 'rejected') {
    return say('rejected', 'serious', 'documents', ['why_rejected', 'how_photo'],
      { reason: approval.reason ?? (rejected.length ? approval.rejected[rejected[0]!] ?? null : null), documents: rejected });
  }
  if (approval.status === 'pending_verification') {
    return missing.length ? say('not_sent', 'normal', 'registration', ['which_documents', 'how_photo', 'how_commission'], { documents: missing })
      : say('not_sent_ready', 'normal', 'registration', ['how_long', 'how_commission', 'why_no_trips']);
  }
  if (rejected.length) {
    return say('document_rejected', 'serious', 'documents', ['how_photo', 'which_documents'], { documents: rejected, reason: approval.rejected[rejected[0]!] ?? null });
  }
  if (missing.length) return say('document_missing', 'normal', 'documents', ['how_photo', 'which_documents', 'how_long'], { documents: missing });
  if (approval.status === 'under_review') {
    return say('under_review', 'normal', approval.canRequestReview ? 'review' : null, ['how_long', 'how_commission', 'how_recharge']);
  }
  if (approval.vehicle?.review === 'rejected') return say('vehicle_rejected', 'serious', 'vehicles', ['how_photo', 'which_documents'], { reason: approval.vehicle.reason });
  // Without an approved vehicle nobody goes online: there is nothing to top up for yet.
  if (approval.vehicle?.review === 'pending') return say('vehicle_in_review', 'normal', null, ['how_long', 'how_commission', 'how_recharge']);
  if (balance?.frozen) return say('wallet_frozen', 'serious', 'ticket', ['last_movement', 'charge_problem']);
  if (balance?.sufficient === false && balance.commissionTriciCoin !== null) {
    return say('balance_short', 'serious', 'recharge', ['how_recharge', 'how_commission', 'last_movement'],
      { amount: balance.commissionTriciCoin - balance.balanceTriciCoin });
  }
  if (reputation && reputation.pauseMinutesLeft > 0) return say('paused', 'serious', null, ['how_pause', 'my_rating'], { amount: reputation.pauseMinutesLeft });
  if (trips && !trips.online) return say('offline', 'normal', 'connect', ['why_no_trips', 'last_movement', 'my_rating']);

  // Good news only for who was read, and has nothing in the way. What it is, the answer says.
  const warnings = trips?.warnings ?? [];
  if (!trips || trips.blockers.length || warnings.some((warning) => warning !== 'alerts')) return say('unknown', 'normal', null, ['why_no_trips', 'last_movement', 'my_rating']);
  if (warnings.length) return say('no_alerts', 'normal', null, ['why_no_trips', 'last_movement', 'my_rating']);

  const last = trips.rides?.[0];
  if (last?.status === 'completed' && typeof last.netTriciCoin === 'number' && now - Date.parse(last.at) < DAY_MS) {
    return say('last_trip', 'glad', null, ['last_movement', 'why_no_trips', 'my_rating'], { amount: last.netTriciCoin, payment: last.payment });
  }
  return say('ready', 'glad', null, ['why_no_trips', 'last_movement', 'my_rating']);
}
