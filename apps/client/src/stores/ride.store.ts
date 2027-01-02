import type { GuestRideContact } from '@tricigo/utils';
import { create } from 'zustand';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Notifications from 'expo-notifications';
import type {
  Ride,
  RideWithDriver,
  RideSplit,
  FareEstimate,
  ServiceTypeSlug,
  PaymentMethod,
  RidePreferences,
  PackageCategory,
  VehicleType,
  SearchingDriverPresence,
  DriverAcceptedBroadcast,
} from '@tricigo/types';
import type { GeoPoint } from '@tricigo/utils';
import type { SignupPromotion } from '@tricigo/api';
import type { RideWithRedispatch } from '@tricigo/api/services/ride';
import { mergeRideDetail, rideVehicleKey, withoutVehicle } from '@tricigo/api/rideDetail';
import { logger, deliveryVehicleToSlug, discountBaseCup, estimateForRideMode } from '@tricigo/utils';
import { RIDE_CONFIG } from '@/config/ride';
import { newerReading, type PositionReading } from '@/lib/positionReading';
import { clearDriverPositionCache } from '@/services/driverPositionCache';
import { createSplitReader, reconcileSplit, upsertSplit, withConfirmedTip, type SplitsRead } from './rideSplits';

export type RideFlowStep =
  | 'idle'
  | 'selecting'
  | 'searching'
  | 'active'
  | 'completed';

export interface LocationDraft {
  address: string;
  location: GeoPoint;
  /** Rider's note for the driver at this endpoint (00578): "#302 apto 4,
   *  edificio azul, tocar el timbre". Travels with the endpoint (a swap
   *  moves it with its address) and is cleared by a fresh selection. */
  notes?: string;
  /** The point came from a street or a zone and nobody has looked at it on the map yet (00537): the
   *  booking opens its picker first. Another selection, or that picker, takes the mark away. */
  unconfirmed?: 'pin' | 'zone';
  /** The booking in which the rider chose or confirmed this point. Travels with it when swapped. */
  chosenFor?: number;
}

interface WaypointDraft {
  address: string;
  location: GeoPoint | null;
}

interface DeliveryDraft {
  packageDescription: string;
  recipientName: string;
  recipientPhone: string;
  estimatedWeightKg: string;
  specialInstructions: string;
  packageCategory: PackageCategory | null;
  packageLengthCm: string;
  packageWidthCm: string;
  packageHeightCm: string;
  clientAccompanies: boolean;
  deliveryVehicleType: VehicleType | null;
}

const defaultDelivery: DeliveryDraft = {
  packageDescription: '',
  recipientName: '',
  recipientPhone: '',
  estimatedWeightKg: '',
  specialInstructions: '',
  packageCategory: null,
  packageLengthCm: '',
  packageWidthCm: '',
  packageHeightCm: '',
  clientAccompanies: false,
  // Mensajería: vehículo por defecto = moto (como la web) → la tarjeta muestra
  // el precio al instante; el rider puede cambiar a triciclo/auto. Solo se usa
  // en mensajería (en viajes de pasajero deliveryVehicleType se ignora).
  deliveryVehicleType: 'moto',
};

interface RideRequestDraft {
  bookingId: number;
  guest: GuestRideContact | null;
  pickup: LocationDraft | null;
  dropoff: LocationDraft | null;
  serviceType: ServiceTypeSlug;
  /** TG-106: the rider (or an entry point that names a vehicle) picked
   *  `serviceType` for this trip, so the default (last used, else cheapest)
   *  must not replace it. */
  serviceTypeChosen: boolean;
  paymentMethod: PaymentMethod;
  /** The rider picked `paymentMethod` for this trip, so the Settings default
   *  (which can load after the draft exists) must not replace it. */
  paymentMethodChosen: boolean;
  /** What the rider pays with when the ride is theirs. The same as `paymentMethod` unless a company pays. */
  ownPaymentMethod: PaymentMethod;
  scheduledAt: Date | null;
  delivery: DeliveryDraft;
  waypoints: WaypointDraft[];
  /** The company that pays this ride; null when the rider does. Its name stays with it, so whatever
   *  happens to the list of companies the sheet can always say who pays (TG-486). */
  corporateAccount: { id: string; name: string } | null;
  insuranceSelected: boolean;
  ridePreferences: RidePreferences;
  passengerCount: number;
  /** "Compartir viaje": rider lets the driver fill empty seats (triciclo only). */
  shareRide: boolean;
  walletRatio: number;
}

let bookingSeq = 0;
const defaultDraft: RideRequestDraft = {
  bookingId: ++bookingSeq,
  guest: null,
  pickup: null,
  dropoff: null,
  serviceType: 'triciclo_basico',
  serviceTypeChosen: false,
  paymentMethod: 'cash',
  paymentMethodChosen: false,
  ownPaymentMethod: 'cash',
  scheduledAt: null,
  delivery: { ...defaultDelivery },
  waypoints: [],
  corporateAccount: null,
  insuranceSelected: false,
  ridePreferences: {},
  passengerCount: 1,
  shareRide: false,
  walletRatio: 0.5,
};

/** The methods Settings offers as a default (profile/settings.tsx). */
const DEFAULT_PAYMENT_METHODS: readonly PaymentMethod[] = ['cash', 'tricicoin', 'mixed'];

function toDefaultPaymentMethod(method: string | null | undefined): PaymentMethod {
  return DEFAULT_PAYMENT_METHODS.find((m) => m === method) ?? 'cash';
}

/** A fresh draft, paid the way the rider chose in Settings. */
function freshDraft(defaultPaymentMethod: PaymentMethod): RideRequestDraft {
  return { ...defaultDraft, bookingId: ++bookingSeq, paymentMethod: defaultPaymentMethod, ownPaymentMethod: defaultPaymentMethod };
}

/** The same draft, paid by the rider. */
function paidByRider(draft: RideRequestDraft): RideRequestDraft {
  return draft.corporateAccount ? { ...draft, corporateAccount: null, paymentMethod: draft.ownPaymentMethod } : draft;
}

/** The vehicle whose price the booking shows and charges: a delivery has its vehicle's. */
export function selectedFareSlug(draft: Pick<RideRequestDraft, 'serviceType' | 'delivery'>): ServiceTypeSlug {
  return draft.serviceType === 'mensajeria' && draft.delivery.deliveryVehicleType
    ? deliveryVehicleToSlug(draft.delivery.deliveryVehicleType)
    : draft.serviceType;
}

/**
 * The price of the selected vehicle, or null. A delivery keeps its vehicle's
 * price: it reads its own copy of the quote, without the zone minimum (00725).
 */
export function selectedFareOf(s: {
  draft: Pick<RideRequestDraft, 'serviceType' | 'delivery'>;
  allFareEstimates: Partial<Record<ServiceTypeSlug, FareEstimate>> | null;
}): FareEstimate | null {
  return estimateForRideMode(s.allFareEstimates?.[selectedFareSlug(s.draft)], s.draft.serviceType === 'mensajeria') ?? null;
}

/** The stops that count for the price: the ones with a place chosen. */
export function pricedStops(draft: Pick<RideRequestDraft, 'waypoints'>): GeoPoint[] {
  return draft.waypoints.flatMap((w) => (w.location && w.address !== '' ? [w.location] : []));
}

/** The trip a price belongs to: pickup, stops, destination and, for a ride booked for later, its
 *  hour (each time band has its price, TG-90). Same text, same trip. */
export function fareRouteOf(draft: Pick<RideRequestDraft, 'pickup' | 'dropoff' | 'waypoints' | 'scheduledAt'>): string {
  const route = [draft.pickup?.location, ...pricedStops(draft), draft.dropoff?.location]
    .map((p) => (p ? `${p.latitude},${p.longitude}` : ''))
    .join('|');
  return draft.scheduledAt ? `${route}@${draft.scheduledAt.getTime()}` : route;
}

/** No price, neither shown nor on its way. */
const NO_FARES = {
  fareEstimate: null,
  fareEstimatedAt: null,
  allFareEstimates: null,
  farePricedAt: {} as Partial<Record<ServiceTypeSlug, number>>,
  pendingFares: [] as ServiceTypeSlug[],
};

/**
 * A draft whose trip may have changed. A price never outlives the trip it was
 * computed for (TG-79): another pickup, stop, destination or hour drops every
 * vehicle's price in the same update, so none of them can be requested.
 */
function withTrip(s: RideState, draft: RideRequestDraft): Partial<RideState> {
  return fareRouteOf(draft) === fareRouteOf(s.draft) ? { draft } : { draft, ...NO_FARES };
}

