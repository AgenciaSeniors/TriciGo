import { useEffect, useRef, useCallback, useState } from 'react';
import i18next from 'i18next';
import Toast from 'react-native-toast-message';
import { rideService, deliveryService, walletService, corporateService, partnerPlaceService, motoDeportivaService } from '@tricigo/api';
import type { FareEstimate, ServiceTypeSlug } from '@tricigo/types';
import { trackEvent, getErrorMessage, logger, mapLogger, deliveryVehicleToSlug, haversineDistance, isPlaceholderAddress, reverseGeocode, trimNotes, discountBaseCup, isLocationInCuba, normalizeRecipientPhone, deliveryAmount } from '@tricigo/utils';
import { isDeliveryDraftComplete } from '@/lib/bookingCta';
import { promoNeedsRevalidation } from '@/lib/promoRefresh';
import { RIDE_CONFIG } from '@/config/ride';
import { recentAddressService } from '@/services/recentAddresses';
import { useAuthStore } from '@/stores/auth.store';
import { isSelectedFarePending, selectedFareSlug, useRideStore } from '@/stores/ride.store';
import { isMotoDeportivaRequestable, useMotoDeportivaStore } from '@/hooks/useMotoDeportivaStatus';
import { muteCancelAnnouncementFor } from '@/hooks/rideStatusEffects';
import { startRideWatcher } from '@/hooks/rideWatcher';
const SEARCH_TIMEOUT_MS = RIDE_CONFIG.SEARCH_TIMEOUT_MS;

/**
 * The estimate a promo is validated against: the one shown for the selected
 * service (mensajería: the chosen vehicle's, BUG-213), else the primary one.
 * Compared by reference to drop a result that arrives after it was replaced:
 * a new estimate is always a new object (getLocalFareEstimate), and the store
 * keeps each slug's object when it copies `allFareEstimates` or picks a service.
 */
function promoEstimateOf(state: ReturnType<typeof useRideStore.getState>) {
  return state.allFareEstimates?.[selectedFareSlug(state.draft)] ?? state.fareEstimate;
}

/**
 * Initialize ride state on app mount.
 * Checks for an active ride and restores flow state.
 */
export function useRideInit() {
  const user = useAuthStore((s) => s.user);
  const isInitialized = useAuthStore((s) => s.isInitialized);

  useEffect(() => {
    if (!isInitialized || !user) return;
    return startRideWatcher(user.id);
  }, [isInitialized, user]);
}

/** Numbers each fare request, across every mount of the hook: only the newest may write. */
let fareRequestSeq = 0;

type RideDraft = ReturnType<typeof useRideStore.getState>['draft'];

/** The stops that count for the price: the ones with a place chosen. */
function pricedStops(d: RideDraft) {
  return d.waypoints.flatMap((w) => (w.location && w.address !== '' ? [w.location] : []));
}

