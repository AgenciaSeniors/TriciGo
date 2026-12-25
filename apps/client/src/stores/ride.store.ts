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
import { coordsEqual, logger, deliveryVehicleToSlug, discountBaseCup, estimateForRideMode } from '@tricigo/utils';
import { RIDE_CONFIG } from '@/config/ride';
import { newerReading, type PositionReading } from '@/lib/positionReading';
import { clearDriverPositionCache } from '@/services/driverPositionCache';
import { createSplitReader, reconcileSplit, upsertSplit, withConfirmedTip } from './rideSplits';

export type RideFlowStep =
  | 'idle'
  | 'selecting'
  | 'searching'
  | 'active'
  | 'completed';

interface LocationDraft {
  address: string;
  location: GeoPoint;
  /** Rider's note for the driver at this endpoint (00578): "#302 apto 4,
   *  edificio azul, tocar el timbre". Travels with the endpoint (a swap
   *  moves it with its address) and is cleared by a fresh selection. */
  notes?: string;
  /** TG-355: the app wrote this point from a GPS reading, "Usar mi ubicación" included. Absent when
   *  the rider chose it (search, pin, drag, saved or recent place, or this same point confirmed on
   *  the map). */
  automatic?: true;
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

const defaultDraft: RideRequestDraft = {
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
  return { ...defaultDraft, paymentMethod: defaultPaymentMethod, ownPaymentMethod: defaultPaymentMethod };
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
  /** The fare the code was checked against (promoEstimateOf, without the stops), 0 when there was
   *  none. A result kept through a new price says here that it is about another one (isPromoOutdated). */
  fareCup: number;
  promotionId?: string;
  error?: string;
}

/**
 * The estimate a promo is validated against: the one shown for the selected
 * service (mensajería: the chosen vehicle's, BUG-213), else the primary one.
 * Compared by reference to drop a result that arrives after it was replaced:
 * a new estimate is always a new object (getLocalFareEstimate), and the store
 * keeps each slug's object when it copies `allFareEstimates` or picks a service.
 */
export function promoEstimateOf(state: Pick<RideState, 'draft' | 'allFareEstimates' | 'fareEstimate'>): FareEstimate | null {
  // TG-106: a delivery is priced on its vehicle. Without one there is no price
  // to put a code on; the flat mensajería fare is no vehicle's.
  if (state.draft.serviceType === 'mensajeria' && !state.draft.delivery.deliveryVehicleType) return null;
  return selectedFareOf(state) ?? state.fareEstimate;
}

/**
 * The code's result on screen was computed for another fare than the one there is now (TG-355): it
 * is checked again, and nothing is requested with it meanwhile. It is told by the result itself: the
 * booking sheet is built again each time the map closes, and what it remembered of the price before
 * was lost, with the discount of the previous fare left on the new one.
 */
export function isPromoOutdated(state: Pick<RideState, 'draft' | 'allFareEstimates' | 'fareEstimate' | 'promoResult'>): boolean {
  const fareCup = discountBaseCup(promoEstimateOf(state));
  return state.promoResult !== null && fareCup > 0 && state.promoResult.fareCup !== fareCup;
}

function rideTimestampMicros(at: string | null | undefined): number {
  if (!at) return NaN;
  const fraction = /\.(\d+)/.exec(at)?.[1] ?? '';
  return Date.parse(at) * 1000 + Number(fraction.padEnd(6, '0').slice(3, 6));
}

/** Both server clocks matter: neither a lower row version nor an older timestamp can land. */
/**
 * TG-170: the groups of the driver card that getRideWithDriver could not read because of a
 * transient failure (`detail_unresolved` from @tricigo/api). Client-only, never persisted.
 */
export type RideDetailGroup = 'driver' | 'profile' | 'vehicle';
const DETAIL_GROUP_FIELDS: Record<RideDetailGroup, readonly (keyof RideWithDriver)[]> = {
  driver: ['driver_user_id', 'driver_rating', 'driver_total_rides'],
  profile: ['driver_name', 'driver_avatar_url'],
  vehicle: ['vehicle_make', 'vehicle_model', 'vehicle_color', 'vehicle_plate', 'vehicle_photo_url', 'vehicle_year'],
};

/** The groups a driver card still has to read again (empty when it is complete). */
export function unresolvedDetailGroups(card: RideWithDriver | null | undefined): RideDetailGroup[] {
  const groups = (card as { detail_unresolved?: unknown } | null | undefined)?.detail_unresolved;
  return Array.isArray(groups) ? groups.filter((g): g is RideDetailGroup => g in DETAIL_GROUP_FIELDS) : [];
}

/**
 * Which vehicle a ride row means: its vehicle id, 'none' for an explicit null (00713: the ride has
 * no vehicle) or 'legacy-active' when the row has no vehicle_id column (before 00713, the driver's
 * active vehicle). Explicit null and a missing column are different keys.
 */
export function rideVehicleKey(row: Partial<Ride> | null | undefined): string {
  if (!row || !Object.prototype.hasOwnProperty.call(row, 'vehicle_id')) return 'legacy-active';
  return (row as { vehicle_id?: string | null }).vehicle_id ?? 'none';
}

/** The key a driver card belongs to: (ride, driver, vehicle). Fields never merge across keys. */
export function rideDetailKey(row: Partial<Ride> | null | undefined): string {
  return `${row?.id ?? ''}|${row?.driver_id ?? ''}|${rideVehicleKey(row)}`;
}

/**
 * TG-170: put a fresh driver card over the one on screen. Within the same key, a group the fresh
 * read could not reach keeps the last good fields; every resolved group (legitimate nulls
 * included) replaces them. A different key never borrows anything.
 */
export function mergeRideDetail(previous: RideWithDriver | null, fresh: RideWithDriver): RideWithDriver {
  const groups = unresolvedDetailGroups(fresh);
  if (!previous || groups.length === 0 || rideDetailKey(previous) !== rideDetailKey(fresh)) return fresh;
  const merged: Record<string, unknown> = { ...fresh };
  for (const group of groups) {
    for (const field of DETAIL_GROUP_FIELDS[group]) {
      if (merged[field] == null && previous[field] != null) merged[field] = previous[field];
    }
  }
  return merged as unknown as RideWithDriver;
}

/** The card after its ride moved to another vehicle with the same driver: no old vehicle field. */
function withoutVehicle(card: RideWithDriver, ride: Ride): RideWithDriver {
  const vehicleId = (ride as { vehicle_id?: string | null }).vehicle_id ?? null;
  const cleared: Record<string, unknown> = { ...card, vehicle_id: vehicleId };
  for (const field of DETAIL_GROUP_FIELDS.vehicle) cleared[field] = null;
  const others = unresolvedDetailGroups(card).filter((g) => g !== 'vehicle');
  // A new vehicle id still has to be read; an explicit null is final (no legacy lookup).
  const groups = vehicleId ? [...others, 'vehicle' as const] : others;
  if (groups.length > 0) cleared.detail_unresolved = groups;
  else delete cleared.detail_unresolved;
  return cleared as unknown as RideWithDriver;
}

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
  motoReplacement: { guestRequired: boolean; pausedBooking: PausedBooking | null } | null;
  /** `stops`: the replaced ride's own stops, read from the server (the draft may be another booking). */
  startMotoReplacement: (ride: Ride, stops?: RideRequestDraft['waypoints']) => void;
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