/**
 * A draft whose vehicle may have changed. `fareEstimate` is the selected
 * vehicle's price or nothing, never the previous vehicle's, and it is as old as
 * the moment it was computed, not as the tap that chose it (TG-79).
 */
function withVehicle(s: RideState, draft: RideRequestDraft): Partial<RideState> {
  const slug = selectedFareSlug(draft);
  const fareEstimate = selectedFareOf({ draft, allFareEstimates: s.allFareEstimates });
  return { draft, fareEstimate, fareEstimatedAt: fareEstimate ? s.farePricedAt[slug] ?? null : null };
}

/** The price of the selected vehicle is still on its way. The others may be too, or not (TG-79). */
export function isSelectedFarePending(s: Pick<RideState, 'draft' | 'pendingFares'>): boolean {
  return s.pendingFares.includes(selectedFareSlug(s.draft));
}

interface PromoResult {
  valid: boolean;
  discountAmount: number;
  promotionId?: string;
  error?: string;
  /** The fare the answer was asked for (promoFareOf). Read the result with promoResultOf. */
  fareCup?: number;
}

/**
 * The fare a promo code is validated against and its result belongs to: the one
 * of the vehicle on screen, without the stops (00633). 0 when there is none.
 */
export function promoFareOf(s: Pick<RideState, 'draft' | 'allFareEstimates' | 'fareEstimate'>): number {
  // TG-106: a delivery is priced on its vehicle. Without one there is no price
  // to put a code on; the flat mensajería fare is no vehicle's.
  if (s.draft.serviceType === 'mensajeria' && !s.draft.delivery.deliveryVehicleType) return 0;
  return discountBaseCup(selectedFareOf(s) ?? s.fareEstimate);
}

/**
 * Who put the code in the field (TG-84). Set by the action that writes the field, never deduced
 * from an equal text: the home, the sign-up promotion, a link (or a promo card the rider tapped),
 * a code carried from a canceled ride, or the rider's typing. An empty 'typed' field is one the
 * rider emptied: nothing fills it in again in that booking. 'replacement' is the empty field of the
 * Moto that takes the place of a ride: the home does not fill it in, the sign-up promotion does.
 */
export type PromoOrigin = 'home' | 'signup' | 'link' | 'carried' | 'typed' | 'replacement';

/**
 * The code in the field. `id` changes with every write, also one with the same text: an answer
 * asked for another entry is not this one's. `origin: null` is a booking's field nobody wrote yet,
 * the only one the home may fill in. `autoCheck`: the sheet may check it by itself. The last answer
 * decides: an accepted code is checked again on another price, and one that was refused or could not
 * be checked waits for a tap; a vehicle, payment or destination change, or opening the sheet, gives
 * nothing back. `tapped`: the rider tapped "Aplicar" on it, so a refusal is said and not hidden;
 * `taps`: how many times, because each one asks again what a ride on its way was confirmed with.
 * `checkFailed` (TG-467): a check nobody tapped for got no answer, so the code is in the field with
 * no discount. It belongs to this entry only, and any answer about it takes it away.
 */
export interface PromoEntry {
  id: number;
  origin: PromoOrigin | null;
  autoCheck: boolean;
  tapped: boolean;
  taps: number;
  /** What it took off before the map covered the sheet, until it is answered about again. 0: nothing. */
  beforeMap: number;
  checkFailed: boolean;
}

/**
 * Whether this is the rider's first booking, from the home's read of the ride history (TG-84):
 * `empty` only after a read that returned a list with no completed ride. Pending and failed reads
 * prove nothing.
 */
export type FirstBookingProof = 'pending' | 'failed' | 'empty' | 'completed';

let promoEntrySeq = 0;
let motoReplacementSeq = 0;
function newPromoEntry(origin: PromoOrigin | null): PromoEntry {
  return { id: ++promoEntrySeq, origin, autoCheck: true, tapped: false, taps: 0, beforeMap: 0, checkFailed: false };
}

/** A new code in the field: no answer about it, and no check of an earlier one counts for it. */
function writePromoField(code: string, origin: PromoOrigin | null) {
  return { promoCode: code, promoResult: null, promoEntry: newPromoEntry(origin) };
}

/**
 * The code the home put in the field, while nothing proves now that it may count: the sign-up
 * promotion that goes before it is not known, or the history does not prove a first booking.
 * It is not checked by itself, gives no discount and is not sent with the ride.
 */
export function promoCodeHeld(s: Pick<RideState, 'promoEntry' | 'signupPromoKnown' | 'homeHistory'>): boolean {
  return s.promoEntry.origin === 'home' && (!s.signupPromoKnown || s.homeHistory.proof !== 'empty');
}

/**
 * The code in the field is the home's and nobody asked for it with a tap: the sheet put it there, and
 * the sheet answers for its use. It goes with a ride only when it is known that it takes something off.
 */
export function promoIsAutomatic(s: Pick<RideState, 'promoEntry'>): boolean {
  return s.promoEntry.origin === 'home' && !s.promoEntry.tapped;
}

/** A refusal (or failure) answered for a fare: it holds at any fare and stays until the code changes. */
export function isLastingPromoRefusal(r: PromoResult | null): boolean {
  return !!r && !r.valid && r.fareCup != null;
}

/**
 * The answer about the code in the field that counts now, for the screen and the
 * request. A discount counts only on the fare it was computed from (TG-84): the
 * trip is priced again every 60 s. A rejection is about the code and the rider,
 * so it holds at any fare. The code and the booking need no check here: another
 * code or another booking clears the result. A code of the home on hold gives no
 * discount, but what a tap answered about it stays on screen.
 */
export function promoResultOf(
  s: Pick<RideState, 'draft' | 'allFareEstimates' | 'fareEstimate' | 'promoResult' | 'promoEntry' | 'signupPromoKnown' | 'homeHistory'>,
): PromoResult | null {
  const r = s.promoResult;
  if (!r) return null;
  return r.valid && (promoCodeHeld(s) || r.fareCup !== promoFareOf(s)) ? null : r;
}

/**
 * The code took something off before the map covered the booking sheet, which is built again when the map
 * closes. Once there is a price it is checked again by itself, and no ride goes meanwhile (TG-355).
 */
export function promoToCheckAgain(
  s: Pick<RideState, 'draft' | 'allFareEstimates' | 'fareEstimate' | 'promoResult' | 'promoEntry' | 'signupPromoKnown' | 'homeHistory'>,
): boolean {
  return !s.draft.corporateAccount && s.promoEntry.beforeMap > 0 && s.promoEntry.autoCheck && !promoCodeHeld(s) && promoFareOf(s) > 0 && !promoResultOf(s);
}

/**
 * No ride goes while a code is being checked, or is about to be: its discount could be lost. One a company
 * pays carries no code, so it does not wait for that answer (TG-486).
 */
export function promoHoldsRequest(s: Parameters<typeof promoToCheckAgain>[0] & Pick<RideState, 'promoValidating'>): boolean {
  return !s.draft.corporateAccount && (s.promoValidating || promoToCheckAgain(s));
}

/**
 * The code in the field could not be checked by itself and nothing answered about it since
 * (TG-467): the sheet says so next to the price, and a tap on "Aplicar" tries again.
 */
export function promoCheckFailedOf(
  s: Pick<RideState, 'promoCode' | 'promoResult' | 'promoEntry' | 'signupPromoKnown' | 'homeHistory'>,
): boolean {
  return s.promoEntry.checkFailed && !s.promoResult && !!s.promoCode.trim() && !promoCodeHeld(s);
}

function rideTimestampMicros(at: string | null | undefined): number {
  if (!at) return NaN;
  const fraction = /\.(\d+)/.exec(at)?.[1] ?? '';
  return Date.parse(at) * 1000 + Number(fraction.padEnd(6, '0').slice(3, 6));
}

/** Both server clocks matter: neither a lower row version nor an older timestamp can land. */
function isOlderRide(incoming: Ride, held: Ride): boolean {
  return (incoming.version != null && held.version != null && incoming.version < held.version)
    || rideTimestampMicros(incoming.updated_at) < rideTimestampMicros(held.updated_at);
}

