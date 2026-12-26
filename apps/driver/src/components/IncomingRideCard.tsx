/**
 * IncomingRideCard v2 — Midnight Ember edition.
 *
 * Diseño anclado en el sistema de tokens `midnightEmber` (PR #89). Reemplaza
 * la implementación previa que mezclaba `<Text variant>` con `<RNText>` raw,
 * usaba 5 paletas de color simultáneas y duplicaba la tarifa entre el hero
 * y un "stats row" de mid-card.
 *
 * Decisiones de diseño confirmadas con el usuario antes de implementar:
 *   A. Eliminar el badge "Viaje rentable" superior — el número $X es
 *      self-evident y el badge introducía matching bias (driver acepta
 *      "great", rechaza "short" sin pensar).
 *   B. Reject discreto al ~28% width vs accept al ~72%. Cambia el momento
 *      de decisión de "elegir 50/50" a "accept es default; reject es
 *      opt-out activo". Alinea con la métrica de acceptance rate del
 *      driver, que algorítmicamente afecta dispatch ranking.
 *   C. Eliminar el stats row mid-card que duplicaba la tarifa y mostraba
 *      "Distancia / ETA / Tarifa" en 3 columnas. Reemplazado por una
 *      meta line uppercase mono "AL RECOGER 3.4 KM • VIAJE 12 MIN • ★ 4.8".
 *   D. Surge badge migra de rojo (semántica de danger) a `accent[300]`
 *      con texto "+50%" — surge es buen evento para el driver, no peligro.
 *
 * Lógica preservada:
 *   - BUG-225: la tarifa source-of-truth es `ride.estimated_fare_cup` del
 *     servidor; el cálculo local solo es fallback para legacy rides.
 *   - BUG-221: usar duración NEUTRA 40 km/h en el fallback, no la
 *     `estimated_duration_s` per-vehículo.
 *   - presenceService.joinRideSearch / leaveRideSearch
 *   - trackValidationEvent en accept/reject/expire
 *   - Haptics en cada acción
 *
 * Lo que cambió:
 *   - Stats row (3 cols Distancia/ETA/Tarifa) → eliminado.
 *   - "El pasajero paga X CUP" línea secundaria → eliminada.
 *   - Profit badge `<StatusBadge>` superior → eliminado.
 *   - Progress bar con 3 colores (verde/amarillo/rojo) → 1 familia accent
 *     con intensidad según urgencia.
 *   - Auto-accept ELIMINADO: la inacción ahora DESCARTA la oferta. El
 *     contador es una ventana de vencimiento; al llegar a 0 se llama
 *     onReject (el conductor debe tocar "Aceptar" para tomar el viaje).
 *     La línea inferior muestra "Vence en {{seconds}}s".
 *   - Reject 50/50 → asimétrico 28/72.
 *   - 12+ hex literals inline → 0; todo via `midnightEmber.*`.
 *   - 10 ocurrencias de `<RNText>` con Inter inline → consumen
 *     `midnightEmber.text.*` styles explícitamente.
 */
import { offerAttemptKey, useDriverRideStore } from '@/stores/ride.store';
import { useOnlineStatus } from '@/hooks/useOnlineStatus';
import { TripNotice } from '@/components/trip/TripNotice';
import { getDriverOnlineStatus } from '@/lib/connectivity';
import React, { useMemo, useRef, useCallback, useState, useEffect } from 'react';
import { View, Animated, Image, Pressable, ScrollView, Text as RNText, Easing, ActivityIndicator, AppState, type ImageSourcePropType } from 'react-native';
import Toast from 'react-native-toast-message';
import { Ionicons } from '@expo/vector-icons';
import { driverRideAmount, fetchRoute, haversineDistance, jitterLocation, sayFigure, triggerHaptic, isCargoRide, cubaTimeZone, type MoneyFigure } from '@tricigo/utils';
import { useTranslation } from '@tricigo/i18n';
import { presenceService, serverNowMs, trackValidationEvent, walletService } from '@tricigo/api';
import { midnightEmber } from '@tricigo/theme';
import { useLocationStore } from '@/stores/location.store';
import { useDriverStore } from '@/stores/driver.store';
import { useAuthStore } from '@/stores/auth.store';
import type { Ride, SearchingDriverPresence } from '@tricigo/types';

import { offerDeadlineMs, offerElapsedFraction, offerSecondsLeft } from '@/utils/offerCountdown';
import { reportOfferShown } from '@/utils/offerEvents';
import { offerVehicle } from '@/utils/offerVehicle';
import { ridePassengers } from '@/utils/ridePassengers';
import { OfferPackageSummary } from '@/components/offer/OfferPackageSummary';
import { DriverPaymentLine } from '@/components/trip/DriverPaymentLine';
import { driverPaymentView, expectedFareFigure, spokenFigure } from '@/utils/driverPayment';
import { buttonDisabledColors } from '@tricigo/ui/Button';

interface ServiceConfig {
  base_fare_cup: number;
  per_km_rate_cup: number;
  per_minute_rate_cup: number;
  min_fare_cup: number;
}

