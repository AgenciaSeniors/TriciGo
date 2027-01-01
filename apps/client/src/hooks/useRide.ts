import type { RideCancelExpectation } from '@tricigo/api/services/ride';
import { useEffect, useRef, useCallback } from 'react';
import i18next from 'i18next';
import { AppState } from 'react-native';
import Toast from 'react-native-toast-message';
import { router } from 'expo-router';
import { riderCancelNotice } from '@/lib/riderCancelNotice';
import { AppError, useGuestRidesEnabled, rideService, walletService, motoDeportivaService } from '@tricigo/api';
import type { FareEstimate, ServiceTypeSlug } from '@tricigo/types';
import type { GeoPoint } from '@tricigo/utils';
import { allowsGuestRide, guestRideContactError, guestRideFields, trackEvent, getErrorMessage, logger, mapLogger, haversineDistance, rideTooFarCause, isPlaceholderAddress, reverseGeocode, trimNotes, discountBaseCup, isLocationInCuba, normalizeRecipientPhone, deliveryAmount, deliveryDetailsErrorText } from '@tricigo/utils';
import { isDeliveryDraftComplete } from '@/lib/bookingCta';
import { corporateRefusalKind } from '@/lib/corporatePayer';
import { noteChosenPickupRide } from '@/lib/chosenPickupRides';
import { pickupNeedsConfirmation } from '@/lib/positionReading';
import { promoNeedsRevalidation } from '@/lib/promoRefresh';
import { RIDE_CONFIG } from '@/config/ride';
import { recentAddressService } from '@/services/recentAddresses';
import { rememberLastService } from '@/services/lastService';
import { useAuthStore } from '@/stores/auth.store';
import { partnerDiscountWins } from '@/lib/bookingDiscount';
import { fareRouteOf, isSelectedFarePending, pricedStops, promoCodeHeld, promoFareOf, promoHoldsRequest, promoIsAutomatic, promoResultOf, selectedFareSlug, useRideStore, type PromoEntry } from '@/stores/ride.store';
import { isMotoDeportivaRequestable, useMotoDeportivaStore } from '@/hooks/useMotoDeportivaStatus';
import { isBicycleDeliveryAvailable } from '@/hooks/useBicycleDelivery';
import { clearOwnRideNotificationTarget, getOwnRideNotificationTarget } from '@/hooks/useNotifications';
import { muteCancelAnnouncementFor, takeMutedCancelAnnouncement } from '@/hooks/rideStatusEffects';
import { ACTIVE_RIDE_LOOKUP_MS, hasSavedRideReviews, startGuestRideWatcher, startRideWatcher } from '@/hooks/rideWatcher';
import { isNetworkError, walletCoversFare } from '@tricigo/utils';
import { scheduleProblem, SCHEDULE_PROBLEM_TEXT, formatScheduledAt } from '@tricigo/utils';
import { getOnlineStatus, serverNowMs } from '@tricigo/api';
const SEARCH_TIMEOUT_MS = RIDE_CONFIG.SEARCH_TIMEOUT_MS;

/** Resolves when the selected fare is no longer on its way, or as soon as `wanted` says nobody waits for it. */
function selectedFareLanded(wanted: () => boolean): Promise<void> {
  const done = () => !wanted() || !isSelectedFarePending(useRideStore.getState());
  if (done()) return Promise.resolve();
  return new Promise((resolve) => {
    const stop = useRideStore.subscribe(() => {
      if (!done()) return;
      stop();
      resolve();
    });
  });
}

/**
 * Initialize ride state on app mount.
 * Checks for an active ride and restores flow state.
 */
export function useRideInit() {
  const userId = useAuthStore((s) => s.user?.id);
  const isInitialized = useAuthStore((s) => s.isInitialized);
  const guestRidesEnabled = useGuestRidesEnabled();

  useEffect(() => {
    useRideStore.setState({ guestRidesEnabled: !!userId && guestRidesEnabled });
  }, [userId, guestRidesEnabled]);

  useEffect(() => {
    if (!isInitialized || !userId) return;
    let stopped = false;
    let reading = false;
    let trackingSlots = false;
    let stopWatcher = () => {};
    // Two rides need the plural watcher: a guest ride on screen, or a second booking open beside a ride
    // the rider already has. The one-ride watcher would put that ride back on screen at its next
    // lookup (every 20 s, and on coming back to the app) and close the form (TG-10 review v2, B1).
    const needsSlots = (state: ReturnType<typeof useRideStore.getState>) => state.activeRide
      ? state.activeRide.customer_id === userId && state.activeRide.requester_rides_along === false
      : state.flowStep === 'selecting'
        && Object.values(state.activeRidesById).some((ride) => ride.customer_id === userId);
    const followSlots = () => {
      if (stopped || trackingSlots) return;
      trackingSlots = true;
      stopWatcher();
      useRideStore.setState((state) => ({
        trackingRideSlots: true,
        selectedRideId: state.activeRide?.customer_id === userId ? state.activeRide.id : null,
      }));
      const target = getOwnRideNotificationTarget(userId);
      if (target) {
        clearOwnRideNotificationTarget(target);
        const state = useRideStore.getState();
        const ride = state.activeRide?.id === target.id ? state.activeRide : state.activeRidesById[target.id] ?? target;
        state.replaceActiveRides({ ...state.activeRidesById, [ride.id]: ride });
        state.selectRide(ride.id);
      }
      stopWatcher = startGuestRideWatcher(userId);
    };
    const discover = async () => {
      if (stopped || reading || trackingSlots || AppState.currentState === 'background') return;
      reading = true;
      const target = getOwnRideNotificationTarget(userId);
      try {
        const rides = await rideService.getActiveRides(userId);
        if (stopped || trackingSlots) return;
        if (rides.some((ride) => ride.requester_rides_along === false)) followSlots();
        else if (target
          && (useRideStore.getState().activeRide?.id === target.id || !rides.some((ride) => ride.id === target.id))) {
          clearOwnRideNotificationTarget(target);
        }
      } catch {
        // Leave the pinned ride running and retry discovery on the next poll.
      } finally {
        reading = false;
      }
    };
    const unsubscribe = useRideStore.subscribe((state) => {
      if (trackingSlots || !needsSlots(state)) return;
      if (!getOwnRideNotificationTarget(userId)) {
        followSlots();
        return;
      }
      // The single-ride watcher can still be setting the restored ride's flow step.
      queueMicrotask(() => { if (needsSlots(useRideStore.getState())) followSlots(); });
    });
    // A notification tap can select a guest ride before this runs (B2): start with both rides then.
    if (needsSlots(useRideStore.getState())) followSlots();
    else stopWatcher = startRideWatcher(userId);
    // Only the plural watcher restores and shows the rides to rate: a saved one starts it, whatever
    // rides exist now (TG-10 review v3, R1).
    void hasSavedRideReviews(userId).then((saved) => { if (saved) followSlots(); });
    const foreground = AppState.addEventListener('change', (state) => {
      if (state === 'active') void discover();
    });
    const timer = setInterval(() => { void discover(); }, ACTIVE_RIDE_LOOKUP_MS);
    void discover();
    return () => {
      stopped = true;
      stopWatcher();
      clearInterval(timer);
      foreground.remove();
      unsubscribe();
      if (useAuthStore.getState().user?.id !== userId) {
        const target = getOwnRideNotificationTarget(userId);
        if (target) clearOwnRideNotificationTarget(target);
      }
      useRideStore.setState({ trackingRideSlots: false });
    };
  }, [isInitialized, userId]);
}

/** Numbers each fare request, across every mount of the hook: only the newest may write. */
let fareRequestSeq = 0;

/**
 * The store's isLoading belongs to the newest booking or cancel that took it: each one releases it
 * only if no other took it since. With two rides the screen can move to the other ride while a
 * cancel waits, so "the same ride on screen" no longer says whose loading it is (TG-10 review v3, B1).
 */
let rideLoadingHolder = 0;

/**
 * What the rider confirms: the trip and its hour, the service (a delivery by moto is not a ride by moto),
 * its package, who rides, the notes, who pays, the shared seats and the code in the field. A tap on
 * "Aplicar" is a change too: the discount on screen is another one from then on.
 */
const confirmedOf = (d: ReturnType<typeof useRideStore.getState>['draft'], promo: PromoEntry): string =>
  JSON.stringify([fareRouteOf(d), d.serviceType, selectedFareSlug(d), d.serviceType === 'mensajeria' ? d.delivery : null, d.guest,
    d.pickup?.notes, d.dropoff?.notes, d.paymentMethod, d.walletRatio, d.corporateAccount?.id, d.shareRide, d.passengerCount,
    promo.id, promo.taps]);

/**
 * The code that goes with the ride: the one in the field with a discount that counts now. The server
 * takes the larger of its discount and the partner place's, and spends its use even when it loses or
 * takes nothing off (00559, 00665). A code the home put there does not go for that, and without the
 * place's answer it goes only if the rider asked for it.
 */