interface RideState {
  flowStep: RideFlowStep;
  draft: RideRequestDraft;
  fareEstimate: FareEstimate | null;
  fareEstimatedAt: number | null;
  activeRide: RideWithRedispatch | null;
  guestRidesEnabled: boolean;
  trackingRideSlots: boolean;
  activeRidesById: Record<string, Ride>;
  pendingReviewsById: Record<string, Ride>;
  /** Rides whose rating the rider gave or closed in this session: a late read never queues them again. */
  closedReviewIds: Record<string, true>;
  selectedRideId: string | null;
  bookingStep: 'selecting' | null;
  motoReplacement: { id: number; guestRequired: boolean; pausedBooking: PausedBooking | null } | null;
  /** `stops`: the replaced ride's own stops, read from the server (the draft may be another booking). */
  startMotoReplacement: (ride: Ride, stops?: RideRequestDraft['waypoints'], chosenPickup?: boolean) => void;
  finishMotoReplacement: () => void;
  setGuestContact: (guest: GuestRideContact | null) => void;
  replaceActiveRides: (rides: Record<string, Ride>) => void;
  queueRideReview: (ride: Ride) => void;
  selectRide: (rideId: string) => void;
  dismissRide: (rideId: string) => void;
  resumeBooking: () => void;
  rideWithDriver: RideWithDriver | null;
  isLoading: boolean;
  /** Vehicles whose price for the current route is still on its way (TG-79).
   *  For the selected one, `isSelectedFarePending`. */
  pendingFares: ServiceTypeSlug[];
  /** When each price of `allFareEstimates` was computed. */
  farePricedAt: Partial<Record<ServiceTypeSlug, number>>;
  error: string | null;
  /** Stable classification, independent of the language used for the message. */
  errorCode: string | null;

  // Pre-fetched pickup from GPS on app launch
  prefetchedPickup: LocationDraft | null;
  /** TG-355: the newest position the app asked for. It never becomes the pickup: it only tells
   *  whether the rider is still where the app wrote it (pickupNeedsConfirmation). */
  latestPosition: PositionReading | null;

  /** `customer_profiles.default_payment_method`, the Settings choice. Every
   *  new draft starts with it. Account-level, so draft resets keep it. */
  defaultPaymentMethod: PaymentMethod;

  // Promo state
  promoCode: string;
  /** The last answer about the code in the field. What counts now is promoResultOf. */
  promoResult: PromoResult | null;
  /** Changes with each new booking: an answer asked for in an earlier one is not this one's. */
  promoBooking: number;
  /** Owned by the pending validation, across mounts and draft resets. */
  promoValidating: boolean;
  /** Who wrote the code in the field, and whether the sheet may still check it by itself. */
  promoEntry: PromoEntry;
  /** The home's proof of a first booking, for the account it was read for. */
  homeHistory: { userId: string | null; proof: FirstBookingProof };
  /**
   * 00665: the promotion of the user's signup code, as the server would apply
   * it now. Account-level, so draft resets keep it; the booking sheet reloads
   * it each time it opens.
   */
  signupPromo: SignupPromotion | null;
  /**
   * Whether this opening of the sheet knows if there is one (useSignupPromotion).
   * While it does not (on its way, or a read that failed), the code the home filled
   * in stays in the field but neither counts nor is checked (TG-84): a ride with
   * another code goes without the sign-up promotion.
   */
  signupPromoKnown: boolean;

  /** TG-486: why the company asked to pay the ride of this fare did not. Only about that company. */
  corporateRefusal: { accountId: string; code: string; fareCup: number } | null;
  /** The companies the server said ask for their rides from their own page (corporate_pilot_only). */
  corporatePilotIds: string[];

  // Multi-type fare estimates for comparison UI
  allFareEstimates: Partial<Record<ServiceTypeSlug, FareEstimate>> | null;

  // Fare splitting
  splits: RideSplit[];
  /** The last read of `splits` that landed, or null when this list was not read. */
  splitsRead: SplitsRead | null;

  // ── Interactive searching state ──
  searchingDrivers: SearchingDriverPresence[];
  acceptedDriverBroadcast: DriverAcceptedBroadcast | null;
  isAcceptAnimating: boolean;

  // ── Rating reminder ──
  ratingReminderId: string | null;

  setFlowStep: (step: RideFlowStep) => void;
  /** Opens the booking with a trip that another screen already has, as a new one (the assistant's quote, TG-38).
   *  `pickupChosen`: the rider chose where they leave from, and it is not just where the phone was (TG-355).
   *  Who calls it asks bookingRoom() first. */
  startBooking: (trip: { pickup: LocationDraft; dropoff: LocationDraft; scheduledAt: Date | null; serviceType: ServiceTypeSlug | null; pickupChosen: boolean }) => void;
  /** Raised by each startBooking: the home builds its booking sheet again, also over one that was half made. */
  openedTrip: number;
  /** The booking is opening its map on an endpoint that was `unconfirmed`. */
  clearUnconfirmed: (target: 'pickup' | 'dropoff') => void;
  /** A pickup the rider chose. One the app writes from a GPS reading goes through setAutomaticPickup. */
  setPickup: (address: string, location: GeoPoint, notes?: string | null) => void;
  setAutomaticPickup: (address: string, location: GeoPoint) => void;
  spendBooking: (bookingId?: number) => number;
  noteLatestPosition: (reading: PositionReading | null) => void;
  /** Its age cannot be told any more (latestPosition.ts). */
  forgetLatestPosition: () => void;
  setDropoff: (address: string, location: GeoPoint, notes?: string | null) => void;
  /** Edit ONLY the note of an endpoint. Keeps the fare estimate. */
  setPickupNotes: (notes: string | null) => void;
  setDropoffNotes: (notes: string | null) => void;
  /** Update ONLY the label of an endpoint — used after a marker drag, once
   *  the reverse geocode of the new point lands. Keeps the fare estimate:
   *  the coordinate was already committed through setPickup/setDropoff. */
  setEndpointAddress: (target: 'pickup' | 'dropoff', address: string) => void;
  setServiceType: (type: ServiceTypeSlug) => void;
  /** TG-106: the vehicle the booking selects on its own; never replaces a chosen one. */
  applyDefaultServiceType: (type: ServiceTypeSlug) => void;
  /** The rider picks how to pay THIS trip. */
  setPaymentMethod: (method: PaymentMethod) => void;
  /** The Settings default, as loaded from the profile. Applies to the current
   *  draft unless the rider already picked a method for it. */
  applyDefaultPaymentMethod: (method: string | null | undefined) => void;
  setScheduledAt: (date: Date | null) => void;
  setActiveRide: (ride: Ride | null) => void;
  setRideWithDriver: (ride: RideWithDriver | null) => void;
  updateRideFromRealtime: (ride: Ride) => boolean;
  setLoading: (loading: boolean) => void;
  setPendingFares: (slugs: ServiceTypeSlug[]) => void;
  /** A vehicle's new price for the current trip. */
  setFare: (slug: ServiceTypeSlug, estimate: FareEstimate) => void;
  /** These vehicles have no price any more. */
  dropFares: (slugs: ServiceTypeSlug[]) => void;
  clearFares: () => void;
  setError: (error: string | null, code?: string | null) => void;
  /** The rider typed in the field. The same text changes nothing. */
  setPromoCode: (code: string) => void;
  /** A code from a link, a promo card or the sign-up promotion: a new entry even with the same text. */
  choosePromoCode: (code: string, origin: 'link' | 'signup') => void;
  /** The home's first promotion, only into a field nobody wrote in this booking, and with a first booking proved. */
  prefillHomePromo: (code: string) => void;
  /** The home's code goes out of the field, and the home does not fill it in again in this booking. */
  removeHomePromo: () => void;
  /** A tap on "Aplicar". A held home code is the rider's own from then on. */
  tapPromoCode: (entryId: number) => void;
  /** Whether the sheet may check this entry by itself: what its last answer decided. */
  setPromoAutoCheck: (entryId: number, autoCheck: boolean) => void;
  /** A check nobody tapped for got no answer: no discount, no more checks by itself, and the sheet says so (TG-467). */
  failPromoAutoCheck: (entryId: number) => void;
  /** A change of vehicle, payment or route: a discount goes (it was for another fare), a refusal stays. */
  /** `forGood`: a vehicle or payment change. What the code took off before the map does not come back by itself. */
  dropPromoDiscount: (forGood?: boolean) => void;
  setHomeHistory: (userId: string | null, proof: FirstBookingProof) => void;
  setPromoResult: (result: PromoResult | null) => void;
  /** The map closes over the booking sheet: see promoToCheckAgain. */
  keepPromoOverMap: () => void;
  setPromoValidating: (validating: boolean) => void;
  /** `known`: the server said it. False for a read on its way or that failed. */
  setSignupPromo: (promo: SignupPromotion | null, known: boolean) => void;
  /**
   * TG-106: a code that was applied to a ride the rider then canceled. The server returns the
   * code's use on a cancel (00658/00665), so it stays in the field and the next booking validates
   * it without a tap, like the signup code.
   */
  carryPromoCode: (code: string) => void;
  /** Who pays this ride: a company, or null for the rider. */
  setCorporateAccount: (account: { id: string; name: string } | null) => void;
  setCorporateRefusal: (refusal: RideState['corporateRefusal']) => void;
  setDeliveryField: (field: keyof DeliveryDraft, value: DeliveryDraft[keyof DeliveryDraft]) => void;
  addWaypoint: () => void;
  removeWaypoint: (index: number) => void;
  updateWaypoint: (index: number, address: string, location: GeoPoint) => void;
  setInsurance: (selected: boolean) => void;
  setPassengerCount: (count: number) => void;
  setShareRide: (shareRide: boolean) => void;
  setRidePreferences: (prefs: RidePreferences) => void;
  setPrefetchedPickup: (pickup: LocationDraft | null) => void;
  swapPickupDropoff: () => void;
  setSplits: (splits: RideSplit[]) => void;
  refreshSplits: (rideId: string, fetch: () => Promise<RideSplit[]>) => Promise<boolean>;
  addConfirmedTip: (rideId: string, amount: number) => void;
  addSplit: (split: RideSplit) => void;
  /** addSplit, only while `rideId` is still the active ride (an invite answer can land late). */
  addSplitForRide: (rideId: string, split: RideSplit) => void;
  removeSplit: (splitId: string) => void;
  updateSplit: (split: RideSplit) => void;
  setSearchingDrivers: (drivers: SearchingDriverPresence[]) => void;
  setAcceptedDriver: (data: DriverAcceptedBroadcast | null) => void;
  setAcceptAnimating: (val: boolean) => void;
  clearSearchState: () => void;
  setWalletRatio: (ratio: number) => void;
  guestRatingReminders: Record<string, string>;
  clearRideReview: (rideId: string) => void;
  setRatingReminderId: (id: string | null) => void;
  resetServiceSelection: () => void;
  resetDraft: () => void;
  resetAll: () => void;
}