interface IncomingRideCardProps {
  ride: Ride;
  /** May be async — the card shows a spinner and freezes the countdown until
   *  it settles, so a slow network can't make the offer vanish mid-accept. */
  onAccept: (rideId: string) => void | Promise<void>;
  /** With the offer_expires_at of the offer this card rendered: the refusal is bound to it (TG-41). */
  onReject?: (rideId: string, seenExpiresAt: string | null) => void;
  /** Countdown ran out with no driver action. Kept distinct from onReject so a
   *  silent expiry is NOT remembered as an explicit refusal (which would stop
   *  the server re-offer from ever re-ringing this driver). */
  onExpire?: (rideId: string) => void;
  driverCustomRateCup: number | null;
  serviceConfig: ServiceConfig | null;
  riderName?: string;
  riderAvatarUrl?: string | null;
  riderRating?: number | null;
}

// Profit tier is kept purely as an analytics tag on accept/reject/expire
// events. It no longer drives any auto-accept timing — inaction on an
// offer now DECLINES it (the driver must tap "Aceptar" to take the ride).
type ProfitTier = 'great' | 'good' | 'short';

// The same offer can move between the main card and the list of other offers.
const pickupRouteRequests = new WeakMap<Ride, ReturnType<typeof fetchRoute>>();

function IncomingRideCardInner({
  ride,
  onAccept,
  onReject,
  onExpire,
  driverCustomRateCup,
  serviceConfig,
  riderRating,
}: IncomingRideCardProps) {
  const { t } = useTranslation('driver');
  const reachable = useOnlineStatus();
  const notices = useDriverRideStore((s) => s.offerNotices);

  // ── Distance + ETA from driver to pickup ──────────────
  const driverLat = useLocationStore((s) => s.latitude);
  const driverLng = useLocationStore((s) => s.longitude);

  // ── Presence broadcast ────────────────────────────────
  const driverProfile = useDriverStore((s) => s.profile);
  const user = useAuthStore((s) => s.user);
  const noticeKey = offerAttemptKey(driverProfile?.id ?? '', ride.id, ride.offer_expires_at);
  const notice = notices[noticeKey];
  const renewed = !notice && Object.keys(notices).some((key) => key.startsWith(`${driverProfile?.id}|${ride.id}|`));

  useEffect(() => {
    if (!driverLat || !driverLng || !driverProfile || !user) return;

    const jittered = jitterLocation(driverLat, driverLng, 200);
    const presence: SearchingDriverPresence = {
      driverId: driverProfile.id,
      name: user.full_name,
      avatarUrl: user.avatar_url,
      vehicleType: ride.service_type,
      rating: driverProfile.rating_avg ?? null,
      location: jittered,
      joinedAt: Date.now(),
    };

    presenceService.joinRideSearch(ride.id, presence);

    return () => {
      presenceService.leaveRideSearch(ride.id);
    };
  }, [ride.id, driverLat, driverLng, driverProfile?.id, user?.full_name]); // eslint-disable-line react-hooks/exhaustive-deps

  // BUG-fare-audit B4: commission rate live from platform_config in place
  // of the previous hardcoded 0.85. Default 0.15 keeps the math identical
  // to the old hardcode when the platform really is at 15%, so no
  // regression while the fetch is in flight or if it fails silently.
  const [commissionRate, setCommissionRate] = useState(0.15);
  useEffect(() => {
    walletService.getConfigValue('commission_rate')
      .then((val) => {
        if (val) {
          const parsed = parseFloat(String(val).replace(/"/g, ''));
          if (!isNaN(parsed) && parsed > 0 && parsed < 1) setCommissionRate(parsed);
        }
      })
      .catch(() => { /* best-effort: queda en 0.15 */ });
  }, []);

  const straightLinePickupKm = useMemo(() => {
    if (!driverLat || !driverLng || !ride.pickup_location?.latitude || !ride.pickup_location?.longitude) return null;
    const meters = haversineDistance(
      { latitude: driverLat, longitude: driverLng },
      ride.pickup_location,
    );
    return Math.round(meters / 100) / 10;
  }, [driverLat, driverLng, ride.pickup_location]);

  const pickupLat = ride.pickup_location?.latitude;
  const pickupLng = ride.pickup_location?.longitude;
  const hasDriverPosition = Boolean(driverLat && driverLng);
  const pickupRouteRequest = useRef<{ rideId: string; promise: ReturnType<typeof fetchRoute> } | null>(null);
  const [roadPickup, setRoadPickup] = useState<{ rideId: string; km: number } | null>(null);

  useEffect(() => {
    if (pickupRouteRequest.current?.rideId !== ride.id) pickupRouteRequest.current = null;
    if (!hasDriverPosition || !pickupLat || !pickupLng) return;
    const { latitude, longitude } = useLocationStore.getState();
    if (!latitude || !longitude) return;

    // Keep the first request across updates to this offer's snapshot.
    const promise = pickupRouteRequest.current?.promise ?? pickupRouteRequests.get(ride)
      ?? fetchRoute({ lat: latitude, lng: longitude }, { lat: pickupLat, lng: pickupLng });
    pickupRouteRequests.set(ride, promise);
    pickupRouteRequest.current = { rideId: ride.id, promise };

    let active = true;
    void promise.then((route) => {
      if (active && route && Number.isFinite(route.distance_m) && route.distance_m > 0) {
        setRoadPickup({ rideId: ride.id, km: Math.round(route.distance_m / 100) / 10 });
      }
    }).catch(() => { /* Keep showing the straight-line distance. */ });
    return () => { active = false; };
  }, [ride, hasDriverPosition, pickupLat, pickupLng]);

  const displayedPickupKm = straightLinePickupKm != null && roadPickup?.rideId === ride.id
    ? roadPickup.km
    : straightLinePickupKm;

  // ── Net earnings (fare − platform commission live) ────
  // BUG-225: la tarifa source-of-truth es el campo del servidor.
  // El cálculo local solo es fallback para rides legacy sin el campo.
  // BUG-221: el backend usa duración NEUTRA 40 km/h, no
  // `estimated_duration_s` (que ahora es per-vehículo).
  // BUG-fare-audit B4: commission rate viene de platform_config (state
  // `commissionRate` arriba); el hardcode 0.85 anterior mostraba un
  // número falso cuando la rate real no era 15%, y discrepaba con
  // TripCompleteView/Detail/Receipt que sí leen la rate real.
  const quotedCup = useMemo(() => {
    if (ride.estimated_fare_cup != null && ride.estimated_fare_cup > 0) return ride.estimated_fare_cup;
    if (!serviceConfig) return ride.estimated_fare_cup;
    const effectiveRate = driverCustomRateCup ?? serviceConfig.per_km_rate_cup;
    const distKm = (ride.estimated_distance_m ?? 0) / 1000;
    const neutralDurMin = (distKm * 60) / 40;

    const rawFare = Math.round(
      serviceConfig.base_fare_cup +
      distKm * effectiveRate +
      neutralDurMin * serviceConfig.per_minute_rate_cup,
    );
    const baseFare = Math.max(rawFare, serviceConfig.min_fare_cup);
    return Math.round(baseFare * (ride.surge_multiplier ?? 1));
  }, [ride, driverCustomRateCup, serviceConfig]);

  // TG-109: the ride the money figures read. TG-36: what the passenger pays has the discount taken
  // off, and what stays counts the part of it the platform pays back. driverPaymentView says which
  // figures are known: of a company's shipment, which may be of the business pilot and keep another
  // commission, not what stays. The offer then says only the fare.
  const paymentRide = useMemo(() => ({ ...ride, estimated_fare_cup: quotedCup }), [ride, quotedCup]);
  const payment = useMemo(() => driverPaymentView(paymentRide, commissionRate), [paymentRide, commissionRate]);
  const netEarnings = payment?.net.cup ?? null;
  const fare = payment?.fare ?? expectedFareFigure(paymentRide);
  const inRideUnit = (cup: number) => driverRideAmount(ride, cup);
  const spoken = (figure: MoneyFigure) => spokenFigure(t, figure, inRideUnit) ?? t('earnings.amount_unread');

  // Keep the profit tier on the straight-line distance for telemetry.
  const profitTier: ProfitTier = useMemo(() => {
    if (netEarnings === null || !straightLinePickupKm || straightLinePickupKm <= 0) return 'good';
    const perKm = netEarnings / straightLinePickupKm;
    if (perKm >= 80) return 'great';
    if (perKm >= 40) return 'good';
    return 'short';
  }, [netEarnings, straightLinePickupKm]);

  // Inaction DECLINES the offer: when the window runs out the card calls
  // onExpire and the ride stays `searching` for other drivers.
  //
  // TG-34: the seconds are recomputed from the server clock on every tick and
  // whenever the app comes back to the front. Android stops React Native
  // timers while the app is in the background or the screen is off
  // (JavaTimerManager.onHostPause), so a countdown that only subtracted 1 per
  // tick froze and, on resume, showed seconds that no longer existed: the
  // driver tapped "Aceptar" on an offer that was long gone.
  const deadlineMs = useMemo(
    () => offerDeadlineMs(ride.offer_expires_at, serverNowMs()),
    // A new deadline only when the offer itself changes: support extended or
    // re-armed it (00628), or the rider raised the fare, and the store
    // refreshed this card in place with a later expiry.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [ride.id, ride.offer_expires_at],
  );

  // The synchronous ref coalesces taps; the server offer clock keeps running during the request.
  const [accepting, setAccepting] = useState(false);
  // «Aceptar viaje» cannot be tapped: no signal, or the last accept has no answer yet.
  const acceptOff = !accepting && (!reachable || (!!notice && !notice.verified));
  const off = buttonDisabledColors.dark;
  const acceptingRef = useRef(false);
  const mountedRef = useRef(true);
  useEffect(() => () => { mountedRef.current = false; }, []);

  const progressAnim = useRef(new Animated.Value(0)).current;
  const windowStartRef = useRef(serverNowMs());
  const [secondsLeft, setSecondsLeft] = useState(() => offerSecondsLeft(deadlineMs, serverNowMs()));
  // expirePending: the window just ran out and the expiry effect has not run
  // yet. expireDone: it already ran for this deadline, so a later resume does
  // not fire it twice. expiredWhileAway: it ran out while the app was not in
  // front (seen on resume), for the funnel.
  const expirePendingRef = useRef(false);
  // Also render when a card already at zero expires on resume.
  const [expirySequence, setExpirySequence] = useState(0);
  const expireDoneRef = useRef(false);
  const expiredWhileAwayRef = useRef(false);

  const syncProgress = useCallback((nowMs: number) => {
    progressAnim.stopAnimation();
    progressAnim.setValue(offerElapsedFraction(windowStartRef.current, deadlineMs, nowMs));
    Animated.timing(progressAnim, {
      toValue: 1,
      duration: Math.max(0, deadlineMs - nowMs),
      easing: Easing.linear,
      useNativeDriver: true,
    }).start();
  }, [deadlineMs, progressAnim]);

  const tick = useCallback((fromResume: boolean) => {
    // A stalled accept cannot add time to the server offer window.
    if (AppState.currentState !== 'active') return;
    const left = offerSecondsLeft(deadlineMs, serverNowMs());
    setSecondsLeft(left);
    if (left === 0 && !expireDoneRef.current) {
      expireDoneRef.current = true;
      expirePendingRef.current = true;
      expiredWhileAwayRef.current = fromResume;
      setExpirySequence((sequence) => sequence + 1);
    }
  }, [deadlineMs]);

  useEffect(() => {
    expirePendingRef.current = false;
    expireDoneRef.current = false;
    expiredWhileAwayRef.current = false;
    windowStartRef.current = serverNowMs();
    syncProgress(windowStartRef.current);
    tick(false);
    const interval = setInterval(() => tick(false), 1000);
    // TG-185: the interval only updates once a second, so a deadline that falls
    // between two updates kept showing "1s" past it. One more timer wakes at the
    // deadline itself. If a clock correction makes it fire early, it re-arms for
    // what is left; tick() and the expiry effect still decide, once.
    let wake: ReturnType<typeof setTimeout> | null = null;
    const disarm = () => {
      if (wake !== null) clearTimeout(wake);
      wake = null;
    };
    const arm = () => {
      disarm();
      const leftMs = deadlineMs - serverNowMs();
      if (leftMs <= 0) return;
      wake = setTimeout(() => {
        wake = null;
        tick(false);
        if (AppState.currentState === 'active') arm();
      }, leftMs);
    };
    if (AppState.currentState === 'active') arm();
    let previousState = AppState.currentState;
    const sub = AppState.addEventListener('change', (state) => {
      const resumed = previousState !== 'active' && state === 'active';
      previousState = state;
      if (state !== 'active') {
        disarm();
        return;
      }
      if (!resumed) return;
      syncProgress(serverNowMs());
      tick(true);
      arm();
    });
    return () => {
      clearInterval(interval);
      disarm();
      sub.remove();
      progressAnim.stopAnimation();
    };
  }, [ride.id, deadlineMs, progressAnim, syncProgress, tick]);

  // Side-effect of the offer expiring (outside setState). Declines the
  // offer — the mirror image of the old auto-accept: no action = no ride.
  useEffect(() => {
    if (!expirePendingRef.current || secondsLeft !== 0) return;
    expirePendingRef.current = false;
    triggerHaptic('warning');
    trackValidationEvent('driver_ride_offer_expired', {
      profit_level: profitTier,
      distance_km: straightLinePickupKm,
      net_earnings: netEarnings,
      expired_while_away: expiredWhileAwayRef.current,
    }, ride.id);
    Toast.show({
      type: 'info',
      text1: t('home.offer_expired', { defaultValue: 'Oferta expirada' }),
      visibilityTime: 1500,
    });
    onExpire?.(ride.id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [secondsLeft, expirySequence, ride.id, deadlineMs]);

  // TG-34 funnel: the driver could see the offer, because the card is up while
  // the app is in front. Once per offer (ride id and expiry), when the card
  // mounts in front or the app comes back to the front with time left.
  const shownKeyRef = useRef<string | null>(null);
  useEffect(() => {
    const key = `${ride.id}|${ride.offer_expires_at ?? ''}`;
    const report = () => {
      if (shownKeyRef.current === key) return;
      const left = offerSecondsLeft(deadlineMs, serverNowMs());
      if (left === 0) return;
      shownKeyRef.current = key;
      reportOfferShown(ride.id, { seconds_left: left, distance_km: straightLinePickupKm, net_earnings: netEarnings });
    };
    if (AppState.currentState === 'active') report();
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active') report();
    });
    return () => sub.remove();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ride.id, ride.offer_expires_at, deadlineMs]);

  // ── Handlers ──────────────────────────────────────────
  const handleReject = useCallback(() => {
    triggerHaptic('light');
    trackValidationEvent('driver_ride_rejected', {
      profit_level: profitTier,
      seconds_remaining: secondsLeft,
      distance_km: straightLinePickupKm,
      net_earnings: netEarnings,
    }, ride.id);
    onReject?.(ride.id, ride.offer_expires_at ?? null);
  }, [onReject, ride.id, ride.offer_expires_at, profitTier, secondsLeft, straightLinePickupKm, netEarnings]);

  const handleAccept = useCallback(async () => {
    if (acceptingRef.current || !getDriverOnlineStatus() || serverNowMs() >= deadlineMs || (notice && !notice.verified)) return;
    acceptingRef.current = true;
    setAccepting(true);
    triggerHaptic('medium');
    try {
      await onAccept(ride.id);
    } catch {
      // The accept path owns its own error UX (useDriverRide toasts the real
      // reason). Swallowing here only stops a rejection from escaping this
      // fire-and-forget onPress as an unhandled promise.
    } finally {
      // On success the card unmounts, so this only matters when the accept
      // failed: hand the button back so the driver can retry within whatever
      // is left of the window, instead of staring at a dead spinner.
      acceptingRef.current = false;
      if (mountedRef.current) setAccepting(false);
    }
  }, [onAccept, ride.id, deadlineMs, notice]);

  const acceptLabelWidth = useRef(0);

  // ── Derived display values ────────────────────────────
  const tripDistanceKm = ride.estimated_distance_m
    ? (ride.estimated_distance_m / 1000).toFixed(1)
    : null;
  const tripDurationMin = ride.estimated_duration_s
    ? Math.round(ride.estimated_duration_s / 60)
    : null;
  const surgeMultiplier = ride.surge_multiplier ?? 1;
  const surgePercent = surgeMultiplier > 1
    ? Math.round((surgeMultiplier - 1) * 100)
    : 0;

  // The vehicle's own picture: the triciclo used to show a bicycle icon (TG-96).
  const vehicle = offerVehicle(ride.service_type);
  const passengers = ridePassengers(ride);

  const paymentLabel =
    ride.payment_method === 'cash'
      ? t('common.cash')
      : ride.payment_method === 'corporate'
        ? t('home.payment_corporate', { defaultValue: 'Corporativo' })
        : ride.payment_method === 'mixed'
          ? t('home.payment_mixed', { defaultValue: 'Pago mixto' })
          : t('trip.tricicoin');

  // Progress bar color: una familia (accent), intensidad por urgencia.
  // Mientras mucho tiempo → accent[500]. Pocos segundos → accent[700].
  // Crítico (<3s) → state.danger (única ruptura de familia, justificada).
  // The bar shrinks by scale and its colour changes by covering it with the next
  // one, so it runs on the interface thread: animating the width and the colour
  // needed JavaScript on every frame, while the driver decides (TG-457).
  // Built once: the card renders every second.
  const bar = useMemo(() => ({
    scaleX: progressAnim.interpolate({ inputRange: [0, 1], outputRange: [1, 0] }),
    soon: progressAnim.interpolate({ inputRange: [0.66, 0.83], outputRange: [0, 1], extrapolate: 'clamp' }),
    last: progressAnim.interpolate({ inputRange: [0.83, 1], outputRange: [0, 1], extrapolate: 'clamp' }),
  }), [progressAnim]);

  return (
    <View style={{ flexShrink: 1, paddingHorizontal: 16, paddingTop: 8, paddingBottom: 16 }}>
      <View
        style={{
          flexShrink: 1,
          backgroundColor: midnightEmber.map.bg.elevated,
          borderRadius: midnightEmber.radius.hero,
          borderWidth: 1,
          borderColor: midnightEmber.map.line.default,
          // Premium depth: top edge catches the light (subtle "lit-from-above").
          borderTopColor: midnightEmber.map.line.strong,
          padding: 18,
          ...midnightEmber.shadow.hero,
        }}
      >
        {/* ── Countdown progress bar (única, intensidad por urgencia) ── */}
        <View style={{
          height: 4,
          backgroundColor: midnightEmber.map.line.hairline,
          borderRadius: 2,
          marginBottom: 18,
          overflow: 'hidden',
        }}>
          <Animated.View
            testID="offer-bar"
            style={{
              height: 4,
              borderRadius: 2,
              backgroundColor: midnightEmber.accent[500],
              transformOrigin: 'left',
              transform: [{ scaleX: bar.scaleX }],
            }}
          >
            <Animated.View style={{ position: 'absolute', top: 0, bottom: 0, left: 0, right: 0, backgroundColor: midnightEmber.accent[700], opacity: bar.soon }} />
            <Animated.View style={{ position: 'absolute', top: 0, bottom: 0, left: 0, right: 0, backgroundColor: midnightEmber.state.danger, opacity: bar.last }} />
          </Animated.View>
        </View>

        {/* How many people travel decides whether to accept (TG-478): above the part that scrolls,
             so it is in view with any text size. */}
        {passengers !== null && (
          <View testID="offer-passengers" style={{ flexDirection: 'row', flexShrink: 0, marginBottom: 10 }}>
            <Chip icon="person-outline" label={t('home.passenger_count', { count: passengers })} variant="accent" />
          </View>
        )}

        {/* With large text the card can be taller than the screen: the offer scrolls and the two
             buttons stay in view. Keyed by ride: the next offer in this card starts from its top. */}
        <ScrollView key={ride.id} testID="offer-details" style={{ flexGrow: 0 }} alwaysBounceVertical={false}>
        {/* ── HERO (TG-109): what stays with the driver, big, and below it the cash to collect and
             the commission, with the names every trip screen uses ("Cobras en efectivo", "Comisión",
             "Te quedan"). The headline used to be the fare alone ("TARIFA TOTAL"), which on a cash
             ride never said what the driver keeps. Surge and raise pills sit under it. */}
        {netEarnings !== null ? (
          <DriverPaymentLine ride={paymentRide} commissionRate={commissionRate} lead="net" part="figures" />
        ) : (
          // What stays is not known, or a way to pay the three figures do not cover: the fare, never
          // an offer with no amount.
          <View testID="offer-fare" accessible accessibilityLabel={`${t('trip.total_fare')}: ${spoken(fare)}`} style={{ marginBottom: 12 }}>
            <RNText style={{ ...midnightEmber.text.meta, color: midnightEmber.map.text.secondary, marginBottom: 4 }}>{t('trip.total_fare')}</RNText>
            <RNText style={{ ...midnightEmber.text.hero, color: midnightEmber.accent.warm }}>{sayFigure(fare, inRideUnit) ?? '—'}</RNText>
          </View>
        )}
        {(surgePercent > 0 || (ride.fare_raise_cup ?? 0) > 0) && (
          <View style={{ flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 10, marginBottom: 10 }}>
            {surgePercent > 0 && (
              <View style={{
                flexDirection: 'row',
                alignItems: 'center',
                gap: 4,
                backgroundColor: midnightEmber.accent[300],
                paddingHorizontal: 9,
                paddingVertical: 3,
                borderRadius: midnightEmber.radius.pill,
              }}>
                <Ionicons name="flame" size={12} color={midnightEmber.accent[800]} />
                <RNText style={{
                  ...midnightEmber.text.dataSm,
                  color: midnightEmber.accent[800],
                  fontWeight: '700',
                }}>
                  +{surgePercent}%
                </RNText>
              </View>
            )}
            {(ride.fare_raise_cup ?? 0) > 0 && (
              <View style={{
                backgroundColor: midnightEmber.accent[300],
                paddingHorizontal: 9,
                paddingVertical: 3,
                borderRadius: midnightEmber.radius.pill,
              }}>
                <RNText style={{
                  ...midnightEmber.text.dataSm,
                  color: midnightEmber.accent[800],
                  fontWeight: '700',
                }}>
                  {t('home.offer_raised_label', { amount: driverRideAmount(ride, ride.fare_raise_cup ?? 0) })}
                </RNText>
              </View>
            )}
          </View>
        )}

        {/* What TriciGo pays for the discount, with its commission taken off: that is what adds up
             with the three figures. The offer's notification says the discount itself (00821). */}
        {payment?.subsidy.cup ? (
          <RNText
            accessibilityLabel={t('home.offer_discount_covered', { amount: spoken(payment.subsidy) })}
            style={{ ...midnightEmber.text.label, color: midnightEmber.map.text.secondary, marginBottom: 10 }}
          >
            {t('home.offer_discount_covered', { amount: sayFigure(payment.subsidy, inRideUnit) })}
          </RNText>
        ) : null}

        {/* ── META LINE: trip stats + rating en una sola tira ──
             The spaces inside a figure do not break: at 360 dp «4.2» and «KM» were on different lines. */}
        <RNText style={{
          ...midnightEmber.text.meta,
          color: midnightEmber.map.text.secondary,
          marginBottom: 16,
        }}>
          {[
            displayedPickupKm != null
              ? t('home.meta_pickup_distance', {
                  km: displayedPickupKm,
                  defaultValue: 'AL RECOGER {{km}} KM',
                })
              : null,
            tripDistanceKm
              ? t('home.meta_trip_distance', {
                  km: tripDistanceKm,
                  defaultValue: 'VIAJE {{km}} KM',
                })
              : null,
            tripDurationMin
              ? t('home.meta_trip_duration', {
                  min: tripDurationMin,
                  defaultValue: '{{min}} MIN',
                })
              : null,
            riderRating != null
              ? `★\u00a0${riderRating.toFixed(1)}`
              : null,
          ]
            .filter(Boolean)
            .join('  •  ')
            .replace(/(\d) (?=\S)/g, '$1\u00a0')}
        </RNText>

        {/* ── Pickup → Dropoff en superficie anidada (route block) ── */}
        <View style={{
          marginBottom: 16,
          backgroundColor: midnightEmber.map.bg.surface,
          borderRadius: midnightEmber.radius.input,
          borderWidth: 1,
          borderColor: midnightEmber.map.line.hairline,
          paddingVertical: 12,
          paddingHorizontal: 12,
        }}>
          {/* Cuban addresses ("X e/ Y y Z, municipio") rarely fit one line.
              Truncating dropped the municipality — and on longer streets the
              cross-street pair that actually identifies the corner. Two lines
              fit the overwhelming majority; the row aligns to the top and the
              dot is nudged down by (lineHeight 21 − dot 10) / 2 so it sits on
              the first line instead of floating beside a two-line block. */}
          <View
            style={{ flexDirection: 'row', alignItems: 'flex-start' }}
            accessible
            accessibilityLabel={t('a11y.pickup_address', {
              ns: 'common',
              address: ride.pickup_address,
            })}
          >
            <View style={{ width: 24, alignItems: 'center', paddingTop: 5 }}>
              <View style={{
                width: 10,
                height: 10,
                borderRadius: 5,
                backgroundColor: midnightEmber.state.success,
              }} />
            </View>
            <RNText
              style={{
                ...midnightEmber.text.body,
                color: midnightEmber.map.text.primary,
                flex: 1,
                marginLeft: 8,
              }}
              numberOfLines={2}
            >
              {ride.pickup_address}
            </RNText>
          </View>

          {/* Línea vertical entre dots */}
          <View style={{
            width: 24,
            alignItems: 'center',
            paddingVertical: 3,
          }}>
            <View style={{
              width: 1,
              height: 18,
              backgroundColor: midnightEmber.map.line.default,
            }} />
          </View>

          <View
            style={{ flexDirection: 'row', alignItems: 'flex-start' }}
            accessible
            accessibilityLabel={t('a11y.dropoff_address', {
              ns: 'common',
              address: ride.dropoff_address,
            })}
          >
            <View style={{ width: 24, alignItems: 'center', paddingTop: 5 }}>
              <View style={{
                width: 10,
                height: 10,
                borderRadius: 5,
                backgroundColor: midnightEmber.accent[500],
              }} />
            </View>
            <RNText
              style={{
                ...midnightEmber.text.body,
                color: midnightEmber.map.text.primary,
                flex: 1,
                marginLeft: 8,
              }}
              numberOfLines={2}
            >
              {ride.dropoff_address}
            </RNText>
          </View>
        </View>

        {/* ── Chips uniformes (vehículo, pago, cargo, waypoints, corp) ── */}
        <View style={{
          flexDirection: 'row',
          flexWrap: 'wrap',
          gap: 6,
          marginBottom: 16,
        }}>
          {vehicle && <Chip image={vehicle.image} imageLabel={t(vehicle.labelKey)} />}
          {ride.service_type === 'moto_deportiva' && (
            <Chip
              icon="flash"
              label={t('trip.moto_deportiva_badge', { defaultValue: 'Moto Deportiva' })}
              variant="accent"
            />
          )}
          <Chip label={paymentLabel} />
          {isCargoRide(ride) && (
            <Chip
              icon="cube-outline"
              label={t('home.cargo_chip', { defaultValue: 'Cargo' })}
              variant="accent"
            />
          )}
          {ride.shared_ride && (
            <Chip
              icon="people-outline"
              label={t('home.shared_ride_chip', {
                count: Math.max(0, 4 - (ride.shared_ride_seats_occupied ?? 1)),
                defaultValue_one: 'Comparte · {{count}} asiento',
                defaultValue_other: 'Comparte · {{count}} asientos',
              })}
              variant="accent"
            />
          )}
          {ride.waypoints && ride.waypoints.length > 0 && (
            <Chip
              icon="flag-outline"
              label={t('home.waypoints_badge', {
                count: ride.waypoints.length,
                defaultValue: '{{count}} paradas',
              })}
            />
          )}
          {ride.corporate_account_id && (
            <Chip
              icon="business-outline"
              label={t('home.corporate_ride', { defaultValue: 'Corporativo' })}
            />
          )}
        </View>

        {/* ── Paquete de un envío: qué es, cuánto pesa, cuánto mide (TG-9) ── */}
        {isCargoRide(ride) && <OfferPackageSummary rideId={ride.id} />}

        {/* ── Scheduled banner (solo si aplica) ── */}
        {ride.scheduled_at && (
          <View style={{
            flexDirection: 'row',
            alignItems: 'center',
            gap: 6,
            backgroundColor: midnightEmber.map.bg.surface,
            borderColor: midnightEmber.map.line.default,
            borderWidth: 1,
            borderRadius: midnightEmber.radius.input,
            paddingVertical: 8,
            paddingHorizontal: 12,
            marginBottom: 14,
          }}>
            <Ionicons
              name="time-outline"
              size={14}
              color={midnightEmber.map.text.secondary}
            />
            <RNText style={{
              ...midnightEmber.text.caption,
              color: midnightEmber.map.text.secondary,
            }}>
              {t('home.scheduled_at', {
                time: new Date(ride.scheduled_at).toLocaleTimeString([], {
                  hour: '2-digit',
                  minute: '2-digit',
                  timeZone: cubaTimeZone(ride.scheduled_at),
                }),
                defaultValue: 'Programado: {{time}}',
              })}
            </RNText>
          </View>
        )}

        </ScrollView>

        {/* ── CTA asimétrico 28/72 ──
             Side by side while both labels fit in one line. With large text (or a longer
             language) they do not: each takes a whole row, and the reversed wrap puts the
             accept, which comes second, on top. */}
        <View testID="offer-actions" style={{ flexDirection: 'row', flexWrap: 'wrap-reverse', gap: 10 }}>
          {/* Reject discreto */}
          <Pressable
            style={{
              // Next to the accept it takes nothing of the room left (1 to 1000); alone, the row.
              flexGrow: 1,
              flexShrink: 1,
              minWidth: 96,
              paddingHorizontal: 14,
              paddingVertical: 8,
              minHeight: 52,
              alignItems: 'center',
              justifyContent: 'center',
              borderRadius: midnightEmber.radius.card,
              borderWidth: 1,
              borderColor: midnightEmber.map.line.default,
            }}
            onPress={handleReject}
            disabled={accepting}
            accessibilityRole="button"
            accessibilityState={{ disabled: accepting }}
            accessibilityLabel={t('home.reject', { defaultValue: 'Rechazar' })}
            accessibilityHint={t('home.reject_hint', {
              defaultValue: 'Rechaza este viaje y espera el siguiente',
            })}
          >
            <RNText style={{
              ...midnightEmber.text.buttonMd,
              textAlign: 'center',
              color: midnightEmber.map.text.secondary,
            }}>
              {t('home.reject_soft', { defaultValue: 'No me sirve' })}
            </RNText>
          </Pressable>

          {/* Accept primary con glow. Dark label: white on this orange is 3.3:1.
              Off (no signal, or an accept to check) it is grey like every other button: in full
              orange it looked ready to tap (TG-113). While it accepts it keeps its colour. */}
          <Pressable
            style={{
              flexGrow: 1000,
              flexShrink: 1,
              backgroundColor: acceptOff ? off.fill : midnightEmber.accent[500],
              borderRadius: midnightEmber.radius.card,
              paddingVertical: 8,
              minHeight: 52,
              alignItems: 'center',
              justifyContent: 'center',
              flexDirection: 'row',
              gap: 8,
              ...(acceptOff ? null : midnightEmber.shadow.glow),
              opacity: accepting ? 0.75 : 1,
            }}
            onPress={handleAccept}
            disabled={accepting || acceptOff}
            accessibilityRole="button"
            accessibilityState={{ disabled: accepting || acceptOff, busy: accepting }}
            accessibilityLabel={
              accepting
                ? t('home.accepting', { defaultValue: 'Aceptando viaje' })
                : t('home.accept', { defaultValue: 'Aceptar' })
            }
          >
            {accepting
              ? <ActivityIndicator size="small" color={midnightEmber.map.text.inverse} style={{ flexShrink: 0, marginHorizontal: -1 }} />
              : <Ionicons name="checkmark" size={18} color={acceptOff ? off.label : midnightEmber.map.text.inverse} style={{ flexShrink: 0 }} />}
            <RNText
              // While it accepts, the shorter label keeps the width of the one tapped, so the buttons stay where they were.
              onLayout={(e) => { if (!accepting) acceptLabelWidth.current = e.nativeEvent.layout.width; }}
              style={{
                ...midnightEmber.text.buttonLg,
                color: acceptOff ? off.label : midnightEmber.map.text.inverse,
                flexShrink: 1,
                minWidth: accepting ? acceptLabelWidth.current : 0,
                textAlign: 'center',
              }}
            >
              {accepting
                ? t('home.accepting_full', { defaultValue: 'Aceptando…' })
                : t('home.accept_full', { defaultValue: 'Aceptar viaje' })}
            </RNText>
          </Pressable>
        </View>

        {!reachable && <TripNotice icon="cloud-offline-outline" alert text={t('common.connection_required')} style={{ marginTop: 12 }} />}
        {(notice || renewed) && <TripNotice alert text={notice?.message ?? t('home.offer_renewed')} style={{ marginTop: 12 }} />}
        {/* ── Offer expiry caption ── */}
        <View style={{
          flexDirection: 'row',
          alignItems: 'center',
          justifyContent: 'center',
          marginTop: 14,
          gap: 6,
        }}>
          <Ionicons
            name="timer-outline"
            size={13}
            color={midnightEmber.map.text.secondary}
          />
          <RNText style={{
            ...midnightEmber.text.caption,
            color: midnightEmber.map.text.secondary,
          }}>
            {secondsLeft > 0
              ? t('home.offer_expires_in', {
                  seconds: secondsLeft,
                  defaultValue: 'Vence en {{seconds}}s',
                })
              : t('home.offer_expired', { defaultValue: 'Oferta expirada' })}
          </RNText>
        </View>
      </View>
    </View>
  );
}

// ──────────────────────────────────────────────────────────
// Chip subcomponent — uniforma todos los badges informativos
// ──────────────────────────────────────────────────────────

interface ChipProps {
  icon?: keyof typeof Ionicons.glyphMap;
  image?: ImageSourcePropType;
  /** What the picture shows, for screen readers. */
  imageLabel?: string;
  label?: string;
  variant?: 'default' | 'accent';
}

function Chip({ icon, image, imageLabel, label, variant = 'default' }: ChipProps) {
  const isAccent = variant === 'accent';
  // The brown of the brand on this orange is 3.8:1, below the 4.5:1 a small text needs.
  const ink = isAccent ? midnightEmber.map.text.onAccent : midnightEmber.map.text.secondary;
  return (
    <View
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        gap: 5,
        paddingHorizontal: 11,
        paddingVertical: 6,
        borderRadius: midnightEmber.radius.pill,
        backgroundColor: isAccent
          ? midnightEmber.accent[300]
          : midnightEmber.map.bg.surface,
        borderWidth: 1,
        borderColor: isAccent
          ? 'transparent'
          : midnightEmber.map.line.default,
      }}
    >
      {icon && (
        <Ionicons
          name={icon}
          size={13}
          color={ink}
        />
      )}
      {image && (
        <Image
          source={image}
          style={{ width: 30, height: 30, marginVertical: -6 }}
          resizeMode="contain"
          accessibilityLabel={imageLabel}
        />
      )}
      {label && (
        <RNText style={{
          ...midnightEmber.text.caption,
          color: ink,
        }}>
          {label}
        </RNText>
      )}
    </View>
  );
}

export const IncomingRideCard = React.memo(IncomingRideCardInner);
