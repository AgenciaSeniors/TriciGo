'use client';

import { isUsableUsdCupRate, allowsGuestRide, guestRideContactError, guestRideFields, isValidContactPhone, normalizeGuestRideName, type GuestRideContact } from '@tricigo/utils';
import { GuestRideForm, GuestRideUnavailable, GUEST_RIDE_IDS } from '@/components/GuestRideForm';
import { FieldError, FormMessage } from '@/components/FormField';
import { ChoiceMark } from '@/components/ui/ChoiceMark';
import { Wordmark } from '@/components/ui/Wordmark';
import { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import Link from 'next/link';
import dynamic from 'next/dynamic';
import { useRouter } from 'next/navigation';
import { bookSignedOutTarget } from '@/lib/bookSignedOutRedirect';
import { DEMO_MODE, getMapFallbackLatLng } from '@/config/demo';
import { ADDRESS_MAX_LENGTH, addressTooLong, completeLine, presetLabel, saysItsBlock, usableAutoPosition } from '@/lib/pickedLocation';
import { coherentRidePreferences } from '@/lib/ridePreferences';
import { useShownAddress } from '@/lib/useShownAddress';
import { useTranslation } from '@tricigo/i18n/web';
import { formatTRC, formatTRCasUSD, formatCUP, serviceTypeToVehicleType, fetchETAsToPickup, enrichWithCrossStreets, adjustETAForVehicle, RIDE_CONFIG, haversineDistance, plausibleRoute, getErrorMessage, trimNotes, discountBaseCup, quoteFareBreakdown, fitsPassengers, noRoomReason, maxSharedOccupied, shareRideDiscount, isSignupPromoCode, signupPromoAction, signupPromoPrefill, deliveryVehicleOptions, deliveryFormProblems, deliveryAmount, isValidRecipientPhone, normalizeRecipientPhone, DELIVERY_MAX_DESCRIPTION, DELIVERY_MAX_RECIPIENT_NAME, DELIVERY_MAX_INSTRUCTIONS, deliveryDetailsErrorText, usableStoredAddress, estimateForRideMode, formatDistance } from '@tricigo/utils';
import type { DeliveryFormProblem, LocationPreset, ShareRideTerms, StreetLine, VehicleCargoCapabilities } from '@tricigo/utils';
import { rideService, fetchCarRoute, routeForVehicle, routeOfQuote, isRideTooFarError, nearbyService, customerService, corporateService, walletService, deliveryService, motoDeportivaService, useFeatureFlag, useGuestRidesEnabled, type SignupPromotion } from '@tricigo/api';
import type { FareEstimate, ServiceTypeSlug, PaymentMethod, NearbyVehicle, VehicleType, CorporateAccount, PackageCategory, RidePreferences } from '@tricigo/types';
import { usePartnerDiscount } from '@tricigo/api/hooks/usePartnerDiscount';
import { useGeolocation } from '../../hooks/useGeolocation';
import { useDestinationPredictions } from '../../hooks/useDestinationPredictions';
import { useMotoDeportivaStatus, isMotoDeportivaRequestable, refreshMotoDeportivaStatus } from '../../hooks/useMotoDeportivaStatus';
import { trackPromoApplied, trackRideRequested } from '../../lib/rideEvents';
import { reverseGeocode, type RouteResult } from '../../services/geoService';
import { useAuth } from '../providers';
import { AddressAutocomplete, type PickedAddressResult } from '@/components/AddressAutocomplete';
import { SplitInviteBanner } from '@/components/SplitInviteBanner';
import { HomeDashboard } from '@/components/HomeDashboard';
import { FareLines } from '@/components/FareLines';
import { WalletShortNotice } from '@/components/WalletShortNotice';
import { ScheduleRideField } from '@/components/ScheduleRideField';
import { serverNowMs, warmVehicleRoutes } from '@tricigo/api';
import { scheduleFromField, scheduleProblem, SCHEDULE_PROBLEM_TEXT } from '@tricigo/utils';
import { walletCoversFare } from '@tricigo/utils';
import { MapLoading } from '@/components/MapStatus';
import { MapThemeStyle } from '@/components/MapThemeStyle';
import { DeliveryVehiclePicker, blockedReason, packageSpecsFromForm, reasonLang } from '@/components/DeliveryVehiclePicker';
import { EndpointCard } from './EndpointCard';
import { PassengerStepper } from './PassengerStepper';
import { RequestBar } from './RequestBar';
import { PreferencesIcon, SeatsIcon } from './icons';
import './book.css';

/* Dynamic import — Mapbox GL JS requires `window` */
const BookingMap = dynamic(() => import('./BookingMap'), {
  ssr: false,
  loading: () => <div className="booking-map-canvas"><MapLoading style={{ borderRadius: 12 }} /></div>,
});

// Each service with the keys of its name and its line, and their Spanish defaults.
const SERVICE_TYPE_KEYS: {
  slug: ServiceTypeSlug;
  abbr: string;
  labelKey: string;
  defaultLabel: string;
  descKey: string;
  defaultDesc: string;
  icon: string;
}[] = [
  { slug: 'triciclo_basico', abbr: 'TC', labelKey: 'book.service_triciclo', defaultLabel: 'Triciclo', descKey: 'book.service_triciclo_desc', defaultDesc: 'Econ\u00f3mico', icon: '/images/vehicles/triciclo.png' },
  { slug: 'moto_standard', abbr: 'MT', labelKey: 'book.service_moto', defaultLabel: 'Moto', descKey: 'book.service_moto_desc', defaultDesc: 'R\u00e1pido', icon: '/images/vehicles/moto.png' },
  { slug: 'moto_deportiva', abbr: 'MD', labelKey: 'rider:service_type.moto_deportiva', defaultLabel: 'Moto Deportiva', descKey: 'rider:service_desc.moto_deportiva', defaultDesc: 'Exclusiva', icon: '/images/vehicles/moto_deportiva.png' },
  { slug: 'auto_standard', abbr: 'AT', labelKey: 'book.service_auto', defaultLabel: 'Auto', descKey: 'book.service_auto_desc', defaultDesc: 'C\u00f3modo', icon: '/images/vehicles/auto.png' },
  { slug: 'auto_confort', abbr: 'CF', labelKey: 'book.service_confort', defaultLabel: 'Confort', descKey: 'book.service_confort_desc', defaultDesc: 'Premium', icon: '/images/vehicles/confort.png' },
  { slug: 'mensajeria', abbr: 'DL', labelKey: 'book.service_mensajeria', defaultLabel: 'Mensajer\u00eda', descKey: 'book.service_mensajeria_desc', defaultDesc: 'Paquetes', icon: '/images/vehicles/mensajeria.png' },
];

type SelectionStep = 'pickup' | 'dropoff' | 'done';

/** What stopped a delivery request, said next to the field to fix (F32). */
type DeliveryErrorField = DeliveryFormProblem['field'] | 'vehicle';
const DELIVERY_FIELD_IDS: Record<DeliveryErrorField, string> = {
  description: 'delivery-description',
  recipient_name: 'delivery-recipient-name',
  recipient_phone: 'delivery-recipient-phone',
  weight: 'delivery-weight',
  measures: 'delivery-length',
  vehicle: 'delivery-vehicle',
};
const DELIVERY_ERROR_ID = 'delivery-field-error';

/** The blocks of the form the request bar takes the rider to. */
const DELIVERY_BLOCK_ID = 'book-delivery';
const PAYMENT_BLOCK_ID = 'book-payment';

/** What a person pays with when no company does: the payments Settings offers (TG-18). */
const ownPaymentOf = (value: string | null | undefined): PaymentMethod | null =>
  (['cash', 'tricicoin', 'mixed'] as const).find((method) => method === value) ?? null;

/** Puts the field to fix in sight, with the focus. */
function revealField(id: string) {
  const field = document.getElementById(id);
  field?.focus({ preventScroll: true });
  field?.scrollIntoView?.({ behavior: 'smooth', block: 'center' });
}

/** How old the delivery vehicle capabilities can be before the tab re-reads them on focus. */
const CARGO_CAPS_MAX_AGE_MS = 60_000;

/** The points of a route, in order: what a price was computed for. */
function routeKey(pickup: LocationPreset | null, dropoff: LocationPreset | null, waypoints: readonly LocationPreset[]): string {
  if (!pickup || !dropoff) return '';
  return [pickup, ...waypoints, dropoff].map((p) => `${p.latitude},${p.longitude}`).join('|');
}

export default function BookPage() {
  useEffect(() => { warmVehicleRoutes(); }, []);
  const router = useRouter();
  const { t } = useTranslation('web');
  const { user, isLoading } = useAuth();
  useEffect(() => {
    if (!isLoading && !user) router.replace(bookSignedOutTarget(window.location.search));
  }, [isLoading, user, router]);

  if (isLoading || !user) {
    return (
      <div style={{ minHeight: '100vh', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
        <div style={{ textAlign: 'center', color: 'var(--text-tertiary)' }}>
          <h1 className="sr-only">{t('book.title')}</h1>
          <Wordmark />
        </div>
      </div>
    );
  }
  // Another account in this browser starts its own booking: the discount, the company, the preferences
  // and the balance of the one before are not its own.
  return <Booking key={user.id} user={user} />;
}

function Booking({ user }: { user: NonNullable<ReturnType<typeof useAuth>['user']> }) {
  const router = useRouter();
  const { t, i18n } = useTranslation('web');
  /** The name of a service in the page's language. */
  const serviceLabel = (slug: string): string => {
    const svc = SERVICE_TYPE_KEYS.find((s) => s.slug === slug);
    return svc ? t(svc.labelKey, { defaultValue: svc.defaultLabel }) : '';
  };
  const mapboxToken = process.env.NEXT_PUBLIC_MAPBOX_TOKEN || '';

  /* ─── Saved locations & corporate accounts ─── */
  const [savedLocations, setSavedLocations] = useState<Array<{ label: string; address: string; latitude: number; longitude: number }>>([]);
  const [corporateAccounts, setCorporateAccounts] = useState<CorporateAccount[]>([]);
  const [selectedCorporateId, setSelectedCorporateId] = useState<string | null>(null);

  /* ─── Ride preferences (parity con app móvil) ───
     Saved in /profile/ride-preferences (customer_profiles.ride_preferences);
     sent as rider_preferences on createRide so the driver sees them — same
     source + shape as the mobile client (useRide.ts). */
  const ridePreferencesEnabled = useFeatureFlag('ride_preferences_enabled');
  // TG-132: "Programar viaje" stays hidden while the apps do not have it.
  const scheduledRidesEnabled = useFeatureFlag('scheduled_rides_enabled');
  const [ridePrefs, setRidePrefs] = useState<RidePreferences>({});

  useEffect(() => {
    async function loadSaved() {
      try {
        const { getSupabaseClient } = await import('@tricigo/api');
        const supabase = getSupabaseClient();
        const { data: { user } } = await supabase.auth.getUser();
        if (!user) return;
        const profile = await customerService.getProfile(user.id);
        if (profile?.saved_locations?.length) {
          setSavedLocations(profile.saved_locations.filter((l: any) => l.latitude && l.longitude));
        }
        if (profile?.ride_preferences) {
          setRidePrefs(coherentRidePreferences(profile.ride_preferences));
        }
        setDefaultPayment(ownPaymentOf(profile?.default_payment_method));
        corporateService.getMyAccounts(user.id).then(setCorporateAccounts).catch(() => {});
      } catch { /* ignore — saved locations are optional */ }
    }
    loadSaved();
  }, []);

  /* ─── Location state ─── */
  const [pickup, setPickup] = useState<LocationPreset | null>(null);
  // The pickup that came from this device's position. Someone else may leave from another place (TG-10).
  const [herePickup, setHerePickup] = useState<LocationPreset | null>(null);
  const pickupIsHere = !!pickup && pickup === herePickup;
  const [dropoff, setDropoff] = useState<LocationPreset | null>(null);
  // 00578: notes for the driver at each endpoint (parity with the mobile
  // client's AddressDetailsSheet). Sent as pickup_notes / dropoff_notes.
  const [pickupNotes, setPickupNotes] = useState('');
  const [dropoffNotes, setDropoffNotes] = useState('');
  const [selectionStep, setSelectionStep] = useState<SelectionStep>('pickup');
  // TG-126 (F25): the page and the map start from the same point (La Habana in
  // production, the demo city in demo mode), and the map then reports where it
  // settled.
  const [initialMapCenter] = useState(() => getMapFallbackLatLng());
  const [mapCenter, setMapCenter] = useState(initialMapCenter);
  const [mapUnavailable, setMapUnavailable] = useState(false);
  const handleMapUnavailable = useCallback(() => setMapUnavailable(true), []);

  /* ─── Ride state ─── */
  const [serviceType, setServiceType] = useState<ServiceTypeSlug>('triciclo_basico');
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>('cash');
  /** The choice of Settings (customer_profiles.default_payment_method), once it is read. */
  const [defaultPayment, setDefaultPayment] = useState<PaymentMethod | null>(null);
  /** How the person pays when no company does, and whether they picked it for this ride. */
  const ownPayment = useRef<{ method: PaymentMethod; picked: boolean }>({ method: 'cash', picked: false });
  const pickPayment = (method: PaymentMethod) => {
    ownPayment.current = { method, picked: true };
    setPaymentMethod(method);
  };
  const [walletRatio, setWalletRatio] = useState(0.5);
  const [walletBalance, setWalletBalance] = useState<number>(0);
  // TG-81: only a balance actually read can say the wallet falls short.
  const [walletBalanceKnown, setWalletBalanceKnown] = useState(false);
  const [estimate, setEstimate] = useState<FareEstimate | null>(null);
  const [allEstimates, setAllEstimates] = useState<Record<string, FareEstimate | null>>({});
  const [fareFailures, setFareFailures] = useState<{ route: string; generation: number; errors: Record<string, unknown> } | null>(null);
  const [estimateLoading, setEstimateLoading] = useState(false);
  const [deliveryVehicle, setDeliveryVehicle] = useState<ServiceTypeSlug>('moto_standard');
  const routeService = serviceType === 'mensajeria' ? deliveryVehicle : serviceType;
  const [isRequesting, setIsRequesting] = useState(false);
  const [isScheduled, setIsScheduled] = useState(false);
  /* ─── Moto Deportiva (single-pilot exclusive service) ─── */
  const { card: motoCard, setWaitlist: setMotoWaitlist } = useMotoDeportivaStatus(true);
  // Why it cannot be requested now, or null. If it was chosen it stays chosen, says why and the request
  // button is off; the page never picks Moto in its place (Eduardo, 25/12). The server rejects it for
  // company-paid and scheduled rides too.
  const motoLockedReason = !motoCard.requestable
    ? (motoCard.reason === 'busy'
      ? t('moto_deportiva.busy', { defaultValue: 'Ocupada · en un viaje' })
      : t('moto_deportiva.unavailable', { defaultValue: 'No disponible ahora' }))
    : selectedCorporateId || isScheduled
      ? t('moto_deportiva.mode_blocked', { defaultValue: 'No disponible para viajes de empresa o programados' })
      : null;
  // Not while a request is on its way: the rider's own ride is what turns the pilot to busy.
  const motoChosenLocked = serviceType === 'moto_deportiva' && motoLockedReason !== null && !isRequesting;
  const selectedEstimate = motoChosenLocked ? null : serviceType === 'mensajeria'
    // A delivery reads its own copy of the vehicle's quote, without the zone minimum (00725).
    ? estimateForRideMode(allEstimates[deliveryVehicle], true) || null
    : allEstimates[serviceType] || null;
  // TG-81: the same rule the request applies (walletCoversFare), shown before the tap.
  const walletShort = paymentMethod === 'tricicoin' && walletBalanceKnown && !!selectedEstimate
    && !walletCoversFare(walletBalance, selectedEstimate.estimated_fare_trc ?? selectedEstimate.estimated_fare_cup);

  const [showOptions, setShowOptions] = useState(false);
  const [isEstimating, setIsEstimating] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // TG-357: the route the pricing refused as longer than the longest ride, with the
  // refusal. It belongs to the route, not to `error`: changing the vehicle, a request
  // that failed or a cleared error leave it, and only another route removes it.
  const [tooFarRoute, setTooFarRoute] = useState<{ route: string; err: unknown } | null>(null);

  /* ─── Route & address state ─── */
  // TG-126 review round 1 (B10): each endpoint is one pick (name, original
  // address, point) plus the street line of its point when it arrives. The
  // field, the map and the request all read the same composed text.
  const [pickupLine, setPickupLine] = useState<StreetLine | null>(null);
  const [dropoffLine, setDropoffLine] = useState<StreetLine | null>(null);
  const pickupAddress = pickup ? presetLabel(pickup, pickupLine) : null;
  const dropoffAddress = dropoff ? presetLabel(dropoff, dropoffLine) : null;
  // The line a request waits for, by endpoint generation (bounded, completeLine).
  const pickupCompletionRef = useRef<Promise<StreetLine | null>>(Promise.resolve(null));
  const dropoffCompletionRef = useRef<Promise<StreetLine | null>>(Promise.resolve(null));
  // Lines of the stops, by stop (never by index).
  const stopCompletionRef = useRef(new WeakMap<LocationPreset, Promise<StreetLine | null>>());
  // B09: while the rider types in a field, it shows the text, not the old pick.
  const [pickupEditing, setPickupEditing] = useState(false);
  const [dropoffEditing, setDropoffEditing] = useState(false);
  // B07: any choice of the rider (a pick, a confirm, a pan, a clear, a swap, a
  // reset, a restored draft) ends the GPS fills still in flight.
  const locationGenRef = useRef(0);
  const { shownAddress, shownName } = useShownAddress();
  /** What the map asked for: the car's route and this vehicle's. The one of the price is the one shown (TG-89). */
  const [askedRoute, setAskedRoute] = useState<{ own: RouteResult; car: RouteResult | null } | null>(null);
  const [routeLoading, setRouteLoading] = useState(false);

  /* ─── Center pin state (for BookingMap) ─── */
  const [centerAddress, setCenterAddress] = useState<string | null>(null);
  const [centerAddressLoading, setCenterAddressLoading] = useState(false);
  // The point centerAddress was looked up for (also when the lookup failed).
  const [centerAddressPoint, setCenterAddressPoint] = useState<{ latitude: number; longitude: number } | null>(null);
  const pickupGeoIdRef = useRef(0); // Race condition guard for pickup reverse geocode
  const dropoffGeoIdRef = useRef(0); // Race condition guard for dropoff reverse geocode
  const [flyToTarget, setFlyToTarget] = useState<{ latitude: number; longitude: number } | null>(null);

  /* ─── Waypoints state (W1.1) ─── */
  const [waypoints, setWaypoints] = useState<LocationPreset[]>([]);
  // The route priced last; estimates of another route are dropped (B09).
  const routeKeyRef = useRef('');
  routeKeyRef.current = routeKey(pickup, dropoff, waypoints);
  // Review round 2 (B10): the stops list a request was made with (by identity).
  const waypointsRef = useRef(waypoints);
  waypointsRef.current = waypoints;
  const [addingWaypoint, setAddingWaypoint] = useState(false);

  /* ─── Promo code state (W1.3) ─── */
  const [promoCode, setPromoCode] = useState('');
  const [promoValidating, setPromoValidating] = useState(false);
  /** `base`: the fare the discount was counted on. It is worth nothing on another one. */
  const [promoResult, setPromoResult] = useState<{ valid: boolean; promoId?: string; discount: number; base?: number; error?: string } | null>(null);
  // Sequence of promo validations. Every place that invalidates the result
  // bumps it, so a response that lands afterwards (computed for another code
  // or another fare) is dropped instead of shown.
  const promoReqRef = useRef(0);

  // PASS #3 PROMO-STALE (extendido en PASS 2): clear a validated promo when
  // ANYTHING the discount was computed against changes — service type, the
  // route (pickup/dropoff), or the delivery vehicle. The server trigger
  // recomputes the discount over the NEW fare, so a stale "-$600" chip over a
  // cheaper route showed a total the server would never charge.
  useEffect(() => {
    promoReqRef.current++;
    setPromoResult(null);
    // Also clear a stale validation error (e.g. "destino a menos de 200m") once
    // the rider changes the input it complained about — handleEstimateAll never
    // resets it, so it lingered above a fresh, valid estimate until next submit.
    setError(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [serviceType, deliveryVehicle, pickup?.latitude, pickup?.longitude, dropoff?.latitude, dropoff?.longitude]);

  /* ─── Shared ride (triciclo only) + passenger count ─── */
  const [shareRide, setShareRide] = useState(false);
  const [passengerCount, setPassengerCount] = useState(1);
  // The terms the server uses (00559), read from it like the app does. Without them nothing is
  // taken off: the rider sees at most what the server charges.
  const [shareTerms, setShareTerms] = useState<ShareRideTerms | null>(null);
  useEffect(() => { void rideService.getShareRideTerms().then(setShareTerms); }, []);
  // A code the rider brought (a link, or a promotion tapped below the form). It
  // only applies once there is a price, so the top of the page says it is there (F38).
  const [readyPromo, setReadyPromo] = useState<string | null>(null);
  // Pre-fill the promo field from a /promo/<code> deep link (?promo=) or a
  // pending code stashed by /promo/<code> for a guest who then logged in. The
  // rider taps "Aplicar" once a fare estimate exists (validation needs a fare).
  useEffect(() => {
    let pending: string | null = null;
    try {
      pending = new URLSearchParams(window.location.search).get('promo')
        || sessionStorage.getItem('tricigo_pending_promo');
      if (pending) sessionStorage.removeItem('tricigo_pending_promo');
    } catch { /* ignore */ }
    if (pending) {
      setPromoCode(pending.trim());
      setReadyPromo(pending.trim());
    }
  }, []);
  // 00665: the promotion of the code the user registered with. Loaded after the
  // ?promo= / pending-link prefill above, so a code from a link always wins.
  const [signupPromo, setSignupPromo] = useState<SignupPromotion | null>(null);
  useEffect(() => {
    if (!user.id) return;
    let cancelled = false;
    void rideService.getMySignupPromotion().then((promo) => {
      if (cancelled) return;
      setSignupPromo(promo);
      setPromoCode((cur) => signupPromoPrefill(cur, promo?.code ?? null) ?? cur);
    });
    return () => {
      cancelled = true;
    };
  }, [user.id]);
  const showsSignupPromo = !!signupPromo && isSignupPromoCode(promoCode, signupPromo.code);
  // The server discounts the fare without the stops (00633).
  const discountBase = discountBaseCup(selectedEstimate);
  // TG-478: why the vehicle does not take everyone, or null. Not before the trip is set, when
  // there is nothing to request yet.
  const noRoom = pickup && dropoff ? noRoomReason(serviceType, passengerCount) : null;
  // More people than a shared trip takes (up to 6 fit in a triciclo): sharing is not offered, and
  // one turned on before the group grew goes off, like the app.
  const canShare = passengerCount <= (shareTerms ? maxSharedOccupied(shareTerms) : 3);
  const offersSharing = serviceType === 'triciclo_basico' && canShare;
  useEffect(() => {
    if (!canShare) setShareRide(false);
  }, [canShare]);
  const sharePreview = offersSharing && shareRide && shareTerms
    ? shareRideDiscount({ base: discountBase, occupied: passengerCount, terms: shareTerms })
    : null;
  const shareDiscountCup = sharePreview?.discount ?? 0;
  const shareFreeSeats = sharePreview?.freeSeats ?? 0;
  // The code counts on the price on screen, or not at all: what the button says and what is sent
  // both read it from here. A new price counts it again (the effect by handleApplyPromo).
  const appliedPromo = promoResult?.valid && promoResult.base === discountBase ? promoResult : null;
  const promoDiscountCup = Math.max(0, appliedPromo?.discount ?? 0);
  // A partner place at the destination and a code do not add up: the server takes the larger
  // (00559). For a company its limit is the company's own commission, which the preview does not
  // know, so there nothing is promised.
  const partnerDiscount = usePartnerDiscount(selectedCorporateId ? null : dropoff, discountBase, serviceType === 'mensajeria' ? 'cargo' : 'passenger', selectedEstimate);
  const partnerDiscountCup = partnerDiscount?.discount_cup ?? 0;
  // The price of the button and its rows come from the same place, so they add up (TG-36).
  const fare = selectedEstimate
    ? quoteFareBreakdown(selectedEstimate, { promoCup: Math.max(promoDiscountCup, partnerDiscountCup), shareCup: shareDiscountCup })
    : null;
  const displayFareCup = fare?.totalCup ?? 0;
  const displayFareTrc = selectedEstimate && displayFareCup === selectedEstimate.estimated_fare_cup
    ? selectedEstimate.estimated_fare_trc ?? undefined
    : undefined;

  /* ─── Schedule a future ride (parity con app móvil) ─── */
  const [scheduleDate, setScheduleDate] = useState('');
  // The field is Cuba's clock, not the browser's (TG-90). The hour picks the price band.
  const scheduledIso = isScheduled ? scheduleFromField(scheduleDate)?.toISOString() : undefined;
  // TG-90 B3: what a price or a request belongs to is the switch and the field as the rider left
  // them, counted on every edit. An hour for now and "for later" with the field emptied both give
  // no ISO, so the ISO alone let a quote for now book while the screen said "Programar".
  const scheduleGenRef = useRef(0);

  /* ─── Estimate freshness (X1.3: reject stale > FARE_ESTIMATE_TTL_MS) ─── */
  const fareEstimatedAtRef = useRef<number | null>(null);

  /* ─── Double-submit guards (sync refs — state updates are async) ─── */
  const isSubmittingRef = useRef(false);
  const pendingRequestIdRef = useRef<string | null>(null);

  /* ─── Delivery state ─── */
  const [deliveryDetails, setDeliveryDetails] = useState({
    recipient_name: '',
    recipient_phone: '',
    package_description: '',
    package_category: 'paquete_pequeno' as string,
    estimated_weight_kg: '',
    special_instructions: '',
    client_accompanies: false,
    package_length_cm: '',
    package_width_cm: '',
    package_height_cm: '',
  });

  // Which vehicles can take this package (TG-9 point 2). Dispatch skips a
  // vehicle that cannot (00524), so picking one that none can gets zero offers.
  // Read once a delivery is chosen, and again when the tab comes back (focus,
  // visible, online) if the last read is older than CARGO_CAPS_MAX_AGE_MS:
  // drivers connect and disconnect while the page stays open. Until the first
  // read arrives, or if it fails, nothing is blocked: the server still filters.
  // A failed refresh keeps the last list.
  const [cargoCaps, setCargoCaps] = useState<VehicleCargoCapabilities[] | null>(null);
  const [cargoCapsFailed, setCargoCapsFailed] = useState(false);
  const cargoCapsReadAt = useRef(0);
  const [cargoCapsTick, setCargoCapsTick] = useState(0);
  useEffect(() => {
    if (serviceType !== 'mensajeria') return;
    if (Date.now() - cargoCapsReadAt.current < CARGO_CAPS_MAX_AGE_MS) return;
    let alive = true;
    deliveryService.getCargoVehicleCaps()
      .then((caps) => {
        if (!alive) return;
        cargoCapsReadAt.current = Date.now();
        setCargoCaps(caps);
        setCargoCapsFailed(false);
      })
      // Unknown: keep what we had (null blocks nothing), and say so on screen.
      .catch(() => { if (alive) setCargoCapsFailed(true); });
    return () => { alive = false; };
  }, [serviceType, cargoCapsTick]);
  useEffect(() => {
    if (serviceType !== 'mensajeria') return;
    const again = () => {
      if (document.visibilityState !== 'hidden') setCargoCapsTick((n) => n + 1);
    };
    window.addEventListener('focus', again);
    window.addEventListener('online', again);
    document.addEventListener('visibilitychange', again);
    return () => {
      window.removeEventListener('focus', again);
      window.removeEventListener('online', again);
      document.removeEventListener('visibilitychange', again);
    };
  }, [serviceType]);
  // TG-4: whether this account can send by bicycle. Null until it is known.
  const [bicycleAvailable, setBicycleAvailable] = useState<boolean | null>(null);
  const bicycleUserId = user.id;
  useEffect(() => {
    if (!bicycleUserId) { setBicycleAvailable(null); return; }
    let alive = true;
    deliveryService.canOrderBicycle(bicycleUserId)
      .then((available) => { if (alive) setBicycleAvailable(available); })
      .catch(() => { /* unknown: the bicycle is not shown; asked again on focus */ });
    return () => { alive = false; };
  }, [bicycleUserId, cargoCapsTick]);
  const deliveryOptions = useMemo(
    () => deliveryVehicleOptions(cargoCaps, packageSpecsFromForm(deliveryDetails), { includeBicycle: bicycleAvailable === true }),
    [cargoCaps, deliveryDetails, bicycleAvailable],
  );
  useEffect(() => {
    if (bicycleAvailable === false && deliveryVehicle === 'bicicleta_envio') setDeliveryVehicle('moto_standard');
  }, [bicycleAvailable, deliveryVehicle]);
  // A bicycle carries no one: choosing it clears "Voy con el envío", so going back to the moto does
  // not bring it back unasked (TG-4, Codex review of #1551). An effect, so a choice made by code too.
  useEffect(() => {
    if (deliveryVehicle === 'bicicleta_envio' && deliveryDetails.client_accompanies) {
      setDeliveryDetails((d) => ({ ...d, client_accompanies: false }));
    }
  }, [deliveryVehicle, deliveryDetails.client_accompanies]);
  const deliveryLang = reasonLang(i18n.language);

  const [deliveryError, setDeliveryError] = useState<{ field: DeliveryErrorField; message: string } | null>(null);
  // Fixing anything in the form clears it.
  useEffect(() => { setDeliveryError(null); }, [deliveryDetails, deliveryVehicle, serviceType]);

  useEffect(() => {
    if (deliveryError) revealField(DELIVERY_FIELD_IDS[deliveryError.field]);
  }, [deliveryError]);

  /* ─── Nearby vehicles state ─── */
  const [nearbyVehicles, setNearbyVehicles] = useState<NearbyVehicle[]>([]);
  const [vehiclesLoading, setVehiclesLoading] = useState(false);

  /* ─── ETA by vehicle type (closest driver per type) ─── */
  const [etaByType, setEtaByType] = useState<Record<VehicleType, number | null>>({
    triciclo: null,
    moto: null,
    auto: null,
    confort: null,
    bicicleta: null,
  });

  /* ─── Fetch nearby vehicles when pickup changes ─── */
  // TG-4: find_nearby_vehicles leaves bicycles out unless asked for them, so a bicycle delivery asks.
  const mapBicycles = serviceType === 'mensajeria' && deliveryVehicle === 'bicicleta_envio';
  useEffect(() => {
    if (!pickup) {
      setNearbyVehicles([]);
      setEtaByType({ triciclo: null, moto: null, auto: null, confort: null, bicicleta: null });
      return;
    }

    let cancelled = false;

    async function fetchVehicles() {
      setVehiclesLoading(true);
      try {
        const vehicles = await nearbyService.findNearbyVehicles({
          lat: pickup!.latitude,
          lng: pickup!.longitude,
          vehicleType: mapBicycles ? 'bicicleta' : null,
          // Match the mobile client's useNearbyVehicles (5km / 30) for parity.
          radiusM: 5000,
          limit: 30,
        });
        if (cancelled) return;
        setNearbyVehicles(vehicles);

        // Calculate ETA per vehicle type (closest driver of each type)
        const typeGroups: Record<VehicleType, NearbyVehicle | null> = { triciclo: null, moto: null, auto: null, confort: null, bicicleta: null };
        for (const v of vehicles) {
          const vt = v.vehicle_type as VehicleType;
          if (vt && !typeGroups[vt]) {
            typeGroups[vt] = v; // first = closest (RPC returns sorted by distance)
          }
        }

        const etaTypes: VehicleType[] = mapBicycles ? ['bicicleta'] : ['triciclo', 'moto', 'auto', 'confort'];
        const closestPerType = etaTypes
          .map((vt) => typeGroups[vt])
          .filter(Boolean) as NearbyVehicle[];

        if (closestPerType.length > 0) {
          const origins = closestPerType.map((v) => ({ lat: v.latitude, lng: v.longitude }));
          const dest = { lat: pickup!.latitude, lng: pickup!.longitude };
          const etas = await fetchETAsToPickup(origins, dest);

          if (!cancelled) {
            const VT_TO_SERVICE: Record<VehicleType, ServiceTypeSlug> = {
              triciclo: 'triciclo_basico', moto: 'moto_standard', auto: 'auto_standard', confort: 'auto_confort',
              bicicleta: 'bicicleta_envio',
            };
            const newEtas: Record<VehicleType, number | null> = { triciclo: null, moto: null, auto: null, confort: null, bicicleta: null };
            let idx = 0;
            for (const vt of etaTypes) {
              if (typeGroups[vt]) {
                const etaResult = etas[idx];
                if (etaResult) {
                  const adjustedS = adjustETAForVehicle(etaResult.duration_s, VT_TO_SERVICE[vt]);
                  newEtas[vt] = Math.ceil(adjustedS / 60);
                }
                idx++;
              }
            }
            setEtaByType(newEtas);
          }
        } else if (!cancelled) {
          setEtaByType({ triciclo: null, moto: null, auto: null, confort: null, bicicleta: null });
        }
      } catch (err) {
        console.warn('Failed to fetch nearby vehicles:', err);
        if (!cancelled) {
          setNearbyVehicles([]);
          setEtaByType({ triciclo: null, moto: null, auto: null, confort: null, bicicleta: null });
        }
      } finally {
        if (!cancelled) setVehiclesLoading(false);
      }
    }

    fetchVehicles();
    return () => { cancelled = true; };
  }, [pickup, mapBicycles]);

  /* ─── Reverse geocode map center for center pin ─── */
  useEffect(() => {
    if (selectionStep === 'done' || mapUnavailable) {
      setCenterAddress(null);
      setCenterAddressPoint(null);
      return;
    }
    // TG-126 (F25): the text of the previous point goes at once.
    setCenterAddress(null);
    setCenterAddressPoint(null);
    setCenterAddressLoading(true);
    const point = { latitude: mapCenter.latitude, longitude: mapCenter.longitude };
    // Set when the map moves, the step changes or the page closes: a lookup
    // already out then writes nothing.
    let cancelled = false;
    const timeout = setTimeout(async () => {
      try {
        const addr = await reverseGeocode(point.latitude, point.longitude);
        if (!cancelled) setCenterAddress(addr);
      } catch {
        if (!cancelled) setCenterAddress(null);
      } finally {
        if (!cancelled) {
          setCenterAddressPoint(point);
          setCenterAddressLoading(false);
        }
      }
    }, 400);
    return () => {
      cancelled = true;
      clearTimeout(timeout);
    };
  }, [mapCenter.latitude, mapCenter.longitude, selectionStep, mapUnavailable]);

  /* ─── Geolocation ─── */
  const {
    latitude: userLat,
    longitude: userLng,
    loading: geoLoading,
    error: geoError,
    requestLocation,
  } = useGeolocation({ enabled: true });  // TG-59: this part of the page only exists after the session gate
  const userLocation = userLat && userLng ? { latitude: userLat, longitude: userLng } : null;
  // B03: the search boxes look around the map's center while there is a map.
  // Without one, the pickup is searched around a usable GPS fix and the
  // destination around the pickup, or nationally when there is neither.
  const autoPosition = usableAutoPosition(userLat, userLng, DEMO_MODE);
  const pickupSearchOrigin = useMemo(
    () => (mapUnavailable ? autoPosition ?? undefined : mapCenter),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [mapUnavailable, mapCenter, autoPosition?.latitude, autoPosition?.longitude],
  );
  const dropoffSearchOrigin = useMemo(
    () => (mapUnavailable
      ? (pickup ? { latitude: pickup.latitude, longitude: pickup.longitude } : autoPosition ?? undefined)
      : mapCenter),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [mapUnavailable, mapCenter, pickup?.latitude, pickup?.longitude, autoPosition?.latitude, autoPosition?.longitude],
  );

  /* ─── Destination predictions (clustered from completed-ride history) ─── */
  const { predictions: destinationPredictions } = useDestinationPredictions(user.id);

  const onNotifyMotoDeportiva = async () => {
    try { await setMotoWaitlist(true); } catch { /* best effort */ }
  };

  /* ─── Auto-set pickup from user location (like Uber) ─── */
  const autoSetPickupRef = useRef(false);

  /** Who the ride of the draft was for, when it was not for whoever books it. */
  const [draftGuest, setDraftGuest] = useState<{ name: string } | null>(null);

  // A supported campaign link takes priority over the previous trip's
  // motorcycle preference. Both can use the same saved endpoints.
  useEffect(() => {
    const param = new URLSearchParams(window.location.search).get('service');
    const requested = SERVICE_TYPE_KEYS.find(service => service.slug === param);
    if (requested) setServiceType(requested.slug);
    try {
      const raw = sessionStorage.getItem('tricigo_book_draft');
      if (!raw) return;
      sessionStorage.removeItem('tricigo_book_draft');
      const d = JSON.parse(raw) as { pickup?: LocationPreset; dropoff?: LocationPreset; serviceType?: ServiceTypeSlug; owner?: string; guest?: { name?: string }; paymentMethod?: string; walletRatio?: number | null };
      // The trip of another account of this browser.
      if (d.owner !== user.id) return;
      const ok = (l?: LocationPreset): l is LocationPreset => !!l && Number.isFinite(l.latitude) && Number.isFinite(l.longitude);
      // TG-105: the texts of a ride are stored text; send what the server resolves.
      // TG-126: a draft's text is the ride's address, never a separate name.
      const kept = (l: LocationPreset): LocationPreset => {
        const address = usableStoredAddress(l.address, l);
        return { ...l, label: address, address };
      };
      if (ok(d.pickup)) { autoSetPickupRef.current = true; handleSetPickup(kept(d.pickup)); }
      if (ok(d.dropoff)) handleSetDropoff(kept(d.dropoff));
      // Each setter reads the other end as it was before the draft: with both, nothing is left to choose.
      if (ok(d.pickup) && ok(d.dropoff)) setSelectionStep('done');
      if (!requested && d.serviceType === 'moto_standard') setServiceType('moto_standard');
      if (d.guest) setDraftGuest({ name: String(d.guest.name ?? '') });
      // It is paid as the ride it replaces, whatever Settings says.
      const payment = ownPaymentOf(d.paymentMethod);
      if (payment) pickPayment(payment);
      if (payment === 'mixed' && typeof d.walletRatio === 'number') setWalletRatio(d.walletRatio);
    } catch { /* ignore a broken draft */ }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (autoSetPickupRef.current) return; // Only once
    if (userLat == null || userLng == null || pickup) return; // Need coords + no pickup yet
    // B08: only a real point, and in production a point in Cuba, fills the
    // pickup by itself. A later valid fix may still do it.
    const fix = usableAutoPosition(userLat, userLng, DEMO_MODE);
    if (!fix) return;

    autoSetPickupRef.current = true;
    // B07: a choice of the rider made while this runs wins.
    const gen = ++locationGenRef.current;

    // Fly map to user's location immediately (before reverse geocode resolves)
    setFlyToTarget(fix);

    (async () => {
      try {
        const address = await reverseGeocode(fix.latitude, fix.longitude);
        if (!address || gen !== locationGenRef.current) return;
        const here: LocationPreset = {
          label: address,
          address: address,
          latitude: fix.latitude,
          longitude: fix.longitude,
        };
        handleSetPickup(here);
        setHerePickup(here);
      } catch { /* ignore — user can set manually */ }
    })();
  }, [userLat, userLng, pickup]);

  /* ─── Load wallet balance ─── */
  useEffect(() => {
    if (!user.id) return;
    walletService.getBalance(user.id).then(({ available }) => {
      setWalletBalance(available);
      setWalletBalanceKnown(true);
    }).catch(() => {
      // Cached balance is only used for the mixed-payment slider clamp; the
      // authoritative check re-fetches fresh balance at confirm time.
    });
  }, [user.id]);

  /** Format price based on current payment method */
  function formatPrice(cupAmount: number, trcAmount?: number): string {
    if (paymentMethod === 'tricicoin') {
      return formatTRC(trcAmount ?? cupAmount);
    }
    return formatCUP(cupAmount);
  }

  /** Get the fare amount based on current payment method */
  function getFareAmount(est: FareEstimate | null): number {
    if (!est) return 0;
    return paymentMethod === 'tricicoin' ? (est.estimated_fare_trc ?? est.estimated_fare_cup) : est.estimated_fare_cup;
  }

  /* ─── Route: through the stops, in order (F31) ─── */
  const routeTripRef = useRef('');
  /** The car's route of this trip: another vehicle starts from it instead of asking again. */
  const carRouteRef = useRef<{ trip: string; route: Promise<RouteResult | null> } | null>(null);
  useEffect(() => {
    // Another vehicle on the same trip (TG-89) keeps the line drawn until its own answers.
    const trip = JSON.stringify([pickup, ...waypoints, dropoff].map((p) => p && [p.latitude, p.longitude]));
    const sameTrip = trip === routeTripRef.current;
    routeTripRef.current = trip;
    if (!sameTrip) {
      setAskedRoute(null);
    }
    if (!pickup || !dropoff) {
      setRouteLoading(false);
      return;
    }
    // A newer pickup, destination or stop drops this answer.
    let current = true;
    if (!sameTrip) setRouteLoading(true);
    const points = [pickup, ...waypoints, dropoff].map((p) => ({ lat: p.latitude, lng: p.longitude }));
    const asked = carRouteRef.current?.trip === trip ? carRouteRef.current : { trip, route: fetchCarRoute(points).catch(() => null) };
    carRouteRef.current = asked;
    asked.route
      .then(async (carRoute) => {
        if (!carRoute && carRouteRef.current === asked) carRouteRef.current = null; // a failure is asked again
        const own = current ? await routeForVehicle(carRoute, points, routeService) : null;
        if (current && own) setAskedRoute({ own, car: carRoute });
      })
      .catch(() => { /* the map draws straight lines */ })
      .finally(() => { if (current) setRouteLoading(false); });
    return () => { current = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pickup?.latitude, pickup?.longitude, dropoff?.latitude, dropoff?.longitude, waypoints, routeService]);
  const [routeCoords, routeInfo] = useMemo(() => {
    if (!pickup || !dropoff) return [null, null];
    const through = [pickup, ...waypoints, dropoff];
    const route = routeOfQuote(selectedEstimate, through.map((p) => ({ lat: p.latitude, lng: p.longitude })), askedRoute?.own ?? null, askedRoute?.car ?? null);
    // TG-106: the fare's rule (plausibleRoute), so the summary never reads "0.0 km".
    return route ? [route.coordinates, plausibleRoute(route, through)] : [null, null];
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pickup?.latitude, pickup?.longitude, dropoff?.latitude, dropoff?.longitude, waypoints, selectedEstimate, askedRoute]);

  /* ─── Map handlers ─── */
  /**
   * Start (or end, with no pick) the street line of an endpoint, under its
   * generation: an answer for a previous pick, a swap or a clear is dropped.
   * TG-105: the line only adds its corner to the picked address.
   */
  function startCompletion(side: 'pickup' | 'dropoff', loc: LocationPreset | null, known: StreetLine | null = null) {
    const genRef = side === 'pickup' ? pickupGeoIdRef : dropoffGeoIdRef;
    const completionRef = side === 'pickup' ? pickupCompletionRef : dropoffCompletionRef;
    const setLine = side === 'pickup' ? setPickupLine : setDropoffLine;
    const gen = ++genRef.current;
    setLine(known);
    if (!loc || known || saysItsBlock(loc)) {
      completionRef.current = Promise.resolve(known);
      return;
    }
    const pending = completeLine(loc.latitude, loc.longitude);
    completionRef.current = pending;
    pending.then((line) => {
      if (gen === genRef.current && line) setLine(line);
    });
  }

  /** A new pick for an endpoint replaces its point, its line and its note. */
  /**
   * Review round 2 (B07): the rider's first gesture on the pickup or the map
   * (typing, clearing, panning, confirming, swapping, using the location) ends
   * the automatic fill for good, even before the browser's first position.
   */
  function endPickupAutofill() {
    autoSetPickupRef.current = true;
  }

  function handleSetPickup(loc: LocationPreset, details: string | null = null) {
    ++locationGenRef.current;
    endPickupAutofill();
    setPickup(loc);
    setPickupEditing(false);
    setPickupNotes(details ?? '');
    setEstimate(null);
    setAllEstimates({});
    setSelectionStep(dropoff ? 'done' : 'dropoff');
    startCompletion('pickup', loc);
    setFlyToTarget({ latitude: loc.latitude, longitude: loc.longitude });
  }

  function handleSetDropoff(loc: LocationPreset, details: string | null = null) {
    ++locationGenRef.current;
    setDropoff(loc);
    setDropoffEditing(false);
    setDropoffNotes(details ?? '');
    setEstimate(null);
    setAllEstimates({});
    setSelectionStep(pickup ? 'done' : 'pickup');
    startCompletion('dropoff', loc);
    setFlyToTarget({ latitude: loc.latitude, longitude: loc.longitude });
  }

  /** A pick from a search box: the public place, and a saved place's details for this endpoint's note. */
  function presetFromPick(r: PickedAddressResult): LocationPreset {
    // A display fallback ("Punto en el mapa") is never sent as a name.
    const name = r.displayName ?? r.place_name;
    return { label: name || r.address, address: r.address, latitude: r.latitude, longitude: r.longitude };
  }

  /**
   * B09: the rider edits an endpoint's text. Its point, line and prices go
   * at once, so nothing is requested until a new pick; the typed text stays.
   */
  function handleEditEndpoint(side: 'pickup' | 'dropoff') {
    ++locationGenRef.current;
    if (side === 'pickup') {
      endPickupAutofill();
      setPickupEditing(true);
      if (!pickup) return;
      setPickup(null);
      setSelectionStep('pickup');
    } else {
      setDropoffEditing(true);
      if (!dropoff) return;
      setDropoff(null);
      setSelectionStep('dropoff');
    }
    startCompletion(side, null);
    setEstimate(null);
    setAllEstimates({});
  }

  function handleClearEndpoint(side: 'pickup' | 'dropoff') {
    ++locationGenRef.current;
    if (side === 'pickup') {
      endPickupAutofill();
      setPickup(null);
      setPickupEditing(false);
      setPickupNotes('');
      setSelectionStep('pickup');
    } else {
      setDropoff(null);
      setDropoffEditing(false);
      setDropoffNotes('');
      setSelectionStep('dropoff');
    }
    startCompletion(side, null);
    setEstimate(null);
    // allEstimates feeds selectedEstimate — without clearing it the old fare
    // card stayed visible and the CTA was enabled but dead.
    setAllEstimates({});
  }

  function handleConfirmLocation(loc: LocationPreset) {
    if (selectionStep === 'pickup') {
      handleSetPickup(loc);
    } else if (selectionStep === 'dropoff') {
      handleSetDropoff(loc);
    }
  }

  function handleResetMap() {
    ++locationGenRef.current;
    endPickupAutofill();
    setPickup(null);
    setDropoff(null);
    setPickupEditing(false);
    setDropoffEditing(false);
    setEstimate(null);
    setAllEstimates({});
    startCompletion('pickup', null);
    startCompletion('dropoff', null);
    setSelectionStep('pickup');
    setWaypoints([]);
    // 00665: the server applies the signup promotion anyway, so it goes back in
    // the field (the auto-validate effect shows its discount again).
    setPromoCode(signupPromo?.code ?? '');
    promoReqRef.current++;
    setPromoResult(null);
    setShareRide(false);
    setPassengerCount(1);
    fareEstimatedAtRef.current = null;
    setDeliveryDetails({ recipient_name: '', recipient_phone: '', package_description: '', package_category: 'paquete_pequeno', estimated_weight_kg: '', special_instructions: '', client_accompanies: false, package_length_cm: '', package_width_cm: '', package_height_cm: '' });
    setPickupNotes('');
    setDropoffNotes('');
  }

  function handleSwapLocations() {
    ++locationGenRef.current;
    endPickupAutofill();
    const tempPickup = pickup;
    const tempPickupLine = pickupLine;
    const tempPickupNotes = pickupNotes;
    setPickup(dropoff);
    setDropoff(tempPickup);
    // The lines and the notes go with their points; unfinished lines start again for their new side.
    startCompletion('pickup', dropoff, dropoffLine);
    startCompletion('dropoff', tempPickup, tempPickupLine);
    setPickupNotes(dropoffNotes);
    setDropoffNotes(tempPickupNotes);
    setPickupEditing(false);
    setDropoffEditing(false);
    setEstimate(null);
    setAllEstimates({});
  }

  async function handleUseMyLocation() {
    const gen = ++locationGenRef.current;
    // The explicit action still fills the field; the automatic one is over.
    endPickupAutofill();
    try {
      const requested = await requestLocation();
      // B08: a fix outside Cuba (in production) or an invalid one is not a place to start from.
      const coords = usableAutoPosition(requested.latitude, requested.longitude, DEMO_MODE);
      if (!coords || gen !== locationGenRef.current) return;
      // Always use reverse geocoding for accurate street address with cross streets
      const address = await reverseGeocode(coords.latitude, coords.longitude);
      // B07: the rider chose something else while the position was looked up.
      if (gen !== locationGenRef.current) return;
      const label = address || `${coords.latitude.toFixed(4)}, ${coords.longitude.toFixed(4)}`;
      const preset: LocationPreset = {
        label,
        address: address || `${coords.latitude.toFixed(4)}, ${coords.longitude.toFixed(4)}`,
        latitude: coords.latitude,
        longitude: coords.longitude,
      };
      if (selectionStep === 'pickup') {
        handleSetPickup(preset);
        setHerePickup(preset);
      } else if (selectionStep === 'dropoff') {
        handleSetDropoff(preset);
      }
    } catch {
      // Error is handled by the hook state — displayed by BookingMap
    }
  }

  /* ─── Ride estimate/request ─── */
  const canEstimate =
    pickup &&
    dropoff &&
    (pickup.latitude !== dropoff.latitude || pickup.longitude !== dropoff.longitude);

  async function handleEstimate() {
    if (!pickup || !dropoff) return;
    setIsEstimating(true);
    setError(null);
    const gen = scheduleGenRef.current;
    try {
      const result = await rideService.getLocalFareEstimate({
        service_type: serviceType,
        pickup_lat: pickup.latitude,
        pickup_lng: pickup.longitude,
        dropoff_lat: dropoff.latitude,
        dropoff_lng: dropoff.longitude,
        // Stops must shape the estimate (the mobile client passes them; the
        // web omitted them everywhere, so the shown price ignored up to 3
        // stops while the server charged the real multi-stop route).
        waypoints: waypoints.length > 0 ? waypoints.map((w) => ({ lat: w.latitude, lng: w.longitude })) : undefined,
        scheduled_at: scheduledIso,
      });
      if (gen !== scheduleGenRef.current) return;
      setEstimate(result);
    } catch (err) {
      // TG-357: a trip over the longest ride priced: a notice of the route, not "try again".
      if (isRideTooFarError(err)) setTooFarRoute({ route: routeKeyRef.current, err });
      else setError(t('book.error_estimate'));
      console.error(err);
    } finally {
      setIsEstimating(false);
    }
  }

  const handleEstimateAll = useCallback(async () => {
    if (!pickup || !dropoff || estimateLoading) return;
    setEstimateLoading(true);
    setAllEstimates({});
    setFareFailures(null);
    // B09: prices for a route the rider has since changed are dropped.
    const route = routeKey(pickup, dropoff, waypoints);
    const gen = scheduleGenRef.current;

    const serviceTypes: ServiceTypeSlug[] = ['triciclo_basico', 'moto_standard', 'auto_standard', 'auto_confort'];
    // Moto Deportiva is priced only while it can be requested.
    if (isMotoDeportivaRequestable()) serviceTypes.splice(2, 0, 'moto_deportiva');
    if (bicycleAvailable) serviceTypes.push('bicicleta_envio');

    try {
      const results = await Promise.allSettled(
        serviceTypes.map(st =>
          rideService.getLocalFareEstimate({
            pickup_lat: pickup.latitude,
            pickup_lng: pickup.longitude,
            dropoff_lat: dropoff.latitude,
            dropoff_lng: dropoff.longitude,
            service_type: st,
            waypoints: waypoints.length > 0 ? waypoints.map((w) => ({ lat: w.latitude, lng: w.longitude })) : undefined,
            scheduled_at: scheduledIso,
          })
        )
      );

      const estimates: Record<string, FareEstimate | null> = {};
      const errors: Record<string, unknown> = {};
      serviceTypes.forEach((st, i) => {
        const r = results[i];
        estimates[st] = r.status === 'fulfilled' ? r.value : null;
        if (r.status === 'rejected') errors[st] = r.reason;
      });
      if (route !== routeKeyRef.current) return;
      // Another hour was chosen meanwhile: these are the prices of the old one, and
      // the effect below asks again.
      if (gen !== scheduleGenRef.current) return;
      // TG-357: a trip over the longest ride priced has no price for any vehicle, and
      // trying again cannot change that: say to change the pickup or the destination.
      // The notice is kept for this route; another route never shows it (see tooFarText).
      const tooFar = results.find((r): r is PromiseRejectedResult => r.status === 'rejected' && isRideTooFarError(r.reason));
      setTooFarRoute(tooFar ? { route, err: tooFar.reason } : null);
      setAllEstimates(estimates);
      setFareFailures({ route, generation: gen, errors });
      fareEstimatedAtRef.current = Date.now();
    } catch {
      // Silently fail — user can retry
    } finally {
      setEstimateLoading(false);
    }
  }, [pickup, dropoff, estimateLoading, waypoints, scheduledIso, bicycleAvailable]);

  /* ─── Another hour, another price band: no price of the previous one stays (TG-90) ─── */
  function handleScheduleChange(scheduled: boolean, value: string) {
    scheduleGenRef.current++;
    setIsScheduled(scheduled);
    setScheduleDate(value);
    setEstimate(null);
    setAllEstimates({});
    // A discount was computed on the previous price.
    promoReqRef.current++;
    setPromoResult(null);
    setError(null);
  }

  // The bicycle or the Moto Deportiva became available after the prices were asked for, also while they
  // were on their way: nobody asked for its price, so they are read again once. One asked for and not
  // given is in the list as null, and does not ask again by itself.
  const priceNotAsked = Object.keys(allEstimates).length > 0
    && ((bicycleAvailable && !('bicicleta_envio' in allEstimates)) || (motoCard.requestable && !('moto_deportiva' in allEstimates)));
  useEffect(() => {
    if (priceNotAsked && pickup && dropoff && !estimateLoading) void handleEstimateAll();
  }, [priceNotAsked, pickup, dropoff, estimateLoading, handleEstimateAll]);

  // The trip was priced and this vehicle has no price: offline, or an error of the server. Before, the
  // card said "—" and the request button stayed off without a reason or a way to try again. A Moto
  // Deportiva that is busy has its price and says its own reason.
  const faresFailed = !!pickup && !!dropoff && !estimateLoading && !selectedEstimate && !motoChosenLocked && !priceNotAsked && Object.keys(allEstimates).length > 0;
  const selectedFareError = fareFailures?.route === routeKeyRef.current && fareFailures.generation === scheduleGenRef.current
    ? fareFailures.errors[routeService] : null;
  const stopPriceUnavailable = (selectedFareError as { code?: string } | null)?.code === 'STOPS_PRICE_UNAVAILABLE';
  useEffect(() => {
    if (!faresFailed) return;
    const retry = () => { void handleEstimateAll(); };
    window.addEventListener('online', retry);
    return () => window.removeEventListener('online', retry);
  }, [faresFailed, handleEstimateAll]);

  /* ─── Auto-fetch estimates when both locations set ─── */
  useEffect(() => {
    if (pickup && dropoff && Object.keys(allEstimates).length === 0 && !estimateLoading) {
      handleEstimateAll();
    }
    // estimateLoading: a run dropped for an old route leaves the current one to price.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pickup?.latitude, pickup?.longitude, dropoff?.latitude, dropoff?.longitude, waypoints, isScheduled, scheduleDate, estimateLoading]);

  /* ─── Promo code validation ─── */
  async function handleApplyPromo(opts?: { auto?: boolean }) {
    const req = ++promoReqRef.current;
    const code = promoCode.trim();
    if (!code) return;
    if (!selectedEstimate) {
      setPromoResult({ valid: false, discount: 0, error: t('booking.select_service_first', { defaultValue: 'Selecciona un servicio primero' }) });
      return;
    }
    setPromoValidating(true);
    setPromoResult(null);
    // The fare the server applies the promo to: without the stops (00633).
    const fareAmount = discountBase;
    try {
      const result = await rideService.validatePromoCode({ code, userId: user.id || '', fareAmount });
      // The code or the fare changed while validating: drop this response. The
      // auto-validate effect re-validates the signup code; a typed code needs
      // another tap.
      if (req !== promoReqRef.current) return;
      if (result.valid && result.promotion) {
        setPromoResult({ valid: true, promoId: result.promotion.id, discount: result.discountAmount, base: fareAmount });
        // Like the app: a code the rider applied, not the signup code applied on its own.
        if (!opts?.auto) trackPromoApplied(code, result.discountAmount);
      } else {
        const msgs: Record<string, string> = {
          invalid: t('book.promo_error_invalid', { defaultValue: 'Código no válido' }),
          expired: t('book.promo_error_expired', { defaultValue: 'Código expirado' }),
          max_uses: t('book.promo_error_max_uses', { defaultValue: 'Código agotado' }),
          already_used: t('book.promo_error_already_used', { defaultValue: 'Ya usaste este código' }),
          first_ride_only: t('book.promo_error_first_ride', { defaultValue: 'Solo válido para tu primer viaje' }),
          phone_required: t('book.promo_error_phone_required', { defaultValue: 'Confirma tu teléfono para usar códigos de promoción' }),
        };
        setPromoResult({ valid: false, discount: 0, error: msgs[result.error || 'invalid'] || t('book.promo_error_invalid', { defaultValue: 'Código no válido' }) });
      }
    } catch {
      if (req === promoReqRef.current) {
        setPromoResult({ valid: false, discount: 0, error: t('book.promo_error_generic', { defaultValue: 'Error al validar código' }) });
      }
    } finally {
      setPromoValidating(false);
    }
  }

  // 00665: validate the signup code without a tap, only for a passenger ride
  // the person pays; clear it when the ride becomes a delivery or a company ride.
  // Same conditions handleRequest uses for ride_mode and corporate_account_id.
  // The fare counts only once the estimates for the current route have landed.
  const signupPromoEligible = serviceType !== 'mensajeria' && !selectedCorporateId;
  // The signup code is in the field but this ride can't take it: "Aplicar" is
  // off and a note explains why.
  const signupPromoBlocked = showsSignupPromo && !signupPromoEligible;
  const signupPromoFareCup = estimateLoading ? 0 : (selectedEstimate?.estimated_fare_cup ?? 0);
  useEffect(() => {
    const action = signupPromoAction({
      promoCode,
      signupPromoCode: signupPromo?.code ?? null,
      hasResult: promoResult != null,
      validating: promoValidating,
      fareCup: signupPromoFareCup,
      eligible: signupPromoEligible,
    });
    if (action === 'validate') void handleApplyPromo({ auto: true });
    else if (action === 'clear') setPromoResult(null);
    // handleApplyPromo is recreated every render; the inputs it reads are listed.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [promoCode, signupPromo, promoResult, promoValidating, signupPromoFareCup, signupPromoEligible]);

  // The same route can get another price: another band, the weather, or the price asked again on
  // "Solicitar". Its discount is counted again on that price, as in the app (useRide.ts, refreshEstimate).
  const promoIsOld = !!selectedEstimate && !estimateLoading && !!promoResult?.valid && !appliedPromo;
  useEffect(() => {
    if (promoIsOld) void handleApplyPromo({ auto: true });
    // handleApplyPromo is recreated every render; the inputs it reads are listed.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [promoIsOld, discountBase]);

  const guestRidesSwitch = useGuestRidesEnabled();
  // The draft of a ride that was for someone else keeps it that way, also while the switch is read: the
  // server has the last word (GUEST_RIDES_DISABLED).
  const guestRidesEnabled = guestRidesSwitch || !!draftGuest;
  const [guestDraft, setGuestDraft] = useState<{
    owner: string | undefined;
    contact: GuestRideContact;
    issue: ReturnType<typeof guestRideContactError>;
  } | null>(null);
  const showGuestRideForm = guestRidesEnabled && allowsGuestRide({
    cargo: serviceType === 'mensajeria' || serviceType === 'triciclo_cargo',
    scheduled: isScheduled,
    shared: serviceType === 'triciclo_basico' && shareRide,
    corporate: !!selectedCorporateId,
    paymentMethod,
  });
  const currentGuest = showGuestRideForm && guestDraft?.owner === user.id ? guestDraft : null;
  useEffect(() => {
    if (!showGuestRideForm) setGuestDraft(null);
  }, [showGuestRideForm]);
  useEffect(() => {
    if (draftGuest) setGuestDraft({ owner: user.id, contact: { name: draftGuest.name, phone: '' }, issue: null });
  }, [draftGuest, user.id]);

  // Every ride starts with the payment of Settings, as in the app; one picked before it was read stays.
  useEffect(() => {
    if (!defaultPayment || ownPayment.current.picked) return;
    // A ride for someone else is paid whole in one way: a split payment would drop the passenger.
    const method = defaultPayment === 'mixed' && guestDraft ? 'cash' : defaultPayment;
    ownPayment.current.method = method;
    setPaymentMethod(method);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [defaultPayment]);

  /**
   * Everything the request says besides the route and the hour, which have their own counters: who
   * travels, the vehicle, the payment, the code and its discount, the notes and the package. The
   * version goes up with every change, whoever makes it: the rider, or the page when a choice clears
   * another (a mixed payment clears the guest). So a choice put back is not the one confirmed.
   */
  const sentPreferences = ridePreferencesEnabled && Object.keys(ridePrefs).length > 0 ? ridePrefs : undefined;
  const choice = JSON.stringify([
    currentGuest?.contact ?? null, serviceType, deliveryVehicle, paymentMethod, walletRatio, selectedCorporateId,
    shareRide, passengerCount, promoCode.trim(),
    // The result and not what it takes off now: while the prices are read again there is no price.
    promoResult?.valid ? [promoResult.promoId, promoResult.discount, promoResult.base] : null,
    pickupNotes, dropoffNotes, deliveryDetails, sentPreferences,
  ]);
  const choiceRef = useRef({ choice, version: 0 });
  if (choiceRef.current.choice !== choice) choiceRef.current = { choice, version: choiceRef.current.version + 1 };

  function handleGuestChange(next: GuestRideContact | null) {
    if (!next) {
      setGuestDraft(null);
      return;
    }
    // Retire only the submitted field's issue. A different field waits for the next submit.
    let issue = currentGuest?.issue ?? null;
    if (issue === 'invalid_name' && normalizeGuestRideName(next.name)) issue = null;
    if (issue === 'invalid_phone' && isValidContactPhone(next.phone)) issue = null;
    setGuestDraft({ owner: user.id, contact: next, issue });
  }

  async function handleRequest() {
    const contact = currentGuest?.contact ?? null;
    const problem = contact && guestRideContactError(contact);
    if (problem && currentGuest) {
      setGuestDraft({ ...currentGuest, issue: problem });
      revealField(problem === 'invalid_name' ? GUEST_RIDE_IDS.name : GUEST_RIDE_IDS.phone);
      return;
    }
    if (!pickup || !dropoff || !selectedEstimate || noRoom) return;

    // Double-submit guard — sync refs (state updates are async). Mirrors client useRide.
    if (isSubmittingRef.current || pendingRequestIdRef.current !== null) return;

    // A ride for later: the hour may be missing, or have come too close (TG-90).
    if (isScheduled) {
      const problem = scheduleProblem(scheduleFromField(scheduleDate), serverNowMs());
      if (problem) {
        setError(t(`common:schedule.${problem}`, { defaultValue: SCHEDULE_PROBLEM_TEXT[problem] }));
        return;
      }
    }

    // Reject a stale fare estimate (>FARE_ESTIMATE_TTL_MS, 5 min). Mirrors the
    // client's X1.3 guard (useRide.ts:424-432): a rider who left the tab open
    // shouldn't book at a price computed long ago. We auto-refresh the estimate
    // and ask them to re-confirm at the fresh price.
    const estimatedAt = fareEstimatedAtRef.current;
    if (!estimatedAt || Date.now() - estimatedAt > RIDE_CONFIG.FARE_ESTIMATE_TTL_MS) {
      setError(t('book.estimate_expired', { defaultValue: 'Pasó un rato desde que viste el precio, así que lo actualizamos. Revísalo y vuelve a solicitar.' }));
      handleEstimateAll();
      return;
    }

    // Minimum distance 200m (guards pickup≈dropoff). Mirrors client Bug 25.
    const confirmDist = haversineDistance(
      { latitude: pickup.latitude, longitude: pickup.longitude },
      { latitude: dropoff.latitude, longitude: dropoff.longitude },
    );
    if (confirmDist < RIDE_CONFIG.MIN_DISTANCE_M) {
      setError(t('book.too_close', { defaultValue: 'El destino está a menos de 200 m del punto de recogida. Elige un destino más lejano.' }));
      return;
    }

    // Block while a promo is still validating (Bug 12/24), or about to be counted on a new price.
    if (promoValidating || promoIsOld) {
      setError(t('book.wait_promo', { defaultValue: 'Espera, validando código...' }));
      return;
    }

    // Validate delivery fields (cheap, sync) before entering the submitting state.
    if (serviceType === 'mensajeria') {
      // The same form rules as the rider app (deliveryFormProblems, TG-9 point
      // 6). The description is required since Eduardo's decision of 27/11.
      const problem = deliveryFormProblems({
        description: deliveryDetails.package_description,
        recipientName: deliveryDetails.recipient_name,
        recipientPhone: deliveryDetails.recipient_phone,
        weightKg: deliveryDetails.estimated_weight_kg,
        lengthCm: deliveryDetails.package_length_cm,
        widthCm: deliveryDetails.package_width_cm,
        heightCm: deliveryDetails.package_height_cm,
      })[0];
      if (problem) {
        const messages = {
          description: t('book.delivery_description_required', { defaultValue: 'Escribe qué envías.' }),
          recipient_name: t('book.delivery_name_required', { defaultValue: 'Ingresa el nombre del destinatario' }),
          recipient_phone: t('book.delivery_phone_invalid', { defaultValue: 'Ingresa un número de teléfono válido para el destinatario' }),
          weight: t('book.delivery_weight_invalid', { defaultValue: 'El peso tiene que ser un número entre 0,1 y 1000 kg.' }),
          measures: t('book.delivery_measures_invalid', { defaultValue: 'Las medidas tienen que ser números mayores que 0.' }),
        } as const;
        // A description or name past the API's limit is "invalid", not missing: say how long it can be.
        const tooLong = problem.code === 'invalid' && problem.field === 'description'
          ? t('book.delivery_description_too_long', { max: DELIVERY_MAX_DESCRIPTION, defaultValue: 'La descripción puede tener hasta {{max}} caracteres.' })
          : problem.code === 'invalid' && problem.field === 'recipient_name'
            ? t('book.delivery_name_too_long', { max: DELIVERY_MAX_RECIPIENT_NAME, defaultValue: 'El nombre puede tener hasta {{max}} caracteres.' })
            : null;
        setError(null);
        setDeliveryError({ field: problem.field, message: tooLong ?? messages[problem.field] });
        return;
      }
      // The vehicle stays selected when a new weight, measure or category
      // rules it out: say so instead of booking a delivery nobody is offered.
      const chosen = deliveryOptions.find((o) => o.type === serviceTypeToVehicleType(deliveryVehicle));
      if (blockedReason(chosen, deliveryLang)) {
        setError(null);
        setDeliveryError({ field: 'vehicle', message: t('book.delivery_vehicle_blocked', { defaultValue: 'Ese vehículo no puede llevar este paquete. Elige otro.' }) });
        return;
      }
    }

    const requestId = Date.now().toString(36) + Math.random().toString(36).slice(2);
    pendingRequestIdRef.current = requestId;
    isSubmittingRef.current = true;
    setIsRequesting(true);
    setError(null);
    let booked = false;

    try {
      // B10: the street lines of both ends and of the stops, waited for at most
      // COMPLETION_WAIT_MS from each pick. A pick changed meanwhile cancels the
      // request: the rider asked for the previous one.
      // Review round 2 (B09, B10): the request belongs to the route it was made
      // for: both picks, the stops list and their points. After every wait it
      // is checked again, and an edit of any of them (an endpoint, a stop
      // added, removed or replaced) cancels it until the rider confirms the new
      // route.
      const pickupGen = pickupGeoIdRef.current;
      const dropoffGen = dropoffGeoIdRef.current;
      const requestedRoute = routeKeyRef.current;
      const requestedStops = waypoints;
      // TG-90: also the hour (and whether it is for later) the rider confirmed. A change while
      // the final price is asked cancels the request until the new one is confirmed.
      const requestedSchedule = scheduleGenRef.current;
      // And everything else the screen says: changed while the price is asked, even if it was put
      // back, it is another request and the rider confirms it.
      const requestedVersion = choiceRef.current.version;
      const sameRoute = () =>
        pickupGen === pickupGeoIdRef.current
        && dropoffGen === dropoffGeoIdRef.current
        && requestedRoute === routeKeyRef.current
        && requestedStops === waypointsRef.current
        && requestedSchedule === scheduleGenRef.current;
      const stillCurrent = () => {
        if (sameRoute() && requestedVersion === choiceRef.current.version) return true;
        setError(requestedSchedule !== scheduleGenRef.current
          ? t('common:schedule.changed_confirm_again', { defaultValue: 'Cambiaste la hora del viaje. Revisa y confirma de nuevo.' })
          : t('book.choice_changed'));
        return false;
      };
      const [pickupLineNow, dropoffLineNow, stopLines] = await Promise.all([
        pickupCompletionRef.current,
        dropoffCompletionRef.current,
        Promise.all(waypoints.map((wp) => stopCompletionRef.current.get(wp) ?? Promise.resolve(null))),
      ]);
      if (!stillCurrent()) return;
      const pickupText = presetLabel(pickup, pickupLineNow);
      const dropoffText = presetLabel(dropoff, dropoffLineNow);
      const stopTexts = waypoints.map((wp, i) => presetLabel(wp, stopLines[i]));
      // Review v2 (B13): a name or a number is never cut to fit; an address
      // whose own text is too long is refused here, in the rider's language.
      if ([pickupText, dropoffText, ...stopTexts].some(addressTooLong)) {
        setError(t('book.address_too_long', { max: ADDRESS_MAX_LENGTH }));
        return;
      }

      const activeSlug = serviceType === 'mensajeria' ? deliveryVehicle : serviceType;
      const isDelivery = serviceType === 'mensajeria';

      // ─── Balance validation with fresh fetch + 1.2× surge buffer (Bug 9/26) ───
      if (paymentMethod === 'tricicoin' || paymentMethod === 'mixed') {
        let available: number;
        try {
          const bal = await walletService.getBalance(user.id);
          available = bal.available;
          if (!stillCurrent()) return;
        } catch {
          setError(t('book.balance_check_failed', { defaultValue: 'No se pudo verificar tu saldo. Intenta de nuevo o cambia a efectivo.' }));
          return;
        }
        if (paymentMethod === 'tricicoin') {
          const requiredTrc = selectedEstimate.estimated_fare_trc ?? selectedEstimate.estimated_fare_cup;
          if (!walletCoversFare(available, requiredTrc)) {
            // TG-81: this sent the rider to /wallet without a word. Show why, and the two ways out.
            setWalletBalance(available);
            setWalletBalanceKnown(true);
            return;
          }
        } else {
          const walletPart = selectedEstimate.estimated_fare_cup * walletRatio;
          if (available < walletPart * 1.2) {
            setError(t('book.insufficient_balance_mixed', { defaultValue: 'Saldo insuficiente para la parte del pago mixto que sale de tu billetera. Ajusta el porcentaje o recarga tu billetera.' }));
            return;
          }
        }
      }

      // ─── Corporate budget re-check (BUG-073) ───
      if (paymentMethod === 'corporate' && selectedCorporateId) {
        try {
          const fresh = await corporateService.getAccount(selectedCorporateId);
          if (!stillCurrent()) return;
          // monthly_budget_trc = 0 means UNLIMITED (schema default; the
          // server validator only enforces when budget > 0) — the old check
          // blocked every ride for unlimited-budget accounts.
          if ((fresh?.monthly_budget_trc ?? 0) > 0) {
            const remaining = (fresh?.monthly_budget_trc ?? 0) - (fresh?.current_month_spent ?? 0);
            if (remaining < (selectedEstimate.estimated_fare_trc ?? 0)) {
              setError(t('book.corporate_budget_exceeded', { defaultValue: 'El presupuesto corporativo disponible no cubre este viaje.' }));
              return;
            }
          }
        } catch {
          // Allow ride to proceed — server enforces budget limits.
        }
      }

      // ─── Re-estimate at request time (fresh price); abort if Δ>5% (X1.3 freshness) ───
      let freshEstimate = selectedEstimate;
      try {
        const reEstimated = await rideService.getLocalFareEstimate({
          service_type: activeSlug,
          pickup_lat: pickup.latitude,
          pickup_lng: pickup.longitude,
          dropoff_lat: dropoff.latitude,
          dropoff_lng: dropoff.longitude,
          waypoints: waypoints.length > 0 ? waypoints.map((w) => ({ lat: w.latitude, lng: w.longitude })) : undefined,
          scheduled_at: scheduledIso,
        });
        // The price of a route already edited is never published (B09).
        if (!stillCurrent()) return;
        setAllEstimates(prev => ({ ...prev, [activeSlug]: reEstimated }));
        fareEstimatedAtRef.current = Date.now();
        // A delivery keeps its vehicle's price, without the zone minimum (00725).
        freshEstimate = estimateForRideMode(reEstimated, isDelivery) ?? reEstimated;
        const oldFare = selectedEstimate.estimated_fare_cup;
        const newFare = freshEstimate.estimated_fare_cup;
        // With something taken off, the button says an exact total and the server counts the discount on
        // its own price: any new price is confirmed again, once its discount is counted.
        if (displayFareCup !== oldFare && (newFare !== oldFare || discountBaseCup(freshEstimate) !== discountBase)) {
          setError(t('book.price_updated_discount'));
          return;
        }
        if (oldFare > 0 && Math.abs(newFare - oldFare) / oldFare > 0.05) {
          setError(t('book.price_updated', {
            old: formatCUP(oldFare),
            new: formatCUP(newFare),
          }));
          return;
        }
      } catch {
        // If re-estimation fails, proceed with original estimate.
      }
      // Right before creating the ride: still the route the rider confirmed.
      if (!stillCurrent()) return;

      let keptEarlierBooking = false;
      const ride = await rideService.createRide({
        ...guestRideFields(contact),
        service_type: activeSlug,
        ride_mode: isDelivery ? 'cargo' : 'passenger',
        payment_method: paymentMethod,
        pickup_latitude: pickup.latitude,
        pickup_longitude: pickup.longitude,
        pickup_address: pickupText,
        pickup_notes: trimNotes(pickupNotes),
        dropoff_latitude: dropoff.latitude,
        dropoff_longitude: dropoff.longitude,
        dropoff_address: dropoffText,
        dropoff_notes: trimNotes(dropoffNotes),
        estimated_fare_cup: freshEstimate.estimated_fare_cup,
        estimated_distance_m: freshEstimate.estimated_distance_m,
        estimated_duration_s: freshEstimate.estimated_duration_s,
        // Price snapshot breakdown so complete_ride_and_pay charges the same
        // rates the rider saw (parity surge + pricing_rule_id + rates).
        base_fare_cup: freshEstimate.base_fare_cup,
        per_km_rate_cup: freshEstimate.per_km_rate_cup,
        per_minute_rate_cup: freshEstimate.per_minute_rate_cup,
        min_fare_cup: freshEstimate.min_fare_cup,
        surge_multiplier: freshEstimate.surge_multiplier,
        // 00633: the part of the fare that prices the stops; createRide
        // creates the ride without it and the server adds it with the stops.
        stops_surcharge_cup: freshEstimate.stops_surcharge_cup,
        pricing_rule_id: freshEstimate.pricing_rule_id || undefined,
        promo_code_id: appliedPromo?.promoId,
        discount_amount_cup: appliedPromo ? promoDiscountCup : undefined,
        ...(waypoints.length > 0 && {
          waypoints: waypoints.map((wp, i) => ({
            sort_order: i + 1,
            latitude: wp.latitude,
            longitude: wp.longitude,
            address: stopTexts[i]!,
          })),
        }),
        ...(selectedCorporateId && { corporate_account_id: selectedCorporateId }),
        // Rider preferences saved in /profile/ride-preferences — same shape and
        // emptiness check as the mobile client (useRide.ts), gated by the
        // ride_preferences_enabled flag.
        rider_preferences: sentPreferences,
        // "Compartir viaje" — only the tricycle. Server trigger (00347) computes
        // the discount; declared_passengers = seats the rider occupies.
        share_ride: serviceType === 'triciclo_basico' ? shareRide : false,
        declared_passengers: shareRide && serviceType === 'triciclo_basico' ? passengerCount : undefined,
        // TG-478: how many people travel; the driver sees it when it is more than one.
        passenger_count: isDelivery ? undefined : passengerCount,
        // Mixed payment: forward the rider's wallet/cash split. Without this the
        // ride defaults to wallet_ratio=0 → wallet portion 0 → charged all as
        // cash and the split never shows. Only for 'mixed'; ignored otherwise.
        wallet_ratio: paymentMethod === 'mixed' ? walletRatio : undefined,
        // Absent for a ride for now.
        ...(scheduledIso && { scheduled_at: scheduledIso }),
        // TG-117: the package details go with the ride, in one request
        // (create_ride_with_delivery, 00733). As a second request, a lost answer
        // to the first one left a delivery no driver is ever offered.
        ...(isDelivery && {
          delivery_details: {
            // TG-9 point 6: the description is required (no more "Delivery"),
            // and the phone is stored with +53: send-sms hands it to D7 as
            // stored, and 8 digits without +53 came back un_delivered.
            package_description: deliveryDetails.package_description.trim(),
            recipient_name: deliveryDetails.recipient_name.trim(),
            recipient_phone: normalizeRecipientPhone(deliveryDetails.recipient_phone),
            estimated_weight_kg: deliveryAmount(deliveryDetails.estimated_weight_kg, 'weight'),
            special_instructions: deliveryDetails.special_instructions || undefined,
            package_category: (deliveryDetails.package_category as PackageCategory) || undefined,
            package_length_cm: deliveryAmount(deliveryDetails.package_length_cm, 'measure'),
            package_width_cm: deliveryAmount(deliveryDetails.package_width_cm, 'measure'),
            package_height_cm: deliveryAmount(deliveryDetails.package_height_cm, 'measure'),
            // A bicycle has no seat (TG-4).
            client_accompanies: deliveryVehicle === 'bicicleta_envio' ? false : deliveryDetails.client_accompanies,
            delivery_vehicle_type: serviceTypeToVehicleType(deliveryVehicle) ?? undefined,
          },
        }),
      }, {
        recoverResponse: guestRidesEnabled,
        expectedCustomerId: user.id,
        // createRide still awaits GoTrue (and maybe a missing RPC) before it writes: an edit made
        // meanwhile sends nothing and asks to confirm again (cross-review pr1434-tg90-v6, B1).
        stillConfirmed: stillCurrent,
        onEarlierBookingKept: () => { keptEarlierBooking = true; },
      });

      // Like the app (useRide.ts): counted once the ride is booked, its delivery
      // details included, and a delivery as 'mensajeria', not its vehicle.
      trackRideRequested({
        rideId: ride.id,
        serviceType,
        paymentMethod,
        hasPromo: !!appliedPromo,
      });

      // The button stays busy until the next page opens: on a slow network another tap booked the
      // same scheduled ride twice.
      booked = true;
      // Scheduled rides have no live tracking yet — send the rider to the list
      // of scheduled rides; on-demand rides go straight to live tracking.
      // The one of the first try, with its discount and not the one just confirmed (TG-84): the list says so.
      const kept = keptEarlierBooking && scheduledIso ? `?kept=${encodeURIComponent(scheduledIso)}` : '';
      router.push(isScheduled ? `/rides${kept}` : `/track/${ride.id}`);
    } catch (err) {
      console.error('[Book] createRide failed:', err);
      const msg = err instanceof Error ? err.message : String(err);

      const code = (err as { code?: string } | null)?.code;
      if (code === 'BOOKING_CHANGED') {
        // Nothing was sent; stillConfirmed already asked the rider to confirm again when the
        // schedule changed. The form stays as the rider left it.
      } else if (code === 'GUEST_RIDES_DISABLED') {
        setError(t('guest_ride.unavailable'));
      } else if (msg.includes('customer_has_active_ride')) {
        const occupied = await rideService.getActiveRideInSlot(user.id, !!contact).catch(() => null);
        if (occupied) router.push('/track/' + occupied.id);
        else setError(t('guest_ride.slot_busy'));
      } else if (code === 'DELIVERY_DETAILS_INVALID') {
        // The package details were refused (TG-117): nothing was created, and
        // the rider reads what to fix in the page's language.
        setError(deliveryDetailsErrorText(err, (key, options) => t(key, options)));
      } else if (code === 'DELIVERY_DETAILS_FAILED' || code === 'DELIVERY_DETAILS_ORPHANED') {
        // The two-request fallback (no 00733): the details were not saved and
        // the ride was cancelled, or not.
        setError(t('book.delivery_details_failed', { defaultValue: 'No se pudieron guardar los detalles del envío. Intenta de nuevo.' }));
      } else if (code === 'CITY_NOT_ACTIVE') {
        // TG-247: the city exists but has no rides yet (00238). The draft stays.
        setError(t('common:errors.city_not_active', { defaultValue: 'Todavía no hay viajes en esta ciudad.' }));
      } else if (code === 'MOTO_DEPORTIVA_UNAVAILABLE') {
        setError(msg);
        void motoDeportivaService.getStatus().then((st) => refreshMotoDeportivaStatus(st));
      } else if (msg.includes('Not authenticated') || msg.includes('Missing')) {
        setError(t('book.error_auth', { defaultValue: 'Debes iniciar sesión para solicitar un viaje.' }));
      } else if (msg.includes('outside the service area')) {
        setError(t('book.error_outside_area', { defaultValue: 'La ubicación está fuera del área de servicio.' }));
      } else if ((err as { code?: string } | null)?.code === 'VALIDATION_ERROR') {
        setError(t('book.error_incomplete', { defaultValue: 'Datos del viaje incompletos. Verifica origen y destino.' }));
      } else {
        // Friendly message (network/abort/PostgREST) instead of the raw English
        // err.message — getErrorMessage is the canonical helper used across web.
        // What createRide could not name is the server's own wording, not a sentence for a person.
        const reason = getErrorMessage(err, t);
        setError(reason.startsWith('createRide failed') ? t('common:errors.generic') : reason);
      }
    } finally {
      pendingRequestIdRef.current = null;
      if (!booked) {
        isSubmittingRef.current = false;
        setIsRequesting(false);
      }
    }
  }

  // By the request button (F32). What is wrong with a field is said next to that field instead.
  // TG-357: shown while the route on screen is the one refused, in the current language.
  const tooFarText = tooFarRoute && tooFarRoute.route === routeKeyRef.current
    ? getErrorMessage(tooFarRoute.err, t)
    : null;
  const noRoomText = noRoom === null ? null
    : noRoom === 'any'
      ? t('rider:ride.no_room_any', { defaultValue: 'Ningún vehículo lleva a más de 6 personas. Baja el número de pasajeros.' })
      : noRoom === 'auto'
        ? t('rider:ride.no_room_auto', { defaultValue: 'En auto caben 4 personas. Elige otro vehículo.' })
        : t('rider:ride.no_room_moto', { defaultValue: 'En moto cabe 1 persona. Elige otro vehículo.' });
  const requestNotices = (
    <>
      {noRoomText && <FormMessage tone="error">{noRoomText}</FormMessage>}
      {tooFarText && <FormMessage tone="error">{tooFarText}</FormMessage>}
      {error && error !== tooFarText && <FormMessage tone="error">{error}</FormMessage>}
      {faresFailed && !tooFarText && (
        <div>
          <FormMessage tone="error">{stopPriceUnavailable ? t('common:errors.stops_price_unavailable') : t('book.error_estimate')}</FormMessage>
          <button type="button" className="book-secondary" style={{ marginTop: '0.5rem' }} onClick={() => { void handleEstimateAll(); }}>
            {t('common:retry', { defaultValue: 'Reintentar' })}
          </button>
        </div>
      )}
      {walletShort && (
        <>
          <WalletShortNotice onRecharge={() => router.push('/wallet')} onPayCash={() => pickPayment('cash')} />
          {currentGuest && <p className="book-hint" style={{ margin: '0.5rem 0 0' }}>{t('guest_ride.short_cash')}</p>}
        </>
      )}
    </>
  );

  // What is about to be asked for, by the request button: who it is for and how it is paid.
  // The price is on the button itself.
  const recipientName = deliveryDetails.recipient_name.trim();
  const guestName = currentGuest ? normalizeGuestRideName(currentGuest.contact.name) : null;
  const companyName = corporateAccounts.find((account) => account.id === selectedCorporateId)?.name ?? '';
  const mixedWalletCup = Math.round(displayFareCup * walletRatio);
  const requestFor = serviceType === 'mensajeria'
    ? { target: DELIVERY_BLOCK_ID, text: recipientName ? t('book.summary_delivery_for', { name: recipientName }) : t('book.summary_delivery_missing') }
    : guestRidesEnabled
      ? {
        target: GUEST_RIDE_IDS.block,
        text: !currentGuest ? t('book.summary_ride_self')
          : guestName ? t('guest_ride.ride_for', { name: guestName })
          : t('guest_ride.guest_ride'),
      }
      : null;
  const requestPayment = selectedEstimate ? {
    target: PAYMENT_BLOCK_ID,
    text: selectedCorporateId ? t('book.summary_pay_company', { company: companyName })
      : paymentMethod === 'tricicoin' ? t('book.payment_tricicoin')
      : paymentMethod === 'mixed' ? t('track.paid_mixed_label', { defaultValue: 'Pago mixto' })
      : t('book.payment_cash'),
  } : null;
  const activePreferences = [
    ridePrefs.quiet_mode && t('book.pref_quiet', { defaultValue: 'Silencio' }),
    ridePrefs.temperature === 'cool' && t('book.pref_cool', { defaultValue: 'AC fresco' }),
    ridePrefs.temperature === 'warm' && t('book.pref_warm', { defaultValue: 'Cálido' }),
    ridePrefs.conversation_ok && t('book.pref_conversation', { defaultValue: 'Conversación' }),
    ridePrefs.luggage_trunk && t('book.pref_trunk', { defaultValue: 'Maletero' }),
    (ridePrefs.accessibility_needs?.length ?? 0) > 0 && t('book.pref_accessibility'),
  ].filter((label): label is string => !!label);
  const requestPrice = { service: serviceLabel(serviceType), price: formatPrice(displayFareCup, displayFareTrc) };
  const requestLabel = isRequesting ? t('book.requesting')
    : noRoom ? t('rider:ride.no_room_cta', { defaultValue: 'No caben todos' })
    : !selectedEstimate ? t('book.request_ride', { defaultValue: 'Solicitar viaje' })
    : isScheduled ? t('common:schedule.request_service', { ...requestPrice, defaultValue: 'Programar {{service}} · aprox. {{price}}' })
    : t('rider:home.web_request_service', { ...requestPrice, defaultValue: 'Solicitar {{service}} · {{price}}' });
  const requestMissing = isRequesting || selectedEstimate ? null
    : !pickup || !dropoff ? t('book.see_estimate_hint')
    : motoChosenLocked ? `${serviceLabel(serviceType)}: ${motoLockedReason}`
    : estimateLoading ? t('book.fares_loading')
    : null;

  return (
    <main className="page-main">
      <div className="page-container page-container--book">
        <Link
          href="/"
          className="book-back"
          aria-label={t('rides.back_home', { defaultValue: 'Volver al inicio' })}
        >
          {t('book.back')}
        </Link>

        <h1
          style={{
            fontSize: 'clamp(1.5rem, 4vw, 2rem)',
            fontWeight: 800,
            marginTop: '0.25rem',
            marginBottom: '0.5rem',
          }}
        >
          {t('book.title')}
        </h1>
        <p style={{ color: 'var(--text-tertiary)', marginBottom: '1.5rem' }}>{t('book.subtitle')}</p>

        {readyPromo && promoCode === readyPromo && !promoResult && (
          <p role="status" style={{ margin: '0 0 1rem', padding: '0.75rem', borderRadius: '0.75rem', border: '1px solid var(--border)', background: 'var(--bg-card)', fontSize: '0.875rem', color: 'var(--text-primary)' }}>
            {t('book.promo_ready', { code: readyPromo })}
          </p>
        )}

        {/* Incoming fare-split invites (parity con SplitInviteCard del home
            móvil) — polls getMySplitInvites; accept/decline inline. */}
        <SplitInviteBanner userId={user.id ?? null} />

        {/* On a desktop: the map on the left, the form on the right (V09). */}
        <MapThemeStyle />
        <div className="book-layout">
        {/* ═══ Address Autocomplete (WF-2) ═══ */}
        <div className="book-addresses" style={{ display: 'flex', flexDirection: 'column', gap: '0.75rem', marginBottom: '1rem' }}>
          <AddressAutocomplete
            label={t('web.address_origin', { defaultValue: 'Origen' })}
            placeholder={currentGuest ? t('book.pickup_placeholder_guest') : t('book.pickup_placeholder', { defaultValue: '¿Dónde te recogemos?' })}
            value={pickupEditing ? undefined : shownAddress(pickupAddress)}
            mapboxToken={mapboxToken}
            savedLocations={savedLocations}
            proximity={pickupSearchOrigin}
            enrichAddress={enrichWithCrossStreets}
            onSelect={(r) => handleSetPickup(presetFromPick(r), r.details ?? null)}
            onEdit={() => handleEditEndpoint('pickup')}
            onClear={() => handleClearEndpoint('pickup')}
          />

          <div style={{ display: 'flex', justifyContent: 'center', margin: '-0.5rem 0' }}>
            <button
              type="button"
              className="book-mark"
              onClick={handleSwapLocations}
              disabled={!pickup || !dropoff}
              aria-label={t('book.swap_aria', { defaultValue: 'Intercambiar origen y destino' })}
            >
              <span aria-hidden="true">↕</span>
            </button>
          </div>

          <AddressAutocomplete
            label={t('web.address_destination', { defaultValue: 'Destino' })}
            placeholder={currentGuest ? t('book.dropoff_placeholder_guest') : t('book.dropoff_placeholder', { defaultValue: '¿A dónde vas?' })}
            value={dropoffEditing ? undefined : shownAddress(dropoffAddress)}
            mapboxToken={mapboxToken}
            savedLocations={savedLocations}
            predictions={destinationPredictions}
            proximity={dropoffSearchOrigin}
            enrichAddress={enrichWithCrossStreets}
            onSelect={(r) => handleSetDropoff(presetFromPick(r), r.details ?? null)}
            onEdit={() => handleEditEndpoint('dropoff')}
            onClear={() => handleClearEndpoint('dropoff')}
          />
        </div>

        {/* Destination predictions now render as a tier inside the dropoff
            AddressAutocomplete dropdown (predictions prop), like the client. */}

        {/* ═══ MAP ═══ */}
        <div className="book-map">
        <BookingMap
          pickup={pickup}
          waypoints={waypoints}
          dropoff={dropoff}
          userLocation={userLocation}
          onSetPickup={handleSetPickup}
          onSetDropoff={handleSetDropoff}
          onRequestLocation={handleUseMyLocation}
          locationLoading={geoLoading}
          locationError={geoError}
          selectionStep={selectionStep}
          pickupAddress={shownAddress(pickupAddress) || null}
          dropoffAddress={shownAddress(dropoffAddress) || null}
          routeCoords={routeCoords}
          routeLoading={routeLoading}
          nearbyVehicles={nearbyVehicles}
          selectedServiceType={serviceType}
          initialCenter={initialMapCenter}
          onMapCenterChange={setMapCenter}
          onUserMove={() => { ++locationGenRef.current; endPickupAutofill(); }}
          centerAddress={centerAddress}
          centerAddressPoint={centerAddressPoint}
          centerAddressLoading={centerAddressLoading}
          onConfirmLocation={handleConfirmLocation}
          onMapUnavailable={handleMapUnavailable}
          flyToTarget={flyToTarget}
        />

        {/* ═══ Reset button ═══ */}
          {!mapUnavailable && <button
            type="button"
            className="book-secondary"
            onClick={handleResetMap}
            disabled={!pickup && !dropoff}
            aria-label={t('book.map_reset_aria', { defaultValue: 'Reiniciar selección de mapa' })}
            style={{ marginTop: '0.5rem' }}
          >
            {t('book.map_reset')}
          </button>}

        </div>

        <div className="book-details">
        {/* ═══ Selected locations summary ═══ */}
        {(pickup || dropoff) && (
          <div className="book-endpoints">
            {pickup && (
              <EndpointCard
                side="pickup"
                label={t('book.map_pickup_label')}
                name={shownName(pickup.label)}
                address={pickupAddress}
              >
                <input
                  type="text"
                  className="input-base"
                  value={pickupNotes}
                  maxLength={200}
                  onChange={(e) => setPickupNotes(e.target.value)}
                  placeholder={t('book.pickup_notes_placeholder', { defaultValue: 'Detalles para el conductor: #302 apto 4, edificio azul…' })}
                  aria-label={t('book.pickup_notes_label', { defaultValue: 'Detalles de recogida para el conductor' })}
                />
              </EndpointCard>
            )}
            {dropoff && (
              <EndpointCard
                side="dropoff"
                label={t('book.map_dropoff_label')}
                name={shownName(dropoff.label)}
                address={dropoffAddress}
              >
                <input
                  type="text"
                  className="input-base"
                  value={dropoffNotes}
                  maxLength={200}
                  onChange={(e) => setDropoffNotes(e.target.value)}
                  placeholder={t('book.dropoff_notes_placeholder', { defaultValue: 'Detalles para el conductor: local 3, portón verde…' })}
                  aria-label={t('book.dropoff_notes_label', { defaultValue: 'Detalles del destino para el conductor' })}
                />
              </EndpointCard>
            )}
            {/* ═══ Waypoints (W1.1) ═══ */}
            {waypoints.map((wp, idx) => (
              <EndpointCard
                key={idx}
                side="stop"
                number={idx + 1}
                label={t('book.stop_number', { defaultValue: 'Parada {{n}}', n: idx + 1 })}
                name={shownName(wp.label)}
                action={(
                  <button
                    type="button"
                    className="book-mark book-mark--plain"
                    onClick={() => { setWaypoints((prev) => prev.filter((_, i) => i !== idx)); setAllEstimates({}); }}
                    aria-label={t('book.remove_stop_aria', { defaultValue: 'Eliminar parada {{n}}', n: idx + 1 })}
                  >
                    <span aria-hidden="true">×</span>
                  </button>
                )}
              />
            ))}
            {pickup && dropoff && (
              <>
                {waypoints.length < 3 && !addingWaypoint && (
                  <button type="button" className="book-secondary book-secondary--dashed" onClick={() => setAddingWaypoint(true)}>
                    + {t('book.add_stop', { defaultValue: 'Agregar parada' })} ({waypoints.length}/3)
                  </button>
                )}
                {addingWaypoint && (
                  <div style={{ display: 'flex', gap: '0.5rem', alignItems: 'flex-start' }}>
                    <div style={{ flex: 1 }}>
                      <AddressAutocomplete
                        label={t('book.stop_address', { defaultValue: 'Parada' })}
                        placeholder={t('book.stop_placeholder', { defaultValue: 'Dirección de la parada' })}
                        mapboxToken={mapboxToken}
                        proximity={dropoffSearchOrigin}
                        enrichAddress={enrichWithCrossStreets}
                        savedLocations={savedLocations}
                        onSelect={(r) => {
                          const stop = presetFromPick(r);
                          // B10: the stop's line is looked up for this stop, never by index.
                          if (!saysItsBlock(stop)) stopCompletionRef.current.set(stop, completeLine(stop.latitude, stop.longitude));
                          setWaypoints((prev) => [...prev, stop]);
                          // Invalidate the fares so the auto-estimate effect
                          // recomputes them over the multi-stop route.
                          setAllEstimates({});
                          setAddingWaypoint(false);
                        }}
                      />
                    </div>
                    <button
                      type="button"
                      className="book-mark"
                      onClick={() => setAddingWaypoint(false)}
                      style={{ marginTop: 28 }}
                      aria-label={t('common.cancel', { defaultValue: 'Cancelar' })}
                    >
                      <span aria-hidden="true">×</span>
                    </button>
                  </div>
                )}
              </>
            )}

            {routeInfo && (
              <p className="book-route-distance">
                {/* No minutes: these are a car's, and each vehicle says its own below. */}
                {t('book.route_distance', { distance: (routeInfo.distance_m / 1000).toFixed(1) })}
              </p>
            )}
          </div>
        )}

        <div
          style={{ display: 'flex', flexDirection: 'column', gap: '1rem', marginTop: '1.5rem' }}
        >
          {/* Asked before the vehicle, so the cards can say which ones take everyone (TG-478). */}
          {serviceType !== 'mensajeria' && (
            <PassengerStepper value={passengerCount} onChange={setPassengerCount} disabled={isRequesting} />
          )}

          {/* ═══ Service cards with prices ═══ */}
          <div role="group" aria-labelledby="book-services-label">
            <span id="book-services-label" className="book-label">
              {t('book.choose_service', { defaultValue: 'Elige tu servicio' })}
            </span>
            <div className="book-services">
              {SERVICE_TYPE_KEYS.filter((svc) => svc.slug !== 'moto_deportiva' || motoCard.visible || serviceType === svc.slug).map((svc) => {
                const isMensajeria = svc.slug === 'mensajeria';
                const est = isMensajeria ? estimateForRideMode(allEstimates[deliveryVehicle], true) : allEstimates[svc.slug];
                const isSelected = serviceType === svc.slug;
                const isLoading = estimateLoading && !est;
                const vt = serviceTypeToVehicleType(svc.slug) as VehicleType | null;
                // Moto Deportiva has one rider: the nearest moto is someone else's.
                const pickupEta = vt && svc.slug !== 'moto_deportiva' ? etaByType[vt] : null;
                const motoLocked = svc.slug === 'moto_deportiva' && motoLockedReason !== null;

                return (
                  <div key={svc.slug} className="book-service" data-selected={isSelected || undefined}>
                    <button
                      type="button"
                      className="book-service-pick"
                      onClick={() => { if (!motoLocked) setServiceType(svc.slug); }}
                      aria-pressed={isSelected}
                      aria-disabled={motoLocked || undefined}
                    >
                      <img src={svc.icon} alt="" className="book-service-icon" style={motoLocked ? { opacity: 0.5 } : undefined} />
                      <div className="book-service-text">
                        <div className="book-service-name">
                          {isSelected && <ChoiceMark />}
                          {t(svc.labelKey, { defaultValue: svc.defaultLabel })}
                        </div>
                        <div className="book-service-note">
                          {motoLocked
                            ? motoLockedReason
                            : isMensajeria
                            ? t('rider:delivery.price_by_vehicle', { defaultValue: 'Según vehículo' })
                            : serviceType !== 'mensajeria' && !fitsPassengers(svc.slug, passengerCount)
                            ? <span className="book-service-full">{t('rider:ride.no_room_cta', { defaultValue: 'No caben todos' })}</span>
                            : t(svc.descKey, { defaultValue: svc.defaultDesc })}
                        </div>
                        {pickupEta != null && (
                          <div className="book-service-eta">{t('book.pickup_eta', { min: pickupEta })}</div>
                        )}
                      </div>
                      {/* No price is said while there is no trip to price. */}
                      {!motoLocked && pickup && dropoff && (
                        <div className="book-service-price">
                          {isLoading ? (
                            <div style={{ width: 60, height: 14, borderRadius: 4, background: 'var(--border-light)', animation: 'pulse 1.5s ease-in-out infinite' }} />
                          ) : est ? (
                            <>
                              <div className="book-service-amount">
                                {paymentMethod === 'tricicoin' && <img src="/images/coins/tricoin-small.png" alt="" style={{ width: 24, height: 24 }} />}
                                {formatPrice(est.estimated_fare_cup, est.estimated_fare_trc)}
                              </div>
                              <div className="book-service-note">
                                {t('book.trip_duration', { min: Math.ceil((est.estimated_duration_s || 0) / 60) })}
                              </div>
                            </>
                          ) : (
                            <div className="book-service-note">{t('book.no_price')}</div>
                          )}
                        </div>
                      )}
                    </button>
                    {isSelected && !motoLocked && pickup && dropoff && est?.vehicle_route && (
                      <p data-testid="vehicle-route-note" style={{ width: '100%', margin: '0 1rem 0.75rem', fontSize: '0.8rem', color: 'var(--text-secondary)' }}>
                        {est.vehicle_route.status === 'avoided'
                          ? t('book.route_goes_around', {
                            place: est.vehicle_route.place,
                            distance: formatDistance(est.estimated_distance_m),
                          })
                          : t('book.route_may_be_longer', { place: est.vehicle_route.place })}
                      </p>
                    )}
                    {motoLocked && motoCard.waitlist !== 'none' && (
                      <button
                        type="button"
                        className="book-service-action"
                        aria-pressed={motoCard.waitlist !== 'join'}
                        onClick={() => { void (motoCard.waitlist === 'join' ? onNotifyMotoDeportiva() : setMotoWaitlist(false)); }}
                      >
                        {motoCard.waitlist === 'join'
                          ? t('moto_deportiva.notify_me', { defaultValue: 'Avísame' })
                          : t('moto_deportiva.notify_joined', { defaultValue: 'Te avisaremos' })}
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
          </div>

          {/* ═══ Delivery form (when mensajeria selected) ═══ */}
          {serviceType === 'mensajeria' && (() => {
            const phoneInvalid = deliveryDetails.recipient_phone.trim().length > 0 && !isValidRecipientPhone(deliveryDetails.recipient_phone);
            const CATS = [
              { value: 'documentos', label: t('book.delivery_cat_documentos', { defaultValue: 'Documentos' }) },
              { value: 'comida', label: t('book.delivery_cat_comida', { defaultValue: 'Comida' }) },
              { value: 'paquete_pequeno', label: t('book.delivery_cat_paquete_pequeno', { defaultValue: 'Pequeño' }) },
              { value: 'paquete_grande', label: t('book.delivery_cat_paquete_grande', { defaultValue: 'Grande' }) },
              { value: 'fragil', label: t('book.delivery_cat_fragil', { defaultValue: 'Frágil' }) },
            ];
            const errorAt = (field: DeliveryErrorField) => deliveryError?.field === field;
            const invalidAt = (field: DeliveryErrorField) => (errorAt(field) ? { 'aria-invalid': true, 'aria-describedby': DELIVERY_ERROR_ID } : {});
            const fieldError = (field: DeliveryErrorField) => errorAt(field) && (
              <FieldError id={DELIVERY_ERROR_ID}>{deliveryError?.message}</FieldError>
            );
            return (
            <div id={DELIVERY_BLOCK_ID} tabIndex={-1} role="group" aria-labelledby="book-delivery-label" className="book-delivery">
              <div>
                <span id="book-delivery-label" style={{ fontSize: '1rem', fontWeight: 700, color: 'var(--text-primary)' }}>{t('book.delivery_title', { defaultValue: 'Detalles del envío' })}</span>
                <p className="book-hint" style={{ marginTop: 0 }}>{t('book.delivery_subtitle', { defaultValue: 'Completa los datos del destinatario' })}</p>
              </div>
              {/* Vehicle selector for delivery */}
              <div id={DELIVERY_FIELD_IDS.vehicle} tabIndex={-1} role="group" aria-labelledby="book-delivery-vehicle-label">
                <span id="book-delivery-vehicle-label" className="book-label">{t('book.delivery_choose_vehicle', { defaultValue: 'Elige vehículo para tu envío' })} *</span>
                <DeliveryVehiclePicker
                  selected={deliveryVehicle}
                  onSelect={setDeliveryVehicle}
                  options={deliveryOptions}
                  lang={deliveryLang}
                  priceFor={(slug) => {
                    const vEst = estimateForRideMode(allEstimates[slug], true);
                    return vEst ? formatPrice(vEst.estimated_fare_cup, vEst.estimated_fare_trc) : null;
                  }}
                  noVehicleFitsText={t('book.delivery_no_vehicle_fits', { defaultValue: 'Ningún vehículo puede llevar este paquete. Revisa el peso, las medidas o la categoría.' })}
                />
                {fieldError('vehicle')}
                {cargoCapsFailed && cargoCaps === null && (
                  <p role="status" className="book-hint">{t('book.delivery_caps_unknown')}</p>
                )}
              </div>
              <>
                {/* Recipient row */}
                <div className="book-pair">
                  <div>
                    <label htmlFor="delivery-recipient-name" className="book-label">{t('book.delivery_recipient_name', { defaultValue: 'Nombre del destinatario' })} *</label>
                    <input id="delivery-recipient-name" type="text" className="input-base" value={deliveryDetails.recipient_name} maxLength={DELIVERY_MAX_RECIPIENT_NAME}
                      onChange={(e) => setDeliveryDetails(d => ({ ...d, recipient_name: e.target.value }))}
                      placeholder={t('book.delivery_recipient_name_ph', { defaultValue: 'Nombre completo' })}
                      {...invalidAt('recipient_name')}
                    />
                    {fieldError('recipient_name')}
                  </div>
                  <div>
                    <label htmlFor="delivery-recipient-phone" className="book-label">{t('book.delivery_recipient_phone', { defaultValue: 'Teléfono del destinatario' })} *</label>
                    <input id="delivery-recipient-phone" type="tel" className="input-base" value={deliveryDetails.recipient_phone}
                      onChange={(e) => setDeliveryDetails(d => ({ ...d, recipient_phone: e.target.value }))}
                      placeholder={t('book.phone_placeholder', { defaultValue: '+53 5XXXXXXX o 6XXXXXXX' })}
                      {...invalidAt('recipient_phone')}
                    />
                    {fieldError('recipient_phone')}
                    {phoneInvalid && !errorAt('recipient_phone') && <p className="book-hint">{t('book.delivery_phone_invalid_short', { defaultValue: 'Número inválido' })}</p>}
                  </div>
                </div>
                {/* Package category chips */}
                <div role="group" aria-labelledby="book-delivery-category-label">
                  <span id="book-delivery-category-label" className="book-label">{t('book.delivery_category', { defaultValue: 'Tipo de paquete' })}</span>
                  <div className="book-choices">
                    {CATS.map(c => (
                      <button key={c.value} type="button" className="book-choice"
                        aria-pressed={deliveryDetails.package_category === c.value}
                        onClick={() => setDeliveryDetails(d => ({ ...d, package_category: c.value }))}
                      >
                        {deliveryDetails.package_category === c.value && <ChoiceMark />}
                        {c.label}
                      </button>
                    ))}
                  </div>
                </div>
                {/* Description + Weight row */}
                <div className="book-pair">
                  <div>
                    <label htmlFor="delivery-description" className="book-label">{t('book.delivery_description', { defaultValue: 'Descripción' })} *</label>
                    <input id="delivery-description" type="text" className="input-base" value={deliveryDetails.package_description} maxLength={DELIVERY_MAX_DESCRIPTION}
                      onChange={(e) => setDeliveryDetails(d => ({ ...d, package_description: e.target.value }))}
                      placeholder={t('book.delivery_description_ph', { defaultValue: '¿Qué envías?' })}
                      {...invalidAt('description')}
                    />
                    {fieldError('description')}
                  </div>
                  <div>
                    <label htmlFor="delivery-weight" className="book-label">{t('book.delivery_weight', { defaultValue: 'Peso (kg)' })}</label>
                    <input id="delivery-weight" type="number" inputMode="decimal" className="input-base" value={deliveryDetails.estimated_weight_kg}
                      onChange={(e) => setDeliveryDetails(d => ({ ...d, estimated_weight_kg: e.target.value }))}
                      placeholder="0.5" min="0.1" step="0.1"
                      {...invalidAt('weight')}
                    />
                    {fieldError('weight')}
                  </div>
                </div>
                {/* Package dimensions (cm) — optional */}
                <div role="group" aria-labelledby="book-delivery-measures-label">
                  <span id="book-delivery-measures-label" className="book-label">{t('book.delivery_dimensions', { defaultValue: 'Dimensiones en cm (opcional)' })}</span>
                  <div className="book-measures">
                    <input id={DELIVERY_FIELD_IDS.measures} type="number" inputMode="numeric" className="input-base" value={deliveryDetails.package_length_cm}
                      onChange={(e) => setDeliveryDetails(d => ({ ...d, package_length_cm: e.target.value }))}
                      placeholder={t('rider:delivery.length', { defaultValue: 'Largo' })} min="1" step="1" aria-label={t('book.delivery_length_aria', { defaultValue: 'Largo en cm' })}
                      {...invalidAt('measures')}
                    />
                    <input type="number" inputMode="numeric" className="input-base" value={deliveryDetails.package_width_cm}
                      onChange={(e) => setDeliveryDetails(d => ({ ...d, package_width_cm: e.target.value }))}
                      placeholder={t('rider:delivery.width', { defaultValue: 'Ancho' })} min="1" step="1" aria-label={t('book.delivery_width_aria', { defaultValue: 'Ancho en cm' })}
                      {...invalidAt('measures')}
                    />
                    <input type="number" inputMode="numeric" className="input-base" value={deliveryDetails.package_height_cm}
                      onChange={(e) => setDeliveryDetails(d => ({ ...d, package_height_cm: e.target.value }))}
                      placeholder={t('rider:delivery.height', { defaultValue: 'Alto' })} min="1" step="1" aria-label={t('book.delivery_height_aria', { defaultValue: 'Alto en cm' })}
                      {...invalidAt('measures')}
                    />
                  </div>
                  {fieldError('measures')}
                </div>
                {/* Instructions */}
                <div>
                  <label htmlFor="delivery-instructions" className="book-label">{t('rider:ride.special_instructions', { defaultValue: 'Instrucciones especiales' })}</label>
                  <input id="delivery-instructions" type="text" className="input-base" value={deliveryDetails.special_instructions} maxLength={DELIVERY_MAX_INSTRUCTIONS}
                    onChange={(e) => setDeliveryDetails(d => ({ ...d, special_instructions: e.target.value }))}
                    placeholder={t('book.delivery_instructions_ph', { defaultValue: 'Ej: Tocar timbre, preguntar por Juan...' })}
                  />
                </div>
                {/* Client accompanies toggle. A bicycle has no seat (TG-4): no option. */}
                {deliveryVehicle !== 'bicicleta_envio' && (
                <button type="button" className="book-option"
                  aria-pressed={deliveryDetails.client_accompanies}
                  onClick={() => setDeliveryDetails(d => ({ ...d, client_accompanies: !d.client_accompanies }))}
                >
                  <span className="book-option-text">
                    <span className="book-option-title" style={{ display: 'block' }}>
                      {t('book.delivery_accompany_title', { defaultValue: 'Voy con el envío' })}
                    </span>
                    <span className="book-hint" style={{ display: 'block', marginTop: 2 }}>
                      {t('book.delivery_accompany_desc', { defaultValue: 'Acompaña tu paquete sin costo adicional' })}
                    </span>
                  </span>
                  <span className="book-switch" aria-hidden="true" />
                </button>
                )}
              </>
            </div>
            );
          })()}

          {/* ═══ Fare estimate card ═══ */}
            <div
              className="booking-estimate-card"
            >
              {!selectedEstimate && (
                <p style={{ textAlign: 'center', fontSize: '0.875rem', color: 'var(--text-secondary)' }}>
                  {requestMissing ?? t('book.no_price')}
                </p>
              )}
              {selectedEstimate && fare && (
              <>
              <div className="book-fare-total">
                <span style={{ fontSize: '0.875rem', color: 'var(--text-secondary)' }}>
                  {t('book.estimated_fare')}
                </span>
                <span aria-live="polite" style={{ fontSize: '1.5rem', fontWeight: 800, color: 'var(--text-primary)', display: 'inline-flex', alignItems: 'center', gap: '0.25rem' }}>
                  {paymentMethod === 'tricicoin' && <img src="/images/coins/tricoin-small.png" alt="" style={{ width: 36, height: 36 }} />}
                  {/* The price of the Solicitar button: discounts already off. */}
                  {formatPrice(displayFareCup, displayFareTrc)}
                </span>
              </div>
              <p className="booking-fare-details" style={{ margin: '0 0 0.75rem', fontSize: '0.8rem', color: 'var(--text-secondary)' }}>
                {[
                  `${(selectedEstimate.estimated_distance_m / 1000).toFixed(1)} km`,
                  `~${Math.ceil((selectedEstimate.estimated_duration_s || 0) / 60)} min`,
                  isUsableUsdCupRate(selectedEstimate.exchange_rate_usd_cup) ? `~${formatTRCasUSD(displayFareCup, selectedEstimate.exchange_rate_usd_cup)}` : null,
                ].filter(Boolean).join(' · ')}
              </p>
              {/* TG-36: what the price is made of and why, in the words of the receipt (D14, 00725). */}
              <div>
                <FareLines
                  fare={fare}
                  tricicoin={paymentMethod === 'tricicoin'}
                  discountFrom={partnerDiscountCup > promoDiscountCup ? partnerDiscount?.place_name
                    : signupPromo && showsSignupPromo ? signupPromo.signupCode : promoCode.trim().toUpperCase()}
                  waitTerms={selectedEstimate.wait_terms}
                  scheduled={isScheduled}
                />
              </div>

              </>
              )}

              {/* Corporate account selector. With a company chosen it stays without a price too: it is what
                  leaves a Moto Deportiva without one, and the only way back to pay it yourself. */}
              {corporateAccounts.length > 0 && ((selectedEstimate && fare) || selectedCorporateId) && (
                <div role="group" aria-labelledby="book-company-label" id={selectedCorporateId ? PAYMENT_BLOCK_ID : undefined} tabIndex={-1} style={{ marginTop: '1rem' }}>
                  <span id="book-company-label" className="book-label">
                    {t('book.charge_to', { defaultValue: 'Cobrar a' })}
                  </span>
                  <div className="book-choices">
                    <button
                      type="button"
                      className="book-choice"
                      onClick={() => { setSelectedCorporateId(null); setPaymentMethod(ownPayment.current.method); }}
                      aria-pressed={!selectedCorporateId}
                    >
                      {!selectedCorporateId && <ChoiceMark />}
                      {t('book.personal', { defaultValue: 'Personal' })}
                    </button>
                    {corporateAccounts.map((acc) => {
                      const isSelected = selectedCorporateId === acc.id;
                      const remaining = acc.monthly_budget_trc > 0 ? acc.monthly_budget_trc - acc.current_month_spent : null;
                      return (
                        <button
                          key={acc.id}
                          type="button"
                          className="book-choice"
                          onClick={() => { setSelectedCorporateId(acc.id); setPaymentMethod('corporate' as PaymentMethod); }}
                          aria-pressed={isSelected}
                        >
                          {isSelected && <ChoiceMark />}
                          <span>
                            <span style={{ display: 'block' }}>{acc.name}</span>
                            {remaining !== null && (
                              <span style={{ display: 'block', fontSize: '0.8rem', fontWeight: 400, color: 'var(--text-secondary)' }}>
                                {formatTRC(remaining)} {t('book.remaining', { defaultValue: 'disp.' })}
                              </span>
                            )}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                  {selectedCorporateId && (
                    <p className="book-hint">
                      {t('book.riding_as_corporate', {
                        defaultValue: 'Viaje a cargo de {{company}}',
                        company: companyName,
                      })}
                    </p>
                  )}
                </div>
              )}

              {selectedEstimate && fare && (
              <>
              {/* Payment method — hidden when corporate selected */}
              {!selectedCorporateId && (
              <div role="group" aria-labelledby="book-payment-label" id={PAYMENT_BLOCK_ID} tabIndex={-1} style={{ marginTop: '1rem' }}>
                <span id="book-payment-label" className="book-label">
                  {t('book.payment_method')}
                </span>
                <div className="booking-payment-methods">
                  <button
                    type="button"
                    className="book-choice"
                    onClick={() => pickPayment('cash')}
                    aria-label={t('book.wallet_short_pay_cash', { defaultValue: 'Pagar en efectivo' })}
                    aria-pressed={paymentMethod === 'cash'}
                  >
                    {paymentMethod === 'cash' && <ChoiceMark />}
                    {t('book.payment_cash')}
                  </button>
                  <button
                    type="button"
                    className="book-choice"
                    onClick={() => pickPayment('tricicoin')}
                    aria-label={t('book.pay_tricicoin_aria', { defaultValue: 'Pagar con TriciCoin' })}
                    aria-pressed={paymentMethod === 'tricicoin'}
                  >
                    {paymentMethod === 'tricicoin' && <ChoiceMark />}
                    <img src="/images/coins/tricoin-small.png" alt="" style={{ width: 24, height: 24 }} />
                    {t('book.payment_tricicoin')}
                  </button>
                  <button
                    type="button"
                    className="book-choice"
                    onClick={() => pickPayment('mixed')}
                    aria-label={t('track.paid_mixed_label', { defaultValue: 'Pago mixto' })}
                    aria-pressed={paymentMethod === 'mixed'}
                  >
                    {paymentMethod === 'mixed' && <ChoiceMark />}
                    {t('book.payment_mixed', { defaultValue: 'Mixto' })}
                  </button>
                </div>
                {/* Mixed payment slider */}
                {paymentMethod === 'mixed' && selectedEstimate && (
                  <div style={{ marginTop: '0.75rem', padding: '0.75rem', background: 'var(--bg-light)', borderRadius: '0.5rem' }}>
                    <label htmlFor="book-wallet-share" className="book-label" style={{ marginBottom: 0 }}>
                      {t('book.wallet_percentage', { defaultValue: 'Porcentaje desde la billetera' })}
                    </label>
                    <input
                      id="book-wallet-share"
                      type="range"
                      min={0}
                      max={100}
                      step={5}
                      value={Math.round(walletRatio * 100)}
                      onChange={(e) => {
                        const maxRatio = walletBalance > 0 && selectedEstimate.estimated_fare_cup > 0
                          ? Math.min(1, walletBalance / selectedEstimate.estimated_fare_cup)
                          : 0;
                        const raw = parseInt(e.target.value, 10) / 100;
                        setWalletRatio(Math.min(raw, maxRatio));
                      }}
                      aria-valuetext={`${Math.round(walletRatio * 100)} %`}
                      style={{ width: '100%', height: 44, accentColor: 'var(--primary)' }}
                    />
                    <p style={{ fontSize: '0.85rem', color: 'var(--text-primary)', textAlign: 'center', margin: 0 }}>
                      {/* The split is of what the ride costs: discounts already off. */}
                      {t('book.mixed_breakdown', {
                        wallet: formatCUP(mixedWalletCup),
                        cash: formatCUP(displayFareCup - mixedWalletCup),
                        total: formatCUP(displayFareCup),
                      })}
                    </p>
                  </div>
                )}
              </div>
              )}
              </>
              )}
            </div>

          {/* ═══ Promo code (W1.3) ═══ */}
          <div>
            <label htmlFor="book-promo" className="book-label">
              {t('book.promo_question', { defaultValue: '¿Tienes un código promo?' })}
            </label>
            <div className="book-promo">
              <input
                id="book-promo"
                type="text"
                className="input-base"
                value={promoCode}
                onChange={(e) => { setPromoCode(e.target.value.toUpperCase()); promoReqRef.current++; setPromoResult(null); }}
                placeholder={t('book.promo_placeholder', { defaultValue: 'Ingresa tu código' })}
                disabled={promoResult?.valid === true && !showsSignupPromo}
                aria-invalid={promoResult?.valid === false || undefined}
                aria-describedby={appliedPromo || promoResult?.valid === false ? 'book-promo-result' : undefined}
              />
              {/* The signup code has no "Quitar": the server would apply it
                  again. Typing another code replaces it, and removing a typed
                  code puts the signup code back. */}
              {promoResult?.valid ? (showsSignupPromo ? null : (
                <button
                  type="button"
                  className="book-secondary"
                  onClick={() => { setPromoCode(signupPromo?.code ?? ''); promoReqRef.current++; setPromoResult(null); }}
                >
                  {t('book.promo_remove', { defaultValue: 'Quitar' })}
                </button>
              )) : (
                <button
                  type="button"
                  className="book-secondary"
                  onClick={() => handleApplyPromo()}
                  disabled={!promoCode.trim() || !selectedEstimate || promoValidating || signupPromoBlocked}
                >
                  {promoValidating
                    ? t('book.promo_validating', { defaultValue: 'Validando...' })
                    : t('rider:ride.apply_promo', { defaultValue: 'Aplicar' })}
                </button>
              )}
            </div>
            {promoResult && !promoResult.valid && <FieldError id="book-promo-result">{promoResult.error}</FieldError>}
            {appliedPromo && (
              <p id="book-promo-result" role="status" className="book-hint book-hint--ok">
                {/* Only the larger one counts, as in the price above: the server takes the place's and uses the code up. */}
                {partnerDiscountCup > promoDiscountCup
                  ? t(showsSignupPromo ? 'book.signup_promo_beaten' : 'book.promo_beaten', {
                      place: partnerDiscount?.place_name ?? '', amount: formatPrice(partnerDiscountCup),
                    })
                  : signupPromo && showsSignupPromo
                  ? t('book.signup_promo_applied', {
                      code: signupPromo.signupCode,
                      amount: formatPrice(promoDiscountCup),
                      defaultValue: 'Descuento de tu código {{code}}: {{amount}}',
                    })
                  : t('book.promo_applied', {
                      amount: formatPrice(promoDiscountCup),
                      defaultValue: 'Descuento aplicado: -{{amount}}',
                    })}
              </p>
            )}
            {signupPromo && signupPromoBlocked && (
              <p className="book-hint">
                {t('book.signup_promo_not_eligible', {
                  code: signupPromo.signupCode,
                  defaultValue: 'El descuento de tu código {{code}} no aplica a envíos ni a viajes pagados por una empresa.',
                })}
              </p>
            )}
          </div>

          {/* ═══ Trip options — parity con app móvil ═══ */}
          {selectedEstimate && (offersSharing || ridePreferencesEnabled) && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '0.75rem' }}>
              {/* Compartir viaje (solo triciclo) */}
              {offersSharing && (
                <div>
                  <button type="button" className="book-option" onClick={() => setShareRide((v) => !v)} aria-pressed={shareRide}>
                    <SeatsIcon />
                    <span className="book-option-text">
                      <span className="book-option-title" style={{ display: 'block' }}>
                        {t('book.share_ride', { defaultValue: 'Compartir viaje' })}
                      </span>
                      <span className="book-hint" style={{ display: 'block', marginTop: 2 }}>
                        {shareRide && shareFreeSeats > 0
                          ? t('book.share_ride_savings', { amount: formatCUP(shareDiscountCup), count: shareFreeSeats })
                          : t('book.share_ride_desc', { defaultValue: 'El conductor puede recoger otros pasajeros' })}
                      </span>
                    </span>
                    <span className="book-switch" aria-hidden="true" />
                  </button>
                </div>
              )}

              {/* Preferencias de viaje (espejo del chip móvil — index.tsx).
                  Las preferencias se editan en /profile/ride-preferences y
                  se envían como rider_preferences en createRide. */}
              {ridePreferencesEnabled && (
                <Link href="/profile/ride-preferences" className="book-option" data-active={activePreferences.length > 0 || undefined}>
                  <PreferencesIcon />
                  <span className="book-option-text">
                    <span className="book-option-title" style={{ display: 'block' }}>
                      {t('book.preferences_button', { defaultValue: 'Preferencias de viaje' })}
                    </span>
                    <span className="book-hint" style={{ display: 'block', marginTop: 2 }}>
                      {activePreferences.length > 0
                        ? activePreferences.join(' · ')
                        : t('book.preferences_hint', { defaultValue: 'Silencio, A/C, equipaje, accesibilidad' })}
                    </span>
                  </span>
                  <span aria-hidden="true" style={{ color: 'var(--text-tertiary)' }}>›</span>
                </Link>
              )}
            </div>
          )}

          {/* ═══ Schedule a future ride, only with scheduled_rides_enabled (TG-132) ═══ */}
          {scheduledRidesEnabled && (
            <ScheduleRideField scheduled={isScheduled} value={scheduleDate} onChange={handleScheduleChange} estimate={selectedEstimate} formatPrice={(cup) => formatPrice(cup, cup)} />
          )}

          {showGuestRideForm ? (
            <GuestRideForm
              value={currentGuest?.contact ?? null}
              onChange={handleGuestChange}
              disabled={isRequesting}
              problem={currentGuest?.issue}
              payer={!selectedEstimate ? undefined : paymentMethod === 'tricicoin'
                ? t('guest_ride.payer_wallet')
                : t('guest_ride.payer_cash', { price: formatPrice(displayFareCup, displayFareTrc) })}
              devicePickup={pickupIsHere ? shownAddress(pickupAddress) : null}
              onChangePickup={() => document.querySelector<HTMLInputElement>('.book-addresses input')?.focus()}
            />
          ) : guestRidesEnabled && serviceType !== 'mensajeria' && <GuestRideUnavailable />}

          <RequestBar
            notices={requestNotices}
            who={selectedEstimate ? requestFor : null}
            payment={requestPayment}
            missing={requestMissing}
            label={requestLabel}
            disabled={isRequesting || !selectedEstimate || noRoom !== null}
            busy={isRequesting}
            onRequest={() => { void handleRequest(); }}
          />
        </div>

        {/* Home dashboard (parity con el home móvil NativeHomeScreen): re-pedir
            último viaje + promos + anuncios, debajo del formulario de reserva.
            Sólo para usuarios autenticados; se auto-oculta si no hay nada. */}
        {user && (
          <HomeDashboard
            userId={user.id}
            onRebook={(loc) => {
              handleSetDropoff(loc);
              if (typeof window !== 'undefined') window.scrollTo({ top: 0, behavior: 'smooth' });
            }}
            onSelectService={(service) => {
              // The page reads ?service= only when it opens, and it is already open (F35).
              if (!SERVICE_TYPE_KEYS.some((s) => s.slug === service)) return;
              setServiceType(service as ServiceTypeSlug);
              if (typeof window !== 'undefined') window.scrollTo({ top: 0, behavior: 'smooth' });
            }}
            onApplyPromo={(code) => {
              setPromoCode(code.toUpperCase());
              setReadyPromo(code.toUpperCase());
              promoReqRef.current++;
              setPromoResult(null);
              if (typeof window !== 'undefined') window.scrollTo({ top: 0, behavior: 'smooth' });
            }}
          />
        )}

        </div>
        </div>

      </div>
    </main>
  );
}