type PausedBooking = Pick<RideState, 'draft' | 'bookingStep' | 'fareEstimate' | 'fareEstimatedAt'
  | 'allFareEstimates' | 'farePricedAt' | 'promoCode' | 'promoEntry' | 'promoResult'>;

function updateBooking(s: RideState, bookingId: number, change: (draft: RideRequestDraft) => RideRequestDraft): Partial<RideState> {
  const update = (draft: RideRequestDraft) => draft.bookingId === bookingId ? change(draft) : draft;
  const paused = s.motoReplacement?.pausedBooking;
  return {
    draft: update(s.draft),
    ...(paused && { motoReplacement: { ...s.motoReplacement!, pausedBooking: { ...paused, draft: update(paused.draft) } } }),
  };
}

/** The home's code goes out of a booking once the history shows a completed ride. */
function withoutDisprovedHomeCode(
  s: Pick<RideState, 'homeHistory'>,
  booking: Pick<RideState, 'promoCode' | 'promoEntry'>,
): Partial<Pick<RideState, 'promoCode' | 'promoResult' | 'promoEntry'>> {
  if (s.homeHistory.proof !== 'completed' || booking.promoEntry.origin !== 'home' || !booking.promoCode) return {};
  return { promoCode: '', promoResult: null, promoEntry: newPromoEntry('home') };
}

/**
 * What a ride of the account that just ended says about its history: the next booking is not the
 * first one (TG-84). The home's own read may be from before, or not come until the rider is back on it.
 */
function afterCompletedRide(s: RideState, ride: Ride): Partial<RideState> {
  const userId = ride.customer_id ?? s.homeHistory.userId;
  if (ride.status !== 'completed' || !userId || (s.homeHistory.userId && s.homeHistory.userId !== userId)) return {};
  return s.homeHistory.proof === 'completed' ? {} : withHomeHistory(s, userId, 'completed');
}

/** The proof, and the home's code out of the field (and of a booking on hold) when there is a completed ride. */
function withHomeHistory(s: RideState, userId: string | null, read: FirstBookingProof): Partial<RideState> {
  // A completed ride stays one: a read that started before it ended does not take it back.
  const known = !!userId && s.homeHistory.userId === userId && s.homeHistory.proof === 'completed';
  const homeHistory = { userId, proof: known ? 'completed' as const : read };
  if (homeHistory.proof !== 'completed') return { homeHistory };
  const paused = s.motoReplacement?.pausedBooking;
  return {
    homeHistory,
    ...withoutDisprovedHomeCode({ homeHistory }, s),
    ...(paused && { motoReplacement: { ...s.motoReplacement!, pausedBooking: { ...paused, ...withoutDisprovedHomeCode({ homeHistory }, paused) } } }),
  };
}