function promoToSend(s: Parameters<typeof promoResultOf>[0], place: PlaceDiscount) {
  if (s.draft.corporateAccount) return null;
  const r = promoResultOf(s);
  if (!r?.valid) return null;
  if (s.promoEntry.origin !== 'home') return r;
  if (promoIsAutomatic(s) && (place.pending || place.unknown)) return null;
  return !(r.discountAmount > 0) || partnerDiscountWins(r.discountAmount, place.cup) ? null : r;
}

/** What the partner place at the destination takes off, as far as the sheet knows (usePartnerDiscountRead). */
interface PlaceDiscount { cup: number; pending: boolean; unknown: boolean }

/**
 * Ride actions for the customer flow.
 */
export function useRideActions() {
  const user = useAuthStore((s) => s.user);
  // BUG-277: subscribeToRide is now a no-op that returns { unsubscribe }.
  // Use a minimal interface so the type stays correct without depending on
  // the full RealtimeChannel surface.
  const channelRef = useRef<{ unsubscribe: () => void } | null>(null);
  const timeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  // NOTE: there is deliberately no polling timer here any more. The ride
  // status poll, the search heartbeat and the rider's in-app feedback all
  // live in useRideInit's watcher, which is mounted once in app/_layout.tsx.
  // A timer created here would be owned by SelectingView and killed on its
  // unmount — which is exactly how the old one died.
  const searchRetryCountRef = useRef(0);
  const searchStartTimeRef = useRef(0);

  const {
    draft,
    setActiveRide,
    setFlowStep,
    setLoading,
    setFare,
    dropFares,
    setPendingFares,
    clearFares,
    setError,
    setPromoResult,
    resetAll,
  } = useRideStore();
  const validatingPromo = useRideStore((s) => s.promoValidating);

  // Cleanup on unmount
  useEffect(() => {
    return () => {
      channelRef.current?.unsubscribe();
      if (timeoutRef.current) clearTimeout(timeoutRef.current);
    };
  }, []);

  /**
   * `opts.keepPromo`: the 60 s re-price keeps the promo code's result (QA
   * R5-08); refreshEstimate validates it again if the fare changed. Checked
   * with `=== true` because a Pressable passes its press event here.
   */
  const requestEstimate = useCallback(async (opts?: { keepPromo?: boolean }) => {
    if (!draft.pickup || !draft.dropoff) return;

    // Validate coordinates are finite before estimation
    if (!Number.isFinite(draft.pickup?.location?.latitude) ||
        !Number.isFinite(draft.pickup?.location?.longitude) ||
        !Number.isFinite(draft.dropoff?.location?.latitude) ||
        !Number.isFinite(draft.dropoff?.location?.longitude)) {
      Toast.show({ type: 'error', text1: i18next.t('rider:ride.invalid_location_title', { defaultValue: 'Ubicación inválida' }), text2: i18next.t('rider:ride.invalid_location_body', { defaultValue: 'Selecciona la recogida y el destino de nuevo' }) });
      return;
    }

    // No price comes for such a trip: neither the shown ones nor the ones still
    // on their way belong to it.
    const noFares = () => {
      fareRequestSeq += 1;
      clearFares();
    };

    // QA R5-05: a point outside Cuba has no route and no price. Say so now,
    // on the service screen, instead of a disabled button that asks for places
    // that are already chosen. Same rule (and same demo-mode skip) as createRide.
    if (process.env.EXPO_PUBLIC_DEMO_MODE !== 'true') {
      const pickupOut = !isLocationInCuba(draft.pickup.location.latitude, draft.pickup.location.longitude);
      const dropoffOut = !isLocationInCuba(draft.dropoff.location.latitude, draft.dropoff.location.longitude);
      if (pickupOut || dropoffOut) {
        noFares();
        setError(
          pickupOut
            ? i18next.t('rider:ride.out_of_area_pickup_msg', {
                defaultValue: 'El punto de recogida está fuera de Cuba. TriciGo solo opera dentro del país.',
              })
            : i18next.t('rider:ride.out_of_area_dropoff_msg', {
                defaultValue: 'El destino está fuera de Cuba. TriciGo solo opera dentro del país.',
              }),
        );
        return;
      }
    }

    // Bug 8: Validate pickup ≠ dropoff (min 200m).
    // QA 2026-05-13: was using `await import('@tricigo/utils')` which
    // hung silently in --no-dev --minify bundles (workspace packages don't
    // dynamic-import cleanly when minified). haversineDistance is now
    // statically imported at the top, so this is a sync call.
    // TG-83: no toast here any more. The booking sheet says it in place
    // ("La recogida y el destino están muy cerca", isTooCloseToRide in
    // lib/bookingCta: the same rule on the same points), and the 60 s re-price
    // repeated the toast every minute. The prices of the previous route are
    // cleared: the cards and the button showed them for a trip with no price.
    const dist = haversineDistance(draft.pickup.location, draft.dropoff.location);
    if (dist < RIDE_CONFIG.MIN_DISTANCE_M) {
      noFares();
      setError(null);
      return;
    }
    // TG-357: same for a trip over the longest ride priced. getLocalFareEstimate
    // refuses it (RIDE_TOO_FAR) and "Reintentar" could not change that; the sheet
    // says what to change (tooFarToRide, same rule: the stops count, TG-397).
    if (rideTooFarCause([draft.pickup.location, ...pricedStops(draft), draft.dropoff.location])) {
      noFares();
      setError(null);
      return;
    }

    // Bug 22: a discount was for the previous fare and does not carry over. Not on the 60 s re-price
    // of the same route (keepPromo): see refreshEstimate. A refusal answered for a fare holds at any
    // fare and stays until the code changes (TG-84).
    if (opts?.keepPromo !== true) useRideStore.getState().dropPromoDiscount();

    // TG-79: a late answer for another route, or for a draft already discarded,
    // must not put its price on this one.
    const seq = ++fareRequestSeq;
    const route = fareRouteOf(draft);
    const { motoReplacement } = useRideStore.getState();
    const isCurrent = () => {
      const now = useRideStore.getState();
      return seq === fareRequestSeq && now.motoReplacement?.id === motoReplacement?.id && fareRouteOf(now.draft) === route;
    };
    const isSelected = (slug: ServiceTypeSlug) => slug === selectedFareSlug(useRideStore.getState().draft);

    // Mensajería se cobra al precio del VEHÍCULO elegido (alinea con la web):
    // el estimado primario (= fareEstimate singular que alimenta botón/ETA/cobro)
    // sale del vehículo, no del config plano de 'mensajeria'. allFareEstimates
    // igual guarda las 5 slugs (incl. 'mensajeria' plano).
    const primarySlug = selectedFareSlug(draft);
    const allSlugs: ServiceTypeSlug[] = ['moto_standard', 'triciclo_basico', 'auto_standard', 'auto_confort', 'mensajeria'];
    // Moto Deportiva is priced only while it can be requested (the server rejects it otherwise).
    if (isMotoDeportivaRequestable()) allSlugs.push('moto_deportiva');
    if (isBicycleDeliveryAvailable()) allSlugs.push('bicicleta_envio');
    const otherSlugs = allSlugs.filter((s) => s !== primarySlug);

    // Any price still in the store is this trip's: another trip drops them
    // (ride.store withTrip). Pricing the same one again keeps them meanwhile.
    setPendingFares([primarySlug, ...otherSlugs]);
    setError(null);

    const from = draft.pickup.location;
    const to = draft.dropoff.location;
    const scheduledAt = draft.scheduledAt?.toISOString();
    const stops = pricedStops(draft).map((p) => ({ lat: p.latitude, lng: p.longitude }));

    // Pricing the same trip again keeps each old price until the new one lands.
    // One answer proves the connection works: from then on, a vehicle that could
    // not be priced again loses its old price, chosen later or not, so it cannot
    // be requested at it. The old prices stay when nothing answers (no
    // connection), and the vehicle the request was for keeps its own while it is
    // selected: confirmRide refuses a price older than FARE_ESTIMATE_TTL_MS.
    let answered = false;
    const failed = new Set<ServiceTypeSlug>();

    // The singular estimate, the error and the button follow the vehicle
    // selected when each answer lands: the rider may have changed it meanwhile.
    const priceOf = async (slug: ServiceTypeSlug) => {
      try {
        const est = await rideService.getLocalFareEstimate({
          service_type: slug,
          pickup_lat: from.latitude,
          pickup_lng: from.longitude,
          dropoff_lat: to.latitude,
          dropoff_lng: to.longitude,
          waypoints: stops.length > 0 ? stops : undefined,
          scheduled_at: scheduledAt,
        });
        if (!isCurrent()) return;
        setFare(slug, est);
        answered = true;
        if (failed.size > 0) dropFares([...failed]);
      } catch (err) {
        if (!isCurrent()) return;
        if (isSelected(slug)) setError(
          getErrorMessage(err, (key, options) => i18next.t(key, options)),
          isNetworkError(err) ? 'NETWORK' : (err as { code?: string } | null)?.code,
        );
        if (slug !== primarySlug || !isSelected(slug)) failed.add(slug);
        if (answered) dropFares([...failed]);
      } finally {
        if (seq === fareRequestSeq) {
          setPendingFares(useRideStore.getState().pendingFares.filter((s) => s !== slug));
        }
      }
    };

    // TG-79: every vehicle at once. The others used to wait for the selected
    // one, and once that took longer than rideService's 20 s dedupe window
    // they looked the route up all over again. The selected one goes first in
    // the phone's request queue.
    const primary = priceOf(primarySlug);
    otherSlugs.forEach((slug) => { void priceOf(slug); });

    // Auto-estimate stays on 'selecting': the prices show inline.
    await primary;
  }, [draft, setError, setPromoResult, setFare, dropFares, setPendingFares, clearFares]);

  /**
   * `opts.auto`: a check nobody tapped for (the sign-up, home and carried codes); not counted as
   * `promo_applied`. It goes only while the entry allows it (PromoEntry.autoCheck). `opts.recheck`:
   * the 60 s re-price checks an accepted discount again on its new price. Both are checked with
   * `=== true` so a press event passed as the first argument can never count as one.
   */
  const validatePromo = useCallback(async (opts?: { auto?: boolean; recheck?: boolean }) => {
    const start = useRideStore.getState();
    const code = start.promoCode.trim().toUpperCase();
    if (!code || !user || start.promoValidating || start.draft.corporateAccount) return;
    const auto = opts?.auto === true;
    const recheck = auto && opts?.recheck === true && !!start.promoResult?.valid;
    if (auto && !recheck && !start.promoEntry.autoCheck) return;
    // The home's code waits for the sign-up answer and the proof of a first booking. A tap makes it the rider's own.
    if (!auto) useRideStore.getState().tapPromoCode(start.promoEntry.id);
    else if (promoCodeHeld(start)) return;
    const state = useRideStore.getState();
    const { promoCode, promoBooking, promoEntry } = state;

    // The fare the user is LOOKING AT, not the primary estimate. SelectingView
    // renders `allFareEstimates[serviceType]`, so validating against
    // `fareEstimate` computed the percentage off a different service's fare
    // and previewed a discount the server would never apply (promoFareOf).
    let fareCup = promoFareOf(state);

    // With no estimate the RPC returns `valid: true, discount_amount: 0`
    // (fare × pct = 0) and the UI cheerfully announced "¡Descuento de 0
    // aplicado!". Ask for a destination first instead.
    if (fareCup <= 0) {
      if (auto) return;
      setPromoResult({
        valid: false,
        discountAmount: 0,
        error: i18next.t('rider:ride.promo_needs_estimate', {
          defaultValue: 'Elige destino y servicio para aplicar el código',
        }),
      });
      return;
    }

    // The answer belongs to the entry (the code as it was written), the booking and the account it
    // was asked for: a link with the same text, a replacement or a resumed booking is not this one.
    const isMine = () => {
      const now = useRideStore.getState();
      return now.promoBooking === promoBooking &&
        now.promoEntry.id === promoEntry.id &&
        !now.draft.corporateAccount &&
        useAuthStore.getState().user?.id === user.id;
    };

    useRideStore.getState().setPromoValidating(true);
    try {
      let result: Awaited<ReturnType<typeof rideService.validatePromoCode>>;
      for (;;) {
        result = await rideService.validatePromoCode({ code: promoCode.trim(), userId: user.id, fareAmount: fareCup });
        // A discount counts only on its own fare, and that one may be on its way
        // (the 60 s refresh, the map, another hour). A rejection holds at any fare.
        if (result.valid) await selectedFareLanded(isMine);
        if (!isMine()) return;
        // Another vehicle or way to pay, chosen during the check the closed map asked for: the code waits for a
        // tap, also when the fare is the same one.
        if (auto && promoEntry.beforeMap > 0 && !useRideStore.getState().promoEntry.beforeMap) return;
        const fareNow = promoFareOf(useRideStore.getState());
        if (!result.valid || fareNow === fareCup) break;
        // Accepted for a price that is gone. A code the sheet checks by itself is checked again
        // once the lock opens. A tap is answered here, on the price there is now: one more request
        // for each price that changed under the previous one.
        if (auto || fareNow <= 0) return;
        fareCup = fareNow;
      }
      // A home code the sheet checks by itself goes silently when refused: nobody asked for it. Read
      // now: during the check it may have become the sign-up promotion's, which stays and says so.
      const entry = useRideStore.getState().promoEntry;
      if (auto && !result.valid && entry.origin === 'home' && !entry.tapped) {
        useRideStore.getState().removeHomePromo();
        return;
      }
      // The service returns the RAW error key ('already_used', 'first_ride_only',
      // …) — untranslated it would render literally. Map to copy.
      const errorMsgs: Record<string, string> = {
        invalid: i18next.t('rider:ride.promo_invalid'),
        expired: i18next.t('rider:ride.promo_error_expired', { defaultValue: 'Código expirado' }),
        max_uses: i18next.t('rider:ride.promo_error_max_uses', { defaultValue: 'Código agotado' }),
        already_used: i18next.t('rider:ride.promo_error_already_used', { defaultValue: 'Ya usaste este código' }),
        first_ride_only: i18next.t('rider:ride.promo_error_first_ride', { defaultValue: 'Solo válido para tu primer viaje' }),
        phone_required: i18next.t('rider:ride.promo_error_phone_required', { defaultValue: 'Confirma tu teléfono para usar códigos de promoción' }),
      };
      setPromoResult({
        valid: result.valid,
        discountAmount: result.discountAmount,
        promotionId: result.promotion?.id,
        fareCup,
        error: result.error ? (errorMsgs[result.error] ?? i18next.t('rider:ride.promo_invalid')) : undefined,
      });
      // An accepted code follows the price from here on; a refused one waits for a tap.
      useRideStore.getState().setPromoAutoCheck(promoEntry.id, result.valid);
      if (result.valid && !auto) {
        trackEvent('promo_applied', { code: promoCode.trim(), discount: result.discountAmount });
      }
    } catch {
      if (!isMine()) return;
      if (auto) {
        // A passing failure of a check nobody asked for: the code stays, with no discount (the
        // previous answer's goes too), and waits for a tap. The sheet says so (TG-467).
        useRideStore.getState().failPromoAutoCheck(promoEntry.id);
      } else {
        // The answer to a tap holds at any fare.
        setPromoResult({
          valid: false,
          discountAmount: 0,
          fareCup,
          error: i18next.t('rider:ride.promo_error_generic'),
        });
      }
      useRideStore.getState().setPromoAutoCheck(promoEntry.id, false);
    } finally {
      // The lock is the pending request's, across mounts, bookings and draft resets.
      useRideStore.getState().setPromoValidating(false);
    }
  }, [user, setPromoResult]);

  /**
   * The 60 s re-price of the booking screen (BUG-223). Unlike requestEstimate
   * it keeps the promo code's result, and validates the code again only when
   * the fare its discount is computed from changed (QA R5-08). A rejection
   * stays as it is (TG-84). While a validation is pending, that one answers
   * for the new fare.
   */
  const refreshEstimate = useCallback(async () => {
    const baseBefore = promoFareOf(useRideStore.getState());
    await requestEstimate({ keepPromo: true });
    const after = useRideStore.getState();
    if (promoNeedsRevalidation({
      result: after.promoResult,
      baseBefore,
      baseAfter: promoFareOf(after),
    })) {
      void validatePromo({ auto: true, recheck: true });
    }
  }, [requestEstimate, validatePromo]);

  // Synchronous flag to prevent double-submission (state updates are async)
  const isSubmittingRef = useRef(false);
  const pendingRequestIdRef = useRef<string | null>(null);

  /**
   * `opts.partnerDiscount`: what the partner place at the destination takes off, as the sheet shows it
   * when it is asked. It is asked again before the ride goes: the place can answer after the tap.
   *
   * `opts.confirmPickup` opens the map on a pickup the app wrote from a GPS reading, when nothing recent
   * says the rider is still there (TG-355). It is decided here, in the tap, with what is known at
   * that moment, and the tap ends there: nothing waits for the answer on the map.
   */
  const confirmRide = useCallback(async (opts?: {
    partnerDiscount?: () => PlaceDiscount;
    confirmPickup?: (pickup: { address: string; location: GeoPoint }) => void;
  }) => {
    if (isSubmittingRef.current) {
      Toast.show({ type: 'info', text1: i18next.t('rider:ride.processing', { defaultValue: 'Procesando tu solicitud...' }) });
      return;
    }
    if (pendingRequestIdRef.current !== null) return; // Request already in flight

    const { draft: { pickup: offered, bookingId }, latestPosition } = useRideStore.getState();
    if (opts?.confirmPickup && offered && pickupNeedsConfirmation(offered, latestPosition, performance.now(), bookingId)) {
      opts.confirmPickup(offered);
      return;
    }

    const requestId = Date.now().toString(36) + Math.random().toString(36).slice(2);
    pendingRequestIdRef.current = requestId;
    isSubmittingRef.current = true;

    // X1.3: Reject stale fare estimates (>5 min)
    const estimatedAt = useRideStore.getState().fareEstimatedAt;
    if (!estimatedAt || Date.now() - estimatedAt > RIDE_CONFIG.FARE_ESTIMATE_TTL_MS) {
      Toast.show({ type: 'error', text1: i18next.t('errors.estimate_expired') });
      // Every vehicle's: choosing another one must not bring an expired price back.
      clearFares();
      isSubmittingRef.current = false;
      pendingRequestIdRef.current = null;
      void refreshEstimate(); // keeps the promo code, and validates it again
      return;
    }

    // BUG-213: the ride must carry the price of the vehicle it is for. The store
    // keeps `fareEstimate` as the selected vehicle's price for this trip, or null,
    // and a null one has no `fareEstimatedAt`, so it was refused above (TG-79).
    const { draft: d, fareEstimate: selectedFare, promoResult: lastPromoResult, motoReplacement, guestRidesEnabled: dual, promoEntry, promoBooking } = useRideStore.getState();
    // TG-84: the ride goes with the discount of the fare it carries, or with none. The store keeps
    // what is sent: a canceled ride carries its code to the next booking only if it had one.
    const promoResult = promoResultOf(useRideStore.getState());
    if (promoResult !== lastPromoResult) setPromoResult(promoResult);
    const placeAtTap = opts?.partnerDiscount?.() ?? { cup: 0, pending: false, unknown: false };
    /** A renewed quote asks the place again: without its answer, what counted at the tap. */
    const placeNow = () => {
      const place = opts?.partnerDiscount?.();
      return !place || place.pending || place.unknown ? placeAtTap : place;
    };
    const sentPromo = promoToSend(useRideStore.getState(), placeAtTap);
    const confirmedFare = promoFareOf(useRideStore.getState());
    const guestRequired = !!motoReplacement?.guestRequired;
    const guestOptionsAllowed = allowsGuestRide({
      cargo: d.serviceType === 'mensajeria' || d.serviceType === 'triciclo_cargo',
      scheduled: !!d.scheduledAt,
      shared: d.serviceType === 'triciclo_basico' && d.shareRide,
      corporate: !!d.corporateAccount,
      paymentMethod: d.paymentMethod,
    });
    if ((d.guest && !dual && !guestRequired) || (guestRequired && !guestOptionsAllowed)) {
      isSubmittingRef.current = false;
      pendingRequestIdRef.current = null;
      const message = i18next.t('rider:guest_ride.unavailable');
      setError(message);
      Toast.show({ type: 'error', text1: message });
      return;
    }
    const contact = (dual || guestRequired) && guestOptionsAllowed ? d.guest : null;
    const contactProblem = guestRequired && !contact ? 'invalid_name' : contact && guestRideContactError(contact);
    if (contactProblem) {
      isSubmittingRef.current = false;
      pendingRequestIdRef.current = null;
      const message = i18next.t(contactProblem === 'invalid_name' ? 'rider:guest_ride.invalid_name' : 'rider:guest_ride.invalid_phone');
      setError(message);
      Toast.show({ type: 'error', text1: message });
      return;
    }
    // Mensajería (cargo): el precio = el del VEHÍCULO elegido, no el config plano.
    // El ride se despacha a ese vehículo (effectiveServiceType) y la tarifa
    // persistida/cobrada sale de su estimado. Alinea con la web
    // (apps/web book/page: isMensajeria ? allEstimates[vehicle] : ...).
    const effectiveServiceType = selectedFareSlug(d);
    // TG-90 B2: the confirmation is for the draft the rider saw, scheduling included.
    // The sheet stays editable during the checks below (balance, company budget,
    // addresses): turning "Programar" on or off, or changing the hour, while one of
    // them is pending sent the copy captured here (a ride now for a ride for later, or
    // the old hour). Each await is followed by this check, and so is the request: a
    // changed schedule sends nothing and the rider confirms again. The same for the trip, the
    // vehicle, the payment and the code (TG-84): what is on screen is no longer what was tapped. A
    // booking the rider closed meanwhile sends nothing either, and there is nobody to tell.
    const scheduleIdentity = d.scheduledAt ? d.scheduledAt.getTime() : null;
    const confirmed = confirmedOf(d, promoEntry);
    // The code's answer can also change by itself, when the price is refreshed. At the fare that was
    // confirmed, or with a code that is refused at any fare, the total on screen is another one.
    const discountChanged = (now: ReturnType<typeof useRideStore.getState>) => {
      // The place answered after the tap and gives more than the home's code: sent, the code would
      // spend its only use for nothing (00559), whatever its own answer says now.
      if (sentPromo && promoEntry.origin === 'home' && partnerDiscountWins(sentPromo.discountAmount, placeNow().cup)) return true;
      const answer = promoResultOf(now);
      if (!answer || now.promoValidating) return false;
      if (answer.valid && promoFareOf(now) !== confirmedFare) return false;
      const wouldSend = promoToSend(now, placeNow());
      return wouldSend?.promotionId !== sentPromo?.promotionId || wouldSend?.discountAmount !== sentPromo?.discountAmount;
    };
    const bookingChanged = () => {
      const now = useRideStore.getState();
      const closed = now.promoBooking !== promoBooking;
      const payerChanged = now.draft.corporateAccount?.id !== d.corporateAccount?.id;
      const hourChanged = (now.draft.scheduledAt ? now.draft.scheduledAt.getTime() : null) !== scheduleIdentity;
      const edited = confirmedOf(now.draft, now.promoEntry) !== confirmed;
      if (!closed && !edited && !discountChanged(now)) return false;
      isSubmittingRef.current = false;
      pendingRequestIdRef.current = null;
      if (closed || (payerChanged && now.flowStep !== 'selecting')) return true;
      const message = payerChanged
        ? i18next.t('rider:corporate.payer_changed', { defaultValue: 'Cambiaste quién paga el viaje. Revisa y confirma de nuevo.' })
        : hourChanged
        ? i18next.t('common:schedule.changed_confirm_again', { defaultValue: 'Cambiaste la hora del viaje. Revisa y confirma de nuevo.' })
        : edited
          ? i18next.t('rider:ride.changed_confirm_again', { defaultValue: 'Cambiaste el viaje. Revisa y confirma de nuevo.' })
          : i18next.t('rider:ride.discount_changed_confirm_again');
      setError(message);
      Toast.show(hourChanged
        ? { type: 'info', text1: i18next.t('common:schedule.check_hour', { defaultValue: 'Revisa la hora del viaje' }), text2: message }
        : { type: 'info', text1: message });
      return true;
    };
    if (!d.pickup || !d.dropoff) {
      isSubmittingRef.current = false;
      pendingRequestIdRef.current = null;
      Toast.show({
        type: 'error',
        text1: i18next.t('rider:ride.missing_locations_title', { defaultValue: 'Falta recogida o destino' }),
        text2: i18next.t('rider:ride.missing_locations_msg', { defaultValue: 'Selecciona ambos puntos antes de solicitar el viaje.' }),
      });
      return;
    }

    // Bug 25: Validate minimum distance in confirmRide (guards deep-link bypass).
    // QA 2026-05-13: was `await import('@tricigo/utils')` which hung silently in
    // --no-dev --minify bundles, breaking the entire Solicitar tap. Now static.
    const confirmDist = haversineDistance(d.pickup.location, d.dropoff.location);
    if (confirmDist < RIDE_CONFIG.MIN_DISTANCE_M) {
      isSubmittingRef.current = false;
      pendingRequestIdRef.current = null;
      Toast.show({
        type: 'info',
        text1: i18next.t('rider:ride.too_close_title', { defaultValue: 'Destino muy cercano' }),
        text2: i18next.t('rider:ride.too_close_msg', { defaultValue: 'El destino está a menos de 200m del punto de recogida. Selecciona un destino más lejano.' }),
      });
      return;
    }

    // The pending validation can belong to a previous booking-screen mount.
    if (promoHoldsRequest(useRideStore.getState())) {
      isSubmittingRef.current = false;
      pendingRequestIdRef.current = null;
      Toast.show({ type: 'info', text1: i18next.t('rider:ride.wait_promo', { defaultValue: 'Espera, validando código...' }) });
      return;
    }

    // Bug 9: Validate TRC balance before booking
    if (d.paymentMethod === 'tricicoin' && selectedFare) {
      try {
        const userId = useAuthStore.getState().user?.id;
        if (userId) {
          const bal = await walletService.getBalance(userId);
          if (bookingChanged()) return;
          // Bug 26 / TG-81: the 20 % margin lives in walletCoversFare, shared with the booking card.
          if (!walletCoversFare(bal.available, selectedFare.estimated_fare_trc ?? 0)) {
            isSubmittingRef.current = false;
            pendingRequestIdRef.current = null;
            // TG-81: a toast alone was not seen over the booking sheet; the reason stays by the button.
            setError(i18next.t('rider:ride.wallet_short_msg', { defaultValue: 'No tienes saldo suficiente. Recarga o paga en efectivo.' }));
            Toast.show({
              type: 'error',
              text1: i18next.t('rider:ride.insufficient_balance_title', { defaultValue: 'Saldo insuficiente' }),
              text2: i18next.t('rider:ride.insufficient_balance_msg', { defaultValue: 'No tienes suficiente TriciCoin para este viaje. Recarga tu billetera o cambia a efectivo.' }),
            });
            return;
          }
        }
      } catch (balErr) {
        logger.warn('Balance check failed', { error: String(balErr) });
        isSubmittingRef.current = false;
        pendingRequestIdRef.current = null;
        // TG-91: without internet say so, not "No se pudo verificar tu saldo".
        const balMsg = isNetworkError(balErr)
          ? getErrorMessage(balErr)
          : i18next.t('rider:ride.balance_check_failed_msg', { defaultValue: 'No se pudo verificar tu saldo. Intenta de nuevo o cambia a efectivo.' });
        setError(balMsg, isNetworkError(balErr) ? 'NETWORK' : null);
        Toast.show({
          type: 'error',
          text1: i18next.t('rider:ride.balance_check_failed_title', { defaultValue: 'Error de verificación' }),
          text2: balMsg,
        });
        return;
      }
    }

    // Validate mixed payment wallet balance
    if (d.paymentMethod === 'mixed' && selectedFare) {
      try {
        const userId = useAuthStore.getState().user?.id;
        if (userId) {
          const walletPart = selectedFare.estimated_fare_cup * (d.walletRatio ?? 0.5);
          const bal = await walletService.getBalance(userId);
          if (bookingChanged()) return;
          if (bal.available < walletPart * 1.2) {
            isSubmittingRef.current = false;
            pendingRequestIdRef.current = null;
            setError(i18next.t('rider:ride.insufficient_balance_mixed_msg', { defaultValue: 'No tienes suficiente saldo para la parte del pago mixto que sale de tu billetera. Ajusta el porcentaje o recarga tu billetera.' }));
            Toast.show({
              type: 'error',
              text1: i18next.t('rider:ride.insufficient_balance_mixed_title', { defaultValue: 'Saldo insuficiente' }),
              text2: i18next.t('rider:ride.insufficient_balance_mixed_msg', { defaultValue: 'No tienes suficiente saldo para la parte del pago mixto que sale de tu billetera. Ajusta el porcentaje o recarga tu billetera.' }),
            });
            return;
          }
        }
      } catch (balErr) {
        logger.warn('Mixed balance check failed', { error: String(balErr) });
        isSubmittingRef.current = false;
        pendingRequestIdRef.current = null;
        // TG-91: the same words in the toast and by the button.
        const balMsg = isNetworkError(balErr)
          ? getErrorMessage(balErr)
          : i18next.t('rider:ride.balance_check_failed_msg', { defaultValue: 'No se pudo verificar tu saldo. Intenta de nuevo o cambia a efectivo.' });
        setError(balMsg, isNetworkError(balErr) ? 'NETWORK' : null);
        Toast.show({
          type: 'error',
          text1: i18next.t('rider:ride.balance_check_failed_title', { defaultValue: 'Error de verificación' }),
          text2: balMsg,
        });
        return;
      }
    }

    // QA R5-11: a delivery with an empty form used to become a real cargo ride
    // with no recipient, no phone and no vehicle. The button is disabled too;
    // this covers any other way of getting here.
    if (d.serviceType === 'mensajeria' && !isDeliveryDraftComplete(d.delivery)) {
      isSubmittingRef.current = false;
      pendingRequestIdRef.current = null;
      Toast.show({
        type: 'error',
        text1: i18next.t('rider:delivery.incomplete_title', { defaultValue: 'Faltan datos del envío' }),
        text2: i18next.t('rider:delivery.incomplete_hint', { defaultValue: 'Completa los datos del envío: qué envías, quién lo recibe, su teléfono y el vehículo.' }),
      });
      return;
    }

    // BUG-074 / TG-90: the hour may have come too close while the sheet was open.
    // On the server's clock: phones in Cuba can be an hour off.
    const scheduleIssue = d.scheduledAt ? scheduleProblem(d.scheduledAt, serverNowMs()) : null;
    if (scheduleIssue) {
      isSubmittingRef.current = false;
      pendingRequestIdRef.current = null;
      Toast.show({
        type: 'error',
        text1: i18next.t('common:schedule.check_hour', { defaultValue: 'Revisa la hora del viaje' }),
        text2: i18next.t(`common:schedule.${scheduleIssue}`, { defaultValue: SCHEDULE_PROBLEM_TEXT[scheduleIssue] }),
      });
      return;
    }

    const loadingHold = ++rideLoadingHolder;
    setLoading(true);
    setError(null);
    useRideStore.getState().setCorporateRefusal(null);
    try {
      // effectiveServiceType ya se computó arriba (junto a selectedFare) para que
      // mensajería persista/cobre la tarifa del vehículo elegido.
      // isDelivery must depend ONLY on serviceType. Since #419 the draft's
      // deliveryVehicleType defaults to 'moto' (always truthy), so a passenger
      // trip would otherwise be created as cargo. Mirrors apps/web book/page.tsx.
      const isDelivery = d.serviceType === 'mensajeria';

      // 00544/00546: never ship a UI placeholder as the ride's address. The
      // home screen writes "Detectando dirección..." into the draft while the
      // reverse geocode runs, and a rider who taps request inside that ~1-3 s
      // window used to send it verbatim — drivers received offers whose origin
      // read "Detectando dirección...". Try once more here, then fall back to
      // raw coordinates, which the server-side backstop (00539/00546) resolves
      // with a wider radius than the client can.
      const resolveAddress = async (
        label: string,
        point: { latitude: number; longitude: number },
      ): Promise<string> => {
        if (!isPlaceholderAddress(label)) return label;
        try {
          const fresh = await Promise.race([
            reverseGeocode(point.latitude, point.longitude),
            new Promise<null>((resolve) => setTimeout(() => resolve(null), 3000)),
          ]);
          if (fresh && !isPlaceholderAddress(fresh)) return fresh;
        } catch { /* fall through to coordinates */ }
        return `${point.latitude.toFixed(5)}, ${point.longitude.toFixed(5)}`;
      };
      const [pickupAddressFinal, dropoffAddressFinal] = await Promise.all([
        resolveAddress(d.pickup.address, d.pickup.location),
        resolveAddress(d.dropoff.address, d.dropoff.location),
      ]);
      if (bookingChanged()) return;

      let keptEarlierBooking = false;
      let spent = false;
      const ride = await rideService.createRide({
        ...guestRideFields(contact),
        service_type: effectiveServiceType,
        ride_mode: isDelivery ? 'cargo' : 'passenger',
        payment_method: d.paymentMethod,
        pickup_latitude: d.pickup.location.latitude,
        pickup_longitude: d.pickup.location.longitude,
        pickup_address: pickupAddressFinal,
        dropoff_latitude: d.dropoff.location.latitude,
        dropoff_longitude: d.dropoff.location.longitude,
        dropoff_address: dropoffAddressFinal,
        // 00578: notes for the driver at each endpoint. createRide tolerates
        // the columns being absent (migration not applied yet).
        pickup_notes: trimNotes(d.pickup.notes),
        dropoff_notes: trimNotes(d.dropoff.notes),
        estimated_fare_cup: selectedFare?.estimated_fare_cup,
        estimated_distance_m: selectedFare?.estimated_distance_m,
        estimated_duration_s: selectedFare?.estimated_duration_s,
        // BUG-fare-audit B1/L2: pasar el breakdown del estimate snapshot a
        // createRide para que el RPC use los mismos rates al cobrar
        // (parity surge + pricing_rule_id + per_km/per_min). Si selectedFare
        // está incompleto, el RPC cae al fallback service_type_configs.
        base_fare_cup: selectedFare?.base_fare_cup,
        per_km_rate_cup: selectedFare?.per_km_rate_cup,
        per_minute_rate_cup: selectedFare?.per_minute_rate_cup,
        // BUG-fare-audit-followup Cambio 3: snapshotear min_fare para que
        // el RPC use el floor del estimate cuando aplica (pricing rule con
        // min_fare > service default).
        min_fare_cup: selectedFare?.min_fare_cup,
        surge_multiplier: selectedFare?.surge_multiplier,
        // 00633: the part of the fare that prices the stops; createRide
        // creates the ride without it and the server adds it with the stops.
        stops_surcharge_cup: selectedFare?.stops_surcharge_cup,
        pricing_rule_id: selectedFare?.pricing_rule_id || undefined,
        promo_code_id: sentPromo?.promotionId,
        // BUG-068: Validate discount is non-negative before sending
        discount_amount_cup: sentPromo ? Math.max(0, sentPromo.discountAmount ?? 0) : undefined,
        scheduled_at: d.scheduledAt ? d.scheduledAt.toISOString() : undefined,
        waypoints: (() => {
          const valid = d.waypoints.filter((wp) => wp.location !== null && wp.address !== '');
          return valid.length > 0
            ? valid.map((wp, i) => ({
                sort_order: i + 1,
                latitude: wp.location!.latitude,
                longitude: wp.location!.longitude,
                address: wp.address,
              }))
            : undefined;
        })(),
        corporate_account_id: d.corporateAccount?.id,
        insurance_selected: d.insuranceSelected,
        insurance_premium_cup: d.insuranceSelected ? (selectedFare?.insurance_premium_cup ?? 0) : 0,
        rider_preferences: Object.keys(d.ridePreferences).length > 0 ? d.ridePreferences : undefined,
        // "Compartir viaje" — only for the tricycle. The server trigger
        // (00347) computes the discount; declared_passengers = seats the
        // rider occupies.
        share_ride: d.serviceType === 'triciclo_basico' ? d.shareRide : false,
        declared_passengers: d.shareRide && d.serviceType === 'triciclo_basico' ? d.passengerCount : undefined,
        // TG-478: how many people travel; the driver sees it when it is more than one.
        passenger_count: isDelivery ? undefined : d.passengerCount || 1,
        // Mixed payment: forward the rider's wallet/cash split. Without this
        // the ride is stored with wallet_ratio=0 (server default) → the
        // wallet portion is 0, complete_ride_and_pay charges everything as
        // cash and never debits the rider wallet → the split is invisible in
        // both movements and the completed screen. Only send for 'mixed';
        // other methods ignore wallet_ratio server-side.
        wallet_ratio: d.paymentMethod === 'mixed' ? d.walletRatio : undefined,
        // TG-117: the package details go with the ride, in one request
        // (create_ride_with_delivery, 00733). As a second request, a lost answer
        // to the first one left a delivery no driver is ever offered.
        delivery_details: isDelivery
          ? {
              // TG-9 point 6: the description is required (isDeliveryDraftComplete
              // above), and the phone is stored with +53: send-sms hands it to D7
              // as stored, and 8 digits without +53 came back un_delivered.
              package_description: d.delivery.packageDescription.trim(),
              recipient_name: d.delivery.recipientName.trim(),
              recipient_phone: normalizeRecipientPhone(d.delivery.recipientPhone),
              estimated_weight_kg: deliveryAmount(d.delivery.estimatedWeightKg, 'weight'),
              special_instructions: d.delivery.specialInstructions || undefined,
              package_category: d.delivery.packageCategory ?? undefined,
              package_length_cm: deliveryAmount(d.delivery.packageLengthCm, 'measure'),
              package_width_cm: deliveryAmount(d.delivery.packageWidthCm, 'measure'),
              package_height_cm: deliveryAmount(d.delivery.packageHeightCm, 'measure'),
              // A bicycle has no seat (TG-4): never sent with it, whatever the draft held.
              client_accompanies: d.delivery.deliveryVehicleType === 'bicicleta' ? false : d.delivery.clientAccompanies,
              delivery_vehicle_type: d.delivery.deliveryVehicleType ?? undefined,
            }
          : undefined,
      }, {
        recoverResponse: dual || guestRequired,
        expectedCustomerId: dual || guestRequired ? user?.id : undefined,
        // createRide still awaits GoTrue before its INSERT (cross-review round 2, B2).
        stillConfirmed: () => !bookingChanged(),
        onSend: (rideId) => {
          if (spent) return;
          spent = true;
          if (d.pickup?.chosenFor !== undefined && d.pickup.chosenFor === d.bookingId) noteChosenPickupRide(rideId);
          // Good for one request, also when it is refused: only asking again is safe. An answer can be of
          // another copy, or arrive when the rider is already asking for something else.
          useRideStore.getState().spendBooking(d.bookingId);
        },
        onEarlierBookingKept: () => { keptEarlierBooking = true; },
      });
      // The code went with this ride: in the next booking it waits for a tap.
      useRideStore.getState().setPromoAutoCheck(promoEntry.id, false);

      // Save pickup & dropoff as recent addresses (fire-and-forget)
      recentAddressService.add(d.pickup.address, d.pickup.location.latitude, d.pickup.location.longitude, d.pickup.notes).catch(() => {});
      recentAddressService.add(d.dropoff.address, d.dropoff.location.latitude, d.dropoff.location.longitude, d.dropoff.notes).catch(() => {});
      // TG-106: the next booking selects this vehicle again (a passenger vehicle only).
      void rememberLastService(useAuthStore.getState().user?.id, d.serviceType);

      if (useAuthStore.getState().user?.id !== user?.id) return;
      // The payer was changed after the request left: the ride is paid as it was asked for, and the
      // sheet said something else (TG-486).
      const paidByOther = useRideStore.getState().draft.corporateAccount?.id === d.corporateAccount?.id ? null
        : d.corporateAccount
          ? i18next.t('rider:corporate.left_company', { company: d.corporateAccount.name, defaultValue: 'El viaje ya había salido a cuenta de {{company}}.' })
          : i18next.t('rider:corporate.left_rider', { defaultValue: 'El viaje ya había salido a tu cargo.' });
      // TG-86: a ride for later is not being searched yet. It is in "Viajes"
      // until the server opens its search, and the watcher brings it back then.
      if (d.scheduledAt) {
        trackEvent('ride_requested', {
          ride_id: ride.id,
          service_type: d.serviceType,
          payment_method: d.paymentMethod,
          has_promo: !!sentPromo,
        });
        useRideStore.getState().resetDraft();
        setFlowStep('idle');
        const scheduled = keptEarlierBooking
          ? i18next.t('common:schedule.kept_first_msg', {
            when: formatScheduledAt(d.scheduledAt, i18next.language),
            defaultValue: '{{when}}, hora de Cuba. Ya estaba programado desde tu primer intento, con el descuento de ese momento. Puedes verlo o cancelarlo en Viajes.',
          })
          : i18next.t('common:schedule.done_msg', {
            when: formatScheduledAt(d.scheduledAt, i18next.language),
            defaultValue: '{{when}}, hora de Cuba. Puedes verlo o cancelarlo en Viajes.',
          });
        Toast.show({
          type: 'success',
          text1: i18next.t('common:schedule.done_title', { defaultValue: 'Viaje programado' }),
          // Who pays goes first, in the same notice: a second one would take this away, and a long one is cut at its end.
          text2: paidByOther ? `${paidByOther} ${scheduled}` : scheduled,
          visibilityTime: paidByOther ? 10_000 : 6000,
        });
        router.push('/(tabs)/rides');
        return;
      }

      if (paidByOther) Toast.show({ type: 'info', text1: paidByOther });
      // The next booking starts paid by the rider, whichever way this ride ends.
      useRideStore.getState().setCorporateAccount(null);
      const store = useRideStore.getState();
      // A replacement may still have a separate booking to resume.
      if (motoReplacement && motoReplacement.id === store.motoReplacement?.id) {
        store.finishMotoReplacement();
      } else if (!motoReplacement && (dual || store.trackingRideSlots)) {
        useRideStore.setState({ bookingStep: null });
        if (dual) store.setGuestContact(null);
      }
      setActiveRide(ride);
      if ((dual || guestRequired) && ride.status !== 'searching') {
        store.updateRideFromRealtime(ride);
        return;
      }
      setFlowStep('searching');
      trackEvent('ride_requested', {
        ride_id: ride.id,
        service_type: d.serviceType,
        payment_method: d.paymentMethod,
        has_promo: !!sentPromo,
      });
      // PR G — emit [MAP:ride] for correlation with map/route logs
      mapLogger.tripLifecycle({
        event: 'request',
        ride_id: ride.id,
        lat: d.pickup.location.latitude,
        lng: d.pickup.location.longitude,
        app: 'client',
      });

      // Search timeout — retry with "expanding search" before cancelling
      searchRetryCountRef.current = 0;
      searchStartTimeRef.current = Date.now();
      if (timeoutRef.current) clearTimeout(timeoutRef.current);

      // Persistent search — the loop reschedules itself indefinitely
      // while flowStep === 'searching'. The search is NEVER auto-canceled:
      // for the first rounds it nudges an immediate re-dispatch with a
      // wider radius + reassures the rider; after that the server keeps
      // working on its own (retry cron every minute + the driver-online
      // trigger). The rider cancels manually if they no longer want it.
      const scheduleSearchTimeout = () => {
        timeoutRef.current = setTimeout(async () => {
          const { flowStep, activeRide: ar } = useRideStore.getState();
          if (flowStep !== 'searching' || ar?.id !== ride.id) return; // search ended → stop loop

          // Ride was accepted during the search → move to the active flow.
          if (ar.status !== 'searching') {
            useRideStore.getState().setFlowStep('active');
            return;
          }

          searchRetryCountRef.current += 1;

          // First rounds: reassure the rider. The server re-dispatches on its
          // own with a widening radius (retry_dispatch_expired_rides cron +
          // notify_driver_new_offer push). The old client-side retryMatchDrivers
          // only pushed to a findBestDrivers set that often had no ride_offer —
          // misleading and redundant, removed (ride-flow audit #18).
          // TG-91: not while offline, where "ampliando" read as if all was well.
          if (searchRetryCountRef.current <= RIDE_CONFIG.SEARCH_RETRY_ROUNDS && getOnlineStatus()) {
            Toast.show({
              type: 'info',
              text1: i18next.t('rider:ride.expanding_search', {
                defaultValue: 'Ampliando la búsqueda de conductores...',
              }),
              visibilityTime: 3000,
            });
          }

          // Keep searching — the loop never cancels the ride.
          scheduleSearchTimeout();
        }, SEARCH_TIMEOUT_MS);
      };

      scheduleSearchTimeout();
    } catch (err) {
      // The booking changed before the INSERT: nothing was sent, and bookingChanged()
      // already asked the rider to confirm again.
      if ((err as { code?: string } | null)?.code === 'BOOKING_CHANGED') return;
      logger.error('confirmRide failed', {
        error: String(err),
        stack: (err as Error)?.stack,
        name: (err as Error)?.name,
      });
      const errMsg = getErrorMessage(err);

      // BUG-253 (Capa 4.3): the DB-level trigger
      // `enforce_one_active_ride_per_customer` raises with this exact
      // string when the customer already has an active ride. Recover by
      // re-syncing local state from the server — the user's previous
      // ride is real and pinned correctly. Don't drop them back to
      // 'selecting' (that would lose context).
      const refusalCode = (err as { code?: string } | null)?.code;
      if (d.corporateAccount && refusalCode && corporateRefusalKind(refusalCode)) {
        // The company does not pay it. The sheet says why, by its button, and only while that company
        // is the one chosen: a refusal that comes late is not about the payer there is now.
        if (bookingChanged()) return;
        useRideStore.getState().setCorporateRefusal({ accountId: d.corporateAccount.id, code: refusalCode, fareCup: selectedFare?.estimated_fare_cup ?? 0 });
        setFlowStep('selecting');
      } else if ((err as { code?: string })?.code === 'GUEST_RIDES_DISABLED') {
        const message = i18next.t('rider:guest_ride.unavailable');
        setError(message);
        Toast.show({ type: 'error', text1: message });
      } else if ((err as { code?: string })?.code === 'CUSTOMER_HAS_ACTIVE_RIDE' || errMsg.includes('customer_has_active_ride')) {
        try {
          const existing = dual || guestRequired
            ? await rideService.getActiveRideInSlot(user?.id ?? '', !!contact)
            : await rideService.getActiveRide(user?.id ?? '');
          if (useAuthStore.getState().user?.id !== user?.id) return;
          if (existing) {
            useRideStore.getState().setActiveRide(existing);
            const hasDriver = !!existing.driver_id;
            useRideStore.getState().setFlowStep(
              !hasDriver && existing.status === 'searching' ? 'searching' : 'active',
            );
            if (hasDriver) {
              const rwd = await rideService.getRideWithDriver(existing.id);
              if (rwd) useRideStore.getState().setRideWithDriver(rwd);
            }
            Toast.show({
              type: 'info',
              text1: i18next.t('rider:ride.has_active_ride_title', { defaultValue: 'Ya tienes un viaje activo' }),
              text2: i18next.t('rider:ride.has_active_ride_msg', {
                defaultValue: 'Te llevamos al viaje en curso. Cancélalo si quieres pedir uno nuevo.',
              }),
              visibilityTime: 5000,
            });
          } else {
            // No active ride server-side — race condition, state self-healed
            Toast.show({
              type: 'error',
              text1: i18next.t('rider:ride.request_failed_title', { defaultValue: 'No se pudo solicitar el viaje' }),
              text2: i18next.t('rider:common.try_again', { defaultValue: 'Intenta de nuevo' }),
            });
            setFlowStep('selecting');
          }
        } catch {
          setFlowStep('selecting');
        }
      } else if (
        (err as { code?: string } | null)?.code === 'DELIVERY_DETAILS_INVALID'
        || (err as { code?: string } | null)?.code === 'DELIVERY_DETAILS_FAILED'
        || (err as { code?: string } | null)?.code === 'DELIVERY_DETAILS_ORPHANED'
      ) {
        // The package details were not saved (TG-117). INVALID: nothing was
        // created, and the rider reads what to fix in their language. On a database
        // without it the details are a second request, and if even the cancel
        // failed a delivery may be left: ask the rider to check.
        const code = (err as { code: string }).code;
        Toast.show({
          type: 'error',
          text1: i18next.t('rider:ride.delivery_details_failed_title', { defaultValue: 'Error al crear envío' }),
          text2: code === 'DELIVERY_DETAILS_INVALID'
            ? deliveryDetailsErrorText(err, (key, options) => i18next.t(key, options))
            : code === 'DELIVERY_DETAILS_FAILED'
              ? i18next.t('rider:ride.delivery_details_failed_msg', { defaultValue: 'No se pudieron guardar los detalles del envío. Intenta de nuevo.' })
              : i18next.t('rider:ride.delivery_orphan_check_rides', { defaultValue: 'No se pudo guardar el envío ni cancelar el viaje. Revisa "Mis viajes" y cancela el viaje si sigue activo.' }),
        });
      } else if ((err as { code?: string } | null)?.code === 'CITY_NOT_ACTIVE') {
        // TG-247: the city exists but has no rides yet (00238). Keep the draft.
        const message = i18next.t('common:errors.city_not_active', { defaultValue: 'Todavía no hay viajes en esta ciudad.' });
        setError(message);
        setFlowStep('selecting');
        Toast.show({
          type: 'error',
          text1: i18next.t('rider:ride.request_failed_title', { defaultValue: 'No se pudo solicitar el viaje' }),
          text2: message,
        });
      } else if ((err as { code?: string } | null)?.code === 'MOTO_DEPORTIVA_UNAVAILABLE') {
        // The pilot went offline / busy between the last poll and the request.
        // Show the server's message, refresh the card and keep the draft.
        setFlowStep('selecting');
        Toast.show({
          type: 'info',
          text1: i18next.t('rider:moto_deportiva.unavailable', { defaultValue: 'No disponible ahora' }),
          text2: errMsg,
          visibilityTime: 5000,
        });
        void motoDeportivaService.getStatus().then((st) => useMotoDeportivaStore.getState().setStatus(st));
      } else if (errMsg.includes('ride_rate_limited')) {
        // F1 (00368): server-side throttle on ride creation. Friendly,
        // non-destructive — keep the user on 'selecting' so they can retry
        // in a moment without losing their pickup/dropoff.
        setFlowStep('selecting');
        Toast.show({
          type: 'info',
          text1: i18next.t('rider:ride.rate_limited_title', { defaultValue: 'Espera un momento' }),
          text2: i18next.t('rider:ride.rate_limited_msg', {
            defaultValue: 'Estás pidiendo viajes muy seguido. Prueba de nuevo en unos segundos.',
          }),
          visibilityTime: 5000,
        });
      } else if (errMsg.includes('outside the service area')) {
        // TriciGo only serves Cuba, and createRide throws this in English.
        // Stay on 'selecting' so the rider can move the pin without losing
        // the rest of their draft. Mirrors apps/web book/page.tsx:906.
        setFlowStep('selecting');
        Toast.show({
          type: 'error',
          text1: i18next.t('rider:ride.out_of_area_title', { defaultValue: 'Fuera del área de servicio' }),
          text2: errMsg.startsWith('Dropoff')
            ? i18next.t('rider:ride.out_of_area_dropoff_msg', {
                defaultValue: 'El destino está fuera de Cuba. TriciGo solo opera dentro del país.',
              })
            : i18next.t('rider:ride.out_of_area_pickup_msg', {
                defaultValue: 'El punto de recogida está fuera de Cuba. TriciGo solo opera dentro del país.',
              }),
          visibilityTime: 6000,
        });
      } else {
        setError(errMsg, isNetworkError(err) ? 'NETWORK' : null);
        setFlowStep('selecting');
        Toast.show({
          type: 'error',
          text1: i18next.t('rider:ride.request_failed_title', { defaultValue: 'No se pudo solicitar el viaje' }),
          text2: errMsg,
        });
      }
    } finally {
      if (rideLoadingHolder === loadingHold) setLoading(false);
      isSubmittingRef.current = false;
      pendingRequestIdRef.current = null;
    }
  }, [setActiveRide, setFlowStep, setLoading, setError, setPromoResult, user?.id, clearFares, refreshEstimate]);

  const cancelRideWithOutcome = useCallback(async (
    reason?: string,
    displayed?: RideCancelExpectation,
    displayedRideId?: string,
    confirmedImpact?: import('@tricigo/types').CancellationRatingImpact,
  ) => {
    const state = useRideStore.getState();
    const { activeRide, bookingStep, promoCode: codeBefore, promoResult: resultBefore, promoEntry: entryBefore } = state;
    if (!activeRide || (displayedRideId && activeRide.id !== displayedRideId)) return 'failed';
    const requestedRideId = displayedRideId ?? activeRide.id;
    const expected = displayed ?? { status: activeRide.status, driver_id: activeRide.driver_id,
      driver_redispatch_at: activeRide.driver_redispatch_at ?? null };
    // TG-106: the server returns the code's use when a ride is canceled
    // (00658/00665). An applied code stays for the next booking, which
    // validates it again without a tap; resetAll() would empty the field.
    const switchingToMoto = reason === 'moto_deportiva_fallback';
    // Only the code that went with this ride: with two rides, the field may hold the code of the other
    // one, or of a booking on hold, which stays as it is. A code of the home that was not sent is not
    // carried either: the home offers it again.
    const codeOfThisRide = !bookingStep && !!resultBefore?.valid && !!activeRide.promo_code_id
      && resultBefore.promotionId === activeRide.promo_code_id;
    const codeToCarry = codeOfThisRide ? codeBefore.trim() : '';
    // Never over a booking or a code started while the server answered.
    const carryCode = () => { const s = useRideStore.getState(); if (codeToCarry && !s.bookingStep) s.carryPromoCode(codeToCarry); };
    const dual = state.trackingRideSlots || state.guestRidesEnabled;
    const loadingHold = ++rideLoadingHolder;
    const release = () => { if (rideLoadingHolder === loadingHold) setLoading(false); };
    const dismiss = () => {
      if (useAuthStore.getState().user?.id !== user?.id) return;
      if (dual) {
        release();
        useRideStore.getState().dismissRide(requestedRideId);
      } else resetAll();
    };

    setLoading(true);
    // Mute the watcher's "your trip was canceled" announcement for the next
    // few seconds — the rider asked for this one, and cancelRide reports the
    // outcome itself below. The watcher polls every 3s and would otherwise
    // race us to the news.
    muteCancelAnnouncementFor(15_000, dual ? activeRide.id : undefined);
    // What the ride said when the answer did not arrive (TG-507).
    const after: { ride: Awaited<ReturnType<typeof rideService.getRideById>>; lost: boolean; unknown: boolean } =
      { ride: null, lost: false, unknown: false };
    try {
      const result = await (confirmedImpact
        ? rideService.cancelRideWithImpact(requestedRideId, reason ?? 'other', expected, confirmedImpact)
        : rideService.cancelRide(requestedRideId, user?.id, reason, expected)
      ).catch(async (err: unknown) => {
        if (!user?.id) throw err;
        const { refused, ride: read } = await rideService.readAfterCancelError(requestedRideId, user.id, err);
        after.ride = read;
        after.unknown = !refused && !read;
        // This rider canceled it, here or in another device: what it did to the rating was in the lost answer.
        if (read?.status !== 'canceled' || read.canceled_by !== user.id) throw err;
        after.lost = true;
        return null;
      });
      if (result && 'changedImpact' in result) {
        muteCancelAnnouncementFor(0, dual ? requestedRideId : undefined);
        return result;
      }
      const watcherKeptQuiet = takeMutedCancelAnnouncement(requestedRideId);
      const shownNow = useRideStore.getState().activeRide;
      const impact = result?.ratingImpact;
      const announce = () => {
        trackEvent('ride_canceled', {
          ride_id: activeRide.id,
          reason,
          rating_penalized: after.lost ? null : impact?.rating_penalized ?? false,
          stars_after: impact?.stars_after ?? null,
        });
        // Cancelling no longer charges money — inform the rider about the
        // reputation impact instead (only when their rating actually moved).
        if (!impact?.rating_penalized) {
          Toast.show({ type: 'info', ...riderCancelNotice(activeRide) });
          return;
        }
        Toast.show({
          type: 'info',
          text1: i18next.t('rider:ride.cancel_title'),
          text2: typeof impact.stars_after === 'number'
            ? i18next.t('rider:ride.cancel_rating_dropped_to', {
                stars: impact.stars_after.toFixed(1),
              })
            : i18next.t('rider:ride.cancel_rating_dropped', {
                defaultValue: 'Tu calificación bajó por cancelar tarde.',
              }),
        });
      };
      if (shownNow?.id !== requestedRideId) {
        // With several rides, the canceled one leaves the choices even when another is on screen (TG-10).
        if (dual) dismiss();
        // A reset (sign-out, another account), or another ride on screen before the watcher saw the
        // cancellation: nothing to say. But when the watcher saw this same cancellation first and kept
        // quiet for us, the rider still hears it once, now that the server confirmed it (UX-04), also
        // when the watcher moved the screen to their other ride (TG-10 review v5, R1). That ride, and
        // any booking or code started since, stay as they are.
        if (!watcherKeptQuiet || useAuthStore.getState().user?.id !== user?.id) return 'canceled';
        if (shownNow) {
          announce();
          return 'canceled';
        }
      }
      channelRef.current?.unsubscribe();
      channelRef.current = null;
      if (timeoutRef.current) clearTimeout(timeoutRef.current);
      // The watcher already cleared the screen; a reset now could wipe a booking started since.
      if (shownNow) dismiss();
      // After the watcher cleared it, the late answer only tells the rider: the code goes back to an
      // untouched home, never over a booking or a code started since (TG-114 review v5, R1-01).
      const now = useRideStore.getState();
      const untouched = now.flowStep === 'idle' && !now.promoCode.trim() && !now.promoResult;
      if (shownNow || untouched) carryCode();
      announce();
      return 'canceled';
    } catch (err) {
      if (confirmedImpact && useAuthStore.getState().user?.id !== user?.id) return 'failed';
      if (useRideStore.getState().activeRide?.id !== requestedRideId) return 'failed';
      if ((err as { code?: string } | null)?.code === 'RIDE_CANCEL_VERSION_CHANGED') {
        muteCancelAnnouncementFor(0, dual ? requestedRideId : undefined);
        const fresh = user?.id ? await (dual
          ? rideService.getRideById(requestedRideId, user.id)
          : rideService.getActiveRide(user.id)).catch(() => null) : null;
        if (fresh && useRideStore.getState().activeRide?.id === fresh.id) {
          const shown = useRideStore.getState().activeRide;
          const alreadyShown = shown?.status === 'searching' && shown.driver_redispatch_at === fresh.driver_redispatch_at;
          const accepted = useRideStore.getState().updateRideFromRealtime(fresh);
          if (accepted && !alreadyShown && fresh.status === 'searching' && !fresh.driver_id && fresh.driver_redispatch_at) {
            Toast.show({ type: 'info', text1: i18next.t('rider:ride.driver_redispatch_notice') });
          }
        }
        return 'failed';
      }
      // A terminal ride satisfies the cancel action. The replacement also needs to know
      // whether the server canceled the ride or the rider already completed it.
      const msg = getErrorMessage(err);
      if ((err as { code?: string })?.code === 'RIDE_ALREADY_CLOSED'
        || msg.includes('ride_already_closed') || msg.includes('already_closed')) {
        const closedAs = (err as { details?: { status?: unknown } } | null)?.details?.status;
        if (dual || switchingToMoto) {
          const final = await rideService.getRideWithDriver(activeRide.id).catch(() => undefined);
          if (useAuthStore.getState().user?.id !== user?.id || final === undefined) return 'failed';
          if (final?.status === 'completed') {
            const state = useRideStore.getState();
            const active = { ...state.activeRidesById };
            delete active[activeRide.id];
            state.replaceActiveRides(active);
            state.queueRideReview(final);
            release();
            if (state.activeRide?.id === final.id) {
              state.updateRideFromRealtime(final);
              state.setRideWithDriver(final);
            }
            return 'completed';
          }
          // The RPC already saw completion. Keep the selection for the next watcher read.
          if (switchingToMoto && closedAs === 'completed') return 'completed';
        }
        channelRef.current?.unsubscribe();
        channelRef.current = null;
        if (timeoutRef.current) clearTimeout(timeoutRef.current);
        dismiss();
        // Only a ride closed as canceled gave the code's use back; a completed one spent it.
        if (closedAs === 'canceled') carryCode();
        Toast.show({
          type: 'info',
          text1: i18next.t('rider:ride.already_closed_title', { defaultValue: 'El viaje ya se había cerrado' }),
          text2: i18next.t('rider:ride.already_closed_msg', { defaultValue: 'No hacía falta cancelarlo: ya estaba cerrado. Puedes pedir otro viaje cuando quieras.' }),
        });
        return closedAs === 'canceled' ? 'canceled' : 'closed';
      } else {
        // This cancel is over: the watcher may speak again. It reads who canceled the ride (canceled_by).
        muteCancelAnnouncementFor(0, dual ? requestedRideId : undefined);
        const fresh = after.ride;
        if (fresh && !['canceled', 'completed', 'disputed'].includes(fresh.status)) useRideStore.getState().updateRideFromRealtime(fresh);
        if (!confirmedImpact) setError(msg, isNetworkError(err) ? 'NETWORK' : null);
        return after.unknown ? 'unknown' : 'failed';
      }
    } finally {
      // Also when the screen moved to another ride meanwhile: a lost answer must not lock its controls.
      release();
    }
  }, [user, setLoading, setError, resetAll]);

  const cancelRide = useCallback(async (reason?: string, displayed?: RideCancelExpectation, displayedRideId?: string) => {
    const outcome = await cancelRideWithOutcome(reason, displayed, displayedRideId);
    return outcome !== 'failed' && outcome !== 'unknown';
  }, [cancelRideWithOutcome]);

  return { requestEstimate, refreshEstimate, confirmRide, cancelRide, cancelRideWithOutcome, validatePromo, validatingPromo };
}