/** The trip a price belongs to. Two drafts with the same text cost the same. */
function fareRouteOf(d: RideDraft): string {
  return [d.pickup?.location, ...pricedStops(d), d.dropoff?.location]
    .map((p) => (p ? `${p.latitude},${p.longitude}` : ''))
    .join('|');
}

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
  // A timer created here would be owned by ReviewingView/SelectingView and
  // killed on their unmount — which is exactly how the old one died.
  const searchRetryCountRef = useRef(0);
  const searchStartTimeRef = useRef(0);

  const {
    draft,
    setFareEstimate,
    setActiveRide,
    setFlowStep,
    setLoading,
    setAllFareEstimates,
    setPendingFares,
    setError,
    setPromoResult,
    setPartnerDiscount,
    resetAll,
  } = useRideStore();
  // Bug 24: Use both useState (for UI re-renders) and a ref (for async access in confirmRide)
  const [validatingPromo, setValidatingPromo] = useState(false);
  const validatingPromoRef = useRef(false);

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
    const clearFares = () => {
      fareRequestSeq += 1;
      setFareEstimate(null);
      setAllFareEstimates(null);
      setPendingFares([]);
    };

    // QA R5-05: a point outside Cuba has no route and no price. Say so now,
    // on the service screen, instead of a disabled button that asks for places
    // that are already chosen. Same rule (and same demo-mode skip) as createRide.
    if (process.env.EXPO_PUBLIC_DEMO_MODE !== 'true') {
      const pickupOut = !isLocationInCuba(draft.pickup.location.latitude, draft.pickup.location.longitude);
      const dropoffOut = !isLocationInCuba(draft.dropoff.location.latitude, draft.dropoff.location.longitude);
      if (pickupOut || dropoffOut) {
        clearFares();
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
      clearFares();
      setError(null);
      return;
    }

    // Bug 22: Clear stale promo result on re-estimate so it doesn't carry over.
    // Not on the 60 s re-price of the same route (keepPromo): see refreshEstimate.
    if (opts?.keepPromo !== true) setPromoResult(null);
    // Same reason, and it matters more here: the partner discount belongs to a
    // specific destination. Carrying it across a destination change would show
    // a discount the server will not apply.
    setPartnerDiscount(null);

    // TG-79: a late answer for another route, or for a draft already discarded,
    // must not put its price on this one.
    const seq = ++fareRequestSeq;
    const route = fareRouteOf(draft);
    const isCurrent = () => seq === fareRequestSeq && fareRouteOf(useRideStore.getState().draft) === route;
    const isSelected = (slug: ServiceTypeSlug) => slug === selectedFareSlug(useRideStore.getState().draft);

    // Mensajería se cobra al precio del VEHÍCULO elegido (alinea con la web):
    // el estimado primario (= fareEstimate singular que alimenta botón/ETA/cobro)
    // sale del vehículo, no del config plano de 'mensajeria'. allFareEstimates
    // igual guarda las 5 slugs (incl. 'mensajeria' plano).
    const primarySlug = selectedFareSlug(draft);
    const allSlugs: ServiceTypeSlug[] = ['moto_standard', 'triciclo_basico', 'auto_standard', 'auto_confort', 'mensajeria'];
    // Moto Deportiva is priced only while it can be requested (the server rejects it otherwise).
    if (isMotoDeportivaRequestable()) allSlugs.push('moto_deportiva');
    const otherSlugs = allSlugs.filter((s) => s !== primarySlug);

    // No primary estimate means the route changed: the cards load again instead
    // of showing the previous route's prices. A re-price of the same route keeps them.
    if (!useRideStore.getState().fareEstimate) setAllFareEstimates(null);
    setPendingFares([primarySlug, ...otherSlugs]);
    setError(null);

    const from = draft.pickup.location;
    const to = draft.dropoff.location;
    const stops = pricedStops(draft).map((p) => ({ lat: p.latitude, lng: p.longitude }));

    // Partner-place discount for this destination. Display only: the amount
    // actually charged is recomputed server-side from the ride's dropoff, so
    // nothing is sent back with createRide and there is nothing to forge.
    // The service already degrades to { found: false } on any error, which is
    // why this is not wrapped — a missing discount must never block the
    // estimate, and with it the whole booking flow.
    const previewPartnerDiscount = (estimate: FareEstimate) => {
      void partnerPlaceService
        .getDiscountForDropoff(
          to.latitude,
          to.longitude,
          // The fare the server discounts: without the stops (00633).
          discountBaseCup(estimate),
          // Same derivation confirmRide uses for ride_mode (and gated ONLY on
          // serviceType, per the isDelivery note there). A delivery gets no
          // partner discount, so previewing one would bill more than shown.
          useRideStore.getState().draft.serviceType === 'mensajeria' ? 'cargo' : 'passenger',
        )
        .then((d) => {
          // The destination may have changed while this was in flight; only
          // apply it if the estimate on screen is still the one we priced.
          if (useRideStore.getState().fareEstimate === estimate) {
            setPartnerDiscount(d.found ? d : null);
          }
        });
    };

    // Pricing the same trip again keeps each old price until the new one lands.
    // One answer proves the connection works: from then on, a vehicle that could
    // not be priced again loses its old price, selected or not, so it cannot be
    // requested at it. The old prices stay when nothing answers (no connection),
    // and the vehicle the request was for keeps its own until it expires.
    let answered = false;
    const failed = new Set<ServiceTypeSlug>();
    const dropFailedFares = () => {
      if (!answered || failed.size === 0) return;
      const { allFareEstimates, draft: now } = useRideStore.getState();
      if (allFareEstimates) {
        const kept = { ...allFareEstimates };
        failed.forEach((slug) => { delete kept[slug]; });
        setAllFareEstimates(kept);
      }
      if (failed.has(selectedFareSlug(now))) setFareEstimate(null);
    };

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
        });
        if (!isCurrent()) return;
        setAllFareEstimates({ ...useRideStore.getState().allFareEstimates, [slug]: est });
        if (isSelected(slug)) {
          setFareEstimate(est);
          previewPartnerDiscount(est);
        }
        answered = true;
        dropFailedFares();
      } catch (err) {
        if (!isCurrent()) return;
        if (isSelected(slug)) setError(getErrorMessage(err));
        if (slug !== primarySlug) failed.add(slug);
        dropFailedFares();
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

    // Auto-estimate stays on 'selecting' — inline prices, no ReviewingView transition
    await primary;
  }, [draft, setFareEstimate, setError, setPromoResult, setPartnerDiscount, setAllFareEstimates, setPendingFares]);

  /**
   * `opts.auto`: the signup code's promotion validated without a tap (00665);
   * not counted as `promo_applied`. Checked with `=== true` so a press event
   * passed as the first argument can never count as one.
   */
  const validatePromo = useCallback(async (opts?: { auto?: boolean }) => {
    const state = useRideStore.getState();
    const { promoCode } = state;
    if (!promoCode.trim() || !user || validatingPromo) return;

    // The fare the user is LOOKING AT, not the primary estimate. SelectingView
    // renders `allFareEstimates[serviceType]`, so validating against
    // `fareEstimate` computed the percentage off a different service's fare
    // and previewed a discount the server would never apply.
    // Mensajería is priced by the chosen VEHICLE, same rule as
    // ride.store.setServiceType (BUG-213).
    const estimate = promoEstimateOf(state);
    const code = promoCode.trim().toUpperCase();
    // The fare the server applies the promo to: without the stops (00633).
    const fareAmount = discountBaseCup(estimate);

    // With no estimate the RPC returns `valid: true, discount_amount: 0`
    // (fare × pct = 0) and the UI cheerfully announced "¡Descuento de 0
    // aplicado!". Ask for a destination first instead.
    if (fareAmount <= 0) {
      setPromoResult({
        valid: false,
        discountAmount: 0,
        error: i18next.t('rider:ride.promo_needs_estimate', {
          defaultValue: 'Elige destino y servicio para aplicar el código',
        }),
      });
      return;
    }

    // A result is only for the code and estimate it was asked for. If either
    // changed during the request (new route, refresh, another service, another
    // code), it is dropped: the signup code's auto-validation then runs again
    // against the current estimate, and a typed code needs another tap. That
    // second request compares against the estimate current at its own start,
    // so it only drops if the estimate changes again.
    // The shown estimate alone is not enough: a route change clears
    // `fareEstimate` but leaves the old `allFareEstimates` in place until the
    // new estimate lands, so an estimate in flight, or a primary estimate
    // replaced or cleared, also makes the result stale.
    const primary = state.fareEstimate;
    const isStale = () => {
      const now = useRideStore.getState();
      return (
        promoEstimateOf(now) !== estimate ||
        now.fareEstimate !== primary ||
        isSelectedFarePending(now) ||
        now.promoCode.trim().toUpperCase() !== code
      );
    };

    setValidatingPromo(true);
    validatingPromoRef.current = true;
    try {
      const result = await rideService.validatePromoCode({
        code: promoCode.trim(),
        userId: user.id,
        fareAmount,
      });
      if (isStale()) return;
      // The service returns the RAW error key ('already_used', 'first_ride_only',
      // …) — untranslated it rendered literally in ReviewingView. Map to copy.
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
        error: result.error ? (errorMsgs[result.error] ?? i18next.t('rider:ride.promo_invalid')) : undefined,
      });
      if (result.valid && opts?.auto !== true) {
        trackEvent('promo_applied', { code: promoCode.trim(), discount: result.discountAmount });
      }
    } catch {
      if (isStale()) return;
      setPromoResult({ valid: false, discountAmount: 0, error: i18next.t('rider:ride.promo_invalid') });
    } finally {
      setValidatingPromo(false);
      validatingPromoRef.current = false;
    }
  }, [user, validatingPromo, setPromoResult]);

  /**
   * The 60 s re-price of the booking screen (BUG-223). Unlike requestEstimate
   * it keeps the promo code's result, and validates the code again only when
   * the fare its discount is computed from changed (QA R5-08).
   */
  const refreshEstimate = useCallback(async () => {
    const baseBefore = discountBaseCup(promoEstimateOf(useRideStore.getState()));
    await requestEstimate({ keepPromo: true });
    const after = useRideStore.getState();
    if (promoNeedsRevalidation({
      hasResult: after.promoResult != null,
      baseBefore,
      baseAfter: discountBaseCup(promoEstimateOf(after)),
    })) {
      void validatePromo({ auto: true });
    }
  }, [requestEstimate, validatePromo]);

  // Synchronous flag to prevent double-submission (state updates are async)
  const isSubmittingRef = useRef(false);
  const pendingRequestIdRef = useRef<string | null>(null);

  const confirmRide = useCallback(async () => {
    if (isSubmittingRef.current) {
      Toast.show({ type: 'info', text1: i18next.t('rider:ride.processing', { defaultValue: 'Procesando tu solicitud...' }) });
      return;
    }
    if (pendingRequestIdRef.current !== null) return; // Request already in flight

    const requestId = Date.now().toString(36) + Math.random().toString(36).slice(2);
    pendingRequestIdRef.current = requestId;
    isSubmittingRef.current = true;

    // X1.3: Reject stale fare estimates (>5 min)
    const estimatedAt = useRideStore.getState().fareEstimatedAt;
    if (!estimatedAt || Date.now() - estimatedAt > RIDE_CONFIG.FARE_ESTIMATE_TTL_MS) {
      Toast.show({ type: 'error', text1: i18next.t('errors.estimate_expired') });
      useRideStore.getState().setFareEstimate(null);
      isSubmittingRef.current = false;
      pendingRequestIdRef.current = null;
      return;
    }

    const { draft: d, fareEstimate, allFareEstimates, promoResult } = useRideStore.getState();
    // BUG-213 (Issue A post-v1.1.14): defense-in-depth. The store action
    // setServiceType already syncs fareEstimate from allFareEstimates,
    // but if the user selected a vehicle whose background-fetched
    // estimate hadn't arrived yet, fareEstimate may still be from the
    // previous service_type. Read from the per-slug map first; fall
    // back to the singular estimate only if the slug-specific one is
    // missing. This guarantees the persisted ride row matches the
    // service_type the user actually selected.
    // Mensajería (cargo): el precio = el del VEHÍCULO elegido, no el config plano.
    // El ride se despacha a ese vehículo (effectiveServiceType) y la tarifa
    // persistida/cobrada sale de su estimado (ya en allFareEstimates). Alinea con
    // la web (apps/web book/page: isMensajeria ? allEstimates[vehicle] : ...).
    const effectiveServiceType =
      d.serviceType === 'mensajeria' && d.delivery.deliveryVehicleType
        ? deliveryVehicleToSlug(d.delivery.deliveryVehicleType)
        : d.serviceType;
    const selectedFare = allFareEstimates?.[effectiveServiceType] ?? fareEstimate;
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

    // Bug 12 + Bug 24: Block confirm while promo is validating (use ref for async accuracy)
    if (validatingPromoRef.current) {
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
          // Bug 26: Add 20% buffer to account for surge pricing changes since estimate
          if (bal.available < (selectedFare.estimated_fare_trc ?? 0) * 1.2) {
            isSubmittingRef.current = false;
            pendingRequestIdRef.current = null;
            Toast.show({
              type: 'error',
              text1: i18next.t('rider:ride.insufficient_balance_title', { defaultValue: 'Saldo insuficiente' }),
              text2: i18next.t('rider:ride.insufficient_balance_msg', { defaultValue: 'No tienes suficiente TriciCoin para este viaje. Recarga tu wallet o cambia a efectivo.' }),
            });
            return;
          }
        }
      } catch (balErr) {
        logger.warn('Balance check failed', { error: String(balErr) });
        isSubmittingRef.current = false;
        pendingRequestIdRef.current = null;
        Toast.show({
          type: 'error',
          text1: i18next.t('rider:ride.balance_check_failed_title', { defaultValue: 'Error de verificación' }),
          text2: i18next.t('rider:ride.balance_check_failed_msg', { defaultValue: 'No se pudo verificar tu saldo. Intenta de nuevo o cambia a efectivo.' }),
        });
        return;
      }
    }

    // Validate mixed payment wallet balance
    if (d.paymentMethod === 'mixed' && fareEstimate) {
      try {
        const userId = useAuthStore.getState().user?.id;
        if (userId) {
          const walletPart = fareEstimate.estimated_fare_cup * (d.walletRatio ?? 0.5);
          const bal = await walletService.getBalance(userId);
          if (bal.available < walletPart * 1.2) {
            isSubmittingRef.current = false;
            pendingRequestIdRef.current = null;
            Toast.show({
              type: 'error',
              text1: i18next.t('rider:ride.insufficient_balance_mixed_title', { defaultValue: 'Saldo insuficiente' }),
              text2: i18next.t('rider:ride.insufficient_balance_mixed_msg', { defaultValue: 'No tienes suficiente saldo para la parte wallet del pago mixto. Ajusta el porcentaje o recarga tu wallet.' }),
            });
            return;
          }
        }
      } catch (balErr) {
        logger.warn('Mixed balance check failed', { error: String(balErr) });
        isSubmittingRef.current = false;
        pendingRequestIdRef.current = null;
        Toast.show({
          type: 'error',
          text1: i18next.t('rider:ride.balance_check_failed_title', { defaultValue: 'Error de verificación' }),
          text2: i18next.t('rider:ride.balance_check_failed_msg', { defaultValue: 'No se pudo verificar tu saldo. Intenta de nuevo o cambia a efectivo.' }),
        });
        return;
      }
    }

    // BUG-073: For corporate rides, re-fetch budget to account for pending rides
    if (d.paymentMethod === 'corporate' && d.corporateAccountId && fareEstimate) {
      try {
        // Bugfix: method is `getAccount`, not `getAccountDetails` —
        // same return shape (CorporateAccount).
        const freshAccount = await corporateService.getAccount(d.corporateAccountId);
        // AUD-013 / BUG-073: monthly_budget_trc = 0 means UNLIMITED — the server trigger
        // (tg_rides_validate_corporate) only enforces budget when > 0, and web book/page.tsx
        // already guards with the same > 0 check. Without it, a default (0) budget computes a
        // negative remaining and blocks every corporate ride client-side.
        const monthlyBudget = freshAccount?.monthly_budget_trc ?? 0;
        if (monthlyBudget > 0) {
          const remainingBudget = monthlyBudget - (freshAccount?.current_month_spent ?? 0);
          if (remainingBudget < (fareEstimate.estimated_fare_trc ?? 0)) {
            isSubmittingRef.current = false;
            pendingRequestIdRef.current = null;
            Toast.show({
              type: 'error',
              text1: i18next.t('rider:corporate.budget_exceeded_title', { defaultValue: 'Presupuesto insuficiente' }),
              text2: i18next.t('rider:corporate.budget_exceeded_msg', { defaultValue: 'El presupuesto corporativo disponible no cubre este viaje.' }),
            });
            return;
          }
        }
      } catch (corpErr) {
        logger.warn('Corporate budget re-check failed', { error: String(corpErr) });
        // Allow ride to proceed — server will enforce budget limits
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

    // BUG-074: Validate scheduled ride is at least 15 minutes in the future
    const MIN_ADVANCE_MS = 15 * 60 * 1000;
    if (d.scheduledAt && d.scheduledAt.getTime() < Date.now() + MIN_ADVANCE_MS) {
      isSubmittingRef.current = false;
      pendingRequestIdRef.current = null;
      Toast.show({
        type: 'error',
        text1: i18next.t('rider:ride.schedule_too_soon_title', { defaultValue: 'Hora muy cercana' }),
        text2: i18next.t('rider:ride.schedule_too_soon_msg', { defaultValue: 'Programa el viaje con al menos 15 minutos de antelación.' }),
      });
      return;
    }

    setLoading(true);
    setError(null);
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

      const ride = await rideService.createRide({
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
        promo_code_id: promoResult?.valid ? promoResult.promotionId : undefined,
        // BUG-068: Validate discount is non-negative before sending
        discount_amount_cup: promoResult?.valid ? Math.max(0, promoResult.discountAmount ?? 0) : undefined,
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
        corporate_account_id: d.corporateAccountId ?? undefined,
        insurance_selected: d.insuranceSelected,
        insurance_premium_cup: d.insuranceSelected ? (selectedFare?.insurance_premium_cup ?? 0) : 0,
        rider_preferences: Object.keys(d.ridePreferences).length > 0 ? d.ridePreferences : undefined,
        // "Compartir viaje" — only for the tricycle. The server trigger
        // (00347) computes the discount; declared_passengers = seats the
        // rider occupies.
        share_ride: d.serviceType === 'triciclo_basico' ? d.shareRide : false,
        declared_passengers: d.shareRide && d.serviceType === 'triciclo_basico' ? d.passengerCount : undefined,
        // Mixed payment: forward the rider's wallet/cash split. Without this
        // the ride is stored with wallet_ratio=0 (server default) → the
        // wallet portion is 0, complete_ride_and_pay charges everything as
        // cash and never debits the rider wallet → the split is invisible in
        // both movements and the completed screen. Only send for 'mixed';
        // other methods ignore wallet_ratio server-side.
        wallet_ratio: d.paymentMethod === 'mixed' ? d.walletRatio : undefined,
      });

      // Bug 30: Save delivery details as blocking step — cancel ride if it fails.
      // Gate ONLY on serviceType (see isDelivery note above): deliveryVehicleType
      // is always truthy since #419, so passenger trips must not create details.
      if (d.serviceType === 'mensajeria') {
        try {
          await deliveryService.createDeliveryDetails({
            ride_id: ride.id,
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
            client_accompanies: d.delivery.clientAccompanies,
            delivery_vehicle_type: d.delivery.deliveryVehicleType ?? undefined,
          });
        } catch (err) {
          logger.error('Delivery details creation failed — cancelling ride', { error: String(err), rideId: ride.id });
          // Cancel the orphaned ride so it doesn't exist without delivery metadata.
          // reason is the 3rd arg (cancelRide(rideId, _userId?, reason?)) — passing
          // it 2nd dropped it into the ignored userId slot (p_reason=null).
          let cancelOk = true;
          try {
            await rideService.cancelRide(ride.id, undefined, 'delivery_details_failed');
          } catch (cancelErr) {
            cancelOk = false;
            logger.error('Failed to cancel ride after delivery details error', { error: String(cancelErr) });
          }
          isSubmittingRef.current = false;
          pendingRequestIdRef.current = null;
          Toast.show({
            type: 'error',
            text1: i18next.t('rider:ride.delivery_details_failed_title', { defaultValue: 'Error al crear envío' }),
            // If BOTH the details save AND the cancel failed, a cargo ride may still
            // be live with no package info — tell the rider to check & cancel it.
            text2: cancelOk
              ? i18next.t('rider:ride.delivery_details_failed_msg', { defaultValue: 'No se pudieron guardar los detalles del envío. Intenta de nuevo.' })
              : i18next.t('rider:ride.delivery_orphan_check_rides', { defaultValue: 'No se pudo guardar el envío ni cancelar el viaje. Revisa "Mis viajes" y cancela el viaje si sigue activo.' }),
          });
          setLoading(false);
          return;
        }
      }

      // Save pickup & dropoff as recent addresses (fire-and-forget)
      recentAddressService.add(d.pickup.address, d.pickup.location.latitude, d.pickup.location.longitude, d.pickup.notes).catch(() => {});
      recentAddressService.add(d.dropoff.address, d.dropoff.location.latitude, d.dropoff.location.longitude, d.dropoff.notes).catch(() => {});

      setActiveRide(ride);
      setFlowStep('searching');
      trackEvent('ride_requested', {
        ride_id: ride.id,
        service_type: d.serviceType,
        payment_method: d.paymentMethod,
        has_promo: !!promoResult?.valid,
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
          if (flowStep !== 'searching' || !ar) return; // search ended → stop loop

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
          if (searchRetryCountRef.current <= RIDE_CONFIG.SEARCH_RETRY_ROUNDS) {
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
      if (errMsg.includes('customer_has_active_ride')) {
        try {
          const existing = await rideService.getActiveRide(user?.id ?? '');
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
        setError(errMsg);
        setFlowStep('selecting');
        Toast.show({
          type: 'error',
          text1: i18next.t('rider:ride.request_failed_title', { defaultValue: 'No se pudo solicitar el viaje' }),
          text2: errMsg,
        });
      }
    } finally {
      setLoading(false);
      isSubmittingRef.current = false;
      pendingRequestIdRef.current = null;
    }
  }, [setActiveRide, setFlowStep, setLoading, setError, user?.id]);

  const cancelRide = useCallback(async (reason?: string) => {
    // QA 2026-05-13: ride got auto-canceled at insert — trace the caller.
    // eslint-disable-next-line no-console
    console.log('[QA-DEBUG cancelRide] CALLED', { reason, stack: new Error().stack?.split('\n').slice(1, 8).join('\n') });
    const { activeRide } = useRideStore.getState();
    if (!activeRide) return;

    setLoading(true);
    // Mute the watcher's "your trip was canceled" announcement for the next
    // few seconds — the rider asked for this one, and cancelRide reports the
    // outcome itself below. The watcher polls every 3s and would otherwise
    // race us to the news.
    muteCancelAnnouncementFor(15_000);
    try {
      const result = await rideService.cancelRide(activeRide.id, user?.id, reason);
      channelRef.current?.unsubscribe();
      channelRef.current = null;
      if (timeoutRef.current) clearTimeout(timeoutRef.current);
      const impact = result?.ratingImpact;
      trackEvent('ride_canceled', {
        ride_id: activeRide.id,
        reason,
        rating_penalized: impact?.rating_penalized ?? false,
        stars_after: impact?.stars_after ?? null,
      });
      resetAll();

      // Cancelling no longer charges money — inform the rider about the
      // reputation impact instead (only when their rating actually moved).
      if (impact?.rating_penalized) {
        Toast.show({
          type: 'info',
          text1: i18next.t('rider:ride.cancel_title'),
          text2: typeof impact.stars_after === 'number'
            ? i18next.t('rider:ride.cancel_rating_dropped_to', {
                stars: impact.stars_after.toFixed(1),
                defaultValue: `Tu calificación bajó a ★${impact.stars_after.toFixed(1)}.`,
              })
            : i18next.t('rider:ride.cancel_rating_dropped', {
                defaultValue: 'Tu calificación bajó por cancelar tarde.',
              }),
        });
      }
    } catch (err) {
      // If the ride is already closed on the server (auto-canceled by search timeout
      // or manually closed from another session), treat it as a successful cancel:
      // client state is out of sync and resetting is the right recovery.
      const msg = getErrorMessage(err);
      if (msg.includes('ride_already_closed') || msg.includes('already_closed')) {
        channelRef.current?.unsubscribe();
        channelRef.current = null;
        if (timeoutRef.current) clearTimeout(timeoutRef.current);
        resetAll();
        Toast.show({
          type: 'info',
          text1: i18next.t('rider:ride.already_closed_title', { defaultValue: 'El viaje ya se había cerrado' }),
          text2: i18next.t('rider:ride.already_closed_msg', { defaultValue: 'Se canceló automáticamente porque no se encontró conductor.' }),
        });
      } else {
        setError(msg);
      }
    } finally {
      setLoading(false);
    }
  }, [user, setLoading, setError, resetAll]);

  return { requestEstimate, refreshEstimate, confirmRide, cancelRide, validatePromo, validatingPromo };
}