export const useRideStore = create<RideState>((set, get) => {
  const splitReader = createSplitReader(get, (splits, splitsRead) => set({ splits, splitsRead }));
  /** With a trip of their own under way, the new booking is for somebody else: `contact`, if it was already written. */
  const forSomebodyElse = (contact: GuestRideContact | null = null) => {
    if (!Object.values(get().activeRidesById).some((ride) => ride.requester_rides_along !== false)) return;
    get().setGuestContact(contact ?? { name: '', phone: '' });
    if (get().draft.paymentMethod === 'mixed') get().setPaymentMethod('cash');
  };
  return {
  flowStep: 'idle',
  draft: { ...defaultDraft },
  fareEstimate: null,
  fareEstimatedAt: null,
  activeRide: null,
  guestRidesEnabled: false,
  trackingRideSlots: false,
  activeRidesById: {},
  pendingReviewsById: {},
  closedReviewIds: {},
  selectedRideId: null,
  bookingStep: null,
  motoReplacement: null,
  openedTrip: 0,
  rideWithDriver: null,
  isLoading: false,
  pendingFares: [],
  farePricedAt: {},
  error: null,
  errorCode: null,
  prefetchedPickup: null,
  latestPosition: null,
  defaultPaymentMethod: 'cash',
  promoCode: '',
  promoResult: null,
  promoBooking: 0,
  promoValidating: false,
  promoEntry: newPromoEntry(null),
  homeHistory: { userId: null, proof: 'pending' },
  signupPromo: null,
  signupPromoKnown: false,
  corporateRefusal: null,
  corporatePilotIds: [],

  allFareEstimates: null,
  splits: [], splitsRead: null,
  searchingDrivers: [],
  acceptedDriverBroadcast: null,
  isAcceptAnimating: false,
  ratingReminderId: null,
  guestRatingReminders: {},

  setFlowStep: (flowStep) => set((s) => ({
    flowStep,
    bookingStep: !s.guestRidesEnabled && !s.trackingRideSlots ? null
      : flowStep === 'selecting' ? flowStep
      : flowStep === 'idle' ? null : s.bookingStep,
  })),

  startBooking: ({ pickup, dropoff, scheduledAt, serviceType, pickupChosen }) => {
    const { prefetchedPickup, promoCode, promoEntry: { origin }, draft: { guest } } = get();
    get().resetDraft();
    const { bookingId } = get().draft;
    // Chosen for this booking, as in setPickup. Also a street or a zone, as when it is chosen in the booking: its
    // map opens now, and who closes it has not moved from where the phone was.
    const chosen = (place: LocationDraft): LocationDraft => ({ ...place, chosenFor: bookingId });
    set((s) => ({
      prefetchedPickup,
      openedTrip: s.openedTrip + 1,
      // A code that they typed, opened from a link or got back on a cancel is for their next trip: this one.
      // The home and the sign-up promotion put theirs again.
      ...(promoCode && (origin === 'typed' || origin === 'link' || origin === 'carried') && writePromoField(promoCode, origin)),
      motoReplacement: null,
      draft: { ...s.draft, pickup: pickupChosen ? chosen(pickup) : pickup, dropoff: chosen(dropoff), scheduledAt, ...(serviceType && { serviceType, serviceTypeChosen: true }) },
    }));
    forSomebodyElse(guest);
    // One that ended and waits for its rating stays in the bar.
    if (get().activeRide) get().setActiveRide(null);
    get().setFlowStep('selecting');
  },

  clearUnconfirmed: (target) => set((s) => {
    const { unconfirmed: _mark, ...place } = s.draft[target] ?? {};
    return s.draft[target] ? { draft: { ...s.draft, [target]: place } } : s;
  }),

  setGuestContact: (guest) => set((s) => ({ draft: { ...s.draft, guest } })),

  startMotoReplacement: (ride, stops = [], chosenPickup = false) => {
    const s = get();
    const draft = freshDraft(ride.payment_method);
    const guestRequired = ride.requester_rides_along === false;
    // A second fallback while this form is paused still owes the rider their original booking.
    const pausedBooking = s.motoReplacement ? s.motoReplacement.pausedBooking : s.bookingStep && {
      draft: s.draft,
      bookingStep: s.bookingStep,
      fareEstimate: s.fareEstimate,
      fareEstimatedAt: s.fareEstimatedAt,
      allFareEstimates: s.allFareEstimates,
      farePricedAt: s.farePricedAt,
      promoCode: s.promoCode,
      promoEntry: s.promoEntry,
      promoResult: s.promoResult,
    };
    s.setActiveRide(null);
    set({
      motoReplacement: { id: ++motoReplacementSeq, guestRequired, pausedBooking },
      flowStep: 'selecting',
      bookingStep: s.guestRidesEnabled || s.trackingRideSlots ? 'selecting' : null,
      draft: {
        ...draft,
        ridePreferences: s.draft.ridePreferences,
        pickup: ride.pickup_location ? {
          address: ride.pickup_address ?? '', location: ride.pickup_location, notes: ride.pickup_notes ?? undefined,
          ...(chosenPickup && { chosenFor: draft.bookingId }),
        } : null,
        dropoff: ride.dropoff_location ? {
          address: ride.dropoff_address ?? '', location: ride.dropoff_location, notes: ride.dropoff_notes ?? undefined,
        } : null,
        waypoints: stops,
        serviceType: 'moto_standard',
        serviceTypeChosen: true,
        paymentMethodChosen: true,
        ...(ride.payment_method === 'mixed' && ride.wallet_ratio != null && { walletRatio: ride.wallet_ratio }),
        guest: guestRequired ? { name: '', phone: '' } : null,
      },
      ...NO_FARES,
      error: null,
      errorCode: null,
      // The replacement is another booking: no answer asked for the paused one (or the replaced
      // ride) lands in it. Its field starts written, so the home does not fill it in.
      promoBooking: s.promoBooking + 1,
      ...(pausedBooking && writePromoField('', 'replacement')),
    });
  },

  finishMotoReplacement: () => set((s) => {
    if (!s.motoReplacement) return s;
    return {
      motoReplacement: null,
      bookingStep: null,
      draft: { ...s.draft, guest: null },
      ...s.motoReplacement.pausedBooking,
      ...(s.motoReplacement.pausedBooking && withoutDisprovedHomeCode(s, s.motoReplacement.pausedBooking)),
      // The resumed booking is another one too: an answer asked before the pause, or for the
      // replacement, is not its own.
      promoBooking: s.promoBooking + 1,
      pendingFares: [],
      error: null,
      errorCode: null,
    };
  }),

  replaceActiveRides: (activeRidesById) => set({ activeRidesById }),

  // A rating already given or closed stays closed: a read that started before it closed (the restart
  // restore, a late exact read) must not bring it back (TG-10 review v8, R1).
  queueRideReview: (ride) => set((s) => ({ ...afterCompletedRide(s, ride), ...(s.closedReviewIds[ride.id]
    || (s.pendingReviewsById[ride.id] && isOlderRide(ride, s.pendingReviewsById[ride.id]!))
    || (s.activeRide?.id === ride.id && isOlderRide(ride, s.activeRide)) ? {} : {
    pendingReviewsById: { ...s.pendingReviewsById, [ride.id]: ride },
    ...(s.activeRide?.id === ride.id && s.activeRide.status === 'completed'
      && ride.status === 'completed' && s.activeRide.driver_id === ride.driver_id && { activeRide: ride }),
  }) })),

  selectRide: (rideId) => {
    const s = get();
    const ride = s.activeRidesById[rideId] ?? s.pendingReviewsById[rideId];
    if (!ride) return;
    s.setActiveRide(ride);
    set({ flowStep: ride.status === 'completed' ? 'completed'
      : ride.status === 'searching' && !ride.driver_id ? 'searching' : 'active' });
  },

  clearRideReview: (rideId) => {
    const { pendingReviewsById, guestRatingReminders } = get();
    const reviews = { ...pendingReviewsById };
    const reminders = { ...guestRatingReminders };
    const reminderId = reminders[rideId];
    if (reminderId) void Notifications.cancelScheduledNotificationAsync(reminderId).catch(() => {});
    delete reviews[rideId];
    delete reminders[rideId];
    set((s) => ({
      pendingReviewsById: reviews, guestRatingReminders: reminders,
      closedReviewIds: { ...s.closedReviewIds, [rideId]: true },
    }));
    // The one-ride restore reads this key: a closed rating must not come back on the next start,
    // and another ride's saved rating stays (TG-10 review v7, R1).
    void AsyncStorage.getItem('@tricigo/pending_review_ride_id').then((saved) => {
      if (saved === rideId) return AsyncStorage.removeItem('@tricigo/pending_review_ride_id');
    }).catch(() => {});
  },

  dismissRide: (rideId) => {
    const s = get();
    const activeRidesById = { ...s.activeRidesById };
    delete activeRidesById[rideId];
    s.clearRideReview(rideId);
    set({ activeRidesById });
    if (s.selectedRideId !== rideId) return;
    const remaining = Object.values(activeRidesById);
    const next = remaining.find((ride) => ride.requester_rides_along !== false) ?? remaining[0];
    if (next) s.selectRide(next.id);
    else {
      s.setActiveRide(null);
      // TG-478: who travelled belongs to that ride. Left in the draft, a family trip
      // turned off the Moto of the next one, or told its driver three were coming.
      // A booking kept open beside the ride (bookingStep) keeps its own.
      if (!get().bookingStep) {
        set((st) => ({ draft: { ...st.draft, passengerCount: 1, shareRide: false } }));
      }
      s.setFlowStep(get().bookingStep ?? 'idle');
    }
  },

  resumeBooking: () => {
    const s = get();
    if (!s.bookingStep) {
      s.resetDraft();
      forSomebodyElse();
    }
    s.setActiveRide(null);
    s.setFlowStep(get().bookingStep ?? 'selecting');
  },

  // BUG-253 (Capa 3.4): refuse to mutate pickup/dropoff while a ride is
  // pinned. The user must explicitly cancel the active ride first via
  // cancelRide(). Without this guard, the local draft and the DB row
  // diverged ("phantom ride" — vehicle picker locked, address mismatch).
  setPickup: (address, location, notes) =>
    set((s) => {
      if (s.activeRide) {
        logger.warn('[ride.store] setPickup ignored — activeRide is pinned', {
          rideId: s.activeRide.id,
          status: s.activeRide.status,
        });
        return s;
      }
      // Bug (verificado 2026-06-04, ride 6b61d130): a price from a previous
      // location was persisted by confirmRide. See withTrip.
      return withTrip(s, { ...s.draft, pickup: { address, location, chosenFor: s.draft.bookingId, ...(notes ? { notes } : {}) } });
    }),

  setAutomaticPickup: (address, location) =>
    set((s) => (s.activeRide ? s : withTrip(s, { ...s.draft, pickup: { address, location } }))),

  spendBooking: (originalId = get().draft.bookingId) => {
    const bookingId = ++bookingSeq;
    set((s) => updateBooking(s, originalId, (draft) => ({ ...draft, bookingId })));
    return bookingId;
  },

  noteLatestPosition: (reading) =>
    set((s) => ({ latestPosition: newerReading(s.latestPosition, reading) })),
  forgetLatestPosition: () => set({ latestPosition: null }),

  setDropoff: (address, location, notes) =>
    set((s) => {
      if (s.activeRide) {
        logger.warn('[ride.store] setDropoff ignored — activeRide is pinned', {
          rideId: s.activeRide.id,
          status: s.activeRide.status,
        });
        return s;
      }
      // Bug (verificado 2026-06-04): see setPickup. Root cause of
      // estimated_fare_cup (e.g. 2200, far destination) not matching
      // estimated_distance_m (near destination).
      return withTrip(s, { ...s.draft, dropoff: { address, location, chosenFor: s.draft.bookingId, ...(notes ? { notes } : {}) } });
    }),

  setPickupNotes: (notes) =>
    set((s) => {
      if (!s.draft.pickup || s.activeRide) return s;
      return { draft: { ...s.draft, pickup: { ...s.draft.pickup, notes: notes ?? undefined } } };
    }),

  setDropoffNotes: (notes) =>
    set((s) => {
      if (!s.draft.dropoff || s.activeRide) return s;
      return { draft: { ...s.draft, dropoff: { ...s.draft.dropoff, notes: notes ?? undefined } } };
    }),

  setEndpointAddress: (target, address) =>
    set((s) => {
      const current = s.draft[target];
      if (!current || s.activeRide) return s;
      return { draft: { ...s.draft, [target]: { ...current, address } } };
    }),

  setServiceType: (serviceType) =>
    set((s) => {
      // BUG-213 (Issue A post-v1.1.14): when the user picks a different
      // vehicle, also swap `fareEstimate` (singular) to the matching
      // entry in `allFareEstimates`. Without this, requestRide read a
      // stale `fareEstimate` (from the previous service_type, usually
      // the default Triciclo) and persisted Triciclo's
      // estimated_fare_cup / estimated_duration_s on a ride whose
      // service_type was Auto. The driver app then re-rendered using
      // the Triciclo-shaped duration with Auto rates, producing a third
      // value that matched neither client card.
      //
      // A vehicle without its price yet gets none: the price on its way, or the
      // next request, fills it (withVehicle).
      // Mensajería se cobra al precio del VEHÍCULO elegido: el fareEstimate
      // singular (label del botón "Solicitar", ETA, prechecks mixed/corporate)
      // debe ser el del vehículo, no el config plano de 'mensajeria'.
      return withVehicle(s, { ...s.draft, serviceType, serviceTypeChosen: true });
    }),

  applyDefaultServiceType: (serviceType) =>
    set((s) => {
      if (s.draft.serviceTypeChosen || s.draft.serviceType === serviceType || s.activeRide) return s;
      // The error on screen was the previous vehicle's price failing; the new one has a price.
      return { ...withVehicle(s, { ...s.draft, serviceType }), error: null, errorCode: null };
    }),

  // How the rider pays, so the ride is theirs: with the company still in the draft, createRide would
  // charge it whatever the method says.
  setPaymentMethod: (paymentMethod) =>
    set((s) => ({ draft: { ...s.draft, corporateAccount: null, paymentMethod, ownPaymentMethod: paymentMethod, paymentMethodChosen: true } })),

  // QA R2-11: Settings saved the default and nothing read it back, so every
  // trip started in cash. A company-paid trip keeps 'corporate'.
  applyDefaultPaymentMethod: (method) =>
    set((s) => {
      const defaultPaymentMethod = toDefaultPaymentMethod(method);
      if (s.draft.paymentMethodChosen) return { defaultPaymentMethod };
      return { defaultPaymentMethod, draft: {
        ...s.draft, ownPaymentMethod: defaultPaymentMethod,
        ...(!s.draft.corporateAccount && { paymentMethod: defaultPaymentMethod }),
      } };
    }),

  setScheduledAt: (scheduledAt) => set((s) => withTrip(s, { ...s.draft, scheduledAt })),

  setActiveRide: (activeRide) => {
    // The selected review and its queue entry share the latest row (TG-10 review v9, B1).
    const queued = activeRide && get().pendingReviewsById[activeRide.id];
    if (queued && activeRide && isOlderRide(activeRide, queued)) activeRide = queued;
    if (get().activeRide?.id !== activeRide?.id) splitReader.invalidate();
    if (activeRide?.status === 'searching' && !activeRide.driver_id) void clearDriverPositionCache();
    set((s) => ({
      activeRide,
      ...(activeRide && afterCompletedRide(s, activeRide)),
      ...(activeRide && s.pendingReviewsById[activeRide.id] && {
        pendingReviewsById: { ...s.pendingReviewsById, [activeRide.id]: activeRide },
      }),
      ...(s.guestRidesEnabled || s.trackingRideSlots ? {
        selectedRideId: activeRide?.id ?? null,
        rideWithDriver: s.rideWithDriver?.id === activeRide?.id ? s.rideWithDriver : null,
        ...(s.activeRide?.id !== activeRide?.id && {
          splits: [], splitsRead: null, searchingDrivers: [], acceptedDriverBroadcast: null, isAcceptAnimating: false,
        }),
        activeRidesById: activeRide && activeRide.status !== 'completed'
          && activeRide.status !== 'canceled' && activeRide.status !== 'disputed'
          ? { ...s.activeRidesById, [activeRide.id]: activeRide } : s.activeRidesById,
      } : {}),
    }));
  },

  addConfirmedTip: (rideId, amount) =>
    set((s) => ({
      activeRide: withConfirmedTip(s.activeRide, rideId, amount),
      ...(s.pendingReviewsById[rideId] && {
        pendingReviewsById: { ...s.pendingReviewsById,
          [rideId]: withConfirmedTip(s.pendingReviewsById[rideId]!, rideId, amount)!,
        },
      }),
    })),

  setRideWithDriver: (rideWithDriver) => {
    const state = get();
    const held = state.activeRide;
    const queued = rideWithDriver && state.pendingReviewsById[rideWithDriver.id];
    if (rideWithDriver && (!held || held.id !== rideWithDriver.id
      || held.driver_id !== rideWithDriver.driver_id
      || held.status !== rideWithDriver.status
      || isOlderRide(rideWithDriver, held)
      || (queued && isOlderRide(rideWithDriver, queued))
      || (held.updated_at && rideWithDriver.updated_at && held.updated_at !== rideWithDriver.updated_at
        && (held.status !== 'completed'
          || !(rideTimestampMicros(rideWithDriver.updated_at) >= rideTimestampMicros(held.updated_at)))))) return;
    // TG-170: an answer about another vehicle than the one the ride now records is late.
    if (rideWithDriver && Object.prototype.hasOwnProperty.call(held, 'vehicle_id')
      && rideVehicleKey(rideWithDriver) !== rideVehicleKey(held)) return;
    // A tip changes the finished row before its detail is read. Reconcile both copies before the
    // rating gets the driver, retaining the identity and stale-response guards (TG-10 review v9, B1).
    set((s) => ({ rideWithDriver: rideWithDriver && mergeRideDetail(s.rideWithDriver, rideWithDriver),
      ...(rideWithDriver?.status === 'completed' && {
        activeRide: rideWithDriver,
        ...(s.pendingReviewsById[rideWithDriver.id] && {
          pendingReviewsById: { ...s.pendingReviewsById, [rideWithDriver.id]: rideWithDriver },
        }),
      }),
    }));
  },

  updateRideFromRealtime: (ride) => {
    const { activeRide } = get();
    if (!activeRide || activeRide.id !== ride.id) return false;
    if (ride.version != null && activeRide.version != null && ride.version < activeRide.version) return false;
    const previousVersion = rideTimestampMicros(activeRide.updated_at);
    const nextVersion = rideTimestampMicros(ride.updated_at);
    const assignmentChanged = activeRide.driver_id !== ride.driver_id;
    const tupleChanged = assignmentChanged || activeRide.status !== ride.status
      || (activeRide.driver_redispatch_at ?? null) !== ((ride as RideWithRedispatch).driver_redispatch_at ?? null);
    if (tupleChanged && Number.isFinite(previousVersion) && nextVersion === previousVersion) return false;
    const returningToSearch = ride.status === 'searching' && activeRide.status !== 'searching';
    const terminal = ['completed', 'canceled', 'disputed'].includes(activeRide.status);
    if (terminal && ride.status !== activeRide.status && !(activeRide.status === 'completed' && ride.status === 'disputed')) return false;
    if (Number.isFinite(previousVersion) && Number.isFinite(nextVersion) && nextVersion < previousVersion) return false;
    // A release/replacement needs a strictly newer server version. Missing/equal versions are
    // ambiguous; leave the assignment on screen and let the next poll refetch it.
    if (((assignmentChanged && !!activeRide.driver_id) || returningToSearch)
      && !(Number.isFinite(previousVersion) && Number.isFinite(nextVersion) && nextVersion > previousVersion)) return false;
    if (ride.status === 'searching' && ride.driver_id) return false;
    const released = returningToSearch && !ride.driver_id
      && ['accepted', 'driver_en_route', 'arrived_at_pickup'].includes(activeRide.status);
    // Polling can miss searching when another driver accepts immediately.
    const beforePickup = ['accepted', 'driver_en_route', 'arrived_at_pickup'];
    const reassigned = assignmentChanged && !!activeRide.driver_id && !!ride.driver_id
      && Number.isFinite(previousVersion) && Number.isFinite(nextVersion) && nextVersion > previousVersion
      && beforePickup.includes(activeRide.status) && beforePickup.includes(ride.status);

    // X2.2: Validate forward-only status transitions
    if (ride.status !== activeRide.status) {
      // 'disputed' lives at the end so a `completed → disputed` realtime
      // update (once formal_disputes_enabled is on; valid_transitions added
      // the edge in 00409) isn't dropped by the forward-only guard below.
      // It is a terminal state reached from completed — not an "active" ride,
      // so getActiveRide intentionally does NOT list it.
      const STATUS_ORDER = ['searching', 'accepted', 'driver_en_route', 'arrived_at_pickup', 'in_progress', 'arrived_at_destination', 'completed', 'canceled', 'disputed'];

      const isValidTransition = (current: string, next: string): boolean => {
        if (next === 'canceled') return true; // can always cancel
        const currentIdx = STATUS_ORDER.indexOf(current);
        const nextIdx = STATUS_ORDER.indexOf(next);
        return nextIdx > currentIdx;
      };

      if (!released && !reassigned && !isValidTransition(activeRide.status, ride.status)) {
        logger.warn('Ignoring invalid ride status transition', {
          rideId: ride.id,
          from: activeRide.status,
          to: ride.status,
        });
        return false;
      }
    }

    if (released || assignmentChanged) void clearDriverPositionCache();
    set((s) => ({ activeRide: ride,
      ...afterCompletedRide(s, ride),
      ...(ride.status === 'completed' && s.pendingReviewsById[ride.id] && {
        pendingReviewsById: { ...s.pendingReviewsById, [ride.id]: ride },
      }),
      ...((released || assignmentChanged) ? { rideWithDriver: null, searchingDrivers: [],
        acceptedDriverBroadcast: null, isAcceptAnimating: false } : {}),
      // TG-170: same driver, another vehicle (or explicit none): drop the old plate now.
      ...(!(released || assignmentChanged) && s.rideWithDriver?.id === ride.id
        && Object.prototype.hasOwnProperty.call(ride, 'vehicle_id')
        && rideVehicleKey(s.rideWithDriver) !== rideVehicleKey(ride)
        ? { rideWithDriver: withoutVehicle(s.rideWithDriver, ride) } : {}),
    }));
    if (get().guestRidesEnabled || get().trackingRideSlots) {
      if (ride.status === 'canceled' || ride.status === 'disputed') {
        get().dismissRide(ride.id);
        return true;
      }
      if (ride.status === 'completed') {
        const activeRidesById = { ...get().activeRidesById };
        delete activeRidesById[ride.id];
        set({ activeRidesById });
        get().queueRideReview(ride);
      } else {
        set((s) => ({ activeRidesById: { ...s.activeRidesById, [ride.id]: ride } }));
      }
    }

    // Advance flowStep based on status
    if (ride.status === 'searching') {
      set({ flowStep: 'searching' });
    } else if (
      ride.status === 'accepted' ||
      ride.status === 'driver_en_route' ||
      ride.status === 'arrived_at_pickup' ||
      ride.status === 'in_progress' ||
      ride.status === 'arrived_at_destination'
    ) {
      set({ flowStep: 'active' });
    } else if (ride.status === 'completed') {
      // Sticky-serviceType fix (scenario #8): reset the service MODE the moment
      // the trip completes, so a mensajería order doesn't stay stuck if the user
      // leaves the rating screen without tapping "Listo". Keep flowStep='completed'
      // and activeRide so RideCompleteView still renders the summary (it reads
      // activeRide/rideWithDriver, NOT the draft — verified). Only the draft's
      // mode is reset; pickup/dropoff are left untouched.
      // The prices go with the trip they were for.
      // With several rides, a booking paused on its form or confirmation (bookingStep) owns the
      // draft and the prices, not the ride that completed: they stay for when the rider resumes it
      // (TG-10 review v5, B1).
      set((s) => (s.bookingStep ? { flowStep: 'completed' } : {
        flowStep: 'completed',
        ...NO_FARES,
        draft: {
          ...s.draft, serviceType: 'triciclo_basico', serviceTypeChosen: false, delivery: { ...defaultDelivery },
        },
      }));
      // F009: Persist ride ID so review screen survives app restart
      AsyncStorage.setItem('@tricigo/pending_review_ride_id', ride.id).catch(() => {});
    } else if (ride.status === 'canceled') {
      splitReader.invalidate();
      // Sticky-serviceType fix: also reset the draft so a canceled mensajería
      // order doesn't leave serviceType='mensajeria' stuck on the next
      // passenger trip. Preserve prefetchedPickup (GPS auto-fill on home).
      set((s) => ({
        flowStep: 'idle',
        draft: freshDraft(s.defaultPaymentMethod),
        ...NO_FARES,
        ...writePromoField('', null),
        promoBooking: s.promoBooking + 1,

        splits: [], splitsRead: null,
        activeRide: null,
        rideWithDriver: null,
        error: null,
        errorCode: null,
      }));
    }
    return true;
  },

  setLoading: (isLoading) => set({ isLoading }),
  setPendingFares: (pendingFares) => set({ pendingFares }),
  setFare: (slug, estimate) =>
    set((s) => {
      const now = Date.now();
      const allFareEstimates = { ...s.allFareEstimates, [slug]: estimate };
      return {
        allFareEstimates,
        farePricedAt: { ...s.farePricedAt, [slug]: now },
        ...(slug === selectedFareSlug(s.draft) ? { fareEstimate: selectedFareOf({ draft: s.draft, allFareEstimates }), fareEstimatedAt: now } : {}),
      };
    }),
  dropFares: (slugs) =>
    set((s) => {
      const allFareEstimates = { ...s.allFareEstimates };
      for (const slug of slugs) delete allFareEstimates[slug];
      return {
        allFareEstimates,
        ...(slugs.includes(selectedFareSlug(s.draft)) ? { fareEstimate: null, fareEstimatedAt: null } : {}),
      };
    }),
  clearFares: () => set(NO_FARES),
  setError: (error, code) => set({ error, errorCode: error ? code ?? null : null }),
  // A result belongs to the code it was validated for: a different code clears
  // it, so a result (the signup code's auto-validated one included) never stays
  // on screen or rides with the booking under another code. The same code is a
  // no-op (returning `s` skips the update).
  setPromoCode: (promoCode) =>
    set((s) => (s.promoCode === promoCode ? s : writePromoField(promoCode, 'typed'))),
  choosePromoCode: (code, origin) => set(writePromoField(code, origin)),
  prefillHomePromo: (code) =>
    set((s) => {
      const c = code.trim();
      if (!c || !s.signupPromoKnown || s.homeHistory.proof !== 'empty' || s.promoEntry.origin !== null || s.promoCode.trim()) return s;
      return writePromoField(c, 'home');
    }),
  removeHomePromo: () =>
    set((s) => (s.promoEntry.origin === 'home' && s.promoCode ? writePromoField('', 'home') : s)),
  tapPromoCode: (entryId) =>
    set((s) => (s.promoEntry.id === entryId
      ? { promoEntry: { ...s.promoEntry, tapped: true, taps: s.promoEntry.taps + 1, ...(promoCodeHeld(s) && { origin: 'typed' as const }) } } : s)),
  setPromoAutoCheck: (entryId, autoCheck) =>
    set((s) => (s.promoEntry.id === entryId && s.promoEntry.autoCheck !== autoCheck
      ? { promoEntry: { ...s.promoEntry, autoCheck } } : s)),
  failPromoAutoCheck: (entryId) =>
    set((s) => (s.promoEntry.id === entryId
      ? { promoResult: null, promoEntry: { ...s.promoEntry, autoCheck: false, checkFailed: true } } : s)),
  dropPromoDiscount: (forGood = false) =>
    set((s) => ({
      ...(s.promoResult && !isLastingPromoRefusal(s.promoResult) && { promoResult: null }),
      ...(forGood && s.promoEntry.beforeMap > 0 && { promoEntry: { ...s.promoEntry, beforeMap: 0 } }),
    })),
  setHomeHistory: (userId, proof) => set((s) => withHomeHistory(s, userId, proof)),
  // An answer about the code in the field ends what a failed check said about it (TG-467).
  setPromoResult: (promoResult) =>
    set((s) => (promoResult && (s.promoEntry.checkFailed || s.promoEntry.beforeMap)
      ? { promoResult, promoEntry: { ...s.promoEntry, beforeMap: 0, checkFailed: false } }
      : { promoResult })),
  keepPromoOverMap: () =>
    set((s) => (s.promoResult?.valid && s.promoEntry.autoCheck
      ? { promoEntry: { ...s.promoEntry, beforeMap: s.promoResult.discountAmount } } : s)),
  setPromoValidating: (promoValidating) => set({ promoValidating }),
  setSignupPromo: (signupPromo, signupPromoKnown) => set({ signupPromo, signupPromoKnown }),
  carryPromoCode: (code) =>
    set(() => {
      const c = code.trim();
      return c ? writePromoField(c, 'carried') : {};
    }),
  setCorporateAccount: (account) =>
    set((s) => {
      if (account?.id === s.draft.corporateAccount?.id) return s;
      return {
        draft: account ? { ...s.draft, corporateAccount: account, paymentMethod: 'corporate' } : paidByRider(s.draft),
        // What was said about the ride was about the other payer. A price that did not come has nothing to do with it.
        corporateRefusal: null,
        ...(s.fareEstimate && { error: null, errorCode: null }),
        // A code is for the rides the rider pays. One already applied waits for them to pay this one,
        // and is checked again then. Keep the home's origin so its rules still decide whether it goes.
        promoResult: null,
        ...(s.promoResult?.valid && { promoEntry: {
          ...s.promoEntry,
          origin: s.promoEntry.origin === 'home' ? 'home' as const : 'carried' as const,
          autoCheck: true,
        } }),
      };
    }),
  setCorporateRefusal: (corporateRefusal) =>
    set((s) => ({
      corporateRefusal,
      ...(corporateRefusal?.code === 'CORPORATE_PILOT_ONLY' && !s.corporatePilotIds.includes(corporateRefusal.accountId) && {
        corporatePilotIds: [...s.corporatePilotIds, corporateRefusal.accountId],
      }),
    })),
  setDeliveryField: (field, value) =>
    set((s) => {
      const delivery = { ...s.draft.delivery, [field]: value };
      // Al cambiar el vehículo de mensajería, resincronizar el fareEstimate
      // singular (label del botón / ETA / prechecks) al estimado de ese vehículo,
      // ya precargado en allFareEstimates. Sin esto el botón seguiría mostrando
      // el precio del vehículo anterior. Alinea con la web.
      if (field === 'deliveryVehicleType' && s.draft.serviceType === 'mensajeria') {
        return withVehicle(s, { ...s.draft, delivery });
      }
      return { draft: { ...s.draft, delivery } };
    }),

  addWaypoint: () =>
    set((s) => {
      if (s.draft.waypoints.length >= RIDE_CONFIG.MAX_WAYPOINTS) return s;
      return withTrip(s, { ...s.draft, waypoints: [...s.draft.waypoints, { address: '', location: null }] });
    }),

  removeWaypoint: (index) =>
    set((s) => withTrip(s, { ...s.draft, waypoints: s.draft.waypoints.filter((_, i) => i !== index) })),

  updateWaypoint: (index, address, location) =>
    set((s) => withTrip(s, {
      ...s.draft,
      waypoints: s.draft.waypoints.map((wp, i) =>
        i === index ? { address, location } : wp
      ),
    })),

  setInsurance: (insuranceSelected) =>
    set((s) => ({ draft: { ...s.draft, insuranceSelected } })),
  setPassengerCount: (passengerCount) =>
    set((s) => ({ draft: { ...s.draft, passengerCount } })),
  setShareRide: (shareRide) =>
    set((s) => ({ draft: { ...s.draft, shareRide } })),
  setRidePreferences: (ridePreferences) =>
    set((s) => ({ draft: { ...s.draft, ridePreferences } })),
  setPrefetchedPickup: (prefetchedPickup) => set({ prefetchedPickup }),

  swapPickupDropoff: () =>
    set((s) => withTrip(s, { ...s.draft, pickup: s.draft.dropoff, dropoff: s.draft.pickup })),

  setSplits: (splits) => {
    splitReader.invalidate();
    set({ splits, splitsRead: null });
  },
  refreshSplits: splitReader.read,
  addSplit: (split) => set((s) => ({ splits: upsertSplit(s.splits, split) })),
  addSplitForRide: (rideId, split) => {
    if (get().activeRide?.id !== rideId) return;
    set((s) => ({ splits: upsertSplit(s.splits, split) }));
  },
  removeSplit: (splitId) => {
    splitReader.noteRemoved(splitId);
    set((s) => ({ splits: s.splits.filter((sp) => sp.id !== splitId) }));
  },
  updateSplit: (split) => set((s) => ({ splits: s.splits.map((sp) => sp.id === split.id ? reconcileSplit(sp, split) : sp) })),

  setSearchingDrivers: (searchingDrivers) => set({ searchingDrivers }),
  setAcceptedDriver: (acceptedDriverBroadcast) => set({ acceptedDriverBroadcast }),
  setAcceptAnimating: (isAcceptAnimating) => set({ isAcceptAnimating }),
  clearSearchState: () => set({ searchingDrivers: [], acceptedDriverBroadcast: null, isAcceptAnimating: false }),

  setWalletRatio: (walletRatio) =>
    set((s) => ({ draft: { ...s.draft, walletRatio: Math.max(0, Math.min(1, walletRatio)) } })),

  setRatingReminderId: (ratingReminderId) => set({ ratingReminderId }),

  // Sticky-serviceType fix: reset the service-type "mode" back to the
  // passenger default and wipe the delivery form, WITHOUT touching the
  // chosen pickup/dropoff/waypoints or the GPS-prefetched pickup. Called by
  // the destination-based entry points (search bar, recents, predictions,
  // "volver a último viaje", deep link) so a previous mensajería order never
  // leaks into a passenger trip. Wiping `delivery` makes each new envío start
  // blank (product decision: limpiar datos del envío cada vez).
  // Who pays is chosen on each trip too: a company never pays the next one without being asked (TG-486).
  resetServiceSelection: () =>
    set((s) => ({
      draft: { ...paidByRider(s.draft), serviceType: 'triciclo_basico', serviceTypeChosen: false, delivery: { ...defaultDelivery } },
      ...NO_FARES,
    })),

  // `ridePreferences` survives the reset on purpose. Everything else in the
  // draft is per-trip (pickup, dropoff, promo, estimates) and should be
  // cleared; ride preferences are a PROFILE setting that merely happens to
  // travel inside the draft, and they are seeded from
  // `customer_profiles.ride_preferences` when the profile loads. Wiping them
  // here meant closing the booking sheet silently discarded the quiet-mode /
  // temperature / conversation / luggage choices the rider had saved, so the
  // driver stopped receiving them mid-session with nothing to indicate it.
  resetDraft: () => {
    splitReader.invalidate();
    set((s) => ({
      draft: { ...freshDraft(s.defaultPaymentMethod), ridePreferences: s.draft.ridePreferences },
      ...NO_FARES,
      error: null,
      errorCode: null,
      ...writePromoField('', null),
      promoBooking: s.promoBooking + 1,

      splits: [], splitsRead: null,
      prefetchedPickup: null,
    }));
  },

  resetAll: () => {
    splitReader.invalidate();
    const { ratingReminderId, guestRatingReminders } = get();
    for (const id of Object.values(guestRatingReminders)) {
      void Notifications.cancelScheduledNotificationAsync(id).catch(() => {});
    }
    if (ratingReminderId) {
      Notifications.cancelScheduledNotificationAsync(ratingReminderId).catch(() => {});
    }
    // F009: Clear pending review on reset
    AsyncStorage.removeItem('@tricigo/pending_review_ride_id').catch(() => {});
    set((s) => ({
      flowStep: 'idle',
      draft: freshDraft(s.defaultPaymentMethod),
      ...NO_FARES,
      activeRide: null,
      activeRidesById: {},
      pendingReviewsById: {},
      closedReviewIds: {},
      selectedRideId: null,
      bookingStep: null,
      motoReplacement: null,
      rideWithDriver: null,
      isLoading: false,
      error: null,
      errorCode: null,
      ...writePromoField('', null),
      promoBooking: s.promoBooking + 1,
      signupPromo: null,
      signupPromoKnown: false,
      homeHistory: { userId: null, proof: 'pending' },
      corporateRefusal: null,

      splits: [], splitsRead: null,
      prefetchedPickup: null,
      latestPosition: null,
      searchingDrivers: [],
      acceptedDriverBroadcast: null,
      isAcceptAnimating: false,
      ratingReminderId: null,
      guestRatingReminders: {},
    }));
  },
  };
});