  // Pre-fetched pickup from GPS on app launch
  prefetchedPickup: LocationDraft | null;
  /** TG-355: the newest position the phone measured. It never becomes the pickup: it only tells
   *  whether the rider is still where the app wrote it (pickupNeedsConfirmation). */
  latestPosition: PositionReading | null;

  /** `customer_profiles.default_payment_method`, the Settings choice. Every
   *  new draft starts with it. Account-level, so draft resets keep it. */
  defaultPaymentMethod: PaymentMethod;

  // Promo state
  promoCode: string;
  promoResult: PromoResult | null;
  /**
   * 00665: the promotion of the user's signup code, as the server would apply
   * it now. Account-level, so draft resets keep it; the booking sheet reloads
   * it each time it opens.
   */
  signupPromo: SignupPromotion | null;
  /**
   * TG-106: a code that was applied to a ride the rider then canceled. The
   * server returns the code's use on a cancel (00658/00665), so it stays in the
   * field and the next booking validates it without a tap, like the signup code.
   */
  carriedPromoCode: string | null;

  /** TG-486: why the company asked to pay the ride of this fare did not. Only about that company. */
  corporateRefusal: { accountId: string; code: string; fareCup: number } | null;
  /** The companies the server said ask for their rides from their own page (corporate_pilot_only). */
  corporatePilotIds: string[];

  // Multi-type fare estimates for comparison UI
  allFareEstimates: Partial<Record<ServiceTypeSlug, FareEstimate>> | null;

  // Fare splitting
  splits: RideSplit[];

  // ── Interactive searching state ──
  searchingDrivers: SearchingDriverPresence[];
  acceptedDriverBroadcast: DriverAcceptedBroadcast | null;
  isAcceptAnimating: boolean;

  // ── Rating reminder ──
  ratingReminderId: string | null;

  setFlowStep: (step: RideFlowStep) => void;
  /** A pickup the rider chose. One the app writes from a GPS reading goes through setAutomaticPickup. */
  setPickup: (address: string, location: GeoPoint, notes?: string | null) => void;
  setAutomaticPickup: (address: string, location: GeoPoint) => void;
  noteLatestPosition: (reading: PositionReading | null) => void;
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
  setError: (error: string | null) => void;
  setPromoCode: (code: string) => void;
  setPromoResult: (result: PromoResult | null) => void;
  setSignupPromo: (promo: SignupPromotion | null) => void;
  /** TG-106: keep an applied code for the next booking after the rider cancels. */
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
  refreshSplits: (rideId: string, fetch: () => Promise<RideSplit[]>) => Promise<void>;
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
  | 'allFareEstimates' | 'farePricedAt' | 'promoCode' | 'carriedPromoCode' | 'promoResult'>;

export const useRideStore = create<RideState>((set, get) => {
  const splitReader = createSplitReader(get, (splits) => set({ splits }));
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
  rideWithDriver: null,
  isLoading: false,
  pendingFares: [],
  farePricedAt: {},
  error: null,
  prefetchedPickup: null,
  latestPosition: null,
  defaultPaymentMethod: 'cash',
  promoCode: '',
  promoResult: null,
  signupPromo: null,
  carriedPromoCode: null,
  corporateRefusal: null,
  corporatePilotIds: [],

  allFareEstimates: null,
  splits: [],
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

  setGuestContact: (guest) => set((s) => ({ draft: { ...s.draft, guest } })),

  startMotoReplacement: (ride, stops = []) => {
    const s = get();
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
      carriedPromoCode: s.carriedPromoCode,
      promoResult: s.promoResult,
    };
    s.setActiveRide(null);
    set({
      motoReplacement: { guestRequired, pausedBooking },
      flowStep: 'selecting',
      bookingStep: s.guestRidesEnabled || s.trackingRideSlots ? 'selecting' : null,
      draft: {
        ...freshDraft(ride.payment_method),
        ridePreferences: s.draft.ridePreferences,
        pickup: ride.pickup_location ? {
          address: ride.pickup_address ?? '', location: ride.pickup_location, notes: ride.pickup_notes ?? undefined,
          // The ride does not say who wrote its pickup. The booking it came from does (TG-355).
          ...(s.draft.pickup?.automatic && coordsEqual(s.draft.pickup.location, ride.pickup_location) && { automatic: true as const }),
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
      ...(pausedBooking && { promoCode: '', carriedPromoCode: null, promoResult: null }),
    });
  },

  finishMotoReplacement: () => set((s) => {
    if (!s.motoReplacement) return s;
    return {
      motoReplacement: null,
      bookingStep: null,
      draft: { ...s.draft, guest: null },
      ...s.motoReplacement.pausedBooking,
      pendingFares: [],
      error: null,
    };
  }),

  replaceActiveRides: (activeRidesById) => set({ activeRidesById }),

  // A rating already given or closed stays closed: a read that started before it closed (the restart
  // restore, a late exact read) must not bring it back (TG-10 review v8, R1).
  queueRideReview: (ride) => set((s) => (s.closedReviewIds[ride.id]
    || (s.pendingReviewsById[ride.id] && isOlderRide(ride, s.pendingReviewsById[ride.id]!))
    || (s.activeRide?.id === ride.id && isOlderRide(ride, s.activeRide)) ? {} : {
    pendingReviewsById: { ...s.pendingReviewsById, [ride.id]: ride },
    ...(s.activeRide?.id === ride.id && s.activeRide.status === 'completed'
      && ride.status === 'completed' && s.activeRide.driver_id === ride.driver_id && { activeRide: ride }),
  })),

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
      s.setFlowStep(get().bookingStep ?? 'idle');
    }
  },

  resumeBooking: () => {
    const s = get();
    if (!s.bookingStep) {
      s.resetDraft();
      const rides = Object.values(s.activeRidesById);
      if (rides.some((ride) => ride.requester_rides_along !== false)) {
        get().setGuestContact({ name: '', phone: '' });
        if (get().draft.paymentMethod === 'mixed') get().setPaymentMethod('cash');
      }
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
      return withTrip(s, { ...s.draft, pickup: { address, location, ...(notes ? { notes } : {}) } });
    }),

  setAutomaticPickup: (address, location) =>
    set((s) => (s.activeRide ? s : withTrip(s, { ...s.draft, pickup: { address, location, automatic: true } }))),

  noteLatestPosition: (reading) =>
    set((s) => ({ latestPosition: newerReading(s.latestPosition, reading, Date.now()) })),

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
      return withTrip(s, { ...s.draft, dropoff: { address, location, ...(notes ? { notes } : {}) } });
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
      return { ...withVehicle(s, { ...s.draft, serviceType }), error: null };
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
      ...(activeRide && s.pendingReviewsById[activeRide.id] && {
        pendingReviewsById: { ...s.pendingReviewsById, [activeRide.id]: activeRide },
      }),
      ...(s.guestRidesEnabled || s.trackingRideSlots ? {
        selectedRideId: activeRide?.id ?? null,
        rideWithDriver: s.rideWithDriver?.id === activeRide?.id ? s.rideWithDriver : null,
        ...(s.activeRide?.id !== activeRide?.id && {
          splits: [], searchingDrivers: [], acceptedDriverBroadcast: null, isAcceptAnimating: false,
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
        draft: { ...s.draft, serviceType: 'triciclo_basico', serviceTypeChosen: false, delivery: { ...defaultDelivery } },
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
        promoCode: '',
        carriedPromoCode: null,
        promoResult: null,

        splits: [],
        activeRide: null,
        rideWithDriver: null,
        error: null,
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
  setError: (error) => set({ error }),
  // A result belongs to the code it was validated for: a different code clears
  // it, so a result (the signup code's auto-validated one included) never stays
  // on screen or rides with the booking under another code. The same code is a
  // no-op (returning `s` skips the update).
  setPromoCode: (promoCode) =>
    set((s) => (s.promoCode === promoCode ? s : { promoCode, promoResult: null })),
  setPromoResult: (promoResult) => set({ promoResult }),
  setSignupPromo: (signupPromo) => set({ signupPromo }),
  carryPromoCode: (code) =>
    set(() => {
      const c = code.trim();
      return c ? { promoCode: c, promoResult: null, carriedPromoCode: c } : {};
    }),
  setCorporateAccount: (account) =>
    set((s) => {
      if (account?.id === s.draft.corporateAccount?.id) return s;
      return {
        draft: account ? { ...s.draft, corporateAccount: account, paymentMethod: 'corporate' } : paidByRider(s.draft),
        // What was said about the ride was about the other payer. A price that did not come has nothing to do with it.
        corporateRefusal: null,
        ...(s.fareEstimate && { error: null }),
        // A code is for the rides the rider pays. One already applied waits for them to pay this one,
        // and is checked again then (carriedPromoCode).
        promoResult: null,
        ...(s.promoResult?.valid && { carriedPromoCode: s.promoCode.trim() }),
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
    set({ splits });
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
      promoCode: '',
      carriedPromoCode: null,
      promoResult: null,

      splits: [],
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
      promoCode: '',
      carriedPromoCode: null,
      promoResult: null,
      signupPromo: null,
      corporateRefusal: null,
      corporatePilotIds: [],

      splits: [],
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
