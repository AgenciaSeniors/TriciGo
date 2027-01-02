import { GuestRideForm, NativeGuestRideForm } from '@/components/GuestRideForm';
import { scheduledForecastMessage, isUsableUsdCupRate, allowsGuestRide, guestRideContactError, guestRideFields, type GuestRideContact } from '@tricigo/utils';
import React, { useEffect, useState, useCallback, useRef, useMemo } from 'react';
import type { RideCancelExpectation } from '@tricigo/api/services/ride';
import { AccessibilityInfo, View, Pressable, ActivityIndicator, Platform, Switch, Image, Animated, ScrollView, StyleSheet, TextInput, Alert, Linking, AppState, StatusBar, useWindowDimensions } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { router, useFocusEffect } from 'expo-router';
import { Screen } from '@tricigo/ui/Screen';
import { Text } from '@tricigo/ui/Text';
import { Card } from '@tricigo/ui/Card';
import { Button } from '@tricigo/ui/Button';
import { useAndroidKeyboardInset, useKeyboardInset } from '@tricigo/ui/KeyboardAwareView';
import { BalanceBadge } from '@tricigo/ui/BalanceBadge';
import { StatusStepper } from '@tricigo/ui/StatusStepper';
import { ServiceTypeCard } from '@tricigo/ui/ServiceTypeCard';
import { Motion, PressSink, StepEnter, useMotionLevel, useOpeningCovers } from '@tricigo/ui/motion';
import Toast from 'react-native-toast-message';
import { formatTRC, formatDistance, formatCUP, walletUsdBreakdown, triggerSelection, triggerHaptic, suggestPickupPoint, logger, haversineDistance, coordsEqual, findNearestPreset, estimateVehicleEtaMinutes, serviceTypeToVehicleType, deliveryVehicleToSlug, INCOMPATIBILITY_REASON_LABELS, MAP_COLORS, MAP_THEME, resolveAnnouncementCta, coverFromTops, MAP_ORNAMENT_STRIP, formatRating, SEARCH_TYPICAL_WAIT_S, searchWaitView, discountBaseCup, quoteFareBreakdown, estimatedFigure, sayFigure, riderExpectedFareCup, isSignupPromoCode, signupPromoAction, shouldOfferMotoFallback, shouldSpendPushPrompt, deliveryAmount, DELIVERY_MAX_DESCRIPTION, DELIVERY_MAX_RECIPIENT_NAME, DELIVERY_MAX_INSTRUCTIONS, deliveryDetailsErrorText, estimateForRideMode, isLocationInCuba, rideDriverMarkerType, rideAmountFormatter } from '@tricigo/utils';
import * as Location from 'expo-location';
import { ensureForegroundLocationPermission } from '@/lib/locationPermission';
import { useShownAddress } from '@/lib/useShownAddress';
import { pickerInitialAddress } from '@/lib/pickerAddress';
import { bookingCtaState, deliveryDraftProblems, isDeliveryDraftComplete, isTooCloseToRide, MAX_RIDE_DISTANCE_M, MIN_RIDE_DISTANCE_M, tooFarToRide } from '@/lib/bookingCta';
import { canBookBeside } from '@/lib/bookingRoom';
import { lastRideReturnTarget, type LastRidePlaces } from '@/lib/returnSuggestion';
import * as Notifications from 'expo-notifications';
import { useTranslation } from '@tricigo/i18n';
import { walletService, customerService, useFeatureFlag, notificationService, getSupabaseClient, getOnlineStatus, blogService, type BlogPost, announcementService, type HomeAnnouncement, type ActivePromotion, partnerPlaceService, motoDeportivaService, corporateService, serverNowMs, isRideTooFarError, isServiceNotPricedError, warmVehicleRoutes } from '@tricigo/api';
import { useAuthStore } from '@/stores/auth.store';
import { partnerDiscountWins } from '@/lib/bookingDiscount';
import { fareRouteOf, isSelectedFarePending, pricedStops, promoHoldsRequest, promoIsAutomatic, promoResultOf, promoToCheckAgain, selectedFareOf, selectedFareSlug, useRideStore } from '@/stores/ride.store';
import { useNotificationStore } from '@/stores/notification.store';
import { useThemeStore, setThemeMode } from '@/stores/theme.store';
import { useRideActions } from '@/hooks/useRide';
import { useMotoDeportivaStatus, useMotoDeportivaStore, isMotoDeportivaRequestable } from '@/hooks/useMotoDeportivaStatus';
import { useBicycleDelivery } from '@/hooks/useBicycleDelivery';
import { useSignupPromotion } from '@/hooks/useSignupPromotion';
import { useHomeBookingData, useHomePromo } from '@/hooks/useHomePromo';
import { useRoutePolyline } from '@/hooks/useRoutePolyline';
import { WebMapView } from '@/components/WebMapView';
import type { WebMapViewRef } from '@/components/WebMapView';
import { WebAddressInput } from '@/components/WebAddressInput';
import { useNearbyVehicles } from '@/hooks/useNearbyVehicles';
import { useRideStops, useStopPoints } from '@/hooks/useRideStops';
import { askUntilAnswered } from '@/lib/askUntilAnswered';
import { registerPushTokenForUser, switchNotificationsOn } from '@/hooks/useNotifications';
import { useDeliveryVehicles } from '@/hooks/useDeliveryVehicles';
import { useTestVehicles } from '@/hooks/useTestVehicles';
import { RideActiveView } from '@/components/RideActiveView';
import { ScheduledRidePriceNotice } from '@/components/ScheduledRidePriceNotice';
import { HomeLoadingState } from '@/components/HomeLoadingState';
import { RideCompleteView } from '@/components/RideCompleteView';
import { PromoCheckFailedLine } from '@/components/PromoCheckFailedLine';
import { rideFlowScreenEdges } from '@/lib/rideFlowLayout';
import { RideMapView } from '@/components/RideMapView';
import { AddStopRow, BookingStopRows, canAddStop, needsNewStopSlot } from '@/components/BookingStopRows';
import type { RideMapViewHandle } from '@/components/RideMapView';
import { useLocateMe } from '@/hooks/useLocateMe';
import { useAndroidBack } from '@/hooks/useAndroidBack';
import { usePickupFromGps } from '@/hooks/usePickupFromGps';
import { hadChosenPickup } from '@/lib/chosenPickupRides';
import { lastKnownFix, newFix, useLatestPosition } from '@/lib/latestPosition';
import { AddressSearchInput } from '@/components/AddressSearchInput';
import { SearchPanelList } from '@/components/SearchPanelList';
import { ConfirmLocationScreen } from '@/components/ConfirmLocationScreen';
import { useResponsive } from '@tricigo/ui/hooks/useResponsive';
import { refreshHomeBadge } from '@/lib/notificationReads';
import { AddressDetailsSheet } from '@/components/AddressDetailsSheet';
import { ScreenHeader } from '@tricigo/ui/ScreenHeader';
import { colors, cubanLight, cubanDark, subtleText } from '@tricigo/theme';
import {
  DisplayHeading,
  BalanceHeroCard,
  ServiceIconButton,
  servicesPerRow,
  RecentPlacesList,
  CapitolioDivider,
  WeatherChip,
} from '@tricigo/ui';
import { useWeather } from '@/hooks/useWeather';
import { PartnerPlacesCarousel } from '@/components/PartnerPlacesCarousel';
import { useTokens } from '@/hooks/useTokens';
import { Ionicons } from '@expo/vector-icons';
import { useRecentAddresses } from '@/hooks/useRecentAddresses';
import { useDestinationPredictions } from '@/hooks/useDestinationPredictions';
import { vehicleSelectionImages } from '@/utils/vehicleImages';
import { SplitInviteCard } from '@/components/SplitInviteCard';
import type { Ride, FareEstimate, SavedLocation, ServiceTypeSlug, CorporateAccount, PackageCategory, PartnerDiscount, VehicleType, Waypoint } from '@tricigo/types';
import { PACKAGE_CATEGORIES } from '@tricigo/types';
import type { PredictedDestination } from '@tricigo/utils';
import { useCorporateAccounts } from '@/hooks/useCorporateAccounts';
import { PayerChoice } from '@/components/PayerChoice';
import { corporatePayerProblem } from '@/lib/corporatePayer';
import { rideService } from '@tricigo/api/services/ride';
import { reverseGeocode, isPlaceholderAddress, searchingDriverCount, usableStoredAddress, withoutNearText, withoutPlacesShown } from '@tricigo/utils';
import { NotificationPermissionSheet, requestNotificationPermissionSheet } from '@/components/NotificationPermissionSheet';
import { MarketingConsentSheet } from '@/components/MarketingConsentSheet';
import { UpdateAvailableSheet } from '@/components/UpdateAvailableSheet';
import { OnboardingOverlay } from '@/components/OnboardingOverlay';
import { useRiderLocationSharing } from '@/hooks/useRiderLocationSharing';
import { useSearchingDrivers } from '@/hooks/useSearchingDrivers';
import { useRideOfferStats } from '@/hooks/useRideOfferStats';
import { useSearchElapsedSeconds } from '@/hooks/useSearchElapsed';
import { useRideDeliveryDetails } from '@/hooks/useRideDeliveryDetails';
import { isDeliveryRide, rideCopyKey } from '@/lib/deliveryCopy';
import { searchMessagePhase, searchStartedAtMs } from '@tricigo/utils';
import { DriverInfoMiniCard } from '@/components/DriverInfoMiniCard';
import { RidePaymentLine } from '@/components/RidePaymentLine';
import { AcceptedDriverCard } from '@/components/AcceptedDriverCard';
import type { LayoutChangeEvent } from 'react-native';
import { ServiceProposalCard } from '@/components/ServiceProposalCard';
import { FareLines } from '@/components/FareLines';
import { FareRaiseCard } from '@/components/FareRaiseCard';
import { SupportHelpButton } from '@/components/SupportHelpButton';
import { useServiceProposal } from '@/hooks/useServiceProposal';
import { WebActiveRideView } from '@/components/WebActiveRideView';
import { getMapFallbackCoordLngLat } from '@/config/demo';
import { LAST_KNOWN_LOCATION_KEY, readCachedLocation, useTwoStageUserCenter } from '@/lib/userLocation';
import { CancelSearchSheet } from '@/components/CancelSearchSheet';
import { setHomeFocusedForStoreReview } from '@/lib/storeReview';
import { useMapDetail } from '@/hooks/useMapDetail';
import { useRefreshOnFocus } from '@/hooks/useRefreshOnFocus';
import { revealSection, useRevealOnOpen, useRevealTypedField } from '@/hooks/useRevealOnOpen';
import { BookingRequestButton } from '@/components/BookingRequestButton';
import { decideDefaultService, defaultSelectionState, isDefaultableService, type PriceMap } from '@/lib/defaultService';
import { fitsPassengers, MAX_SEATS, maxSharedOccupied, noRoomReason, shareRideDiscount, type ShareRideTerms } from '@tricigo/utils';
import { addressCardMaxHeight, bookingMapPadding, bookingSheetLayout, tripPinReach, keyboardSheetLayout, keyboardSheetMaxHeight, pickupPanelMaxHeight, SHEET_BUTTON } from '@/lib/mapPadding';
import { useOverMap } from '@/lib/overMap';
import { readLastService } from '@/services/lastService';
import { LinearGradient } from 'expo-linear-gradient';
import { useAreaDriverBand } from '@/hooks/useAreaDriverBand';
import { useHomeBalance } from '@/hooks/useHomeBalance';
import { useConfirmedUsdCupRate } from '@/hooks/useConfirmedUsdCupRate';
import { usePartnerDiscountRead } from '@tricigo/api/hooks/usePartnerDiscount';
import { useOnlineStatus } from '@/hooks/useOnlineStatus';
import { useRideSplitsRead } from '@/hooks/useRideSplitsRead';
import { useTopNotice } from '@/hooks/useTopNotice';
import { WalletShortNotice } from '@/components/WalletShortNotice';
import { UnreadBadge } from '@/components/UnreadBadge';
import { ScheduleRideRow } from '@/components/ScheduleRideRow';
import { KeptRoom, type KeptSizes } from '@/components/KeptRoom';
import { defaultScheduleAt, formatScheduledAt, scheduleFromField, scheduleLimits, scheduleProblem, scheduleToField, SCHEDULE_PROBLEM_TEXT } from '@tricigo/utils';
import { formatTime, getErrorMessage, isNetworkError, walletCoversFare } from '@tricigo/utils';

// Map fallback; Havana in prod, configurable for demo (see config/demo.ts).
const MAP_FALLBACK_CENTER: [number, number] = getMapFallbackCoordLngLat();

// Coin icon for BalanceBadge
const tricoinSmall = require('../../assets/coins/tricoin-small.png');

function useDebouncePress(callback: (...args: unknown[]) => void, delayMs = 1000) {
  const lastPress = useRef(0);
  return useCallback((...args: unknown[]) => {
    const now = Date.now();
    if (now - lastPress.current < delayMs) return;
    lastPress.current = now;
    callback(...args);
  }, [callback, delayMs]);
}

// Service type definitions for web booking
// Names and descriptions are keys (service_type.*, service_desc.*) with their Spanish default.
const WEB_SERVICES: {
  nameKey: string;
  defaultName: string;
  descKey: string;
  defaultDesc: string;
  slug: ServiceTypeSlug;
  img: any;
}[] = [
  { nameKey: 'service_type.triciclo_basico', defaultName: 'Triciclo', descKey: 'service_desc.triciclo_basico', defaultDesc: 'Hasta 6 personas', slug: 'triciclo_basico', img: require('../../assets/vehicles/selection/triciclo.png') },
  { nameKey: 'service_type.moto_standard', defaultName: 'Moto', descKey: 'service_desc.moto_standard', defaultDesc: 'Rápido', slug: 'moto_standard', img: require('../../assets/vehicles/selection/moto.png') },
  { nameKey: 'service_type.moto_deportiva', defaultName: 'Moto Deportiva', descKey: 'service_desc.moto_deportiva', defaultDesc: 'Exclusiva', slug: 'moto_deportiva', img: require('../../assets/vehicles/selection/moto_deportiva.png') },
  // TODO: dedicated side-view almendrón asset pending. Using selection/auto.png
  // until then (top-down markers/auto_clasico.png looked off in card UI).
  { nameKey: 'service_type.auto_standard', defaultName: 'Auto', descKey: 'service_desc.auto_standard', defaultDesc: 'Cómodo', slug: 'auto_standard', img: require('../../assets/vehicles/selection/auto.png') },
  { nameKey: 'service_type.auto_confort', defaultName: 'Confort', descKey: 'service_desc.auto_confort', defaultDesc: 'Premium', slug: 'auto_confort', img: require('../../assets/vehicles/selection/confort.png') },
  // TG-9 point 5: no "Envío" here. This screen is the app's web build, which is
  // not deployed anywhere, and its delivery form validated and saved the package
  // differently from the app and from tricigo.com/book. Deliveries on the web go
  // through apps/web. The delivery code below is unreachable until this screen
  // is removed.
];

const DELIVERY_VEHICLES: { slug: ServiceTypeSlug; labelKey: string; defaultLabel: string; img: any }[] = [
  { slug: 'moto_standard', labelKey: 'service_type.moto_standard', defaultLabel: 'Moto', img: require('../../assets/vehicles/selection/moto.png') },
  { slug: 'triciclo_basico', labelKey: 'service_type.triciclo_basico', defaultLabel: 'Triciclo', img: require('../../assets/vehicles/selection/triciclo.png') },
  { slug: 'auto_standard', labelKey: 'service_type.auto_standard', defaultLabel: 'Auto', img: require('../../assets/vehicles/selection/auto.png') },
  { slug: 'auto_confort', labelKey: 'service_type.auto_confort', defaultLabel: 'Confort', img: require('../../assets/vehicles/selection/confort.png') },
];

const DELIVERY_CATS = [
  { value: 'documentos' as PackageCategory, icon: '📄', labelKey: 'delivery.category_documents', defaultLabel: 'Documentos' },
  { value: 'comida' as PackageCategory, icon: '🍔', labelKey: 'delivery.web_category_food', defaultLabel: 'Comida' },
  { value: 'paquete_pequeno' as PackageCategory, icon: '📦', labelKey: 'delivery.web_category_small', defaultLabel: 'Pequeño' },
  { value: 'paquete_grande' as PackageCategory, icon: '📫', labelKey: 'delivery.web_category_large', defaultLabel: 'Grande' },
  { value: 'fragil' as PackageCategory, icon: '⚠️', labelKey: 'delivery.category_fragile', defaultLabel: 'Frágil' },
];

type WebSelectionStep = 'pickup' | 'dropoff' | 'done';

interface LocationPreset {
  latitude: number;
  longitude: number;
  address?: string;
  label?: string;
}

/* ── CSS keyframes for web searching animations ── */
const WEB_SEARCHING_CSS = `
  @keyframes ws-ripple {
    0% { transform: translate(-50%,-50%) scale(0.8); opacity: 0.5; }
    100% { transform: translate(-50%,-50%) scale(2.4); opacity: 0; }
  }
  @keyframes ws-progress {
    from { width: 0%; }
    to { width: 100%; }
  }
  @keyframes ws-fadeIn {
    from { opacity: 0; transform: translateY(8px); }
    to { opacity: 1; transform: translateY(0); }
  }
  @keyframes ws-glow {
    0%, 100% { box-shadow: 0 0 0 0 rgba(255,77,0,0.3); }
    50% { box-shadow: 0 0 0 12px rgba(255,77,0,0); }
  }
  @keyframes ws-pulse {
    0%, 100% { opacity: 1; }
    50% { opacity: 0.5; }
  }
  /* Hand-off for a wait that ran past the typical one: a full bar over a
     search that is still running reads as finished. */
  @keyframes ws-sweep {
    from { left: -35%; }
    to { left: 100%; }
  }
`;

// TG-70: no message claims drivers are looking at the request. This panel has
// no offer-stats poll, so it cannot know.
const WEB_SEARCH_MESSAGES = [
  { msgKey: 'home.searching_best', defaultMsg: 'Buscando el mejor conductor para ti...' },
  { msgKey: 'home.web_search_checking', defaultMsg: 'Verificando conductores cercanos...' },
  { msgKey: 'home.web_search_expanding', defaultMsg: 'Ampliando el radio de búsqueda...' },
  { msgKey: 'home.few_drivers', defaultMsg: 'Ningún conductor aceptó todavía. Seguimos buscando...' },
];

/** A ride's point, when it has one: a row read without its coordinates maps them to 0, 0. */
function knownPoint(point: { latitude: number; longitude: number } | null | undefined): LocationPreset | null {
  if (!point || !Number.isFinite(point.latitude) || !Number.isFinite(point.longitude)) return null;
  if (point.latitude === 0 && point.longitude === 0) return null;
  return { latitude: point.latitude, longitude: point.longitude };
}

/* ── Premium Web Searching State ── */
function WebSearchingState({
  pickup, dropoff, pickupAddress, dropoffAddress,
  selectedEstimate, serviceType, onReset, onSwitchToMoto, font, paymentMethod, isSplit, ride,
}: {
  pickup: LocationPreset | null;
  dropoff: LocationPreset | null;
  pickupAddress: string;
  dropoffAddress: string;
  ride: Ride | null;
  selectedEstimate: any;
  serviceType: string;
  onReset: () => void;
  onSwitchToMoto: () => void;
  font: { fontFamily: string };
  paymentMethod: string;
  isSplit?: boolean;
}) {
  const { t } = useTranslation('rider');
  const [searchPhase, setSearchPhase] = useState(0);
  const [elapsedSec, setElapsedSec] = useState(0);

  // ── Interactive searching: real-time driver presence ──
  const { shownAddress } = useShownAddress();
  const activeRideId = useRideStore((s) => s.activeRide?.id ?? null);
  const activeRideService = useRideStore((s) => s.activeRide?.service_type);
  const { searchingDrivers, acceptedDriver } = useSearchingDrivers(activeRideId);
  // The map of the search is the phone's: the stops, the line through them and the vehicles around (TG-8).
  const stops = useRideStops(activeRideId, (n) => t('ride.stop_n', { n, defaultValue: 'Parada {{n}}' }));
  const waypointLocations = useStopPoints(stops);
  const { coordinates: routeCoordinates } = useRoutePolyline(pickup, dropoff, waypointLocations, activeRideService);
  const lookAround = acceptedDriver ? null : pickup;
  const nearbyVehicles = useNearbyVehicles(
    lookAround?.latitude,
    lookAround?.longitude,
    serviceTypeToVehicleType(serviceType) === 'bicicleta' ? 'bicicleta' : null,
  );

  // ── Dark mode: single palette object (mirrors cubanDark) ──
  // NativeWind `dark:` does not apply to inline styles, so the web
  // render path reads the theme store directly and references `c.*`.
  const resolvedScheme = useThemeStore((s) => s.resolvedScheme);
  const isDark = resolvedScheme === 'dark';
  const c = isDark
    ? {
        bg: '#0A0E1A', panel: '#11172A', surface: '#18203A', surfaceAlt: '#18203A',
        mapBg: '#0A0E1A', text: '#F4F0EA', textMuted: '#B7C4CF', textFaint: subtleText.dark,
        border: 'rgba(244,240,234,0.12)', borderFaint: 'rgba(244,240,234,0.08)',
      }
    : {
        bg: '#f5f5f5', panel: '#fff', surface: '#fafafa', surfaceAlt: '#f3f4f6',
        mapBg: '#f0f0f0', text: '#1a1a1a', textMuted: colors.text.secondary, textFaint: subtleText.light,
        border: '#e5e5e5', borderFaint: '#f0f0f0',
      };

  // Progressive messages
  useEffect(() => {
    const timers = [
      setTimeout(() => setSearchPhase(1), 15000),
      setTimeout(() => setSearchPhase(2), 45000),
      setTimeout(() => setSearchPhase(3), 90000),
    ];
    return () => timers.forEach(clearTimeout);
  }, []);

  // No timeout on purpose. `retry_dispatch_expired_rides` re-dispatches this
  // ride every minute with no cap, and the reaper only touches searches whose
  // `searching_seen_at` went stale — which useSearchingRide keeps fresh while
  // this panel is open. The old 120s "Sin conductor disponible" was reporting
  // a failure that had not happened. See packages/utils/src/searchWait.ts.

  // Elapsed timer
  useEffect(() => {
    const interval = setInterval(() => setElapsedSec((s) => s + 1), 1000);
    return () => clearInterval(interval);
  }, []);

  // Same tested decision as the native screen. This panel has no offer-stats
  // poll, so no countdown can be live here.
  const webWait = searchWaitView({ elapsedSeconds: elapsedSec, pendingOfferCount: 0, offerSecondsLeft: null });
  // Moto Deportiva has a single pilot: after 2 minutes offer a regular moto.
  const offerMotoFallback = shouldOfferMotoFallback({
    serviceType,
    status: useRideStore.getState().activeRide?.status ?? 'searching',
    elapsedSeconds: elapsedSec,
  });

  const searchEntry = WEB_SEARCH_MESSAGES[searchPhase] ?? WEB_SEARCH_MESSAGES[0];
  const searchMessage = searchEntry ? t(searchEntry.msgKey, { defaultValue: searchEntry.defaultMsg }) : '';
  // The ride's own unit (TG-102).
  const money = rideAmountFormatter({ payment_method: paymentMethod, is_split: isSplit });

  return (
    <div style={{ display: 'flex', flexDirection: 'row', height: '100vh', ...font }}>
      <style dangerouslySetInnerHTML={{ __html: WEB_SEARCHING_CSS }} />

      {/* ═══ LEFT: Map ═══ */}
      <div style={{ flex: 1, minWidth: 0, position: 'relative', background: c.mapBg }}>
        {pickup && dropoff && (
          <View style={{ width: '100%', height: '100%' }}>
            <RideMapView
              fullscreen
              pickupLocation={pickup}
              dropoffLocation={dropoff}
              routeCoordinates={routeCoordinates}
              waypointLocations={waypointLocations}
              nearbyVehicles={nearbyVehicles}
              rideStatus="searching"
            />
          </View>
        )}

        {/* ETA Badge floating on map */}
        {selectedEstimate?.estimated_duration_s && (
          <div style={{
            position: 'absolute', bottom: 24, left: '50%', transform: 'translateX(-50%)',
            display: 'flex', alignItems: 'center', gap: 6,
            padding: '8px 20px', borderRadius: 999,
            background: 'rgba(255,255,255,0.95)', backdropFilter: 'blur(12px)',
            boxShadow: '0 4px 20px rgba(0,0,0,0.12)',
            fontSize: 14, fontWeight: 700, color: '#1a1a1a', zIndex: 10,
            animation: 'ws-fadeIn 0.4s ease both',
          }}>
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#FF4D00" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="12" r="10" /><polyline points="12 6 12 12 16 14" /></svg>
            ~{Math.ceil(selectedEstimate.estimated_duration_s / 60)} min
          </div>
        )}
      </div>

      {/* ═══ RIGHT: Searching Panel ═══ */}
      <div style={{
        width: 'min(440px, 100%)', flexShrink: 0, boxSizing: 'border-box',
        display: 'flex', flexDirection: 'column',
        backgroundColor: c.panel, borderLeft: `1px solid ${c.border}`,
        overflow: 'hidden', ...font,
      }}>
        <div style={{ flex: 1, minHeight: 0, overflowY: 'auto' }}>
        <div style={{ padding: '32px 28px', display: 'flex', flexDirection: 'column', gap: 20 }}>
        {/* Header */}
        <div style={{ animation: 'ws-fadeIn 0.3s ease both' }}>
          <div style={{ fontSize: 11, fontWeight: 600, color: c.textFaint, textTransform: 'uppercase' as const, letterSpacing: '0.04em', marginBottom: 4 }}>
            {serviceType === 'mensajeria'
              ? t('home.web_tracking_delivery', { defaultValue: 'Seguimiento de envío' })
              : t('home.web_tracking_ride', { defaultValue: 'Seguimiento de viaje' })}
          </div>
          <div style={{ fontSize: 22, fontWeight: 800, color: c.text, letterSpacing: '-0.02em' }}>
            {t('home.web_ride_requested', { defaultValue: '¡Viaje solicitado!' })}
          </div>
        </div>

        {/* Ripple animation — this panel has no failure state */}
        <div style={{
          display: 'flex', flexDirection: 'column', alignItems: 'center',
          padding: '20px 0', animation: 'ws-fadeIn 0.4s ease both 0.05s',
        }}>
          {/* Ripple circles */}
          <div style={{ position: 'relative', width: 100, height: 100, marginBottom: 16 }}>
            {[0, 0.6, 1.2].map((delay, i) => (
              <div key={i} style={{
                position: 'absolute', top: '50%', left: '50%',
                width: 80, height: 80, borderRadius: '50%',
                border: '2px solid rgba(255,77,0,0.3)',
                animation: `ws-ripple 2.4s ease-out ${delay}s infinite`,
              }} />
            ))}
            <div style={{
              position: 'absolute', top: '50%', left: '50%',
              transform: 'translate(-50%,-50%)',
              width: 56, height: 56, borderRadius: '50%',
              background: 'linear-gradient(135deg, #FF4D00, #FF6B2C)',
              display: 'flex', alignItems: 'center', justifyContent: 'center',
              boxShadow: '0 4px 16px rgba(255,77,0,0.3)',
              animation: 'ws-glow 2s ease-in-out infinite',
            }}>
              <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="white" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <path d="M12 2L19 21L12 17L5 21L12 2Z" />
              </svg>
            </div>
          </div>

          {/* Driver accepted — celebration overlay */}
          {acceptedDriver && (
            <div style={{
              animation: 'ws-fadeIn 0.4s ease both',
              background: 'linear-gradient(135deg, #f0fdf4, #dcfce7)',
              borderRadius: 14, padding: 20, width: '100%',
              border: '2px solid #22c55e', textAlign: 'center' as const,
              marginBottom: 12,
            }}>
              <div style={{ fontSize: 28, marginBottom: 8 }}>&#10003;</div>
              <div style={{ fontSize: 18, fontWeight: 800, color: '#15803d', marginBottom: 4 }}>
                {t('searching.accepted_title', { defaultValue: '¡Conductor encontrado!' })}
              </div>
              <div style={{ fontSize: 14, color: '#16a34a', marginBottom: 12 }}>
                {t('searching.accepted_subtitle', { defaultValue: '{{name}} va en camino', name: acceptedDriver.name })}
              </div>
              <div style={{
                display: 'flex', alignItems: 'center', gap: 10,
                background: '#fff', borderRadius: 12, padding: '10px 14px',
              }}>
                <div style={{
                  width: 44, height: 44, borderRadius: '50%',
                  background: colors.brand.orange,
                  display: 'flex', alignItems: 'center', justifyContent: 'center',
                  color: '#fff', fontWeight: 700, fontSize: 16,
                  border: '2px solid #22c55e',
                }}>
                  {acceptedDriver.name.split(' ').map(w => w[0]).join('').slice(0, 2)}
                </div>
                <div style={{ flex: 1, textAlign: 'left' as const }}>
                  <div style={{ fontWeight: 700, fontSize: 14, color: '#1a1a1a' }}>{acceptedDriver.name}</div>
                  <div style={{ fontSize: 12, color: colors.neutral[600] }}>
                    {formatRating(acceptedDriver.rating, t('common:rating_new', { defaultValue: 'Nuevo' }))}
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* Searching drivers count + chips */}
          {!acceptedDriver && searchingDrivers.length > 0 && (
            <div style={{
              width: '100%', background: c.surface,
              border: `1px solid ${c.borderFaint}`, borderRadius: 12,
              padding: '12px 14px', marginBottom: 12,
              animation: 'ws-fadeIn 0.3s ease both',
            }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 8 }}>
                <div style={{
                  width: 8, height: 8, borderRadius: '50%',
                  background: colors.brand.orange,
                  animation: 'ws-pulse 2s ease-in-out infinite',
                }} />
                <span style={{ fontSize: 13, fontWeight: 600, color: c.text }}>
                  {t('home.web_drivers_reviewing', {
                    defaultValue: '{{count}} conductores revisando',
                    count: searchingDrivers.length,
                  })}
                </span>
              </div>
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' as const }}>
                {searchingDrivers
                  .filter((d, i, arr) => arr.findIndex(x => x.driverId === d.driverId) === i)
                  .map((d) => (
                  <div key={d.driverId} style={{
                    display: 'flex', alignItems: 'center', gap: 6,
                    background: c.panel, borderRadius: 20,
                    padding: '5px 10px', border: `1px solid ${c.border}`,
                    animation: 'ws-fadeIn 0.3s ease both',
                  }}>
                    <div style={{
                      width: 22, height: 22, borderRadius: '50%',
                      background: colors.brand.orange,
                      display: 'flex', alignItems: 'center', justifyContent: 'center',
                      color: '#fff', fontWeight: 700, fontSize: 9,
                    }}>
                      {d.name.split(' ').map(w => w[0]).join('').slice(0, 2)}
                    </div>
                    <span style={{ fontSize: 12, fontWeight: 500, color: c.text }}>
                      {d.name.split(' ')[0]}
                    </span>
                    <span style={{ fontSize: 11, color: c.textFaint }}>
                      {formatRating(d.rating, t('common:rating_new', { defaultValue: 'Nuevo' }))}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}

          <div style={{ fontSize: 15, fontWeight: 700, color: c.text, textAlign: 'center' as const, marginBottom: 4 }}>
            {acceptedDriver ? '' : t('home.web_step_searching', { defaultValue: 'Buscando conductor' })}
          </div>
          {!acceptedDriver && (
          <div key={searchPhase} style={{
            fontSize: 13, color: c.textMuted, textAlign: 'center' as const,
            animation: 'ws-fadeIn 0.3s ease both',
          }}>
            {searchMessage}
          </div>
          )}
          {!acceptedDriver && webWait.longNotice && (
            <div style={{
              marginTop: 10, padding: '10px 12px', borderRadius: 10,
              background: 'rgba(255,77,0,0.08)',
              fontSize: 12, color: c.textMuted, lineHeight: 1.5,
              textAlign: 'center' as const,
              animation: 'ws-fadeIn 0.3s ease both',
            }}>
              <strong style={{ color: c.text }}>
                {t('home.long_wait_title', { defaultValue: 'Está tardando más de lo normal' })}.
              </strong>{' '}
              {t('home.long_wait_body', {
                defaultValue:
                  'Ampliamos la búsqueda a toda la ciudad y avisamos a los conductores desconectados. Puedes esperar o cancelar sin costo.',
              })}
            </div>
          )}

          {/* Progress bar */}
          <div style={{ width: '100%', marginTop: 16, padding: '0 12px' }}>
            <div style={{ height: 3, backgroundColor: c.surfaceAlt, borderRadius: 2, overflow: 'hidden' }}>
              {webWait.progress === 'sweep' ? (
                <div style={{
                  position: 'relative', height: '100%', width: '35%',
                  backgroundColor: colors.brand.orange, borderRadius: 2,
                  animation: 'ws-sweep 1.6s ease-in-out infinite',
                }} />
              ) : (
                <div style={{
                  height: '100%', backgroundColor: colors.brand.orange, borderRadius: 2,
                  animation: `ws-progress ${SEARCH_TYPICAL_WAIT_S}s linear forwards`,
                }} />
              )}
            </div>
            <div style={{ display: 'flex', justifyContent: 'space-between', marginTop: 4, fontSize: 11, color: c.textFaint }}>
              <span>{Math.floor(elapsedSec / 60)}:{String(elapsedSec % 60).padStart(2, '0')}</span>
              <span>
                {webWait.progress === 'sweep'
                  ? t('ride.step_searching', { defaultValue: 'Buscando' })
                  : t('home.web_typical_wait', { defaultValue: 'Espera habitual 2:00' })}
              </span>
            </div>
          </div>
        </div>

        {/* Status Stepper */}
        <div style={{
          background: c.surface, border: `1px solid ${c.borderFaint}`, borderRadius: 12,
          padding: 16, animation: 'ws-fadeIn 0.4s ease both 0.1s',
        }}>
          {[
            { label: t('home.web_step_searching', { defaultValue: 'Buscando conductor' }), active: true },
            { label: t('notifications.type_driver_assigned', { defaultValue: 'Conductor asignado' }), active: false },
            { label: t('home.web_step_en_route', { defaultValue: 'En camino a recogerte' }), active: false },
            { label: t('home.web_step_in_progress', { defaultValue: 'Viaje en curso' }), active: false },
          ].map((step, idx) => (
            <div key={idx} style={{ display: 'flex', alignItems: 'flex-start', gap: 12, paddingBottom: idx < 3 ? 12 : 0 }}>
              <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', width: 24, flexShrink: 0 }}>
                <div style={{
                  width: 24, height: 24, borderRadius: '50%',
                  display: 'flex', alignItems: 'center', justifyContent: 'center',
                  fontSize: 11, fontWeight: 700,
                  ...(step.active
                    ? { background: colors.brand.orange, color: '#fff', animation: 'ws-glow 2s ease-in-out infinite' }
                    : { background: c.surfaceAlt, color: c.textFaint, border: `2px solid ${c.border}` }),
                }}>
                  {idx + 1}
                </div>
                {idx < 3 && (
                  <div style={{
                    width: 2, flex: 1, minHeight: 12, marginTop: 4,
                    background: step.active ? colors.brand.orange : c.border,
                    ...(step.active ? {} : {
                      background: `repeating-linear-gradient(to bottom, ${c.border} 0px, ${c.border} 3px, transparent 3px, transparent 6px)`,
                    }),
                  }} />
                )}
              </div>
              <span style={{
                fontSize: 13, paddingTop: 3, lineHeight: '1.3',
                ...(step.active
                  ? { fontWeight: 700, color: c.text }
                  : { fontWeight: 500, color: c.textMuted }),
              }}>
                {step.label}
              </span>
            </div>
          ))}
        </div>

        {/* Route Card */}
        <div style={{
          background: c.surface, border: `1px solid ${c.borderFaint}`, borderRadius: 12,
          padding: 16, animation: 'ws-fadeIn 0.4s ease both 0.15s',
        }}>
          <div style={{ display: 'flex', gap: 12 }}>
            <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', paddingTop: 4, gap: 2 }}>
              <div style={{ width: 10, height: 10, borderRadius: '50%', background: '#22c55e', flexShrink: 0 }} />
              <div style={{ width: 2, flex: 1, minHeight: 20, background: c.border, borderRadius: 1 }} />
              <div style={{ width: 10, height: 10, borderRadius: '50%', background: '#ef4444', flexShrink: 0 }} />
            </div>
            <div style={{ flex: 1, display: 'flex', flexDirection: 'column', gap: 14 }}>
              <div>
                <div style={{ fontSize: 10, fontWeight: 600, color: c.textFaint, textTransform: 'uppercase' as const, letterSpacing: '0.04em', marginBottom: 2 }}>{t('rides_history.date_from', { defaultValue: 'Desde' })}</div>
                <div style={{ fontSize: 13, fontWeight: 600, color: c.text, lineHeight: '1.4' }}>{shownAddress(pickupAddress) || t('common:web.address_origin', { defaultValue: 'Origen' })}</div>
              </div>
              <div>
                <div style={{ fontSize: 10, fontWeight: 600, color: c.textFaint, textTransform: 'uppercase' as const, letterSpacing: '0.04em', marginBottom: 2 }}>{t('rides_history.date_to', { defaultValue: 'Hasta' })}</div>
                <div style={{ fontSize: 13, fontWeight: 600, color: c.text, lineHeight: '1.4' }}>{shownAddress(dropoffAddress) || t('common:web.address_destination', { defaultValue: 'Destino' })}</div>
              </div>
            </div>
          </div>
        </div>

        {/* Fare Card */}
        {selectedEstimate && (
          <div style={{
            background: c.surface, border: `1px solid ${c.borderFaint}`, borderRadius: 12,
            padding: 16, display: 'flex', flexWrap: 'wrap', gap: 12, justifyContent: 'space-between', alignItems: 'center',
            animation: 'ws-fadeIn 0.4s ease both 0.2s',
          }}>
            <div>
              <div style={{ fontSize: 13, color: c.textMuted, fontWeight: 500 }}>
                {t('ride.estimated_fare', { defaultValue: 'Tarifa estimada' })}
              </div>
              {selectedEstimate.estimated_distance_m && (
                <div style={{ fontSize: 11, color: c.textFaint, marginTop: 2 }}>
                  {(selectedEstimate.estimated_distance_m / 1000).toFixed(1)} km
                </div>
              )}
            </div>
            <div style={{ fontSize: 24, fontWeight: 800, color: colors.brand.orange, letterSpacing: '-0.02em' }}>
              {sayFigure(estimatedFigure(selectedEstimate.estimated_fare_cup), money)}
            </div>
            {ride?.status === 'searching' && ride.scheduled_repriced_fare_cup != null && <ScheduledRidePriceNotice ride={ride} textColor={c.text} />}
          </div>
        )}

        {offerMotoFallback && (
          <div role="alert" style={{
            padding: 14, borderRadius: 12, border: `1px solid ${colors.brand.orange}`,
            background: 'rgba(255,77,0,0.06)', animation: 'ws-fadeIn 0.3s ease both',
          }}>
            <div style={{ fontWeight: 700, fontSize: 14, color: c.text }}>
              {t('moto_deportiva.fallback_title', { defaultValue: 'La Moto Deportiva no respondió' })}
            </div>
            <div style={{ fontSize: 12, color: c.textMuted, margin: '4px 0 10px' }}>
              {t('moto_deportiva.fallback_body', { defaultValue: 'Puedes pedir una Moto normal con el mismo destino.' })}
            </div>
            <button onClick={onSwitchToMoto} style={{
              width: '100%', padding: '10px 16px', borderRadius: 10, border: 'none',
              background: colors.brand.orange, color: '#fff', fontWeight: 700, fontSize: 14, cursor: 'pointer', ...font,
            }}>
              {t('moto_deportiva.fallback_cta', { defaultValue: 'Cambiar a Moto' })}
            </button>
          </div>
        )}

        </div>
        </div>
        <div style={{ flexShrink: 0, padding: '12px 28px 20px', display: 'flex', flexDirection: 'column', gap: 12 }}>
        {/* Cancel button */}
        <button onClick={onReset} style={{
          width: '100%', padding: '14px 24px', borderRadius: 12,
          background: 'transparent', color: c.textMuted,
          fontWeight: 600, fontSize: 14, cursor: 'pointer',
          border: `1.5px solid ${c.border}`, ...font,
          transition: 'all 0.2s ease',
          animation: 'ws-fadeIn 0.4s ease both 0.25s',
        }}
        onMouseEnter={(e) => { e.currentTarget.style.borderColor = '#ef4444'; e.currentTarget.style.color = '#ef4444'; }}
        onMouseLeave={(e) => { e.currentTarget.style.borderColor = c.border; e.currentTarget.style.color = c.textMuted; }}
        >
          {t('ride.cancel_search_confirm', { defaultValue: 'Cancelar búsqueda' })}
        </button>

        {/* Live indicator */}
        <div style={{
          display: 'flex', alignItems: 'center', justifyContent: 'center',
          gap: 8, fontSize: 11, color: c.textFaint, fontWeight: 500,
          animation: 'ws-fadeIn 0.4s ease both 0.3s',
        }}>
          <div style={{
            width: 8, height: 8, borderRadius: '50%', background: '#22c55e',
            animation: 'ws-pulse 2s ease-in-out infinite',
          }} />
          {t('home.web_live_search', { defaultValue: 'Búsqueda en tiempo real' })}
        </div>
        </div>
      </div>
    </div>
  );
}

// Web version of home screen — full booking flow matching tricigo.com
function WebHomeScreen() {
  const { t, i18n } = useTranslation('rider');
  const { shownAddress } = useShownAddress();
  const user = useAuthStore((s) => s.user);
  const font = { fontFamily: 'Montserrat, system-ui, sans-serif' };

  // ── Dark mode: single palette object (mirrors cubanDark) ──
  // NativeWind `dark:` does not apply to inline styles, so the web
  // render path reads the theme store directly and references `c.*`.
  const resolvedScheme = useThemeStore((s) => s.resolvedScheme);
  const isDark = resolvedScheme === 'dark';
  const c = isDark
    ? {
        bg: '#0A0E1A', panel: '#11172A', surface: '#18203A', surfaceAlt: '#18203A',
        inputBg: '#11172A', text: '#F4F0EA', textMuted: '#B7C4CF', textFaint: subtleText.dark,
        border: 'rgba(244,240,234,0.12)', borderFaint: 'rgba(244,240,234,0.08)',
        // Brand orange at 16 % over the panel, already mixed: a chosen button inside a chosen card would
        // lay the tint twice, and its orange text fell to 3.7:1 (TG-100).
        cardSel: '#372023', disabled: '#2A3350', disabledInk: '#fff',
        // Orange as a text (TG-100): 5.4:1 or more on these surfaces. The brand orange stays on borders and icons.
        accentText: colors.primary[400],
      }
    : {
        bg: '#f5f5f5', panel: '#fff', surface: '#f9fafb', surfaceAlt: '#f3f4f6',
        inputBg: '#fff', text: '#1a1a1a', textMuted: colors.text.secondary, textFaint: subtleText.light,
        border: '#e5e5e5', borderFaint: '#f0f0f0',
        cardSel: '#FFF5F0', disabled: '#d1d5db', disabledInk: colors.text.secondary,
        // The brand orange is 3.3:1 on white: a small text takes the readable one (5.2:1 or more here).
        accentText: colors.link.onLight,
      };

  // Recent addresses
  const { recentAddresses, addRecentAddress } = useRecentAddresses();

  // Saved locations from profile
  const [savedLocations, setSavedLocations] = useState<Array<{ label: string; address: string; latitude: number; longitude: number }>>([]);
  useEffect(() => {
    if (!user?.id) return;
    customerService.getProfile(user.id).then((p) => {
      if (p?.saved_locations?.length) {
        setSavedLocations(p.saved_locations.filter((l: any) => l.latitude && l.longitude));
      }
    }).catch(() => {});
  }, [user?.id]);

  // Balance
  const [balance, setBalance] = useState(0);
  useEffect(() => {
    if (!user?.id) return;
    walletService.getBalance(user.id).then((b) => setBalance(b.available)).catch(() => {});
  }, [user?.id]);

  // Location state
  const [pickup, setPickup] = useState<LocationPreset | null>(null);
  const [dropoff, setDropoff] = useState<LocationPreset | null>(null);
  const [pickupAddress, setPickupAddress] = useState('');
  const [dropoffAddress, setDropoffAddress] = useState('');
  const [selectionStep, setSelectionStep] = useState<WebSelectionStep>('pickup');

  // Ride state
  const [serviceType, setServiceType] = useState<ServiceTypeSlug>('triciclo_basico');
  const { card: motoCard, setWaitlist: setMotoWaitlist } = useMotoDeportivaStatus(true);
  const [paymentMethod, setPaymentMethod] = useState<'cash' | 'tricicoin' | 'mixed'>('cash');
  // Share of the fare paid from the wallet when paymentMethod === 'mixed'.
  // This branch offered "Mixto" but had no ratio at all and never sent one, so
  // `createRide` fell back to the server default of 0 — the wallet paid
  // nothing and the rider was charged the whole fare in cash, having chosen a
  // split. Both sibling surfaces carry this control (native useRide, and
  // apps/web/book), and both default to 0.5.
  const [walletRatio, setWalletRatio] = useState(0.5);

  /** Format fare price based on current payment method */
  const formatFare = useCallback((cupAmount: number, trcAmount?: number): string => {
    if (paymentMethod === 'tricicoin') {
      return formatTRC(trcAmount ?? cupAmount);
    }
    // For 'mixed' and 'cash', show CUP
    return formatCUP(cupAmount);
  }, [paymentMethod]);

  const [allEstimates, setAllEstimates] = useState<Record<string, any>>({});
  const [estimateLoading, setEstimateLoading] = useState(false);
  /** Vehicles whose price nobody answered in the last round: the network or the server failed. */
  const [unreadPrices, setUnreadPrices] = useState<string[]>([]);
  const estimateGeneration = useRef(0);
  // B1 (cross-review of #1578): the quote in flight belongs to one request. A newer request, or a
  // route that changed meanwhile, retires it: its answer is dropped and its `finally` leaves the
  // loading flag of the request that replaced it alone.
  const estimateRequestRef = useRef(0);
  const estimateInFlightKeyRef = useRef<string | null>(null);
  const routeKeyRef = useRef('');
  const [fallbackStops, setFallbackStops] = useState<Waypoint[]>([]);
  const fallbackStopPoints = useMemo(() => fallbackStops.length > 0
    ? fallbackStops.map(({ location }) => ({ lat: location.latitude, lng: location.longitude }))
    : undefined, [fallbackStops]);
  const [deliveryVehicle, setDeliveryVehicle] = useState<ServiceTypeSlug>('moto_standard');

  // Route
  /** The points and route of each ride booked from this form, by ride ID. The insert answer has no
   *  readable coordinates, and the form may hold another booking by the time its search is shown. */
  const bookedRoutesRef = useRef<Record<string, {
    pickup: LocationPreset | null; dropoff: LocationPreset | null;
    guest: GuestRideContact | null;
  }>>({});
  // A fallback temporarily borrows the form; the booking paused there keeps its own state.
  const pausedWebBookingRef = useRef<(() => void) | null>(null);

  // Promo
  const [promoCode, setPromoCode] = useState('');
  const [promoResult, setPromoResult] = useState<{ valid: boolean; discount: number; promoId?: string; error?: string } | null>(null);
  const [promoValidating, setPromoValidating] = useState(false);
  // A discount is for the code, the hour and the price it was asked for. When one
  // of them changes it goes, and so does the answer still on its way: it used to
  // land afterwards and bring back the discount of the previous hour (TG-90).
  const promoReqRef = useRef(0);
  const dropPromo = useCallback(() => {
    promoReqRef.current++;
    setPromoResult(null);
    setPromoValidating(false);
  }, []);
  const restoredPromoRef = useRef<{ serviceType: ServiceTypeSlug; result: typeof promoResult } | null>(null);

  // PASS #3 PROMO-STALE (web): clear a validated promo when the service type
  // changes — the discount was validated against the previous service's fare,
  // so leaving it would show a stale (possibly free-looking) price.
  useEffect(() => {
    const restored = restoredPromoRef.current;
    restoredPromoRef.current = null;
    if (restored?.serviceType === serviceType) {
      // A paused booking coming back keeps the discount it had (TG-10); an answer still on its way does not land.
      promoReqRef.current++;
      setPromoValidating(false);
      setPromoResult(restored.result);
      return;
    }
    dropPromo();
  }, [serviceType, dropPromo]);

  // Schedule
  const [isScheduled, setIsScheduled] = useState(false);
  const [scheduleDate, setScheduleDate] = useState('');
  // The field is Cuba's clock, not the browser's (TG-90).
  const scheduledIso = isScheduled ? scheduleFromField(scheduleDate)?.toISOString() : undefined;
  // TG-90 B3: a price or a request belongs to the switch and the field as the rider left them. A ride
  // for now and "Programar viaje" with the field emptied both have no ISO, so the ISO alone let a
  // quote for now book while the screen said "Programar".
  const scheduleKey = isScheduled ? `later:${scheduleDate}` : 'now';
  const scheduleKeyRef = useRef(scheduleKey);
  scheduleKeyRef.current = scheduleKey;
  // Another hour, another price: a discount computed on the previous one goes.
  useEffect(() => {
    dropPromo();
  }, [scheduleKey, dropPromo]);
  const scheduledRidesEnabled = useFeatureFlag('scheduled_rides_enabled');

  // Delivery details
  const [deliveryName, setDeliveryName] = useState('');
  const [deliveryPhone, setDeliveryPhone] = useState('');
  const [deliveryCategory, setDeliveryCategory] = useState<PackageCategory>('paquete_pequeno');
  const [deliveryInstructions, setDeliveryInstructions] = useState('');
  const [clientAccompanies, setClientAccompanies] = useState(false);

  // Request state
  const [isRequesting, setIsRequesting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [requestSuccess, setRequestSuccess] = useState(false);

  // Refs
  const dropoffInputRef = useRef<any>(null);
  const geoAttemptedRef = useRef(false);
  const mapViewRef = useRef<WebMapViewRef>(null);
  const centerDebounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  /** Stops asking for the address of the centre before this one. */
  const stopCenterGeocode = useRef<(() => void) | null>(null);
  useEffect(() => () => {
    if (centerDebounceRef.current) clearTimeout(centerDebounceRef.current);
    stopCenterGeocode.current?.();
  }, []);
  // With both ends chosen nobody reads the address of the centre.
  useEffect(() => {
    if (selectionStep !== 'done') return;
    if (centerDebounceRef.current) clearTimeout(centerDebounceRef.current);
    stopCenterGeocode.current?.();
  }, [selectionStep]);

  // Center pin reverse geocode state
  const [mapCenter, setMapCenter] = useState<{ lng: number; lat: number } | null>(null);
  const [centerAddress, setCenterAddress] = useState<string | null>(null);
  const [centerAddressLoading, setCenterAddressLoading] = useState(false);

  // Derived
  // A delivery reads its own copy of the vehicle's quote, without the zone minimum (00725).
  const routeService = serviceType === 'mensajeria' ? deliveryVehicle : serviceType;
  // B1: no price without both points of the route on screen.
  const hasBothLocations = !!(pickup && dropoff);
  // A Moto Deportiva that stops being available stays chosen, says why and cannot be requested; the app
  // never picks Moto in its place (Eduardo, 25/12). The server rejects it for scheduled rides too. Not
  // while a request is on its way or searching: the rider's own ride is what turns the pilot to busy.
  const motoLockedReason = !motoCard.requestable
    ? (motoCard.reason === 'busy'
      ? t('moto_deportiva.busy', { defaultValue: 'Ocupada · en un viaje' })
      : t('moto_deportiva.unavailable', { defaultValue: 'No disponible ahora' }))
    : isScheduled
      ? t('moto_deportiva.mode_blocked', { defaultValue: 'No disponible para viajes de empresa o programados' })
      : null;
  const motoChosenLocked = serviceType === 'moto_deportiva' && motoLockedReason !== null && !isRequesting && !requestSuccess;
  const selectedEstimate = !hasBothLocations || motoChosenLocked ? undefined
    : serviceType === 'mensajeria' ? estimateForRideMode(allEstimates[deliveryVehicle], true) : allEstimates[serviceType];
  const routeKey = pickup && dropoff
    ? `${pickup.latitude},${pickup.longitude}|${dropoff.latitude},${dropoff.longitude}`
    : '';
  routeKeyRef.current = routeKey;
  // B1: what the rider confirms with «Solicitar»: the route with the addresses the driver will read, the
  // service, the vehicle of a delivery, how it is paid and the hour (scheduleKey, TG-90, which has its own text).
  const confirmKey = [
    routeKey, pickupAddress, dropoffAddress, serviceType, serviceType === 'mensajeria' ? deliveryVehicle : '',
    paymentMethod, paymentMethod === 'mixed' ? walletRatio : '', scheduleKey,
  ].join('#');
  // B1 (cycle 2): a trip that changed and came back is not the one confirmed either: its price was asked
  // again meanwhile. So the confirmation keeps a number that only grows, not the values.
  const confirmKeyRef = useRef(confirmKey);
  const confirmRevisionRef = useRef(0);
  if (confirmKeyRef.current !== confirmKey) {
    confirmKeyRef.current = confirmKey;
    confirmRevisionRef.current += 1;
  }
  // B2: the answer brought no price for the chosen service. It stays chosen, says «No disponible» and cannot
  // be requested until the rider picks another (Eduardo, 23/12). The app never picks another price for them.
  const choiceWithoutPrice = hasBothLocations && !estimateLoading && !selectedEstimate;
  // Unless its price could not be read (offline, an error of the server): that is not «No disponible». It
  // says so, and it is asked again with «Reintentar» or when the connection comes back.
  const priceUnread = choiceWithoutPrice && !motoChosenLocked
    && unreadPrices.includes(serviceType === 'mensajeria' ? deliveryVehicle : serviceType);
  const anyPriceUnread = hasBothLocations && !estimateLoading && unreadPrices.length > 0;
  useEffect(() => {
    if (!anyPriceUnread) return;
    const retry = () => setAllEstimates({});
    window.addEventListener('online', retry);
    return () => window.removeEventListener('online', retry);
  }, [anyPriceUnread]);
  const retryPrices = (
    <button
      type="button"
      onClick={() => setAllEstimates({})}
      style={{
        display: 'block', margin: '4px auto 0', minHeight: 44, padding: '0 20px', borderRadius: 12, cursor: 'pointer',
        border: `1px solid ${c.border}`, background: c.surface, color: c.text, fontSize: 14, fontWeight: 600,
      }}
    >
      {t('common:retry', { defaultValue: 'Reintentar' })}
    </button>
  );

  // Another price for any other reason (the route, the delivery vehicle, a new
  // tariff) drops it too. No price while it is asked again is not another price.
  const promoFareCup: number | undefined = selectedEstimate?.estimated_fare_cup;
  const promoFareRef = useRef(promoFareCup);
  useEffect(() => {
    if (promoFareCup == null || promoFareCup === promoFareRef.current) return;
    promoFareRef.current = promoFareCup;
    dropPromo();
  }, [promoFareCup, dropPromo]);

  // Partner-place discount for this destination (00559). Display only: the
  // charged amount is recomputed server-side from the ride's dropoff, so
  // nothing here is sent with createRide.
  const [partnerDiscount, setPartnerDiscount] = useState<PartnerDiscount | null>(null);
  const discountableFare = discountBaseCup(selectedEstimate);
  useEffect(() => {
    if (!dropoff || discountableFare <= 0) { setPartnerDiscount(null); return; }
    let cancelled = false;
    // The service degrades to { found: false } on any error, so a missing or
    // not-yet-applied RPC costs the passenger a discount label, never the page.
    void partnerPlaceService
      .getDiscountForDropoff(
        dropoff.latitude,
        dropoff.longitude,
        discountableFare,
        // A delivery gets no partner discount (00564); previewing one would
        // bill more than was shown.
        serviceType === 'mensajeria' ? 'cargo' : 'passenger',
      )
      .then((d) => { if (!cancelled) setPartnerDiscount(d.found ? d : null); });
    return () => { cancelled = true; };
  }, [dropoff, discountableFare, serviceType]);

  // Promo and partner do NOT stack — the larger wins, exactly as the server
  // trigger resolves it, so the price on screen is the price charged.
  const promoDiscountAmount = promoResult?.valid ? (promoResult.discount ?? 0) : 0;
  const partnerDiscountAmount = partnerDiscount?.discount_cup ?? 0;
  const webDiscount = Math.max(promoDiscountAmount, partnerDiscountAmount);

  // The line and its figures are of these ends and these stops, and are asked again until they answer.
  const bookedStops = useMemo(() => fallbackStops.map(({ location }) => location), [fallbackStops]);
  // Not while a ride has the screen: it asks for its own.
  const formShown = useRideStore((s) => s.flowStep === 'idle' || s.flowStep === 'selecting') && !requestSuccess;
  const bookingRoute = useRoutePolyline(formShown ? pickup : null, dropoff, bookedStops, routeService, selectedEstimate);
  const routeCoords = useMemo(
    () => (bookingRoute.coordinates ?? []).map((p) => [p.latitude, p.longitude] as [number, number]),
    [bookingRoute.coordinates],
  );

  // The position of the browser can answer minutes later. It is for the origin of when it was asked: not for one
  // chosen since (TG-8), nor for the text the rider is writing. `changes` grows with each of them.
  const origin = useRef({ pickup, changes: 0 });
  if (origin.current.pickup !== pickup) origin.current = { pickup, changes: origin.current.changes + 1 };

  // Auto-geolocation on first load
  useEffect(() => {
    if (geoAttemptedRef.current || pickup) return;
    geoAttemptedRef.current = true;
    if (typeof navigator === 'undefined' || !navigator.geolocation) return;
    const before = origin.current.changes;
    navigator.geolocation.getCurrentPosition(
      async (pos) => {
        const loc = { latitude: pos.coords.latitude, longitude: pos.coords.longitude };
        let address = 'Mi ubicación';
        try {
          const result = await reverseGeocode(loc.latitude, loc.longitude);
          if (result) address = result;
        } catch { /* fallback */ }
        if (origin.current.changes === before) {
          handleSetPickup({ address, latitude: loc.latitude, longitude: loc.longitude });
          // Fly map to user's location at street-level zoom
          mapViewRef.current?.flyTo(loc.longitude, loc.latitude, 16);
        }
      },
      () => { /* silently fail — user can manually enter */ },
      { enableHighAccuracy: true, timeout: 10000 },
    );
  }, []);

  // Reverse geocode map center when panning (400ms debounce)
  // Supabase lookup is instant (~5-10ms), Overpass fallback if needed
  const handleCenterChanged = useCallback((center: { lng: number; lat: number }) => {
    setMapCenter(center);
    if (selectionStep === 'done') {
      setCenterAddress(null);
      return;
    }
    setCenterAddressLoading(true);
    if (centerDebounceRef.current) clearTimeout(centerDebounceRef.current);
    stopCenterGeocode.current?.();
    centerDebounceRef.current = setTimeout(() => {
      const show = (address: string) => {
        setCenterAddress(address);
        setCenterAddressLoading(false);
      };
      stopCenterGeocode.current = askUntilAnswered(
        () => reverseGeocode(center.lat, center.lng),
        show,
        // The point can be confirmed without its address, as on the phone; the address is asked again (TG-8).
        () => show(`${center.lat.toFixed(5)}, ${center.lng.toFixed(5)}`),
      );
    }, 400);
  }, [selectionStep]);

  // Confirm center pin location as pickup or dropoff
  const handleConfirmCenter = useCallback(() => {
    if (!mapCenter || !centerAddress) return;
    const result = {
      address: centerAddress,
      latitude: mapCenter.lat,
      longitude: mapCenter.lng,
    };
    if (selectionStep === 'pickup') {
      handleSetPickup(result);
    } else if (selectionStep === 'dropoff') {
      handleSetDropoff(result);
    }
  }, [mapCenter, centerAddress, selectionStep]);

  // Auto-fetch estimates when both locations set
  const handleEstimateAll = useCallback(async () => {
    if (!pickup || !dropoff) return;
    const generation = estimateGeneration.current;
    const routeAtStart = `${pickup.latitude},${pickup.longitude}|${dropoff.latitude},${dropoff.longitude}`;
    // Moto Deportiva is priced only while it can be requested.
    const withMoto = isMotoDeportivaRequestable();
    // The same route, hour, form and services already asking: wait for that answer. Anything else asks
    // now, a Moto Deportiva that became available meanwhile included (R3).
    const requestKey = `${routeAtStart}#${generation}#${scheduleKey}#${withMoto}`;
    if (estimateInFlightKeyRef.current === requestKey) return;
    const request = ++estimateRequestRef.current;
    estimateInFlightKeyRef.current = requestKey;
    setEstimateLoading(true);
    setAllEstimates({});
    const serviceTypes: ServiceTypeSlug[] = ['triciclo_basico', 'moto_standard', 'auto_standard', 'auto_confort'];
    if (withMoto) serviceTypes.splice(2, 0, 'moto_deportiva');
    try {
      const results = await Promise.allSettled(
        serviceTypes.map((st) =>
          rideService.getLocalFareEstimate({
            pickup_lat: pickup.latitude,
            pickup_lng: pickup.longitude,
            dropoff_lat: dropoff.latitude,
            dropoff_lng: dropoff.longitude,
            service_type: st,
            scheduled_at: scheduledIso,
            waypoints: fallbackStopPoints,
          }),
        ),
      );
      const estimates: Record<string, any> = {};
      const unread: string[] = [];
      serviceTypes.forEach((st, i) => {
        // Guard: `results[i]` is typed as possibly undefined under
        // noUncheckedIndexedAccess. Also narrow `r.value` access to the
        // fulfilled branch so TS sees `PromiseFulfilledResult<FareEstimate>`.
        const r = results[i];
        if (!r) { estimates[st] = null; return; }
        estimates[st] = r.status === 'fulfilled' ? r.value : null;
        if (r.status === 'rejected' && !isServiceNotPricedError(r.reason) && !isRideTooFarError(r.reason)) unread.push(st);
      });
      // Another hour was chosen meanwhile, or another booking took the form: these are
      // the prices of the old one. An empty set asks again (the effect on allEstimates below).
      // A newer request, or another route on screen (cleared, replaced, swapped, picked on the map):
      // these are the prices of a route that is gone (B1).
      if (estimateRequestRef.current !== request || routeKeyRef.current !== routeAtStart) return;
      if (estimateGeneration.current === generation) {
        setUnreadPrices(unread);
        setAllEstimates(scheduleKeyRef.current === scheduleKey ? estimates : {});
      }
    } catch { /* silent */ } finally {
      if (estimateRequestRef.current === request) {
        estimateInFlightKeyRef.current = null;
        setEstimateLoading(false);
      }
    }
  }, [pickup, dropoff, scheduledIso, scheduleKey, fallbackStopPoints]);

  // No route on screen: nothing is loading, and the request in flight is retired.
  useEffect(() => {
    if (routeKey) return;
    estimateRequestRef.current += 1;
    estimateInFlightKeyRef.current = null;
    setEstimateLoading(false);
  }, [routeKey]);

  useEffect(() => {
    if (pickup && dropoff && Object.keys(allEstimates).length === 0) {
      void handleEstimateAll();
    }
  }, [pickup, dropoff, allEstimates, estimateLoading, handleEstimateAll]);

  // Moto Deportiva: re-estimate when it becomes requestable, so its price appears.
  const prevMotoRequestableRef = useRef(motoCard.requestable);
  useEffect(() => {
    if (!prevMotoRequestableRef.current && motoCard.requestable && pickup && dropoff) setAllEstimates({});
    prevMotoRequestableRef.current = motoCard.requestable;
  }, [motoCard.requestable]);
  const onNotifyMotoDeportiva = async () => {
    try { await setMotoWaitlist(true); } catch { /* best effort */ }
  };

  // Promo code handler
  const handleApplyPromo = async () => {
    const code = promoCode.trim();
    if (!code || !selectedEstimate) return;
    const req = ++promoReqRef.current;
    setPromoValidating(true);
    setPromoResult(null);
    try {
      const result = await rideService.validatePromoCode({
        code,
        userId: user?.id || '',
        fareAmount: discountableFare,
      });
      if (req !== promoReqRef.current) return;
      if (result.valid && result.promotion) {
        setPromoResult({ valid: true, promoId: result.promotion.id, discount: result.discountAmount });
        // The price on screen is another one now: a ride confirmed before is not sent without the discount.
        confirmRevisionRef.current += 1;
      } else {
        const msgs: Record<string, string> = {
          invalid: t('ride.promo_error_invalid', { defaultValue: 'Código no válido' }),
          expired: t('ride.promo_error_expired', { defaultValue: 'Código expirado' }),
          max_uses: t('ride.promo_error_max_uses', { defaultValue: 'Código agotado' }),
          already_used: t('ride.promo_error_already_used', { defaultValue: 'Ya usaste este código' }),
          first_ride_only: t('ride.promo_error_first_ride', { defaultValue: 'Solo válido para tu primer viaje' }),
          phone_required: t('ride.promo_error_phone_required', { defaultValue: 'Confirma tu teléfono para usar códigos de promoción' }),
        };
        setPromoResult({ valid: false, discount: 0, error: msgs[result.error || 'invalid'] || t('ride.promo_error_invalid', { defaultValue: 'Código no válido' }) });
      }
    } catch {
      if (req === promoReqRef.current) {
        setPromoResult({
          valid: false,
          discount: 0,
          error: t('ride.promo_error_generic', { defaultValue: 'Error al validar código' }),
        });
      }
    } finally {
      if (req === promoReqRef.current) setPromoValidating(false);
    }
  };

  const guestRidesEnabled = useRideStore((state) => state.guestRidesEnabled);
  const trackingSlots = useRideStore((state) => state.trackingRideSlots);
  const [guest, setGuest] = useState<GuestRideContact | null>(null);
  const [fallbackGuestRequired, setFallbackGuestRequired] = useState(false);
  const showGuestRideForm = (guestRidesEnabled || fallbackGuestRequired) && allowsGuestRide({
    cargo: serviceType === 'mensajeria' || serviceType === 'triciclo_cargo',
    scheduled: isScheduled,
    paymentMethod,
  });
  useEffect(() => { if (!showGuestRideForm) setGuest(null); }, [showGuestRideForm]);
  // Who travels, or who receives the package: part of what is confirmed too (cycle 3, R1).
  const peopleKey = JSON.stringify([
    showGuestRideForm ? guest : null, deliveryName, deliveryPhone, deliveryCategory, deliveryInstructions, clientAccompanies,
  ]);
  const peopleKeyRef = useRef(peopleKey);
  peopleKeyRef.current = peopleKey;
  useEffect(() => {
    setGuest(null);
    setFallbackGuestRequired(false);
    setFallbackStops([]);
    bookedRoutesRef.current = {};
    pausedWebBookingRef.current = null;
    restoredPromoRef.current = null;
  }, [user?.id]);

  // Request ride handler
  const handleRequest = async () => {
    const contact = showGuestRideForm ? guest : null;
    const problem = fallbackGuestRequired && !contact ? 'invalid_name' : contact && guestRideContactError(contact);
    if (problem) {
      setError(t(problem === 'invalid_name' ? 'guest_ride.invalid_name' : 'guest_ride.invalid_phone'));
      return;
    }
    if (!pickup || !dropoff || !selectedEstimate) return;

    // Validate TriciCoin balance
    if (paymentMethod === 'tricicoin') {
      const requiredAmount = selectedEstimate.estimated_fare_trc ?? selectedEstimate.estimated_fare_cup;
      // UX/bugfix: this used to reference `walletBalance`, which only
      // exists inside NativeHomeScreen / IdleView. In WebHomeScreen
      // the balance state is called `balance` (line 581). The mismatch
      // was a runtime ReferenceError hidden behind the TriciCoin
      // payment branch — any rider picking TriciCoin on web would crash
      // the Solicitar flow silently. Align to the real state.
      if (balance < requiredAmount) {
        router.push('/(tabs)/wallet');
        return;
      }
    }

    if (serviceType === 'mensajeria') {
      if (!deliveryName.trim()) {
        setError(t('delivery.web_recipient_required', { defaultValue: 'Ingresa el nombre del destinatario' }));
        return;
      }
      if (!deliveryPhone.trim() || !/^\+?[\d\s-]{6,}$/.test(deliveryPhone.trim())) {
        setError(t('delivery.web_phone_required', { defaultValue: 'Ingresa un teléfono válido' }));
        return;
      }
    }
    if (isScheduled) {
      const problem = scheduleProblem(scheduleFromField(scheduleDate), serverNowMs());
      if (problem) { setError(t(`common:schedule.${problem}`, { defaultValue: SCHEDULE_PROBLEM_TEXT[problem] })); return; }
    }
    setIsRequesting(true);
    setError(null);
    // B1: the panel stays open while the price is asked again and the ride is sent. A trip or an hour
    // changed or cleared meanwhile (also one that came back), or a form taken by another booking, is not
    // the one that was confirmed: nothing is sent and the rider confirms again.
    const generation = estimateGeneration.current;
    const revision = confirmRevisionRef.current;
    // Cycle 3 (B1): the round of prices it was confirmed with. A new one for the same trip (a Moto
    // Deportiva that became available) may have taken the price away.
    const round = estimateRequestRef.current;
    const stillConfirmed = () => {
      const sameTrip = confirmRevisionRef.current === revision && estimateGeneration.current === generation
        && peopleKeyRef.current === peopleKey;
      if (sameTrip && estimateRequestRef.current === round) return true;
      setError(scheduleKeyRef.current !== scheduleKey
        ? t('common:schedule.changed_confirm_again', { defaultValue: 'Cambiaste la hora del viaje. Revisa y confirma de nuevo.' })
        : sameTrip
          ? t('home.web_prices_changed', { defaultValue: 'Los precios se actualizaron. Revisa y confirma de nuevo.' })
          : t('home.web_booking_changed', { defaultValue: 'Cambiaste el viaje. Revisa y confirma de nuevo.' }));
      return false;
    };
    try {
      const activeSlug = serviceType === 'mensajeria' ? deliveryVehicle : serviceType;
      // Re-estimate to catch pricing changes
      let freshEstimate = selectedEstimate;
      try {
        const reEstimated = await rideService.getLocalFareEstimate({
          service_type: activeSlug,
          pickup_lat: pickup.latitude,
          pickup_lng: pickup.longitude,
          dropoff_lat: dropoff.latitude,
          dropoff_lng: dropoff.longitude,
          scheduled_at: scheduledIso,
          waypoints: fallbackStopPoints,
        });
        // TG-90: the hour (or "Programar viaje") changed while this price was asked: it is not the
        // price of what is on screen, and the booking waits for a new confirm.
        if (!stillConfirmed()) return;
        setAllEstimates((prev) => ({ ...prev, [activeSlug]: reEstimated }));
        freshEstimate = estimateForRideMode(reEstimated, serviceType === 'mensajeria') ?? reEstimated;
        const oldFare = selectedEstimate.estimated_fare_cup;
        const newFare = freshEstimate.estimated_fare_cup;
        if (oldFare > 0 && Math.abs(newFare - oldFare) / oldFare > 0.05) {
          setError(
            t('home.web_price_updated', {
              defaultValue: 'El precio se actualizó a {{amount}} CUP. Revisa y confirma de nuevo.',
              amount: newFare.toLocaleString(),
            }),
          );
          setIsRequesting(false);
          return;
        }
      } catch (err) {
        if (!stillConfirmed()) return;
        // Cycle 3 (B2): the service has no price any more. As in a round without it: it stays chosen,
        // says «No disponible» with the reason on the fare line, and nothing is sent.
        if (isServiceNotPricedError(err) || isRideTooFarError(err)) {
          setAllEstimates((prev) => ({ ...prev, [activeSlug]: null }));
          return;
        }
        // A passing failure (network, server) says nothing about the price: the ride goes with the one the
        // rider confirmed a moment ago, as before.
      }
      if (!stillConfirmed()) return;

      let keptEarlierBooking = false;
      const ride = await rideService.createRide({
        ...guestRideFields(contact),
        service_type: activeSlug,
        payment_method: paymentMethod,
        // Only meaningful for 'mixed'; the completion RPCs multiply the fare
        // by COALESCE(wallet_ratio, 0), so omitting it on a mixed ride
        // charges the whole thing in cash. The other methods ignore it
        // server-side. Same shape as useRide.confirmRide.
        wallet_ratio: paymentMethod === 'mixed' ? walletRatio : undefined,
        pickup_latitude: pickup.latitude,
        pickup_longitude: pickup.longitude,
        // 00544/00546: 'Origen'/'Destino' are UI placeholders, not addresses —
        // sending them left the driver with an offer he could not judge. Send
        // coordinates instead; the server backstop resolves them with a wider
        // radius than the client can.
        pickup_address: pickupAddress && !isPlaceholderAddress(pickupAddress)
          ? pickupAddress
          : `${pickup.latitude.toFixed(5)}, ${pickup.longitude.toFixed(5)}`,
        dropoff_latitude: dropoff.latitude,
        dropoff_longitude: dropoff.longitude,
        dropoff_address: dropoffAddress && !isPlaceholderAddress(dropoffAddress)
          ? dropoffAddress
          : `${dropoff.latitude.toFixed(5)}, ${dropoff.longitude.toFixed(5)}`,
        estimated_fare_cup: freshEstimate.estimated_fare_cup,
        estimated_distance_m: freshEstimate.estimated_distance_m,
        estimated_duration_s: freshEstimate.estimated_duration_s,
        stops_surcharge_cup: freshEstimate.stops_surcharge_cup,
        waypoints: fallbackStops.length > 0 ? fallbackStops.map((stop, index) => ({
          sort_order: index + 1,
          latitude: stop.location.latitude,
          longitude: stop.location.longitude,
          address: stop.address,
        })) : undefined,
        // BUG-fare-audit B1/L2: pasar el breakdown del estimate snapshot
        // (mismo patrón que useRide.confirmRide). createRide lo persiste
        // en `ride_pricing_snapshots` y el RPC lo lee al cobrar.
        base_fare_cup: freshEstimate.base_fare_cup,
        per_km_rate_cup: freshEstimate.per_km_rate_cup,
        per_minute_rate_cup: freshEstimate.per_minute_rate_cup,
        // BUG-fare-audit-followup Cambio 3: ver useRide.ts:609 para contexto.
        min_fare_cup: freshEstimate.min_fare_cup,
        surge_multiplier: freshEstimate.surge_multiplier,
        pricing_rule_id: freshEstimate.pricing_rule_id || undefined,
        ...(scheduledIso && { scheduled_at: scheduledIso }),
        ...(promoResult?.valid && promoResult.promoId && { promo_code_id: promoResult.promoId, discount_amount_cup: promoResult.discount }),
        ...(serviceType === 'mensajeria' && {
          ride_mode: 'cargo' as const,
          delivery_details: {
            recipient_name: deliveryName,
            recipient_phone: deliveryPhone,
            package_description: 'Paquete',
            package_category: deliveryCategory,
            special_instructions: deliveryInstructions || null,
            client_accompanies: clientAccompanies,
            delivery_vehicle_type: deliveryVehicle,
          },
        }),
      }, {
        recoverResponse: guestRidesEnabled,
        expectedCustomerId: guestRidesEnabled ? user?.id : undefined,
        // createRide still awaits GoTrue (and maybe a missing RPC) before it writes: a schedule
        // changed meanwhile sends nothing and the rider confirms again (cross-review pr1434-tg90-v6, B1).
        stillConfirmed,
        onEarlierBookingKept: () => { keptEarlierBooking = true; },
      });
      // Store the ride and subscribe to realtime updates so status changes propagate
      if (useAuthStore.getState().user?.id !== user?.id) return;
      // A ride for later is in "Viajes" until its search opens (TG-86).
      if (scheduledIso) {
        const restoreBooking = pausedWebBookingRef.current;
        pausedWebBookingRef.current = null;
        if (restoreBooking) restoreBooking();
        else {
          setIsScheduled(false);
          setScheduleDate('');
        }
        // The ride in "Viajes" is the one of the first try, with its discount (TG-84): say so, as the app does.
        if (keptEarlierBooking) {
          Toast.show({
            type: 'success',
            text1: t('common:schedule.done_title'),
            text2: t('common:schedule.kept_first_msg', { when: formatScheduledAt(scheduledIso, i18n.language) }),
            visibilityTime: 6000,
          });
        }
        router.push('/(tabs)/rides');
        return;
      }
      // The searching panel draws the route of the ride this form booked (TG-10 review v6, B1).
      bookedRoutesRef.current[ride.id] = { pickup, dropoff, guest: contact };
      useRideStore.getState().setActiveRide(ride);
      // The booking is sent: no paused form is left to resume, with guest rides on or with two rides
      // followed (TG-10 review v6, R1).
      const restorePausedBooking = pausedWebBookingRef.current;
      pausedWebBookingRef.current = null;
      if (restorePausedBooking) restorePausedBooking();
      else {
        if (guestRidesEnabled || useRideStore.getState().trackingRideSlots) {
          useRideStore.setState({ bookingStep: null });
          if (fallbackStops.length > 0) {
            estimateGeneration.current += 1;
            setFallbackStops([]);
            setAllEstimates({});
          }
        }
        if (guestRidesEnabled || fallbackGuestRequired) setGuest(null);
      }
      setFallbackGuestRequired(false);
      // A lost answer can bring back a ride that already moved on: it opens where it is, a completed
      // one on its rating and a canceled one closed, never on the search (TG-10 review v6, B2).
      if (guestRidesEnabled && ride.status !== 'searching') {
        useRideStore.getState().updateRideFromRealtime(ride);
        if (['completed', 'canceled', 'disputed'].includes(ride.status)) return;
      } else useRideStore.getState().setFlowStep('searching');

      // Subscribe to ride updates for status transitions (searching → accepted → etc)
      const channel = rideService.subscribeToRide(ride.id, (updated) => {
        useRideStore.getState().updateRideFromRealtime(updated);
      });
      // Store channel ref for cleanup (best-effort — cleanup on unmount handled by useRideInit)
      (window as any).__tricigo_web_ride_channel = channel;

      setRequestSuccess(true);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if ((err as { code?: string } | null)?.code === 'BOOKING_CHANGED') {
        // Nothing was sent; stillConfirmed already asked the rider to confirm again.
      } else if ((err as { code?: string } | null)?.code === 'GUEST_RIDES_DISABLED') {
        setError(t('guest_ride.unavailable'));
      } else if (guestRidesEnabled && msg.includes('customer_has_active_ride') && user?.id) {
        const existing = await rideService.getActiveRideInSlot(user.id, !!contact).catch(() => null);
        if (existing && useAuthStore.getState().user?.id === user.id) {
          const store = useRideStore.getState();
          store.setActiveRide(existing);
          store.selectRide(existing.id);
        } else setError(t('guest_ride.slot_busy'));
      } else if ((err as { code?: string } | null)?.code === 'MOTO_DEPORTIVA_UNAVAILABLE') {
        setError(msg);
        void motoDeportivaService.getStatus().then((st) => useMotoDeportivaStore.getState().setStatus(st));
      } else if ((err as { code?: string } | null)?.code === 'DELIVERY_DETAILS_INVALID') {
        setError(deliveryDetailsErrorText(err, (key, options) => t(key, options)));
      } else if ((err as { code?: string } | null)?.code === 'CITY_NOT_ACTIVE') {
        setError(t('common:errors.city_not_active', { defaultValue: 'Todavía no hay viajes en esta ciudad.' }));
      } else if (isNetworkError(err)) setError(getErrorMessage(err));
      else if (msg.includes('Not authenticated')) setError(t('home.web_sign_in_required', { defaultValue: 'Debes iniciar sesión.' }));
      else if (msg.includes('outside the service area')) {
        setError(t('home.web_outside_area', { defaultValue: 'Ubicación fuera del área de servicio.' }));
      }
      else setError(`Error: ${msg}`);
    } finally {
      setIsRequesting(false);
    }
  };

  // Pickup/dropoff handlers
  // B2 (TG-100): a point goes with its ✕ and with the first edit of its text, and its prices with it.
  const dropPickup = () => { setPickup(null); setPickupAddress(''); setAllEstimates({}); setSelectionStep('pickup'); };
  const dropDropoff = () => { setDropoff(null); setDropoffAddress(''); setAllEstimates({}); setSelectionStep('dropoff'); };

  const handleSetPickup = (result: { address: string; latitude: number; longitude: number }) => {
    setPickup({ latitude: result.latitude, longitude: result.longitude, address: result.address });
    setPickupAddress(result.address);
    setAllEstimates({});
    setSelectionStep('dropoff');
    setCenterAddress(null);
    mapViewRef.current?.flyTo(result.longitude, result.latitude, 16);
    setTimeout(() => dropoffInputRef.current?.focus(), 100);
  };

  const handleSetDropoff = (result: { address: string; latitude: number; longitude: number }) => {
    setDropoff({ latitude: result.latitude, longitude: result.longitude, address: result.address });
    setDropoffAddress(result.address);
    setAllEstimates({});
    setSelectionStep('done');
    setCenterAddress(null);
    mapViewRef.current?.flyTo(result.longitude, result.latitude, 16);
  };

  const handleSwap = () => {
    const tmpP = pickup;
    const tmpPA = pickupAddress;
    setPickup(dropoff);
    setPickupAddress(dropoffAddress);
    setDropoff(tmpP);
    setDropoffAddress(tmpPA);
    setAllEstimates({});
  };

  const handleReset = () => {
    estimateGeneration.current += 1;
    setFallbackStops([]);
    setPickup(null);
    setDropoff(null);
    setPickupAddress('');
    setDropoffAddress('');
    setSelectionStep('pickup');
    setAllEstimates({});
    setError(null);
    setRequestSuccess(false);
  };

  // A cancel answered "already closed" may hide a ride that completed: it goes to the rides to rate,
  // the other ride stays, and a failed read keeps the ride on screen (TG-10 review v7, B2).
  const settleClosedWebRide = async (rideId: string): Promise<'completed' | 'closed' | 'unknown'> => {
    const final = await rideService.getRideWithDriver(rideId).catch(() => undefined);
    if (useAuthStore.getState().user?.id !== user?.id || final === undefined) return 'unknown';
    if (final?.status !== 'completed') return 'closed';
    const state = useRideStore.getState();
    const active = { ...state.activeRidesById };
    delete active[rideId];
    state.replaceActiveRides(active);
    state.queueRideReview(final);
    if (state.selectedRideId === rideId) {
      state.updateRideFromRealtime(final);
      state.setRideWithDriver(final);
    }
    return 'completed';
  };

  // Moto Deportiva fallback: cancel (free while searching) and go back to the
  // selection with the same trip and the regular moto preselected.
  const handleCancelWebSearch = async () => {
    if (!trackingSlots && !guestRidesEnabled) {
      handleReset();
      return;
    }
    if (!displayedRide) return;
    const { id, status, driver_id, driver_redispatch_at } = displayedRide;
    try {
      await rideService.cancelRide(id, user?.id, 'rider_canceled', {
        status, driver_id, driver_redispatch_at: driver_redispatch_at ?? null,
      });
    } catch (err) {
      if ((err as { code?: string } | null)?.code === 'RIDE_CANCEL_VERSION_CHANGED') {
        const fresh = await rideService.getRideById(id, user?.id).catch(() => null);
        if (fresh) useRideStore.getState().updateRideFromRealtime(fresh);
        return;
      }
      // The searching panel has no error area (setError only shows in the form): tell the rider with
      // the same alert as the Moto fallback (TG-10 review v13, R1).
      if ((err as { code?: string } | null)?.code !== 'RIDE_ALREADY_CLOSED') {
        window.alert(t('home.web_cancel_failed'));
        return;
      }
      const settled = await settleClosedWebRide(id);
      if (settled === 'unknown') {
        if (useAuthStore.getState().user?.id === user?.id) window.alert(t('home.web_cancel_failed'));
        return;
      }
      if (settled === 'completed') return;
    }
    if (useAuthStore.getState().user?.id !== user?.id) return;
    const store = useRideStore.getState();
    store.dismissRide(id);
    if (!store.bookingStep) handleReset();
  };

  const handleSwitchToMoto = async () => {
    const displayed = displayedRide;
    const rideId = displayed?.id;
    const booked = rideId ? bookedRoutesRef.current[rideId] : undefined;
    let stops: Waypoint[] = [];
    try {
      if (displayed) stops = await rideService.getRideWaypoints(displayed.id);
    } catch {
      window.alert(t('home.web_cancel_failed', {
        defaultValue: 'No se pudo cancelar el viaje. Verifica tu conexión e intenta de nuevo.',
      }));
      return;
    }
    if (useAuthStore.getState().user?.id !== user?.id) return;
    try {
      if (displayed) await rideService.cancelRide(displayed.id, user?.id, 'moto_deportiva_fallback', {
        status: displayed.status, driver_id: displayed.driver_id,
        driver_redispatch_at: displayed.driver_redispatch_at ?? null,
      });
    } catch (err) {
      if ((err as { code?: string } | null)?.code === 'RIDE_CANCEL_VERSION_CHANGED') {
        const fresh = user?.id && rideId ? await rideService.getRideById(rideId, user.id).catch(() => null) : null;
        if (fresh) useRideStore.getState().updateRideFromRealtime(fresh);
        return;
      }
      // Already closed server-side is fine; any other failure keeps the search on screen.
      if ((err as { code?: string } | null)?.code !== 'RIDE_ALREADY_CLOSED') {
        window.alert(
          t('home.web_cancel_failed', {
            defaultValue: 'No se pudo cancelar el viaje. Verifica tu conexión e intenta de nuevo.',
          }),
        );
        return;
      }
      // With several rides, one that completed goes to its rating instead (TG-10 review v7, B2).
      if ((trackingSlots || guestRidesEnabled) && rideId) {
        const settled = await settleClosedWebRide(rideId);
        if (settled === 'unknown') {
          window.alert(t('home.web_cancel_failed', {
            defaultValue: 'No se pudo cancelar el viaje. Verifica tu conexión e intenta de nuevo.',
          }));
          return;
        }
        if (settled === 'completed') return;
      }
    }
    if (useAuthStore.getState().user?.id !== user?.id) return;
    const store = useRideStore.getState();
    // Rebuild from the selected ride, never the unrelated form (TG-10 review v9, B2/B3).
    // The insert response may lack coordinates; its per-ID cache still owns the original route.
    if (displayed) {
      if ((store.bookingStep || (!requestSuccess && (pickup || dropoff))) && !pausedWebBookingRef.current) {
        if (!store.bookingStep) useRideStore.setState({ bookingStep: 'selecting' });
        pausedWebBookingRef.current = () => {
          estimateGeneration.current += 1;
          setFallbackStops([]);
          setPickup(pickup); setDropoff(dropoff);
          setPickupAddress(pickupAddress); setDropoffAddress(dropoffAddress);
          setSelectionStep(selectionStep);
          setServiceType(serviceType); setAllEstimates(allEstimates); setGuest(guest);
          setPaymentMethod(paymentMethod); setIsScheduled(isScheduled); setScheduleDate(scheduleDate);
          restoredPromoRef.current = { serviceType, result: promoResult };
          setPromoCode(promoCode); setPromoResult(promoResult);
        };
      }
      setPickup(knownPoint(displayed.pickup_location) ?? booked?.pickup ?? null);
      setDropoff(knownPoint(displayed.dropoff_location) ?? booked?.dropoff ?? null);
      setPickupAddress(displayed.pickup_address ?? '');
      setDropoffAddress(displayed.dropoff_address ?? '');
      setSelectionStep('done');
      const forGuest = displayed.requester_rides_along === false;
      setFallbackGuestRequired(forGuest);
      setFallbackStops([...stops].sort((a, b) => a.sort_order - b.sort_order));
      setGuest(forGuest ? booked?.guest ?? { name: '', phone: '' } : null);
      setPaymentMethod(displayed.payment_method === 'tricicoin' ? 'tricicoin' : 'cash');
      setIsScheduled(false); setScheduleDate('');
      setPromoCode(''); setPromoResult(null);
    }
    if ((trackingSlots || guestRidesEnabled) && rideId) {
      store.dismissRide(rideId);
      if (pausedWebBookingRef.current) {
        store.setActiveRide(null);
        useRideStore.setState({ flowStep: 'selecting' });
      } else store.resumeBooking();
    } else store.resetAll();
    setRequestSuccess(false);
    setServiceType('moto_standard');
    // A quote for the form that was just replaced cannot price the fallback.
    estimateGeneration.current += 1;
    setAllEstimates({});
    setError(null);
  };

  const handleUseMyLocation = () => {
    if (!navigator.geolocation) return;
    const before = origin.current.changes;
    navigator.geolocation.getCurrentPosition(
      async (pos) => {
        const loc = { latitude: pos.coords.latitude, longitude: pos.coords.longitude };
        let address = 'Mi ubicación';
        try {
          const result = await reverseGeocode(loc.latitude, loc.longitude);
          if (result) address = result;
        } catch { /* fallback */ }
        if (origin.current.changes !== before) return;
        handleSetPickup({ address, latitude: loc.latitude, longitude: loc.longitude });
      },
      () => setError(t('ride.location_error', { defaultValue: 'No se pudo obtener tu ubicación' })),
      { enableHighAccuracy: true, timeout: 10000 },
    );
  };

  // Format CUP helper
  const fmtCUP = (cup: number) => `${Math.round(cup).toLocaleString('es-CU')} CUP`;
  const fmtPrice = (cupAmount: number, trcAmount?: number) =>
    paymentMethod === 'tricicoin' ? formatTRC(trcAmount ?? cupAmount) : fmtCUP(cupAmount);

  // ── Phase 5: Web active ride view ──
  const flowStep = useRideStore((s) => s.flowStep);
  const displayedRide = useRideStore((s) => s.activeRide);
  const activeRideId = displayedRide?.id;
  // Released and taken by another driver, the ride starts its screen again, as on the phone.
  const assignmentKey = `${activeRideId ?? ''}:${displayedRide?.driver_id ?? ''}`;
  const activeRideServiceType = useRideStore((s) => s.activeRide?.service_type);

  // Keep the search alive server-side.
  //
  // `cleanup_orphan_searching_rides` (cron, every minute) cancels any ride
  // still `searching` whose `searching_seen_at` is older than
  // `searching_abandon_seconds` (180s by default) — it reads that column as
  // "is the rider still watching?". The only thing that refreshes it is
  // `touchSearchingRide`, and on native that call lives inside the polling
  // loop in `useRideActions`. This screen is the ONLY thing rendered when
  // Platform.OS === 'web' (see HomeScreen at the bottom of this file), and
  // the three components that call `useRideActions` — IdleView, SelectingView
  // and SearchingView — are all native-only. So nothing ever beat
  // here, and a ride requested from the web was auto-canceled with
  // `cancellation_reason = 'searching_abandoned'` about three minutes in,
  // while the rider sat watching a search that the server had already given
  // up on.
  //
  // Mirrors apps/web/src/hooks/useSearchingRide.ts, including its 10s period
  // (18x headroom against the 180s threshold). Fire-and-forget:
  // touchSearchingRide swallows its own errors, and a missed beat only costs
  // us one of many before the threshold.
  useEffect(() => {
    if (trackingSlots || flowStep !== 'searching' || !activeRideId) return;
    rideService.touchSearchingRide(activeRideId).catch(() => {});
    const heartbeat = setInterval(() => {
      rideService.touchSearchingRide(activeRideId).catch(() => {});
    }, 10_000);
    return () => clearInterval(heartbeat);
  }, [flowStep, activeRideId, trackingSlots]);

  // The rating needs the driver of the finished ride on screen (TG-10 review v7, B1).
  useEffect(() => {
    if (flowStep !== 'completed' || !(trackingSlots || guestRidesEnabled) || !activeRideId) return;
    const { activeRide: shown, rideWithDriver: loaded } = useRideStore.getState();
    if (!shown?.driver_id || loaded?.id === shown.id) return;
    let live = true;
    void rideService.getRideWithDriver(shown.id).then((detail) => {
      if (live && detail) useRideStore.getState().setRideWithDriver(detail);
    }).catch(() => { /* the ride watcher retries */ });
    return () => { live = false; };
  }, [flowStep, activeRideId, trackingSlots, guestRidesEnabled]);

  // Reset requestSuccess when ride completes or is canceled
  useEffect(() => {
    if (requestSuccess && (flowStep === 'completed' || flowStep === 'idle' || ((trackingSlots || guestRidesEnabled) && flowStep === 'selecting'))) {
      setRequestSuccess(false);
    }
  }, [flowStep, requestSuccess, guestRidesEnabled, trackingSlots]);

  // Show completed view (rating). With several rides a finished one is rated here, on the same
  // screen as on the phone, for the ride chosen (TG-10 review v7, B1).
  if (flowStep === 'completed') {
    if (trackingSlots || guestRidesEnabled) {
      return (
        <ScrollView style={{ flex: 1 }} contentContainerStyle={{ padding: 16 }} keyboardShouldPersistTaps="handled">
          <RideCompleteView key={activeRideId ?? undefined} />
        </ScrollView>
      );
    }
    return <WebActiveRideView key={assignmentKey} onReset={handleReset} />;
  }

  if (flowStep === 'active') {
    return <WebActiveRideView key={assignmentKey} onReset={handleReset} />;
  }

  // Success state — Premium searching UI
  if ((trackingSlots || guestRidesEnabled) && flowStep === 'searching' && displayedRide) {
    // With several rides the form may hold another booking, paused: the panel shows the ride the
    // cancel button cancels, never the form (TG-10 review v6, B1).
    const booked = bookedRoutesRef.current[displayedRide.id];
    return <WebSearchingState key={activeRideId}
      ride={displayedRide}
      pickup={knownPoint(displayedRide.pickup_location) ?? booked?.pickup ?? null}
      dropoff={knownPoint(displayedRide.dropoff_location) ?? booked?.dropoff ?? null}
      pickupAddress={displayedRide.pickup_address ?? ''}
      dropoffAddress={displayedRide.dropoff_address ?? ''}
      selectedEstimate={{
        estimated_fare_cup: riderExpectedFareCup(displayedRide),
        estimated_fare_trc: displayedRide.estimated_fare_trc ?? undefined,
        estimated_distance_m: displayedRide.estimated_distance_m,
        estimated_duration_s: displayedRide.estimated_duration_s,
      }}
      serviceType={displayedRide.service_type}
      onReset={handleCancelWebSearch}
      onSwitchToMoto={handleSwitchToMoto}
      font={font}
      paymentMethod={displayedRide.payment_method}
      isSplit={!!displayedRide.is_split}
    />;
  }
  if ((trackingSlots || guestRidesEnabled) ? flowStep === 'searching' : requestSuccess) {
    return <WebSearchingState key={activeRideId}
      ride={displayedRide}
      pickup={pickup}
      dropoff={dropoff}
      pickupAddress={pickupAddress}
      dropoffAddress={dropoffAddress}
      // The ride that was asked for: its fare has the discount taken off, as the payment on the phone (TG-109).
      selectedEstimate={selectedEstimate && displayedRide ? { ...selectedEstimate, estimated_fare_cup: riderExpectedFareCup(displayedRide) } : selectedEstimate}
      serviceType={activeRideServiceType ?? serviceType}
      onReset={handleCancelWebSearch}
      onSwitchToMoto={handleSwitchToMoto}
      font={font}
      paymentMethod={paymentMethod}
    />;
  }

  return (
    <View style={{ flex: 1, backgroundColor: c.bg }}>
      {/* TG-100: a DOM field paints its example text #9ca3af (Tailwind's base sheet), 2.5:1 on white.
          A plain field with an example text carries data-example-ink (lowContrastGreysGuard asks for it). */}
      <style dangerouslySetInnerHTML={{ __html: `[data-example-ink]::placeholder{color:${c.textMuted};opacity:1}` }} />
      <div style={{ display: 'flex', flexDirection: 'row', height: 'calc(100vh - 60px)', fontFamily: 'Montserrat, system-ui, sans-serif', background: c.bg }}>
        {/* ═══ LEFT SIDEBAR — Booking controls ═══ */}
        <div style={{
          width: 420, minWidth: 380, maxWidth: 460,
          display: 'flex', flexDirection: 'column',
          backgroundColor: c.panel, borderRight: `1px solid ${c.border}`,
          overflowY: 'auto',
        }}>
          <div style={{ padding: '24px 20px', flex: 1 }}>
            {/* Header */}
            <div style={{ marginBottom: 20 }}>
              <h2 style={{ fontSize: 22, fontWeight: 800, color: c.text, margin: 0 }}>
                {t('home.web_request_title', { defaultValue: 'Solicita tu viaje' })}
              </h2>
              <p style={{ fontSize: 13, color: c.textMuted, margin: '4px 0 0' }}>
                {t('home.web_request_subtitle', { defaultValue: 'Selecciona origen y destino' })}
              </p>
            </div>

            {/* Address inputs */}
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10, marginBottom: 16 }}>
              <div style={{ position: 'relative', zIndex: 30 }}>
                <WebAddressInput
                  placeholder={t('home.web_pickup_placeholder', { defaultValue: 'Origen — ¿Dónde te recogemos?' })}
                  value={shownAddress(pickupAddress)}
                  onSelect={handleSetPickup}
                  onClear={dropPickup}
                  onEdit={() => { origin.current.changes += 1; if (pickup || pickupAddress) dropPickup(); }}
                  onFocus={() => setSelectionStep('pickup')}
                  icon={<View style={{ width: 12, height: 12, borderRadius: 6, backgroundColor: '#22c55e' }} />}
                  proximity={pickup}
                  autoFocus
                  savedLocations={savedLocations}
                  recentAddresses={recentAddresses}
                  onAddRecent={(a) => addRecentAddress(a.address, a.latitude, a.longitude)}
                />
              </div>

              {/* Swap button */}
              <div style={{ display: 'flex', justifyContent: 'center', margin: '-4px 0' }}>
                <Pressable onPress={handleSwap} accessibilityRole="button" accessibilityLabel={t('ride.swap_locations_a11y', { defaultValue: 'Intercambiar recogida y destino' })} style={{ width: 32, height: 32, borderRadius: 16, backgroundColor: c.surfaceAlt, alignItems: 'center', justifyContent: 'center' }}>
                  <Ionicons name="swap-vertical" size={18} color={c.textMuted} />
                </Pressable>
              </div>

              {fallbackStops.map((stop, index) => (
                <div key={stop.id} style={{ fontSize: 13, color: c.textMuted, paddingLeft: 12 }}>
                  {t('ride.stop_n', { n: index + 1, defaultValue: 'Parada {{n}}' })}{' · '}{shownAddress(stop.address)}
                </div>
              ))}

              <div style={{ position: 'relative', zIndex: 20 }}>
                <WebAddressInput
                  placeholder={t('home.web_dropoff_placeholder', { defaultValue: 'Destino — ¿A dónde vas?' })}
                  value={shownAddress(dropoffAddress)}
                  onSelect={handleSetDropoff}
                  onClear={dropDropoff}
                  onEdit={() => { if (dropoff || dropoffAddress) dropDropoff(); }}
                  onFocus={() => setSelectionStep('dropoff')}
                  icon={<View style={{ width: 12, height: 12, borderRadius: 6, backgroundColor: '#ef4444' }} />}
                  proximity={pickup}
                  inputRef={dropoffInputRef}
                  savedLocations={savedLocations}
                  recentAddresses={recentAddresses}
                  onAddRecent={(a) => addRecentAddress(a.address, a.latitude, a.longitude)}
                />
              </div>
              {/* UX: first-time users (no recent/saved addresses) see two
                   silent text inputs and don't realize they autocomplete.
                   The WebAddressInput's dropdown only opens after they start
                   typing OR if they have history — neither is obvious on
                   day 1. A one-liner caption below the pair tells them
                   typing a street or landmark will bring up suggestions,
                   and quietly disappears once they've taken their first
                   ride and the history-driven dropdown takes over. */}
              {(savedLocations?.length ?? 0) === 0 && (recentAddresses?.length ?? 0) === 0 && (
                <p style={{ fontSize: 11, color: c.textFaint, marginTop: -4, marginBottom: 0, paddingLeft: 2 }}>
                  💡{' '}
                  {t('home.web_search_hint', {
                    defaultValue: 'Escribe una calle, esquina o lugar conocido — verás sugerencias al tipear.',
                  })}
                </p>
              )}
            </div>

            {/* Use my location button */}
            <Pressable onPress={handleUseMyLocation} style={{ flexDirection: 'row', alignItems: 'center', paddingVertical: 10, marginBottom: 12 }}>
              <Ionicons name="locate" size={18} color={colors.brand.orange} />
              <Text style={{ fontSize: 13, color: c.accentText, fontWeight: '600', marginLeft: 8, ...font }}>
                {t('ride.use_my_location', { defaultValue: 'Usar mi ubicación' })}
              </Text>
            </Pressable>

            {/* Location summary badges */}
            {(pickup || dropoff) && (
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginBottom: 16 }}>
                {pickup && (
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6, padding: '6px 12px', borderRadius: 20, backgroundColor: 'rgba(34,197,94,0.1)', border: '1px solid rgba(34,197,94,0.2)' }}>
                    <div style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: '#22c55e' }} />
                    <span style={{ fontSize: 12, color: '#16a34a', fontWeight: 500, maxWidth: 160, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                      {shownAddress(pickupAddress) || t('common:web.address_origin', { defaultValue: 'Origen' })}
                    </span>
                  </div>
                )}
                {dropoff && (
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6, padding: '6px 12px', borderRadius: 20, backgroundColor: 'rgba(239,68,68,0.1)', border: '1px solid rgba(239,68,68,0.2)' }}>
                    <div style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: '#ef4444' }} />
                    <span style={{ fontSize: 12, color: '#dc2626', fontWeight: 500, maxWidth: 160, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                      {shownAddress(dropoffAddress) || t('common:web.address_destination', { defaultValue: 'Destino' })}
                    </span>
                  </div>
                )}
                {hasBothLocations && (
                  <button onClick={handleReset} type="button" style={{ padding: '6px 12px', borderRadius: 20, border: `1px solid ${c.border}`, backgroundColor: c.panel, fontSize: 12, color: c.textMuted, cursor: 'pointer' }}>
                    {t('home.web_clear', { defaultValue: 'Limpiar' })}
                  </button>
                )}
              </div>
            )}

            {/* Route info */}
            {bookingRoute.distanceM !== null && bookingRoute.durationS !== null && (
              <div style={{ display: 'flex', gap: 16, fontSize: 13, color: c.textMuted, marginBottom: 16, padding: '10px 14px', backgroundColor: c.surface, borderRadius: 10 }}>
                <span>📏 {(bookingRoute.distanceM / 1000).toFixed(1)} km</span>
                <span>⏱ {Math.round(bookingRoute.durationS / 60)} min</span>
              </div>
            )}

            {/* ═══ Service cards ═══ */}
            <div style={{ marginBottom: 16 }}>
              <p style={{ fontSize: 13, fontWeight: 600, color: c.textMuted, marginBottom: 8 }}>
                {t('home.web_choose_service', { defaultValue: 'Elige tu servicio' })}
              </p>
              {/* R1: no `pointerEvents: 'none'` here: a card ignores a click by itself (cannotChoose), and the
                  Moto Deportiva «Avísame» must take a tap before any route. */}
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                {WEB_SERVICES.filter((svc) => svc.slug !== 'moto_deportiva' || motoCard.visible || serviceType === svc.slug).map((svc) => {
                  const isMensajeria = svc.slug === 'mensajeria';
                  const motoLocked = svc.slug === 'moto_deportiva' && motoLockedReason !== null;
                  const est = isMensajeria ? estimateForRideMode(allEstimates[deliveryVehicle], true) : allEstimates[svc.slug];
                  const isSelected = serviceType === svc.slug;
                  // B1/B2: a price shows, and a card can be chosen, only with both points of the
                  // route on screen and an estimate for it. While it loads the card keeps its bar.
                  const isLoadingEst = hasBothLocations && estimateLoading && !est;
                  // TG-100 (Eduardo, #1578): a card that cannot be chosen (no
                  // route yet, no estimate for the route, or a Moto Deportiva
                  // that cannot be asked for) says so next to its name, ignores
                  // a click and has no link cursor. Not `disabled`: a disabled
                  // button swallows the click of the "Avísame" inside it.
                  const unavailable = motoLocked || !hasBothLocations || (!est && !isLoadingEst);
                  const cannotChoose = unavailable || isLoadingEst;
                  const unread = !motoLocked && anyPriceUnread && !est && unreadPrices.includes(isMensajeria ? deliveryVehicle : svc.slug);

                  // R1: a Moto Deportiva that cannot be asked for is never a choice, so it is a group, not a
                  // button: its «Avísame» is a real button inside it (a button inside a button is invalid HTML).
                  // The group is not `aria-disabled`: that would reach the «Avísame» too.
                  const CardTag = (motoLocked ? 'div' : 'button') as 'button';

                  return (
                    <CardTag
                      key={svc.slug}
                      type={motoLocked ? undefined : 'button'}
                      role={motoLocked ? 'group' : undefined}
                      aria-label={motoLocked ? t(svc.nameKey, { defaultValue: svc.defaultName }) : undefined}
                      onClick={() => { if (!cannotChoose) setServiceType(svc.slug); }}
                      aria-disabled={motoLocked ? undefined : cannotChoose}
                      title={!unavailable || !hasBothLocations || motoLocked
                        ? undefined
                        : unread
                        ? t('home.web_price_unread', { defaultValue: 'No pudimos calcular el precio. Revisa tu conexión y vuelve a intentarlo.' })
                        : t('home.web_service_unavailable_hint', { defaultValue: 'Este servicio no está disponible para el trayecto seleccionado' })}
                      style={{
                        display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between',
                        padding: '12px 14px', borderRadius: 12,
                        border: isSelected ? '2px solid ' + colors.brand.orange : `1px solid ${c.border}`,
                        background: isSelected ? c.cardSel : c.panel,
                        cursor: cannotChoose ? 'default' : 'pointer', textAlign: 'left', transition: 'all 0.15s',
                      }}
                    >
                      <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                        {/* TG-100: only the picture is dimmed when the card cannot be chosen; the text keeps 4.5:1. */}
                        <Image source={svc.img} style={{ width: 40, height: 40, opacity: unavailable ? 0.5 : 1 }} resizeMode="contain" />
                        <div>
                          <div style={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: 6 }}>
                            <div style={{ fontWeight: 600, fontSize: 14, color: c.text }}>
                              {t(svc.nameKey, { defaultValue: svc.defaultName })}
                            </div>
                            {unavailable && (
                              <span style={{ fontSize: 11, fontWeight: 600, color: c.textMuted, border: `1px solid ${c.border}`, borderRadius: 999, padding: '1px 8px' }}>
                                {unread
                                  ? t('home.web_no_price', { defaultValue: 'Sin precio' })
                                  : t('home.web_not_available', { defaultValue: 'No disponible' })}
                              </span>
                            )}
                          </div>
                          <div style={{ fontSize: 11, color: c.textFaint, marginTop: 2 }}>
                            {isMensajeria
                              ? t('delivery.price_by_vehicle', { defaultValue: 'Según vehículo' })
                              : t(svc.descKey, { defaultValue: svc.defaultDesc })}
                          </div>
                        </div>
                      </div>
                      <div style={{ textAlign: 'right' }}>
                        {motoLocked ? (
                          <>
                            <div style={{ fontSize: 11, color: c.textFaint }}>
                              {motoLockedReason}
                            </div>
                            {motoCard.waitlist !== 'none' && (
                              // R1: a real button (focus, Enter and space), its tap target taller than the pill.
                              <button
                                type="button"
                                onClick={(e) => { e.stopPropagation(); void (motoCard.waitlist === 'join' ? onNotifyMotoDeportiva() : setMotoWaitlist(false)); }}
                                style={{ display: 'inline-flex', alignItems: 'center', minHeight: 36, padding: 0, margin: '-4px 0 -8px', background: 'none', border: 'none', cursor: 'pointer', font: 'inherit' }}
                              >
                                <span style={{ display: 'inline-block', padding: '3px 10px', borderRadius: 999, border: `1px solid ${colors.brand.orange}`, color: c.accentText, fontSize: 11, fontWeight: 600 }}>
                                  {motoCard.waitlist === 'join'
                                    ? t('moto_deportiva.notify_me', { defaultValue: 'Avísame' })
                                    : t('moto_deportiva.notify_joined', { defaultValue: 'Te avisaremos' })}
                                </span>
                              </button>
                            )}
                          </>
                        ) : isLoadingEst ? (
                          <div style={{ width: 60, height: 14, borderRadius: 4, background: c.surfaceAlt, animation: 'pulse 1.5s ease-in-out infinite' }} />
                        ) : est && hasBothLocations ? (
                          <>
                            <div style={{ fontWeight: 700, fontSize: 15, color: isSelected ? c.accentText : c.text }}>
                              {fmtPrice(est.estimated_fare_cup, est.estimated_fare_trc)}
                            </div>
                            <div style={{ fontSize: 11, color: c.textFaint }}>
                              ~{Math.ceil((est.estimated_duration_s || 0) / 60)} min
                            </div>
                          </>
                        ) : null /* No estimate: the «No disponible» label next to the name says it (TG-100). */}
                      </div>
                      {isSelected && !motoLocked && hasBothLocations && est?.vehicle_route && (
                        <div data-testid="vehicle-route-note" style={{ width: '100%', marginTop: 4, fontSize: 12, color: c.textMuted }}>
                          {vehicleRouteNote(est, t)}
                        </div>
                      )}
                    </CardTag>
                  );
                })}
              </div>
              {/* The chosen service has its price: this one is for the cards that say «Sin precio». */}
              {anyPriceUnread && !priceUnread && retryPrices}
            </div>

            {/* TG-36: the same lines and reasons as on the phone (00725: the airport's minimum). */}
            {selectedEstimate && (
              <div style={{ margin: '-8px 0 16px' }}>
                <FareLines
                  fare={quoteFareBreakdown(selectedEstimate, { promoCup: webDiscount })}
                  tricicoin={paymentMethod === 'tricicoin'}
                  waitTerms={selectedEstimate.wait_terms}
                  scheduled={isScheduled}
                />
              </div>
            )}
            {/* ═══ Delivery form ═══ */}
            {serviceType === 'mensajeria' && (
              <div style={{ marginBottom: 16, padding: 16, borderRadius: 12, border: '2px solid ' + colors.brand.orange, background: isDark ? c.surface : 'linear-gradient(135deg, rgba(255,77,0,0.03), rgba(255,77,0,0.08))' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 12 }}>
                  <span style={{ fontSize: 20 }}>📦</span>
                  <div>
                    <div style={{ fontSize: 14, fontWeight: 700, color: c.text }}>
                      {t('delivery.details', { defaultValue: 'Datos del envío' })}
                    </div>
                    <div style={{ fontSize: 11, color: c.textFaint }}>
                      {t('delivery.web_recipient_hint', { defaultValue: 'Completa los datos del destinatario' })}
                    </div>
                  </div>
                </div>

                {/* Delivery vehicle selector */}
                <div style={{ marginBottom: 10 }}>
                  <label style={{ fontSize: 12, fontWeight: 600, color: c.textMuted }}>
                    {t('delivery.web_vehicle_label', { defaultValue: 'Vehículo *' })}
                  </label>
                  <div style={{ display: 'flex', gap: 6, marginTop: 4 }}>
                    {DELIVERY_VEHICLES.map((v) => {
                      const sel = deliveryVehicle === v.slug;
                      return (
                        <button key={v.slug} type="button" onClick={() => { setDeliveryVehicle(v.slug); setAllEstimates({}); }}
                          style={{ flex: 1, padding: '8px 6px', borderRadius: 10, border: sel ? '2px solid ' + colors.brand.orange : `1px solid ${c.border}`, background: sel ? c.cardSel : c.panel, cursor: 'pointer', textAlign: 'center' }}>
                          <Image source={v.img} style={{ width: 28, height: 28, marginBottom: 2 }} resizeMode="contain" />
                          <div style={{ fontSize: 11, fontWeight: sel ? 700 : 500, color: sel ? c.accentText : c.textMuted }}>
                            {t(v.labelKey, { defaultValue: v.defaultLabel })}
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Recipient name */}
                <div style={{ marginBottom: 8 }}>
                  <label style={{ fontSize: 12, fontWeight: 600, color: c.textMuted }}>
                    {t('delivery.web_recipient_label', { defaultValue: 'Destinatario *' })}
                  </label>
                  <input data-example-ink="" type="text" value={deliveryName} onChange={(e) => setDeliveryName(e.target.value)}
                    placeholder={t('common:profile.name', { defaultValue: 'Nombre completo' })}
                    style={{ width: '100%', padding: '8px 10px', borderRadius: 8, border: `1px solid ${c.border}`, fontSize: 13, marginTop: 4, boxSizing: 'border-box', outline: 'none', background: c.inputBg, color: c.text }} />
                </div>

                {/* Recipient phone */}
                {(() => {
                  // UX: phone format errors used to surface only when the
                  // user hit "Solicitar" — by then they had typed 5 other
                  // fields and the feedback felt punitive. Live-validate
                  // the format (+DD DDDDDDDD minimum) so they see the red
                  // border and helper as they type, not after.
                  const phoneDigits = deliveryPhone.replace(/\s/g, '');
                  const phoneLooksValid = phoneDigits === '' || /^\+\d{8,15}$/.test(phoneDigits);
                  const phoneShowError = deliveryPhone.length > 0 && !phoneLooksValid;
                  return (
                    <div style={{ marginBottom: 8 }}>
                      <label style={{ fontSize: 12, fontWeight: 600, color: c.textMuted }}>
                        {t('delivery.web_phone_label', { defaultValue: 'Teléfono *' })}
                      </label>
                      <input data-example-ink="" type="tel" value={deliveryPhone} onChange={(e) => setDeliveryPhone(e.target.value)}
                        placeholder={t('common:contact_sheet.phone_placeholder', { defaultValue: '+53 5XXXXXXX o 6XXXXXXX' })}
                        style={{
                          width: '100%', padding: '8px 10px', borderRadius: 8,
                          border: phoneShowError ? '1px solid #ef4444' : `1px solid ${c.border}`,
                          fontSize: 13, marginTop: 4, boxSizing: 'border-box', outline: 'none',
                          background: c.inputBg, color: c.text,
                        }} />
                      {phoneShowError && (
                        <p style={{ fontSize: 11, color: isDark ? '#fca5a5' : '#b91c1c', marginTop: 4 }}>
                          {t('delivery.web_phone_format_hint', {
                            defaultValue: 'Usa formato internacional con +: ej. +53 5XXXXXXX',
                          })}
                        </p>
                      )}
                    </div>
                  );
                })()}

                {/* Package category */}
                <div style={{ marginBottom: 8 }}>
                  <label style={{ fontSize: 12, fontWeight: 600, color: c.textMuted }}>
                    {t('delivery.web_package_type', { defaultValue: 'Tipo de paquete' })}
                  </label>
                  <div style={{ display: 'flex', gap: 4, marginTop: 4, flexWrap: 'wrap' }}>
                    {DELIVERY_CATS.map((cat) => {
                      const sel = deliveryCategory === cat.value;
                      return (
                        <button key={cat.value} type="button" onClick={() => setDeliveryCategory(cat.value)}
                          style={{ padding: '6px 10px', borderRadius: 8, border: sel ? '2px solid ' + colors.brand.orange : `1px solid ${c.border}`, background: sel ? c.cardSel : c.panel, cursor: 'pointer', fontSize: 12, color: c.text }}>
                          {cat.icon} {t(cat.labelKey, { defaultValue: cat.defaultLabel })}
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Instructions */}
                <div style={{ marginBottom: 8 }}>
                  <label style={{ fontSize: 12, fontWeight: 600, color: c.textMuted }}>
                    {t('delivery.web_instructions_label', { defaultValue: 'Instrucciones' })}
                  </label>
                  <input data-example-ink="" type="text" value={deliveryInstructions} onChange={(e) => setDeliveryInstructions(e.target.value)} maxLength={DELIVERY_MAX_INSTRUCTIONS}
                    placeholder={t('ride.special_instructions', { defaultValue: 'Instrucciones especiales' })}
                    style={{ width: '100%', padding: '8px 10px', borderRadius: 8, border: `1px solid ${c.border}`, fontSize: 13, marginTop: 4, boxSizing: 'border-box', outline: 'none', background: c.inputBg, color: c.text }} />
                </div>

                {/* Client accompanies toggle */}
                <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13, cursor: 'pointer', color: c.text }}>
                  <input type="checkbox" checked={clientAccompanies} onChange={(e) => setClientAccompanies(e.target.checked)} />
                  <span style={{ fontWeight: 500 }}>
                    {t('delivery.web_accompany', { defaultValue: 'Voy con el envío' })}
                  </span>
                </label>
              </div>
            )}

            {/* ═══ Fare estimate card ═══ */}
            <div style={{
              padding: 16, borderRadius: 12, marginBottom: 16,
              border: selectedEstimate ? '2px solid ' + colors.brand.orange : `1px solid ${c.border}`,
              background: selectedEstimate ? c.cardSel : c.panel,
            }}>
              {!selectedEstimate && (
                <p style={{ textAlign: 'center', fontSize: 13, color: c.textMuted, margin: 0, padding: '8px 0' }}>
                  {hasBothLocations && motoChosenLocked
                    ? motoLockedReason
                    : priceUnread
                    ? t('home.web_price_unread', { defaultValue: 'No pudimos calcular el precio. Revisa tu conexión y vuelve a intentarlo.' })
                    : choiceWithoutPrice
                    ? t('home.web_service_unavailable_hint', { defaultValue: 'Este servicio no está disponible para el trayecto seleccionado' })
                    : t('home.web_estimate_hint', { defaultValue: 'Selecciona origen y destino para ver el estimado' })}
                </p>
              )}
              {priceUnread && retryPrices}
              {selectedEstimate && (
                <>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 }}>
                    <span style={{ fontSize: 13, color: c.textMuted }}>
                      {t('ride.estimated_fare', { defaultValue: 'Tarifa estimada' })}
                    </span>
                    <div style={{ textAlign: 'right' }}>
                      {webDiscount > 0 ? (
                        <>
                          <span style={{ fontSize: 15, fontWeight: 600, color: c.textMuted, textDecoration: 'line-through', marginRight: 8 }}>
                            {fmtPrice(selectedEstimate.estimated_fare_cup, selectedEstimate.estimated_fare_trc)}
                          </span>
                          <span style={{ fontSize: 22, fontWeight: 800, color: '#22c55e' }}>
                            {fmtPrice(Math.max(selectedEstimate.estimated_fare_cup - webDiscount, 0))}
                          </span>
                        </>
                      ) : (
                        <span style={{ fontSize: 22, fontWeight: 800, color: colors.brand.orange }}>
                          {fmtPrice(selectedEstimate.estimated_fare_cup, selectedEstimate.estimated_fare_trc)}
                        </span>
                      )}
                    </div>
                  </div>
                  <div style={{ display: 'flex', gap: 12, fontSize: 12, color: c.textMuted, flexWrap: 'wrap' }}>
                    <span>{((selectedEstimate.estimated_distance_m || 0) / 1000).toFixed(1)} km</span>
                    <span>{Math.round((selectedEstimate.estimated_duration_s || 0) / 60)} min</span>
                    {isUsableUsdCupRate(selectedEstimate.exchange_rate_usd_cup) && <span style={{ color: c.textFaint }}>~${((selectedEstimate.estimated_fare_cup || 0) / selectedEstimate.exchange_rate_usd_cup).toFixed(2)} USD</span>}
                  </div>
                  {/* Say WHY the price dropped. A promo the passenger typed
                      explains itself; a partner discount appears on its own,
                      and an unexplained lower number reads as a glitch. Only
                      shown when it is the discount actually being applied. */}
                  {partnerDiscountAmount > 0 && partnerDiscountAmount >= promoDiscountAmount && (
                    <div style={{ marginTop: 8, fontSize: 12, color: '#22c55e', fontWeight: 600 }}>
                      {t('home.partner_discount_line', {
                        place: partnerDiscount?.place_name ?? '',
                      })}
                    </div>
                  )}
                  {(selectedEstimate.surge_multiplier || 0) > 1 && (
                    <span style={{ display: 'inline-block', marginTop: 8, color: '#fff', background: colors.brand.orange, fontWeight: 700, padding: '2px 10px', borderRadius: 12, fontSize: 11 }}>
                      {t('home.web_surge_badge', {
                        defaultValue: '{{multiplier}}x · mal tiempo',
                        multiplier: selectedEstimate.surge_multiplier.toFixed(1),
                      })}
                    </span>
                  )}

                  {/* Payment method */}
                  <div style={{ marginTop: 14 }}>
                    <label style={{ display: 'block', fontSize: 12, fontWeight: 600, marginBottom: 6, color: c.text }}>
                      {t('ride.payment_method', { defaultValue: 'Método de pago' })}
                    </label>
                    <div style={{ display: 'flex', gap: 8 }}>
                      {(['cash', 'tricicoin', 'mixed'] as const).map((pm) => {
                        const sel = paymentMethod === pm;
                        return (
                          <button key={pm} type="button" onClick={() => setPaymentMethod(pm)}
                            style={{ flex: 1, padding: '8px', borderRadius: 8, border: sel ? '2px solid ' + colors.brand.orange : `1px solid ${c.border}`, background: sel ? c.cardSel : c.panel, cursor: 'pointer', fontSize: 13, fontWeight: sel ? 700 : 400, color: sel ? c.accentText : c.text }}>
                            {pm === 'cash'
                              ? t('payment.cash', { defaultValue: 'Efectivo' })
                              : pm === 'tricicoin'
                                ? t('payment.tricicoin', { defaultValue: 'TriciCoin' })
                                : t('payment.mixed', { defaultValue: 'Mixto' })}
                          </button>
                        );
                      })}
                    </div>
                    {paymentMethod === 'mixed' && (
                      <div style={{ marginTop: 10 }}>
                        <label htmlFor="wallet-ratio" style={{ display: 'block', fontSize: 12, color: c.textMuted, marginBottom: 4 }}>
                          {t('home.web_mixed_split', {
                            defaultValue: 'Pagar {{wallet}}% con saldo, {{cash}}% en efectivo',
                            wallet: Math.round(walletRatio * 100),
                            cash: 100 - Math.round(walletRatio * 100),
                          })}
                        </label>
                        <input
                          id="wallet-ratio"
                          type="range"
                          min={0}
                          max={100}
                          step={5}
                          value={Math.round(walletRatio * 100)}
                          onChange={(e) => setWalletRatio(Number(e.target.value) / 100)}
                          style={{ width: '100%', accentColor: colors.brand.orange }}
                        />
                      </div>
                    )}
                  </div>
                </>
              )}
            </div>

            {/* ═══ Promo code ═══ */}
            <div style={{ marginBottom: 16 }}>
              <label style={{ fontSize: 13, fontWeight: 600, color: c.textMuted }}>
                {t('ride.promo_code', { defaultValue: 'Código promocional' })}
              </label>
              <div style={{ display: 'flex', gap: 8, marginTop: 6 }}>
                <input
                  data-example-ink=""
                  type="text"
                  value={promoCode}
                  onChange={(e) => { setPromoCode(e.target.value.toUpperCase()); dropPromo(); }}
                  placeholder={t('home.web_promo_placeholder', { defaultValue: 'Ingresa un código' })}
                  disabled={promoResult?.valid === true}
                  style={{
                    flex: 1, padding: '8px 10px', borderRadius: 8, fontSize: 13, boxSizing: 'border-box', outline: 'none',
                    color: c.text,
                    border: promoResult?.valid ? '2px solid #22c55e' : promoResult?.valid === false ? '2px solid #ef4444' : `1px solid ${c.border}`,
                    background: promoResult?.valid ? 'rgba(34,197,94,0.08)' : c.inputBg,
                  }}
                />
                {promoResult?.valid ? (
                  <button type="button" onClick={() => { setPromoCode(''); dropPromo(); confirmRevisionRef.current += 1; }}
                    style={{ padding: '8px 14px', borderRadius: 8, border: `1px solid ${c.border}`, background: c.panel, fontSize: 13, cursor: 'pointer', color: c.textMuted }}>
                    {t('home.web_promo_remove', { defaultValue: 'Quitar' })}
                  </button>
                ) : (
                  <button type="button" onClick={handleApplyPromo}
                    disabled={!promoCode.trim() || !selectedEstimate || promoValidating}
                    style={{
                      padding: '8px 16px', borderRadius: 8, border: 'none', fontSize: 13, fontWeight: 600, whiteSpace: 'nowrap',
                      display: 'inline-flex', alignItems: 'center', gap: 6,
                      cursor: (!promoCode.trim() || !selectedEstimate || promoValidating) ? 'not-allowed' : 'pointer',
                      background: (!promoCode.trim() || !selectedEstimate || promoValidating) ? c.disabled : colors.brand.orange,
                      color: (!promoCode.trim() || !selectedEstimate || promoValidating) ? c.disabledInk : '#fff',
                    }}>
                    {/* UX: text-only 'Validando...' was static; the server call
                         takes 1–3s on Cuba's connection, and a dormant button
                         feels broken. Pair the text with a rotating glyph so
                         the user gets clear visual motion during the wait. */}
                    {promoValidating && (
                      <span
                        aria-hidden
                        style={{
                          width: 10, height: 10, borderRadius: '50%',
                          border: '2px solid rgba(255,255,255,0.4)', borderTopColor: '#fff',
                          animation: 'pulse 0.8s linear infinite',
                          display: 'inline-block',
                        }}
                      />
                    )}
                    {promoValidating
                      ? t('home.web_promo_validating', { defaultValue: 'Validando...' })
                      : t('ride.apply_promo', { defaultValue: 'Aplicar' })}
                  </button>
                )}
              </div>
              {promoResult && (
                <p style={{ fontSize: 12, marginTop: 4, color: promoResult.valid ? colors.success[isDark ? 'light' : 'dark'] : colors.error[isDark ? 'onDark' : 'dark'] }}>
                  {promoResult.valid
                    ? t('home.web_promo_discount', {
                        defaultValue: 'Descuento: -{{amount}}',
                        amount: fmtPrice(promoResult.discount),
                      })
                    : promoResult.error}
                </p>
              )}
            </div>

            {/* ═══ Schedule toggle ═══ */}
            {scheduledRidesEnabled && <div style={{ marginBottom: 16 }}>
              <label style={{ display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer' }}>
                <input type="checkbox" checked={isScheduled} onChange={(e) => { setAllEstimates({}); setIsScheduled(e.target.checked); setScheduleDate(e.target.checked ? scheduleToField(defaultScheduleAt(serverNowMs())) : ''); }} />
                <span style={{ fontSize: 13, fontWeight: 600, color: c.text }}>{t('common:schedule.toggle', { defaultValue: 'Programar viaje' })}{isScheduled ? ` (${t('common:schedule.cuba_time', { defaultValue: 'Hora de Cuba' })})` : ''}</span>
              </label>
              {isScheduled && (
                <input
                  type="datetime-local"
                  value={scheduleDate}
                  aria-label={t('common:schedule.toggle_hint', { defaultValue: 'Elige el día y la hora de la recogida' })}
                  onChange={(e) => { setAllEstimates({}); setScheduleDate(e.target.value); }}
                  min={scheduleToField(scheduleLimits(serverNowMs()).min)}
                  max={scheduleToField(scheduleLimits(serverNowMs()).max)}
                  style={{ width: '100%', marginTop: 8, padding: '8px 10px', borderRadius: 8, border: `1px solid ${c.border}`, fontSize: 13, boxSizing: 'border-box', background: c.inputBg, color: c.text, colorScheme: isDark ? 'dark' : 'light' }}
                />
              )}
              {isScheduled && <p style={{ fontSize: 12, color: c.text }}>
                {t('common:schedule.price_note', { defaultValue: 'Es un precio estimado para esa hora. Puede cambiar con el clima y la tasa de cambio del momento; te avisamos si cambia mucho.' })}
                {(() => { const message = scheduledForecastMessage(selectedEstimate, (cup) => formatFare(cup, cup));
                  return message ? <><br />{t('common:' + message.key, { ...message })}</> : null; })()}
              </p>}
            </div>}

            {showGuestRideForm && <GuestRideForm value={guest} onChange={(contact) =>
              setGuest(fallbackGuestRequired && !contact ? { name: '', phone: '' } : contact)} />}

            {/* Error */}
            {error && (
              /* UX: plain-text error got lost between the promo + schedule
                   rows on a tall panel. A muted red banner reads fine for
                   sighted users but blends in; the alert glyph anchors the
                   eye to the problem, and the close button gives the user
                   an explicit way to dismiss (useful when they fix the
                   cause themselves — e.g., retype the address — and the
                   stale message is now irrelevant). */
              <div style={{
                display: 'flex', alignItems: 'flex-start', gap: 8,
                fontSize: 13, color: isDark ? '#fca5a5' : '#b91c1c', marginBottom: 12, padding: '10px 12px',
                backgroundColor: isDark ? 'rgba(239,68,68,0.14)' : 'rgba(239,68,68,0.06)', borderRadius: 8,
                border: '1px solid rgba(239,68,68,0.25)',
              }}>
                <span style={{ fontSize: 16, lineHeight: '18px' }} aria-hidden>⚠</span>
                <span style={{ flex: 1, lineHeight: '18px' }}>{error}</span>
                <button
                  type="button"
                  onClick={() => setError(null)}
                  aria-label={t('home.web_close_error', { defaultValue: 'Cerrar error' })}
                  style={{
                    background: 'transparent', border: 'none', cursor: 'pointer',
                    color: isDark ? '#fca5a5' : '#b91c1c', fontSize: 14, padding: 0, lineHeight: '18px',
                  }}
                >
                  ✕
                </button>
              </div>
            )}

            {/* ═══ Request button ═══ */}
            <button
              type="button"
              onClick={handleRequest}
              disabled={isRequesting || !selectedEstimate}
              style={{
                width: '100%', padding: 14, borderRadius: 12, border: 'none',
                background: (!selectedEstimate || isRequesting) ? c.disabled : colors.brand.orange,
                color: (!selectedEstimate || isRequesting) ? c.disabledInk : '#fff', fontSize: 15, fontWeight: 700,
                cursor: (!selectedEstimate || isRequesting) ? 'not-allowed' : 'pointer',
                transition: 'all 0.15s',
              }}
            >
              {isRequesting
                ? t('home.web_requesting', { defaultValue: 'Solicitando...' })
                : selectedEstimate
                  ? t(isScheduled ? 'common:schedule.request_service' : 'home.web_request_service', {
                      defaultValue: isScheduled ? 'Programar {{service}} · aprox. {{price}}' : 'Solicitar {{service}} · {{price}}',
                      service: (() => {
                        const svc = WEB_SERVICES.find((s) => s.slug === serviceType);
                        return svc ? t(svc.nameKey, { defaultValue: svc.defaultName }) : '';
                      })(),
                      price: fmtPrice(
                        Math.max(selectedEstimate.estimated_fare_cup - webDiscount, 0),
                        promoResult?.valid ? undefined : selectedEstimate.estimated_fare_trc,
                      ),
                    })
                : t('ride.request', { defaultValue: 'Solicitar viaje' })}
            </button>
          </div>

          {/* Balance footer */}
          <div style={{
            padding: '14px 20px', borderTop: `1px solid ${c.border}`,
            background: 'linear-gradient(135deg, #FF4D00, #FF8A5C)',
            display: 'flex', justifyContent: 'space-between', alignItems: 'center',
          }}>
            <span style={{ fontSize: 12, color: 'rgba(255,255,255,0.7)', fontWeight: 500 }}>TriciCoin</span>
            <span style={{ fontSize: 18, fontWeight: 800, color: '#fff' }}>{formatTRC(balance)}</span>
          </div>
        </div>

        {/* ═══ RIGHT SIDE — Map ═══ */}
        <div style={{ flex: 1, position: 'relative' }}>
          <div style={{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0 }}>
            <WebMapView
              ref={mapViewRef}
              center={pickup ? [pickup.longitude, pickup.latitude] : MAP_FALLBACK_CENTER}
              zoom={16}
              interactive={true}
              pickup={pickup}
              dropoff={dropoff}
              stops={bookedStops}
              routeCoords={routeCoords}
              showCenterPin={selectionStep !== 'done'}
              onCenterChanged={handleCenterChanged}
              style={{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0 } as any}
            />
          </div>

          {/* Center address bar — shows when panning map during selection */}
          {selectionStep !== 'done' && (centerAddress || centerAddressLoading) && (
            <div style={{
              position: 'absolute',
              bottom: 24,
              left: '50%',
              transform: 'translateX(-50%)',
              display: 'flex',
              alignItems: 'center',
              gap: 10,
              padding: '10px 16px',
              backgroundColor: '#fff',
              borderRadius: 12,
              boxShadow: '0 4px 16px rgba(0,0,0,0.15)',
              maxWidth: '80%',
              zIndex: 20,
              fontFamily: 'Montserrat, system-ui, sans-serif',
            }}>
              <div style={{ flex: 1, minWidth: 0 }}>
                {centerAddressLoading ? (
                  // TG-100 B4: 13 px is above the «subtle» size, so «muted» (#525252 on the white card).
                  <span style={{ fontSize: 13, color: colors.text.secondary }}>
                    {t('home.web_finding_address', { defaultValue: 'Buscando dirección...' })}
                  </span>
                ) : (
                  <span style={{ fontSize: 13, color: '#1a1a1a', fontWeight: 500, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', display: 'block' }}>
                    {shownAddress(centerAddress)}
                  </span>
                )}
                <span style={{ fontSize: 11, color: subtleText.light, marginTop: 2, display: 'block' }}>
                  {selectionStep === 'pickup'
                    ? t('ride.enter_pickup', { defaultValue: 'Punto de recogida' })
                    : t('home.web_dropoff_point', { defaultValue: 'Punto de destino' })}
                </span>
              </div>
              {centerAddress && !centerAddressLoading && (
                <button
                  type="button"
                  onClick={handleConfirmCenter}
                  style={{
                    padding: '8px 16px',
                    borderRadius: 8,
                    border: 'none',
                    backgroundColor: colors.brand.orange,
                    color: colors.neutral[950],
                    fontSize: 13,
                    fontWeight: 700,
                    cursor: 'pointer',
                    whiteSpace: 'nowrap',
                  }}
                >
                  {t('common:confirm', { defaultValue: 'Confirmar' })}
                </button>
              )}
            </div>
          )}
        </div>
      </div>
    </View>
  );
}

function NativeHomeScreen() {
  const { t } = useTranslation('rider');
  const user = useAuthStore((s) => s.user);
  const online = useOnlineStatus();
  useEffect(() => {
    if (!online) return;
    const { errorCode, setError } = useRideStore.getState();
    // The store can still hold a transport error from an attempt before NetInfo
    // detected the outage. Leave server rejections visible.
    if (errorCode === 'NETWORK') setError(null);
  }, [online, t]);
  const topEdgeFree = useTopEdgeFree();
  // Needed by the coupon banner in the ride-in-progress branch below. IdleView
  // derives its own from the same store; this call has to sit above the early
  // returns because hooks cannot run conditionally.
  const tokens = useTokens();

  // BUG-253 (Capa 3.1): useRideInit moved up to app/_layout.tsx so the
  // watcher stays alive across tab navigations. Removed from here to
  // avoid running it twice and creating duplicate channels.

  // TG-114: the store's rating sheet waits for a calm moment on this screen, not on another tab.
  useFocusEffect(useCallback(() => {
    setHomeFocusedForStoreReview(true);
    return () => setHomeFocusedForStoreReview(false);
  }, []));

  // Share rider location during pickup phase (G1)
  useRiderLocationSharing();

  const flowStep = useRideStore((s) => s.flowStep);
  // TG-355: where the phone is now, to know at "Solicitar" if the rider is still at the pickup.
  useLatestPosition(flowStep);
  const selectedRideId = useRideStore((s) => s.selectedRideId);
  const { activePromos, lastRide, homePromoCode } = useHomeBookingData(user?.id, flowStep === 'idle');
  // Reset driver-bound polls, chat and overlays even if polling skips the intervening search.
  const assignmentKey = useRideStore((s) => `${s.activeRide?.id ?? ''}:${s.activeRide?.driver_id ?? ''}`);
  const draft = useRideStore((s) => s.draft);
  const setPickup = useRideStore((s) => s.setPickup);
  const setDropoff = useRideStore((s) => s.setDropoff);
  const updateWaypoint = useRideStore((s) => s.updateWaypoint);
  // 'dropoff-confirm' (00537): same dropoff picker, but opened automatically to
  // CONFIRM a low-confidence geocoded search result — shows the "¿El destino es
  // aquí?" prompt and keeps the picked address text if the pin isn't moved.
  // One object instead of mode + seed + zone flag: every entry point (search
  // confirmation, "Elegir en el mapa", long-press, place tap, "Ajustar") says
  // explicitly what it wants — see PickerState.
  const [picker, setPicker] = useState<PickerState | null>(null);
  const closePicker = () => {
    useRideStore.getState().keepPromoOverMap();
    setPicker(null);
  };
  // Kept here because the sheet is built again when the map closes: the companies the rider works for do not go away meanwhile.
  const companies = useCorporateAccounts({ readOnMount: false });
  /** The size of the boxes of the booking sheet: built again when the map closes, it is as tall as it was. */
  const sheetSizes = useRef<KeptSizes>({});
  /** The vehicle this booking already showed with a price: the map takes the sheet away, not the choice. */
  const pricedSelection = useRef<PricedSelection | null>(null);
  useEffect(() => {
    if (flowStep === 'selecting') return;
    sheetSizes.current = {};
    pricedSelection.current = null;
  }, [flowStep]);
  // Another screen can open its trip over a booking that was half made (startBooking). Nothing of that one is
  // left: neither the room of its price, nor its map. What it had priced goes by its own number (shownBefore).
  const openedTrip = useRideStore((s) => s.openedTrip);
  const shownTrip = useRef(openedTrip);
  if (shownTrip.current !== openedTrip) {
    shownTrip.current = openedTrip;
    sheetSizes.current = {};
  }
  useEffect(() => { setPicker(null); }, [openedTrip]);

  // 00537: a trip that another screen brought (startBooking) with a street or a zone nobody has
  // looked at yet. Its pin is asked for here, as after a search, one end at a time.
  const unconfirmed = draft.pickup?.unconfirmed ? 'pickup' : draft.dropoff?.unconfirmed ? 'dropoff' : null;
  const clearUnconfirmed = useRideStore((s) => s.clearUnconfirmed);
  useEffect(() => {
    if (flowStep !== 'selecting' || picker || !unconfirmed) return;
    setPicker({ target: unconfirmed, confirm: true, keepAddress: true, zoneHint: draft[unconfirmed]?.unconfirmed === 'zone' });
    clearUnconfirmed(unconfirmed);
  }, [flowStep, picker, unconfirmed, draft, clearUnconfirmed]);

  // BUG-253 (Capa 3.5): if the flow transitions away from 'idle'/'selecting'
  // while a picker overlay is open, force-close it. Without this, the
  // local picker state can outlive its valid lifecycle and re-render
  // on top of a pinned activeRide ("phantom" symptom).
  useEffect(() => {
    if (flowStep !== 'idle' && flowStep !== 'selecting' && picker !== null) {
      // The seed goes with it. Surviving this path, it would hijack the NEXT
      // picker of any mode — opening the pickup pin at a point the rider
      // long-pressed during a previous ride.
      setPicker(null);
    }
  }, [flowStep, picker]);

  // The home does not come in on the first draw, only when a flow ends (TG-457).
  const leftHomeRef = useRef(false);
  if (flowStep !== 'idle') leftHomeRef.current = true;

  // Onboarding overlay — shows once on first app launch. 'checking' until the
  // flag is read: the home sheets (push soft-ask, marketing question) wait for
  // 'done' so they never open on top of the tour (TG-74).
  const [onboardingState, setOnboardingState] = useState<'checking' | 'showing' | 'done'>('checking');
  // The tour is a Modal, a window of its own: it waits for the opening to leave (TG-457).
  const openingCovers = useOpeningCovers();
  const showOnboarding = onboardingState === 'showing' && !openingCovers;
  useEffect(() => {
    AsyncStorage.getItem('@tricigo/onboarding_completed')
      .then((v) => setOnboardingState(v ? 'done' : 'showing'))
      .catch(() => setOnboardingState('done'));
  }, []);
  const completeOnboarding = useCallback(() => {
    setOnboardingState('done');
    AsyncStorage.setItem('@tricigo/onboarding_completed', 'true').catch(() => {});
  }, []);

  // SelectingView renders fullscreen (no scroll) for map background
  if (flowStep === 'selecting') {
    // Render ONLY the map picker when active to avoid two Mapbox MapView
    // instances fighting for gestures on Android (caused frozen pan/zoom).
    if (picker) {
      const lastWaypoint = draft.waypoints.length > 0 ? draft.waypoints[draft.waypoints.length - 1] : null;
      // BUG-282 — fallback chain so the picker doesn't open at HAVANA_CENTER
      // (= São Paulo in demo mode) when the slot is empty for the first time:
      //   pickup picker  → draft.pickup ?? draft.dropoff (no useful fallback otherwise)
      //   dropoff picker → draft.dropoff ?? draft.pickup (start near the user)
      //   waypoint picker → last waypoint ?? draft.pickup
      const isPickupPicker = picker.target === 'pickup';
      const draftEndpoint = isPickupPicker ? draft.pickup : picker.target === 'dropoff' ? draft.dropoff : null;
      const pickerInitialLoc =
        picker.seed ??
        (isPickupPicker
          ? draft.pickup?.location ?? null
          : picker.target === 'waypoint'
            ? lastWaypoint?.location ?? draft.pickup?.location ?? null
            : draft.dropoff?.location ?? draft.pickup?.location ?? null);
      // The other end of the trip, for orientation while picking.
      const counterpart = isPickupPicker
        ? (draft.dropoff ? { location: draft.dropoff.location, mode: 'dropoff' as const } : null)
        : (draft.pickup ? { location: draft.pickup.location, mode: 'pickup' as const } : null);
      return (
        <View style={{ flex: 1 }}>
          <ConfirmLocationScreen
            mode={isPickupPicker ? 'pickup' : 'dropoff'}
            initialLocation={pickerInitialLoc}
            // 00537 pin confirmation: keep the draft's address text when the
            // user confirms without moving the pin — only when the entry point
            // said so (keepAddress). A long press / place tap seeds its own
            // coordinate and we know no address for it: passing the previous
            // label there would let the user confirm the old label pinned to
            // the new point, which is the mismatch 00537 exists to prevent.
            // A zone keeps nothing: confirming uses the exact address of the pin (QA R4-02).
            initialAddress={pickerInitialAddress(picker, draftEndpoint?.address)}
            seeded={!!picker.seed || picker.keepAddress}
            confirmPrompt={picker.confirm}
            confirmHint={picker.oldPickup ? 'old_pickup' : picker.zoneHint ? 'zone' : null}
            counterpart={counterpart}
            topInset={topEdgeFree ? undefined : 0}
            onConfirm={(address, location) => {
              if (!isValidCoordinate(location.latitude, location.longitude)) { closePicker(); return; }
              // Adjusting the pin does not discard the note the rider wrote.
              if (isPickupPicker) {
                setPickup(address, location, draft.pickup?.notes);
              } else if (picker.target === 'waypoint') {
                const wpIdx = draft.waypoints.length - 1;
                if (wpIdx >= 0) updateWaypoint(wpIdx, address, location);
              } else {
                setDropoff(address, location, draft.dropoff?.notes);
              }
              closePicker();
            }}
            onClose={closePicker}
          />
        </View>
      );
    }
    return <SelectingView key={openedTrip} openPicker={setPicker} companies={companies} homePromoCode={homePromoCode} keptSizes={sheetSizes.current} pricedSelection={pricedSelection} />;
  }

  // Other non-idle flow steps use Screen with scroll
  // BUG-230: in 'active' state the page contains a Mapbox MapView. A
  // parent ScrollView intercepts vertical drag gestures, leaving the user
  // only horizontal pan on the map. RideActiveView already handles its
  // own scrolling internally for the post-map content, so we disable
  // the outer Screen scroll for that flow only.
  if (flowStep !== 'idle') {
    // SearchingView and RideCompleteView scroll on their own so their last button stays
    // in view (TG-70, TG-107).
    const enableScroll = flowStep !== 'active' && flowStep !== 'searching' && flowStep !== 'completed';
    const edges = rideFlowScreenEdges(flowStep);
    const screenEdges = topEdgeFree ? edges : (edges ?? ['top', 'left', 'right', 'bottom']).filter((edge) => edge !== 'top');
    return (
      <>
        <Screen bg="cuban" padded scroll={enableScroll} edges={screenEdges}>
          {/* Keyed by step: each panel mounts transparent and comes in once. The
              ones with a map fade without moving. */}
          <StepEnter key={flowStep} style={{ flex: 1 }} shift={flowStep === 'completed' ? undefined : 0}>
            {flowStep === 'searching' && <SearchingView key={selectedRideId ?? undefined} />}
            {flowStep === 'active' && <RideActiveView key={assignmentKey} />}
            {flowStep === 'completed' && <RideCompleteView key={selectedRideId ?? undefined} />}
          </StepEnter>
          {showOnboarding && (
            <OnboardingOverlay onComplete={completeOnboarding} />
          )}
        </Screen>
        {/* BUG-253 (Capa 3.3): the location-picker overlay was previously
            rendered HERE while flowStep was 'searching'/'active'/etc. That
            allowed the user to mutate pickup/dropoff while a ride was
            already pinned, producing the "phantom ride" symptom (draft
            diverged from DB row). The picker now only renders inside the
            'selecting' branch (above) and is force-closed when flowStep
            transitions away from 'idle'/'selecting' (see useEffect on
            mapPickerMode + flowStep). No overlay here. */}
      </>
    );
  }

  // Idle: Uber-style fullscreen map layout
  return (
    <View style={{ flex: 1, backgroundColor: '#f5f5f5' }}>
      <StepEnter style={{ flex: 1 }} shift={0} skip={!leftHomeRef.current}>
        <IdleView topEdgeFree={topEdgeFree} activePromos={activePromos} lastRide={lastRide} />
      </StepEnter>
      {/* Notification permission prompt and marketing-consent question.
          Mounted only once the tour is finished (or was already seen), so
          neither opens on top of it (TG-74). The marketing sheet skips
          sessions where the push prompt is on screen or just answered. */}
      {onboardingState === 'done' && <NotificationPermissionSheet />}
      {onboardingState === 'done' && <MarketingConsentSheet />}
      {/* Update-available prompt (shows when a newer store version exists) */}
      <UpdateAvailableSheet />
      {/* Onboarding tutorial (shows once on first app launch) */}
      {showOnboarding && (
        <OnboardingOverlay onComplete={completeOnboarding} />
      )}
    </View>
  );
}

// ── Idle View ──────────────────────────────────────────────

function IdleView({ topEdgeFree, activePromos, lastRide }: {
  topEdgeFree: boolean;
  activePromos: ActivePromotion[];
  lastRide: LastRidePlaces | null | undefined;
}) {
  const { t } = useTranslation('rider');
  const user = useAuthStore((s) => s.user);
  const draft = useRideStore((s) => s.draft);
  const setFlowStep = useRideStore((s) => s.setFlowStep);
  const resolvedScheme = useThemeStore((s) => s.resolvedScheme);
  const mode: 'light' | 'dark' = resolvedScheme;
  const tokens = mode === 'dark' ? cubanDark : cubanLight;
  const setDropoff = useRideStore((s) => s.setDropoff);
  const setAutomaticPickup = useRideStore((s) => s.setAutomaticPickup);
  const prefetchedPickup = useRideStore((s) => s.prefetchedPickup);
  const setPrefetchedPickup = useRideStore((s) => s.setPrefetchedPickup);
  // Sticky-serviceType fix: setServiceType fixes the slug the user tapped in
  // SERVICIOS; resetServiceSelection normalizes destination-based entries back
  // to passenger so a prior mensajería order never leaks into a normal trip.
  const setServiceType = useRideStore((s) => s.setServiceType);
  const resetServiceSelection = useRideStore((s) => s.resetServiceSelection);
  const { requestEstimate } = useRideActions();
  const { card: motoDeportivaCard } = useMotoDeportivaStatus(true);
  const services = motoDeportivaCard.visible
    ? (['triciclo_basico', 'moto_standard', 'moto_deportiva', 'auto_standard', 'auto_confort', 'mensajeria'] as const)
    : (['triciclo_basico', 'moto_standard', 'auto_standard', 'auto_confort', 'mensajeria'] as const);
  const windowSize = useWindowDimensions();
  const servicesInRow = servicesPerRow(services.length, windowSize.width, windowSize.fontScale);
  const [locationDenied, setLocationDenied] = useState(false);
  const [initialLoading, setInitialLoading] = useState(true);
  const [userCenter, setUserCenter] = useState<[number, number] | null>(null);
  const userLocationSet = useRef(false);
  // TG-91: the last known balance, or "sin datos", never a made-up 0. Read on
  // focus and on return to the app. Dollars represent the whole balance at
  // the current rate, as on the wallet screen (TG-111).
  const homeBalance = useHomeBalance(user?.id);
  const walletBalance = homeBalance.available;
  const walletAnchorUsdCents = homeBalance.anchorUsdCents;
  // Read with the balance (focus, foreground, reconnect); no dollars until a
  // rate is read, never the built-in constant (TG-111).
  const usdCupRate = useConfirmedUsdCupRate();
  // Home content feed — blog posts + campaigns shown on idle view
  // (after recents, before services). See docs/superpowers/specs/
  // 2026-04-29-home-content-cards-design.md.
  const [blogPosts, setBlogPosts] = useState<BlogPost[]>([]);
  const [announcements, setAnnouncements] = useState<HomeAnnouncement[]>([]);
  // TG-83: the card offers the way back to the last ride's origin when the
  // rider stands at its destination, and nothing when it would be a trip
  // too short to price. userCenter is [longitude, latitude].
  const returnTarget = useMemo(
    () => lastRideReturnTarget(lastRide, userCenter ? { latitude: userCenter[1], longitude: userCenter[0] } : null),
    [lastRide, userCenter],
  );
  // TG-105: the ride may keep a Plus code or a coordinate; the card never shows it.
  const { shownAddress } = useShownAddress();
  // It goes inside "¿Volver a …?", where "Cerca de" does not read well.
  const returnShown = withoutNearText(shownAddress(returnTarget?.address));
  const { recentAddresses } = useRecentAddresses();
  // Predictions are proximity-aware server-side (get_destination_suggestions
  // takes lat/lng); without `near` that tier was dead on mobile.
  const idleNear = useMemo(
    () => (userCenter ? { latitude: userCenter[1], longitude: userCenter[0] } : null),
    [userCenter],
  );
  const { predictions } = useDestinationPredictions(idleNear);
  const { data: weather } = useWeather(
    userCenter ? { latitude: userCenter[1], longitude: userCenter[0] } : null,
  );
  const notifCenterEnabled = useFeatureFlag('notification_center_enabled');
  const unreadCount = useNotificationStore((s) => s.unreadCount);
  const incrementUnread = useNotificationStore((s) => s.incrementUnread);

  // Check location permission + pre-fetch pickup address on mount
  useEffect(() => {
    let cancelled = false;

    // Instant fallback: load cached position from AsyncStorage while GPS resolves
    void readCachedLocation().then((cached) => {
      if (cached && !cancelled) setUserCenter([cached.longitude, cached.latitude]);
    });

    (async () => {
      try {
        const status = await ensureForegroundLocationPermission();
        if (status !== 'granted') {
          setLocationDenied(true);
          return;
        }
        // Try cached position first, fall back to fresh GPS. The cached one can be hours old: the
        // pickup it writes has no rider's choice, and "Solicitar" asks about it (TG-355).
        let pos = await lastKnownFix();
        if (!pos) {
          pos = await newFix({ accuracy: Location.Accuracy.Balanced });
        }
        if (!pos || cancelled) return;

        // Wait for GPS to stabilize — skip geocoding if accuracy > 100m
        const accuracy = pos.coords.accuracy ?? 999;
        if (accuracy > 100) {
          // Try fresh GPS with higher accuracy
          try {
            const freshPos = await newFix({ accuracy: Location.Accuracy.High });
            if (freshPos && (freshPos.coords.accuracy ?? 999) < 100) pos = freshPos;
          } catch { /* use what we have */ }
        }
        if (cancelled) return;

        const loc = { latitude: pos.coords.latitude, longitude: pos.coords.longitude };

        // Cache for future cold starts
        AsyncStorage.setItem(LAST_KNOWN_LOCATION_KEY, JSON.stringify(loc)).catch(() => {});

        // Center map immediately even before geocoding finishes
        if (!cancelled) setUserCenter([pos.coords.longitude, pos.coords.latitude]);

        const rememberPickup = (address: string) => {
          if (cancelled) return;
          setPrefetchedPickup({ address, location: loc });
          // The home screen can remount while a restored booking waits to be resumed.
          if (!useRideStore.getState().bookingStep) setAutomaticPickup(address, loc);
        };

        // Show placeholder while geocoding resolves
        const placeholder = t('home.detecting_address', { defaultValue: 'Detectando dirección...' });
        rememberPickup(placeholder);

        // Retry geocoding up to 3 times (Mapbox can fail on cold start)
        let resolvedAddress: string | null = null;
        for (let attempt = 0; attempt < 3 && !cancelled; attempt++) {
          if (attempt > 0) await new Promise(r => setTimeout(r, 1000));
          if (cancelled) break;
          try {
            resolvedAddress = await reverseGeocode(loc.latitude, loc.longitude);
            if (resolvedAddress) break;
          } catch { /* continue to next attempt */ }
        }

        rememberPickup(resolvedAddress || `${loc.latitude.toFixed(5)}, ${loc.longitude.toFixed(5)}`);
      } catch {
        // Silently ignore — don't crash
      }
    })();
    return () => { cancelled = true; };
  }, [setPrefetchedPickup, setAutomaticPickup]);

  useEffect(() => {
    if (!user?.id) return;
    let cancelled = false;
    (async () => {
      try {
        await walletService.ensureAccount(user.id);
      } catch (err) { logger.warn('Failed to load wallet', { error: String(err) }); }
      if (!cancelled) setInitialLoading(false);
    })();
    return () => { cancelled = true; };
  }, [user?.id]);

  // The home tab stays mounted: useHomeBalance reads the balance again on focus
  // (e.g. returning from /wallet) and when the app comes back to the foreground,
  // so an external credit (admin top-up, gift, ride payment) shows here too.

  // Fetch the recent blog posts and active announcements.
  // Both are best-effort; failures are silent (the home stays usable
  // without these sections). Fires once on mount, no realtime updates
  // (idle content doesn't change often enough to justify a subscription).
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const posts = await blogService.getPublishedPosts(0, 6);
        if (!cancelled) setBlogPosts(posts);
      } catch (err) {
        logger.warn('Failed to load blog feed', { error: String(err) });
      }

      try {
        // RLS already filters out inactive/expired rows.
        const items = await announcementService.getActive(null, 6);
        if (!cancelled) setAnnouncements(items);
      } catch (err) {
        logger.warn('Failed to load announcements feed', { error: String(err) });
      }
    })();
    return () => { cancelled = true; };
  }, []);

  // Fallback timeout for loading state
  useEffect(() => {
    const timer = setTimeout(() => setInitialLoading(false), 3000);
    return () => clearTimeout(timer);
  }, []);

  // Fetch unread count + subscribe to realtime notifications
  useEffect(() => {
    if (!user?.id || !notifCenterEnabled) return;
    let cancelled = false;
    const count = () => refreshHomeBadge(user.id, () => !cancelled)
      .catch((err) => { logger.warn('Failed to load unread count', { error: String(err) }); });
    void count();
    const subscription = notificationService.subscribeToNotifications(user.id, (notification) => {
      if (cancelled) return;
      incrementUnread(notification);
      // A count on its way may or may not have it already.
      void count();
    });
    return () => {
      cancelled = true;
      subscription?.unsubscribe();
    };
  }, [user?.id, notifCenterEnabled]);

  const driverCount = useAreaDriverBand(user?.id, draft.pickup?.location ?? prefetchedPickup?.location);

  const handleRecentTap = useCallback((addr: { address: string; latitude: number; longitude: number }) => {
    setDropoff(addr.address, { latitude: addr.latitude, longitude: addr.longitude });
    resetServiceSelection(); // passenger trip — never inherit a stuck mensajería mode
    setFlowStep('selecting');
  }, [setDropoff, resetServiceSelection, setFlowStep]);

  // U1.1: One-tap booking — set pickup (current location) + dropoff, jump to estimate → selecting
  const handleOneTapPrediction = useCallback(async (pred: PredictedDestination) => {
    try {
      // Use prefetched pickup if available (instant, no GPS wait)
      if (prefetchedPickup) {
        setAutomaticPickup(prefetchedPickup.address, prefetchedPickup.location);
        setDropoff(pred.address, { latitude: pred.latitude, longitude: pred.longitude });
        resetServiceSelection(); // passenger trip — never inherit a stuck mensajería mode
        setFlowStep('selecting');
        return;
      }

      // Fallback: try GPS
      const { status } = await Location.getForegroundPermissionsAsync();
      if (status !== 'granted') {
        handleRecentTap({ address: pred.address, latitude: pred.latitude, longitude: pred.longitude });
        return;
      }
      const pos = await newFix({ accuracy: Location.Accuracy.Balanced });
      const pickupAddress = await reverseGeocode(pos.coords.latitude, pos.coords.longitude);
      setAutomaticPickup(
        pickupAddress ?? `${pos.coords.latitude.toFixed(5)}, ${pos.coords.longitude.toFixed(5)}`,
        { latitude: pos.coords.latitude, longitude: pos.coords.longitude },
      );
      setDropoff(pred.address, { latitude: pred.latitude, longitude: pred.longitude });
      resetServiceSelection(); // passenger trip — never inherit a stuck mensajería mode
      setFlowStep('selecting');
    } catch {
      // Fallback: just go to selecting view with dropoff only
      handleRecentTap({ address: pred.address, latitude: pred.latitude, longitude: pred.longitude });
    }
  }, [handleRecentTap, setAutomaticPickup, setDropoff, resetServiceSelection, setFlowStep, prefetchedPickup]);

  const insets = useSafeAreaInsets();

  if (initialLoading) {
    // TG-115: the home itself as placeholders, the same top space as below.
    return <HomeLoadingState mode={mode} topInset={topEdgeFree ? insets.top : 0} />;
  }

  // ── Recent places for the new home ──
  // Build a map from id → raw address so the onSelect handler can look up coords
  const recentAddressById = new Map<string, typeof recentAddresses[number]>();
  // TG-105: the place "Tu último viaje" already offers is not repeated in
  // Recientes (the same clean text, a few metres apart).
  const recentPlaces = (returnTarget
    ? withoutPlacesShown(recentAddresses, [{ address: returnTarget.address, ...returnTarget.location }])
    : recentAddresses
  ).slice(0, 3).map((ra, i) => {
    const id = `recent-${i}-${ra.timestamp}`;
    recentAddressById.set(id, ra);
    const ago = Date.now() - (ra.timestamp ?? 0);
    const hoursAgo = Math.floor(ago / (60 * 60 * 1000));
    const when =
      hoursAgo < 1
        ? t('home.just_now', { defaultValue: 'Hace un rato' })
        : hoursAgo < 24
          ? t('home.hours_ago', { hours: hoursAgo })
          : hoursAgo < 48
            ? t('home.yesterday', { defaultValue: 'Ayer' })
            : t('home.days_ago', { days: Math.floor(hoursAgo / 24) });
    // TG-105: a recent saved before addresses were cleaned shows cleaned —
    // never a Plus code or a raw coordinate.
    const name = shownAddress(ra.address);
    return { id, name, when };
  });

  const handleRecentSelect = (p: { id: string }) => {
    const raw = recentAddressById.get(p.id);
    if (!raw) return;
    // Auto-fill pickup if we have the prefetched current location —
    // one-tap-book behavior, same as handleOneTapPrediction.
    if (prefetchedPickup) {
      setAutomaticPickup(prefetchedPickup.address, prefetchedPickup.location);
    }
    setDropoff(usableStoredAddress(raw.address, raw), { latitude: raw.latitude, longitude: raw.longitude });
    resetServiceSelection(); // passenger trip — never inherit a stuck mensajería mode
    // Go to `selecting` (map + vehicle picker), which prices the trip.
    setFlowStep('selecting');
  };

  const greetingName = (user?.full_name ?? 'Viajero').split(' ')[0] ?? 'Viajero';
  const initial = greetingName.charAt(0).toUpperCase();

  return (
    <View style={{ flex: 1, backgroundColor: tokens.bg.paper }}>
      {/* QA R4-03: nothing above this screen sets the status bar, so right after
          launch it kept the splash's white icons on the cream background. */}
      <StatusBar barStyle={mode === 'dark' ? 'light-content' : 'dark-content'} />
      <ScrollView
        testID="home-scroll"
        contentContainerStyle={{
          paddingTop: (topEdgeFree ? insets.top : 0) + 8,
          paddingHorizontal: 20,
          paddingBottom: 120,
        }}
        showsVerticalScrollIndicator={false}
      >
        {/* ── Top bar ── */}
        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 18 }}>
          {/* TG-336: at 360 dp the right cluster overflowed (avatar 4 pt from the edge,
              weather touching the logo). The logo keeps its width, the cluster shrinks
              and keeps 12 dp from the logo; the weather chip is what gives way.
              The logo is a mark, not a text to read: with large text it stays as it is
              and leaves its room to the buttons (P35). */}
          <View testID="home-logo" style={{ flexDirection: 'row', alignItems: 'baseline', flexShrink: 0 }}>
            <Text allowFontScaling={false} style={{ fontFamily: 'BricolageGrotesque_700Bold', fontSize: 20, letterSpacing: -0.5, color: tokens.ink.primary }}>
              Trici
            </Text>
            <Text allowFontScaling={false} style={{ fontFamily: 'BricolageGrotesque_700Bold', fontSize: 20, letterSpacing: -0.5, color: tokens.accent.orange }}>
              Go
            </Text>
          </View>
          <View testID="home-header-actions" style={{ flexDirection: 'row', gap: 8, alignItems: 'center', flexShrink: 1, minWidth: 0, marginLeft: 12 }}>
            {/* Weather chip — hides when no data; uses GPS-resolved coords */}
            {weather && (
              <WeatherChip
                tempC={weather.tempC}
                conditionCode={weather.conditionCode}
                city={weather.city}
                mode={mode}
                accessibilityLabel={
                  weather.city
                    ? t('home.weather_a11y', { temp: Math.round(weather.tempC), city: weather.city })
                    : t('home.weather_a11y_no_city', { temp: Math.round(weather.tempC) })
                }
              />
            )}
            {/* Theme toggle */}
            <Pressable
              // Saved like Settings does, so it survives a restart (TG-93).
              onPress={() => setThemeMode(mode === 'dark' ? 'light' : 'dark')}
              style={{
                width: 36, height: 36, borderRadius: 18,
                backgroundColor: tokens.bg.elev1,
                borderWidth: 1, borderColor: tokens.line,
                alignItems: 'center', justifyContent: 'center',
              }}
              accessibilityRole="button"
              accessibilityLabel={t('home.toggle_theme', { defaultValue: 'Cambiar tema' })}
            >
              <Ionicons
                name={mode === 'dark' ? 'sunny-outline' : 'moon-outline'}
                size={16}
                color={tokens.ink.primary}
              />
            </Pressable>
            {/* Notifications */}
            {notifCenterEnabled && (
              <Pressable
                onPress={() => router.push('/notifications')}
                style={{
                  width: 36, height: 36, borderRadius: 18,
                  backgroundColor: tokens.bg.elev1,
                  borderWidth: 1, borderColor: tokens.line,
                  alignItems: 'center', justifyContent: 'center',
                }}
                accessibilityRole="button"
                accessibilityLabel={t('notifications.title')}
              >
                <Ionicons name={unreadCount > 0 ? 'notifications' : 'notifications-outline'} size={16} color={tokens.ink.primary} />
                <UnreadBadge testID="home-unread-badge" count={unreadCount} />
              </Pressable>
            )}
            {/* Avatar */}
            <View style={{ width: 36, height: 36, borderRadius: 18, backgroundColor: tokens.accent.orange, alignItems: 'center', justifyContent: 'center' }}>
              {/* Its circle does not grow, so neither does its letter past what fits. */}
              <Text maxFontSizeMultiplier={1.3} style={{ fontFamily: 'BricolageGrotesque_700Bold', fontSize: 15, color: '#FFFBF5' }}>
                {initial}
              </Text>
            </View>
          </View>
        </View>

        {/* ── Location-denied banner ── */}
        {locationDenied && (
          <Pressable
            onPress={async () => {
              const { status } = await Location.requestForegroundPermissionsAsync();
              if (status === 'granted') setLocationDenied(false);
            }}
            style={{
              flexDirection: 'row', alignItems: 'center', gap: 8,
              padding: 12, marginBottom: 14, borderRadius: 12,
              backgroundColor: mode === 'dark' ? 'rgba(255,181,71,0.14)' : '#FEF3C7',
            }}
          >
            <Ionicons name="location-outline" size={18} color={tokens.accent.warm} />
            <Text style={{ flex: 1, fontFamily: 'Inter_500Medium', fontSize: 13, color: tokens.ink.primary }}>
              {t('home.location_denied_title', { defaultValue: 'Activa tu ubicación para encontrar viajes' })}
            </Text>
          </Pressable>
        )}

        {/* ── Balance ── */}
        <BalanceHeroCard
          balanceTc={walletBalance}
          balanceUsd={walletBalance === null || usdCupRate === null ? null : walletUsdBreakdown({ balanceCup: walletBalance, usdCupRate, anchorUsdCents: walletAnchorUsdCents, unbackedCup: null }).equivalentUsd}
          mode={mode}
          label={t('home.balance_label', { defaultValue: 'Saldo disponible' })}
          note={
            homeBalance.kind === 'cached'
              ? homeBalance.readAt === null
                ? t('home.balance_last_known', { defaultValue: 'Último saldo conocido. No pudimos actualizarlo.' })
                : t('home.balance_last_known_at', { time: formatTime(new Date(homeBalance.readAt).toISOString()) })
              : homeBalance.kind === 'unavailable'
                ? t('home.balance_unavailable', { defaultValue: 'Sin datos de saldo. Revisa tu conexión.' })
                : walletBalance === 0
                  ? t('home.balance_zero_explanation')
                  : undefined
          }
          // '/wallet' does not exist — apps/client/app/wallet/ only holds
          // gift.tsx, so this landed on +not-found. The `as never` cast was
          // silencing the typed-route error that would have caught it.
          onPress={() => router.push('/(tabs)/wallet')}
        />

        {/* ── Destination ask ── */}
        <View style={{ marginTop: 28 }}>
          <DisplayHeading mode={mode}>
            {t('home.where_to_cuban', { defaultValue: '¿A dónde vamos hoy?' })}
          </DisplayHeading>
          <Pressable
            onPress={() => { resetServiceSelection(); setFlowStep('selecting'); }}
            style={{
              marginTop: 14,
              flexDirection: 'row', alignItems: 'center', gap: 12,
              backgroundColor: tokens.bg.elev1,
              borderRadius: 999,
              borderWidth: 1, borderColor: tokens.line,
              paddingHorizontal: 18, paddingVertical: 14,
            }}
            accessibilityRole="search"
            accessibilityLabel={t('home.where_to')}
          >
            <Ionicons name="search" size={20} color={tokens.accent.orange} />
            <Text style={{ flex: 1, fontFamily: 'Inter_500Medium', fontSize: 15, color: tokens.ink.secondary }}>
              {t('home.search_placeholder_cuban', { defaultValue: 'Buscar dirección o lugar…' })}
            </Text>
          </Pressable>
        </View>

        {/* ── Split invites inline (existing feature) ── */}
        <View style={{ marginTop: 12 }}>
          <SplitInviteCard />
        </View>

        {/* ── Recientes ── */}
        {recentPlaces.length > 0 && (
          <View style={{ marginTop: 24 }}>
            <Text style={{ fontFamily: 'JetBrainsMono_600SemiBold', fontSize: 10, letterSpacing: 2, color: tokens.ink.subtle, marginBottom: 8 }}>
              {t('home.recents_label', { defaultValue: 'RECIENTES' })}
            </Text>
            <RecentPlacesList
              places={recentPlaces}
              onSelect={handleRecentSelect}
              mode={mode}
            />
          </View>
        )}

        {/* ── Tu último viaje ── 1-tap re-book of the last completed trip */}
        {returnTarget && (
          <View style={{ marginTop: 24 }}>
            <Text style={{ fontFamily: 'JetBrainsMono_600SemiBold', fontSize: 10, letterSpacing: 2, color: tokens.ink.subtle, marginBottom: 8 }}>
              {t('home.last_ride_label', { defaultValue: 'TU ÚLTIMO VIAJE' })}
            </Text>
            <Pressable
              onPress={() => {
                triggerHaptic('light');
                setDropoff(usableStoredAddress(returnTarget.address, returnTarget.location), returnTarget.location, returnTarget.notes);
                resetServiceSelection(); // passenger trip — never inherit a stuck mensajería mode
                setFlowStep('selecting');
              }}
              style={{
                backgroundColor: tokens.bg.elev1,
                borderColor: tokens.line,
                borderWidth: 1,
                borderRadius: 16,
                padding: 14,
                flexDirection: 'row',
                alignItems: 'center',
                gap: 12,
              }}
              accessibilityRole="button"
              accessibilityLabel={t('home.last_ride_a11y', {
                address: returnShown,
              })}
            >
              <View
                style={{
                  width: 40,
                  height: 40,
                  borderRadius: 999,
                  backgroundColor: tokens.accent.orangeGlow,
                  alignItems: 'center',
                  justifyContent: 'center',
                }}
              >
                <Ionicons name="repeat" size={20} color={tokens.accent.orange} />
              </View>
              <View style={{ flex: 1 }}>
                <Text
                  style={{
                    fontFamily: 'Inter',
                    fontSize: 13,
                    // TG-100: ink.subtle is 4.29:1 on the dark raised card; secondary is 10:1.
                    color: mode === 'dark' ? tokens.ink.secondary : tokens.ink.subtle,
                    marginBottom: 2,
                  }}
                >
                  {t('home.go_back_to', { defaultValue: '¿Volver a' })}
                </Text>
                <Text
                  numberOfLines={1}
                  style={{
                    fontFamily: 'Inter',
                    fontSize: 15,
                    fontWeight: '600',
                    color: tokens.ink.primary,
                  }}
                >
                  {returnShown}?
                </Text>
              </View>
              <Ionicons name="chevron-forward" size={18} color={tokens.ink.subtle} />
            </Pressable>
          </View>
        )}

        {/* ── Capitolio divider (Cuban identity marker) ── */}
        <CapitolioDivider mode={mode} height={72} />

        {/* ── Lugares con beneficio ── partner places near the passenger.
            Sits ABOVE Promos deliberately. This is the surface a partner
            business is given in exchange for absorbing a free coffee, so
            burying it as the fourth horizontal card row would make the deal
            worth little and the "hero card" treatment pointless. It costs
            TriciGo's own ride promos one position.

            Renders nothing without a fix or without a place in range.
            `userCenter` is a GeoJSON [longitude, latitude] tuple — the same
            state that centres the map and feeds useWeather, reused here to
            avoid a second location subscription. Note the order: [1] is
            latitude. A swap type-checks cleanly, both members being numbers,
            so it would fail silently. */}
        <PartnerPlacesCarousel
          latitude={userCenter?.[1] ?? null}
          longitude={userCenter?.[0] ?? null}
          tokens={tokens}
          onSelect={(place) => {
            setDropoff(place.name, { latitude: place.latitude, longitude: place.longitude });
            resetServiceSelection(); // passenger trip — never inherit a stuck mensajería mode
            setFlowStep('selecting');
          }}
        />

        {/* ── Promos ── horizontal scroll of active promotions */}
        {activePromos.length > 0 && (
          <View style={{ marginTop: 24 }}>
            <Text style={{ fontFamily: 'JetBrainsMono_600SemiBold', fontSize: 10, letterSpacing: 2, color: tokens.ink.subtle, marginBottom: 8 }}>
              {t('home.promos_label', { defaultValue: 'PROMOS' })}
            </Text>
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={{ gap: 10, paddingRight: 16 }}
            >
              {activePromos.map((promo) => {
                // Marketing copy (title_es) wins when the admin filled it;
                // otherwise synthesize a headline from discount_percent /
                // discount_fixed_cup (whole CUP, applied directly by
                // validate_promo_code — NOT centavos).
                const headline = promo.title_es
                  || (promo.discount_percent
                    ? `${promo.discount_percent}% OFF`
                    : promo.discount_fixed_cup
                      ? `${promo.discount_fixed_cup} CUP`
                      : '🎁');
                const expiry = promo.valid_until
                  ? new Date(promo.valid_until).toLocaleDateString('es', { day: 'numeric', month: 'short' })
                  : null;
                return (
                  <Pressable
                    key={promo.id}
                    onPress={() => {
                      // Prefill the promo into the booking flow (the booking
                      // promo field reads useRideStore.promoCode). Was wrongly
                      // routing to /profile/referral (unrelated to promos).
                      useRideStore.getState().choosePromoCode(promo.code, 'link');
                      triggerSelection();
                      Alert.alert(
                        t('home.promo_ready_title', { defaultValue: 'Código listo' }),
                        t('home.promo_ready_body', {
                          defaultValue: 'Aplicamos "{{code}}" a tu próxima reserva. Verifícalo en el campo de código promocional.',
                          code: promo.code,
                        }),
                      );
                    }}
                    style={{
                      width: 220,
                      backgroundColor: tokens.bg.elev1,
                      borderColor: tokens.accent.orange,
                      borderWidth: 1,
                      borderRadius: 16,
                      padding: 14,
                    }}
                    accessibilityRole="button"
                    accessibilityLabel={t('home.promo_card_a11y', {
                      defaultValue: 'Promo {{code}}: {{headline}}',
                      code: promo.code,
                      headline,
                    })}
                  >
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, marginBottom: 8 }}>
                      <View
                        style={{
                          width: 28,
                          height: 28,
                          borderRadius: 999,
                          backgroundColor: tokens.accent.orangeGlow,
                          alignItems: 'center',
                          justifyContent: 'center',
                        }}
                      >
                        <Ionicons name="pricetag" size={14} color={tokens.accent.orange} />
                      </View>
                      <Text
                        style={{
                          fontFamily: 'JetBrainsMono_500Medium',
                          fontSize: 11,
                          color: tokens.ink.subtle,
                          letterSpacing: 0.5,
                        }}
                      >
                        {promo.code}
                      </Text>
                    </View>
                    <Text
                      style={{
                        fontFamily: 'BricolageGrotesque_700Bold',
                        fontSize: 22,
                        color: tokens.accent.orange,
                        marginBottom: 4,
                      }}
                    >
                      {headline}
                    </Text>
                    {expiry && (
                      <Text
                        style={{
                          fontFamily: 'JetBrainsMono_400Regular',
                          fontSize: 10,
                          color: tokens.ink.subtle,
                          letterSpacing: 0.5,
                        }}
                      >
                        {t('home.promo_expires', { date: expiry })}
                      </Text>
                    )}
                  </Pressable>
                );
              })}
            </ScrollView>
          </View>
        )}

        {/* ── Campañas (announcements) ── curated content cards from admin */}
        {announcements.length > 0 && (
          <View style={{ marginTop: 24 }}>
            <Text style={{ fontFamily: 'JetBrainsMono_600SemiBold', fontSize: 10, letterSpacing: 2, color: tokens.ink.subtle, marginBottom: 8 }}>
              {t('home.campaigns_label', { defaultValue: 'CAMPAÑAS' })}
            </Text>
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={{ gap: 10, paddingRight: 16 }}
            >
              {announcements.map((a) => {
                const handlePress = () => {
                  // Resolve cta_url through the shared resolver so a value like
                  // '/book' (a web-only route) starts the in-app booking flow
                  // instead of router.push'ing a non-existent route → 404.
                  const action = resolveAnnouncementCta(a.cta_url);
                  switch (action.kind) {
                    case 'book':
                      // '/(tabs)?service=mensajeria' → preselect mensajería;
                      // plain '/(tabs)' → normal trip (don't inherit a stuck mode).
                      if (action.service) { useRideStore.getState().setCorporateAccount(null); setServiceType(action.service); }
                      else resetServiceSelection();
                      setFlowStep('selecting');
                      break;
                    case 'route':
                      router.push(action.path as never);
                      break;
                    case 'external':
                      // tricigo://, https://, mailto:, tel: → system handler
                      Linking.openURL(action.url).catch(() => {
                        // dead link — best-effort, ignore silently
                      });
                      break;
                    case 'none':
                      break; // empty or unrecognised path → no-op (never 404)
                  }
                };
                return (
                  <Pressable
                    key={a.id}
                    onPress={handlePress}
                    style={{
                      width: 260,
                      backgroundColor: tokens.bg.elev1,
                      borderColor: tokens.line,
                      borderWidth: 1,
                      borderRadius: 16,
                      overflow: 'hidden',
                    }}
                    accessibilityRole="button"
                    accessibilityLabel={a.title_es}
                  >
                    {a.image_url ? (
                      <Image
                        source={{ uri: a.image_url }}
                        style={{ width: '100%', height: 110 }}
                        resizeMode="cover"
                      />
                    ) : (
                      <View
                        style={{
                          width: '100%',
                          height: 110,
                          backgroundColor: tokens.bg.elev2,
                          alignItems: 'center',
                          justifyContent: 'center',
                        }}
                      >
                        <Ionicons name="megaphone-outline" size={32} color={tokens.accent.orange} />
                      </View>
                    )}
                    <View style={{ padding: 12 }}>
                      <Text
                        numberOfLines={2}
                        style={{
                          fontFamily: 'BricolageGrotesque_700Bold',
                          fontSize: 14,
                          color: tokens.ink.primary,
                          marginBottom: 4,
                          lineHeight: 18,
                        }}
                      >
                        {a.title_es}
                      </Text>
                      {a.body_es && (
                        <Text
                          numberOfLines={2}
                          style={{
                            fontFamily: 'Inter',
                            fontSize: 11,
                            color: tokens.ink.subtle,
                            lineHeight: 14,
                            marginBottom: a.cta_label_es ? 8 : 0,
                          }}
                        >
                          {a.body_es}
                        </Text>
                      )}
                      {a.cta_label_es && a.cta_url && (
                        <View
                          style={{
                            alignSelf: 'flex-start',
                            paddingHorizontal: 10,
                            paddingVertical: 4,
                            borderRadius: 999,
                            backgroundColor: tokens.accent.orange,
                          }}
                        >
                          <Text
                            style={{
                              fontFamily: 'JetBrainsMono_600SemiBold',
                              fontSize: 10,
                              letterSpacing: 0.5,
                              color: '#FFFBF5',
                            }}
                          >
                            {a.cta_label_es.toUpperCase()}
                          </Text>
                        </View>
                      )}
                    </View>
                  </Pressable>
                );
              })}
            </ScrollView>
          </View>
        )}

        {/* ── Novedades (blog) ── horizontal scroll of recent posts */}
        {blogPosts.length > 0 && (
          <View style={{ marginTop: 24 }}>
            <Text style={{ fontFamily: 'JetBrainsMono_600SemiBold', fontSize: 10, letterSpacing: 2, color: tokens.ink.subtle, marginBottom: 8 }}>
              {t('home.news_label', { defaultValue: 'NOVEDADES' })}
            </Text>
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={{ gap: 10, paddingRight: 16 }}
            >
              {blogPosts.map((post) => (
                <Pressable
                  key={post.id}
                  onPress={() => router.push('/profile/blog')}
                  style={{
                    width: 240,
                    backgroundColor: tokens.bg.elev1,
                    borderColor: tokens.line,
                    borderWidth: 1,
                    borderRadius: 16,
                    overflow: 'hidden',
                  }}
                  accessibilityRole="button"
                  accessibilityLabel={post.title_es}
                >
                  {post.cover_image_url ? (
                    <Image
                      source={{ uri: post.cover_image_url }}
                      style={{ width: '100%', height: 100 }}
                      resizeMode="cover"
                    />
                  ) : (
                    // Fallback gradient when no cover — uses brand orange.
                    <View
                      style={{
                        width: '100%',
                        height: 100,
                        backgroundColor: tokens.bg.elev2,
                        alignItems: 'center',
                        justifyContent: 'center',
                      }}
                    >
                      <Ionicons name="newspaper-outline" size={28} color={tokens.ink.subtle} />
                    </View>
                  )}
                  <View style={{ padding: 12 }}>
                    <Text
                      numberOfLines={2}
                      style={{
                        fontFamily: 'BricolageGrotesque_600SemiBold',
                        fontSize: 14,
                        color: tokens.ink.primary,
                        marginBottom: 4,
                        lineHeight: 18,
                      }}
                    >
                      {post.title_es}
                    </Text>
                    {post.excerpt_es && (
                      <Text
                        numberOfLines={2}
                        style={{
                          fontFamily: 'Inter',
                          fontSize: 11,
                          color: tokens.ink.subtle,
                          lineHeight: 14,
                        }}
                      >
                        {post.excerpt_es}
                      </Text>
                    )}
                  </View>
                </Pressable>
              ))}
            </ScrollView>
          </View>
        )}

        {/* ── Servicios: five in a line, or in threes (six, large text or a narrow phone) ── */}
        <Text style={{ fontFamily: 'JetBrainsMono_600SemiBold', fontSize: 10, letterSpacing: 2, color: tokens.ink.subtle, marginBottom: 10 }}>
          {t('home.services_label', { defaultValue: 'SERVICIOS' })}
        </Text>
        {/* The key draws the cards again when Moto Deportiva comes in after the first five: on Android the ones
            already there kept the width of five in a line, and their drawings ran into each other. */}
        <View key={servicesInRow} style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
          {services.map((slug) => (
            <View key={slug} style={{ flexDirection: 'row', flexGrow: 1, flexBasis: servicesInRow === 3 ? '30%' : 0 }}>
              <ServiceIconButton
                icon={vehicleSelectionImages[slug]}
                name={slug === 'moto_deportiva'
                  ? t('service_type.moto_deportiva', { defaultValue: 'Moto Deportiva' })
                  : t(`service_type.${slug}` as const, { defaultValue: slug.split('_')[0]!.charAt(0).toUpperCase() + slug.split('_')[0]!.slice(1) })}
                dense
                mode={mode}
                onPress={() => {
                  // Moto Deportiva off or busy: opening the selection would show
                  // no card (it needs a trip first) or silently pick another
                  // service, so say why right here instead.
                  if (slug === 'moto_deportiva' && !motoDeportivaCard.requestable) {
                    Toast.show({
                      type: 'info',
                      text1: motoDeportivaCard.reason === 'busy'
                        ? t('moto_deportiva.busy', { defaultValue: 'Ocupada · en un viaje' })
                        : t('moto_deportiva.unavailable', { defaultValue: 'No disponible ahora' }),
                    });
                    return;
                  }
                  // Preselect the tapped service type, then go to selecting view.
                  // Sticky-serviceType fix: this was missing, so every SERVICIOS
                  // button just opened SelectingView with whatever serviceType was
                  // left over (e.g. a previous mensajería order). Now the tapped
                  // slug is the source of truth.
                  useRideStore.getState().setCorporateAccount(null); // a company is chosen on each trip (TG-486)
                  setServiceType(slug);
                  setFlowStep('selecting');
                }}
              />
            </View>
          ))}
        </View>

        {/* ── Driver count chip (subtle) ── */}
        {driverCount !== null && driverCount > 0 && (
          <View style={{ marginTop: 20, flexDirection: 'row', alignItems: 'center', gap: 6, alignSelf: 'flex-start', paddingHorizontal: 10, paddingVertical: 5, borderRadius: 999, backgroundColor: tokens.bg.elev1, borderWidth: 1, borderColor: tokens.line }}>
            <View style={{ width: 6, height: 6, borderRadius: 3, backgroundColor: '#22C55E' }} />
            <Text style={{ fontFamily: 'JetBrainsMono_500Medium', fontSize: 11, color: tokens.ink.secondary }}>
              {t('home.drivers_active_short', { count: driverCount })}
            </Text>
          </View>
        )}
      </ScrollView>
    </View>
  );
}

// ── IdleView Styles (Uber-style fullscreen map) ──
const idleStyles = StyleSheet.create({
  searchBarContainer: {
    position: 'absolute',
    left: 16,
    right: 60,
    zIndex: 10,
  },
  searchBar: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#fff',
    borderRadius: 14,
    paddingHorizontal: 16,
    paddingVertical: 14,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.12,
    shadowRadius: 12,
    elevation: 6,
  },
  notifBell: {
    position: 'absolute',
    right: 16,
    zIndex: 10,
    width: 42,
    height: 42,
    borderRadius: 21,
    backgroundColor: '#fff',
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.1,
    shadowRadius: 6,
    elevation: 4,
  },
  notifBadge: {
    position: 'absolute',
    top: 2,
    right: 2,
    minWidth: 16,
    height: 16,
    borderRadius: 8,
    backgroundColor: '#EF4444',
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 3,
  },
  driverBadge: {
    position: 'absolute',
    right: 16,
    zIndex: 10,
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: 'rgba(0,0,0,0.65)',
    borderRadius: 20,
    paddingHorizontal: 12,
    paddingVertical: 6,
  },
  locationBanner: {
    position: 'absolute',
    left: 16,
    right: 16,
    zIndex: 10,
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: 'rgba(254,243,199,0.95)',
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 10,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.08,
    shadowRadius: 6,
    elevation: 3,
  },
  predictionCard: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#f9fafb',
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 10,
    marginRight: 10,
    width: 200,
    borderWidth: 1,
    borderColor: '#e5e7eb',
  },
  predictionIcon: {
    width: 32,
    height: 32,
    borderRadius: 16,
    backgroundColor: '#FFF7ED',
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 8,
  },
});

// X2.4: Geocoding coordinate validation
type PickerTarget = 'pickup' | 'dropoff' | 'waypoint';

/** State of the fullscreen pin picker (ConfirmLocationScreen). Null = closed. */
interface PickerState {
  target: PickerTarget;
  /** Opened to CONFIRM a point (search result, long-press, place tap): shows
   *  the "¿… es aquí?" caption. */
  confirm: boolean;
  /** Open ON this exact point instead of the draft's current value. */
  seed?: { latitude: number; longitude: number } | null;
  /** Keep the draft's address text when the pin is confirmed without moving
   *  (<20 m). NEVER together with a seed we know no address for: a
   *  long-press must not inherit the previous destination's label pinned
   *  to a new point (00537, incident b428022b). */
  keepAddress: boolean;
  /** The point is a ZONE result: ask to move the pin to the exact spot. */
  zoneHint?: boolean;
  /** Opened by "Solicitar" on a pickup the app wrote from an old GPS reading (TG-355). */
  oldPickup?: boolean;
}

function isValidCoordinate(lat: number, lng: number): boolean {
  return lat >= -90 && lat <= 90 && lng >= -180 && lng <= 180 && !(lat === 0 && lng === 0);
}

/** TG-89: why this trip is longer than a car's, or may be. */
function vehicleRouteNote(
  estimate: Pick<FareEstimate, 'vehicle_route' | 'estimated_distance_m'>,
  t: (key: string, opts?: Record<string, unknown>) => string,
): string {
  const place = estimate.vehicle_route?.place;
  return estimate.vehicle_route?.status === 'avoided'
    ? t('rider:ride.route_goes_around', { place, distance: formatDistance(estimate.estimated_distance_m) })
    : t('rider:ride.route_may_be_longer', { place });
}

// UBER-1.2: Format currency with thousand separators
function formatCurrency(amount: number): string {
  return Math.round(amount).toLocaleString('es-CU');
}

// UBER-1.1: Service metadata for recommendation cards
// defaultLabel / defaultDesc: the Spanish defaults of service_type.<slug> and service_desc.<slug>.
const SERVICE_META: Record<string, { defaultLabel: string; defaultDesc: string; maxPax: number; slug: ServiceTypeSlug }> = {
  moto_standard: { defaultLabel: 'Moto', defaultDesc: 'Rápido', maxPax: 1, slug: 'moto_standard' },
  moto_deportiva: { defaultLabel: 'Moto Deportiva', defaultDesc: 'Exclusiva', maxPax: 1, slug: 'moto_deportiva' },
  // TG-106: what it is, not "Económico" (it costs more than the moto for the same trip).
  triciclo_basico: { defaultLabel: 'Triciclo', defaultDesc: 'Hasta 6 personas', maxPax: 6, slug: 'triciclo_basico' },
  auto_standard: { defaultLabel: 'Auto', defaultDesc: 'Cómodo', maxPax: 4, slug: 'auto_standard' },
  auto_confort: { defaultLabel: 'Confort', defaultDesc: 'Premium', maxPax: 4, slug: 'auto_confort' },
  mensajeria: { defaultLabel: 'Mensajería', defaultDesc: 'Paquetes', maxPax: 0, slug: 'mensajeria' },
  bicicleta_envio: { defaultLabel: 'Bicicleta', defaultDesc: 'Paquetes', maxPax: 0, slug: 'bicicleta_envio' },
};

// Vehicle selection icons (used in service cards)
const VEHICLE_ICONS: Record<string, any> = {
  moto_standard: require('../../assets/vehicles/selection/moto.png'),
  moto_deportiva: require('../../assets/vehicles/selection/moto_deportiva.png'),
  triciclo_basico: require('../../assets/vehicles/selection/triciclo.png'),
  // TODO: dedicated side-view almendrón selection asset still pending.
  // markers/auto_clasico.png is top-down style — looked wrong in the
  // selection card (per user QA 2026-05-13). Using selection/auto.png
  // (modern sedan side-view) until a proper almendrón selection asset
  // lands. Map markers continue using auto_clasico.png correctly.
  auto_standard: require('../../assets/vehicles/selection/auto.png'),
  auto_confort: require('../../assets/vehicles/selection/confort.png'),
  mensajeria: require('../../assets/vehicles/selection/mensajeria.png'),
  bicicleta_envio: require('../../assets/vehicles/selection/bicicleta.png'),
};

/** Room for the longest word of a vehicle's name at the normal text size: "Motorcycle" is 70 points on Android and 77 on iPhone. */
const VEHICLE_NAME_ROOM = 80;

// ── Selecting View ─────────────────────────────────────────

/** The fade over the end of the booking sheet's list: its last line clears it, scrolled to the end. */
const SHEET_LIST_FADE = 20;
// Over the list: the sheet's padding, its handle and the space under it.
const SHEET_HANDLE_HEIGHT = 24;

// The `waypoint` variant is the same one added to searchingField so
// the waypoint-search map-picker flow can be wired later. Keeps the
// two types aligned (same setter accepts the same values).
type PricedSelection = { booking: number; service: ServiceTypeSlug };

/** The rows of the address card. With large text they can ask for more than the screen has: then they scroll. */
function AddressRows({ scrolls, maxHeight, children }: { scrolls: boolean; maxHeight?: number; children: React.ReactNode }) {
  if (!scrolls) return <>{children}</>;
  return (
    <ScrollView testID="address-rows" style={{ maxHeight, flexGrow: 0 }} nestedScrollEnabled keyboardShouldPersistTaps="handled">
      {children}
    </ScrollView>
  );
}

function SelectingView({ openPicker, companies, homePromoCode, keptSizes, pricedSelection }: {
  openPicker: (state: PickerState | null) => void;
  companies: ReturnType<typeof useCorporateAccounts>;
  homePromoCode: string | null;
  keptSizes: KeptSizes;
  pricedSelection: React.MutableRefObject<PricedSelection | null>;
}) {
  const online = useOnlineStatus();
  // BUG-282 (revised) — initial map center.
  // Two-stage resolution: (1) AsyncStorage cache for an instant first
  // frame, (2) fresh GPS fix that overrides the cache once it arrives.
  // Without (2), a first-ever install (empty cache) or a stale cache
  // would leave the map stuck at the demo fallback (São Paulo) even
  // when the user is somewhere else (e.g. Foz do Iguaçu). The Camera's
  // `key` prop in RideMapView remounts cleanly on each update.
  // Permission was already requested in IdleView, so this only reads it.
  const userCenter = useTwoStageUserCenter(true);
  // TG-480: with larger text, a vehicle keeps room for a whole word of its name and the price goes
  // under it when both do not fit ("Mensajer|ía" at 200 %). A minimum width, and not a basis: Yoga
  // ignores the basis when only one part of a row can grow. `Text` grows up to twice.
  const { fontScale } = useWindowDimensions();
  const vehicleRowWraps = { flexWrap: 'wrap', justifyContent: 'flex-end' } as const;
  const vehicleNameRoom = { minWidth: VEHICLE_NAME_ROOM * Math.min(fontScale, 2) };
  const mapRef = useRef<RideMapViewHandle>(null);
  // The keyboard covered the fields in the sheet (TG-150 on an iPhone, TG-84 on
  // Android): the sheet sits on the keyboard while it is open. Android counts the
  // keyboard from the top of the navigation bar, and this screen ends under it.
  const rootRef = useRef<View>(null);
  const sheetRef = useRef<View>(null);
  const keyboardHeight = useKeyboardInset(rootRef, sheetRef);
  const searchKeyboard = useAndroidKeyboardInset(rootRef);
  const insets = useSafeAreaInsets();
  const sheetBottom = Platform.OS === 'android' && keyboardHeight > 0 ? keyboardHeight + insets.bottom : keyboardHeight;
  const { mapDetail } = useMapDetail();
  const { locate: locateMe, isLocating } = useLocateMe(
    useCallback((lng: number, lat: number) => {
      mapRef.current?.flyTo(lng, lat);
    }, []),
    useCallback(() => mapRef.current?.touches() ?? 0, []),
  );
  const { t, i18n } = useTranslation('rider');
  const { shownAddress } = useShownAddress();
  const user = useAuthStore((s) => s.user);
  const resolvedScheme = useThemeStore((s) => s.resolvedScheme);
  const mode: 'light' | 'dark' = resolvedScheme;
  const tokens = mode === 'dark' ? cubanDark : cubanLight;
  // TG-100: the texts of a chosen option, on its orange tint. The brand's orange stays at 3.1–4:1 there, and the
  // lighter greys of the dark theme at 3.2–3.9:1.
  const chosenInk = mode === 'dark' ? colors.link.onDark : colors.link.onLight;
  const chosenHint = mode === 'dark' ? { color: tokens.ink.secondary } : undefined;
  // An option that cannot be taken now: told apart by its surface and its border, not by dimming its texts.
  const lockedSurface = mode === 'dark' ? tokens.bg.paper : colors.neutral[100];
  const overMap = useOverMap();
  const {
    draft,
    prefetchedPickup,
    allFareEstimates,
    setPickup,
    setAutomaticPickup,
    setDropoff,
    swapPickupDropoff,
    setServiceType,
    setPaymentMethod,
    setDeliveryField,
    setPassengerCount,
    setShareRide,
    setWalletRatio,
    setScheduledAt,
    setFlowStep,
    resetDraft,
    addWaypoint,
    removeWaypoint,
    updateWaypoint,
    isLoading,
    pendingFares,
    error,
    errorCode,
    promoBooking,
    promoCode,
    setPromoCode,
    fareEstimate,
  } = useRideStore();
  const promoResult = useRideStore(promoResultOf);
  const isFareEstimating = useRideStore(isSelectedFarePending);
  const scheduledRidesEnabled = useFeatureFlag('scheduled_rides_enabled');
  const { requestEstimate, refreshEstimate, confirmRide, validatePromo, validatingPromo } = useRideActions();
  const { card: motoCard, setWaitlist: setMotoWaitlist } = useMotoDeportivaStatus(true);
  // "Avísame": ask for push permission only while it is still undetermined
  // (shouldSpendPushPrompt); if the OS will not ask again, open the soft-ask
  // sheet (Settings deep-link). The waitlist is joined whatever the answer:
  // the notice still lands in the inbox.
  const onNotifyMotoDeportiva = useCallback(async () => {
    try {
      const perm = await Notifications.getPermissionsAsync();
      const uid = useAuthStore.getState().user?.id;
      if (perm.status !== 'granted' && uid) {
        if (shouldSpendPushPrompt(perm)) {
          // Asking for the notice is asking for notifications: the app's
          // switch follows, or the token would not be kept.
          await switchNotificationsOn();
          await registerPushTokenForUser(uid, { promptIfNeeded: true });
        } else {
          // The OS will not ask again (denied, with or without canAskAgain):
          // the sheet deep-links to Settings.
          requestNotificationPermissionSheet();
        }
      }
    } catch { /* best effort */ }
    try {
      await setMotoWaitlist(true);
    } catch {
      Toast.show({ type: 'error', text1: t('moto_deportiva.notify_failed', { defaultValue: 'No pudimos guardar tu aviso. Intenta de nuevo.' }) });
    }
  }, [setMotoWaitlist, t]);
  const onLeaveMotoDeportivaWaitlist = useCallback(async () => {
    try { await setMotoWaitlist(false); } catch { /* best effort */ }
  }, [setMotoWaitlist]);
  // Why the Moto Deportiva cannot be requested now, or null. If it was chosen it stays chosen, says why
  // and the request button is off; the app never picks Moto in its place (Eduardo, 25/12).
  // The server also rejects it for company-paid and scheduled rides.
  const motoLockedReason = !motoCard.requestable
    ? (motoCard.reason === 'busy'
      ? t('moto_deportiva.busy', { defaultValue: 'Ocupada · en un viaje' })
      : t('moto_deportiva.unavailable', { defaultValue: 'No disponible ahora' }))
    : draft.corporateAccount || draft.scheduledAt
      ? t('moto_deportiva.mode_blocked', { defaultValue: 'No disponible para viajes de empresa o programados' })
      : null;
  const motoChosenLocked = draft.serviceType === 'moto_deportiva' && motoLockedReason !== null;
  // When it becomes requestable, re-estimate so its price appears.
  const prevMotoRequestableRef = useRef(motoCard.requestable);
  useEffect(() => {
    if (!prevMotoRequestableRef.current && motoCard.requestable && draft.pickup?.location && draft.dropoff?.location) {
      requestEstimate();
    }
    prevMotoRequestableRef.current = motoCard.requestable;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [motoCard.requestable]);
  // TG-4: the same for the bicycle, which only the delivery form offers.
  const bicycleAvailable = useBicycleDelivery();
  const prevBicycleAvailableRef = useRef(bicycleAvailable);
  useEffect(() => {
    if (!prevBicycleAvailableRef.current && bicycleAvailable && draft.pickup?.location && draft.dropoff?.location) {
      requestEstimate();
    }
    prevBicycleAvailableRef.current = bicycleAvailable;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bicycleAvailable]);
  useSignupPromotion();
  const signupPromo = useRideStore((s) => s.signupPromo);
  const setPromoResult = useRideStore((s) => s.setPromoResult);
  const { recentAddresses } = useRecentAddresses();
  // Memoized lat/lng form of the user center — feeds the search overlay's
  // proximity-aware "Lugares populares" section and the destination
  // predictions (get_destination_suggestions has a proximity tier that was
  // dead on mobile while this was passed as null).
  const userCenterLatLng = useMemo(
    () => (userCenter ? { latitude: userCenter[1], longitude: userCenter[0] } : null),
    [userCenter],
  );
  const { predictions } = useDestinationPredictions(userCenterLatLng);
  const payer = draft.corporateAccount;
  const forSomeoneElse = useRideStore((s) => !!s.draft.guest || !!s.motoReplacement?.guestRequired);
  // Read again when the rider comes back, chooses a company, or one says no: what it allows may have changed.
  const refetchCompanies = companies.refetch;
  useRefreshOnFocus(refetchCompanies);
  const corporateRefusal = useRideStore((s) => s.corporateRefusal);
  const corporatePilotIds = useRideStore((s) => s.corporatePilotIds);
  // Only the administrators of a company may read its balance. For anyone else the server says it when
  // they ask for the ride.
  const [payerBalance, setPayerBalance] = useState<{ accountId: string; free: number } | null>(null);
  const payerId = payer?.id;
  useEffect(() => { if (payerId) refetchCompanies(); }, [payerId, corporateRefusal, refetchCompanies]);
  const refetchPayerBalance = useCallback(() => {
    if (!payerId) return;
    corporateService.readFreeBalance(payerId).then((free) => {
      // An answer that comes late is about a company that is not the chosen one any more.
      if (useRideStore.getState().draft.corporateAccount?.id === payerId) setPayerBalance(free === null ? null : { accountId: payerId, free });
    }).catch(() => {});
  }, [payerId]);
  useEffect(() => { refetchPayerBalance(); }, [refetchPayerBalance]);
  useRefreshOnFocus(refetchPayerBalance);
  const setEndpointAddress = useRideStore((s) => s.setEndpointAddress);
  const setPickupNotes = useRideStore((s) => s.setPickupNotes);
  const setDropoffNotes = useRideStore((s) => s.setDropoffNotes);
  // Which endpoint's details sheet is open (00578 notes for the driver).
  const [detailsTarget, setDetailsTarget] = useState<'pickup' | 'dropoff' | null>(null);

  // A long-press (or a place tap) on the map seeds the dropoff picker with
  // that exact point. keepAddress is false on purpose: we know no address for
  // a bare coordinate (00537).
  const openPickerAt = useCallback((lng: number, lat: number) => {
    openPicker({ target: 'dropoff', confirm: true, seed: { latitude: lat, longitude: lng }, keepAddress: false });
  }, [openPicker]);

  // Marker drag. The coordinate is committed the moment the finger lifts (the
  // pin stays put and the fare re-estimates); the label follows once the
  // reverse geocode lands, through setEndpointAddress so the estimate is not
  // cleared a second time.
  const [adjusting, setAdjusting] = useState<'pickup' | 'dropoff' | null>(null);
  const adjustGenRef = useRef(0);
  const [showDragHint, setShowDragHint] = useState(false);
  const handleMarkerDragEnd = useCallback((target: 'pickup' | 'dropoff') => async (lng: number, lat: number) => {
    const loc = { latitude: lat, longitude: lng };
    const prev = useRideStore.getState().draft[target];
    // The address of the place before is not this one's, and a ride can be asked for before the new
    // one is known: the point goes instead, which the server turns into the corner (00539).
    const point = `${lat.toFixed(5)}, ${lng.toFixed(5)}`;
    if (target === 'pickup') setPickup(point, loc, prev?.notes); else setDropoff(point, loc, prev?.notes);
    setShowDragHint(false);
    AsyncStorage.setItem('@tricigo/drag_hint_seen', '1').catch(() => {});
    const gen = ++adjustGenRef.current;
    setAdjusting(target);
    let address: string | null = null;
    try {
      address = await Promise.race([
        reverseGeocode(lat, lng),
        new Promise<null>((resolve) => setTimeout(() => resolve(null), 3000)),
      ]);
    } catch { /* fallback below */ }
    // Only the last drag on its way keeps the spinner.
    if (gen === adjustGenRef.current) setAdjusting(null);
    // The address is of the point the finger left, whichever end that point is now: the ends may have
    // been swapped, or another place chosen, while it was looked up. Written on another point, the
    // driver was sent to one place and read another (TG-8).
    const { draft: now } = useRideStore.getState();
    const end = ([target, target === 'pickup' ? 'dropoff' : 'pickup'] as const).find((one) => {
      const at = now[one]?.location;
      return !!at && coordsEqual(at, loc);
    });
    if (!end) return;
    // Same fallback ladder as ConfirmLocationScreen: never a placeholder.
    // "Cerca de X" and raw coordinates are sentinels the server backstop
    // (00539) upgrades with real intersection data at ride creation.
    if (!address || /^\s*-?\d{1,3}\.\d+\s*,\s*-?\d{1,3}\.\d+\s*$/.test(address)) {
      const preset = findNearestPreset(loc, 5000);
      address = preset ? `Cerca de ${preset.label}` : point;
    }
    setEndpointAddress(end, address);
  }, [setPickup, setDropoff, setEndpointAddress]);
  const handlePickupDragEnd = useMemo(() => handleMarkerDragEnd('pickup'), [handleMarkerDragEnd]);
  const handleDropoffDragEnd = useMemo(() => handleMarkerDragEnd('dropoff'), [handleMarkerDragEnd]);

  // First-time hint: dragging starts with a long-press on the pin, which
  // nothing on screen announces. Shown once, the first time both pins exist.
  useEffect(() => {
    if (!draft.pickup || !draft.dropoff) return;
    let cancelled = false;
    AsyncStorage.getItem('@tricigo/drag_hint_seen').then((seen) => {
      if (cancelled || seen) return;
      setShowDragHint(true);
      setTimeout(() => {
        if (!cancelled) setShowDragHint(false);
        AsyncStorage.setItem('@tricigo/drag_hint_seen', '1').catch(() => {});
      }, 7000);
    }).catch(() => {});
    return () => { cancelled = true; };
    // Only the first time both endpoints exist — not on every coordinate change.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [!!draft.pickup && !!draft.dropoff]);
  /** What the place at the destination takes off now, for a ride that is on its way (confirmRide). */
  const partnerNowRef = useRef({ cup: 0, pending: false, unknown: false });
  const debouncedConfirmRide = useDebouncePress(() => {
    if (!getOnlineStatus()) return;
    triggerHaptic('medium');
    void confirmRide({
      partnerDiscount: () => partnerNowRef.current,
      confirmPickup: (pickup) => openPicker({
        target: 'pickup',
        confirm: true,
        oldPickup: true,
        seed: pickup.location,
        keepAddress: !isPlaceholderAddress(pickup.address),
      }),
    });
  });
  const topInset = useTopEdgeFree() ? insets.top : 0;
  const waypointPoints = useMemo(
    () => draft.waypoints
      .filter((w): w is { address: string; location: NonNullable<typeof w.location> } => w.address !== '' && w.location !== null)
      .map((w) => ({ latitude: w.location.latitude, longitude: w.location.longitude })),
    [draft.waypoints],
  );
  const { coordinates: routeCoordinates, goesAround } = useRoutePolyline(draft.pickup?.location, draft.dropoff?.location, waypointPoints, selectedFareSlug(draft), selectedFareOf({ draft, allFareEstimates }));
  // ── Which vehicles can actually carry this package ──
  // Dispatch filters cargo offers fail-closed on accepts_cargo, weight and
  // category (00326 wired up by 00512). A rider who picks a vehicle that
  // cannot take their package gets ZERO offers and a ride that searches until
  // the stale-ride watchdog cancels it — with nothing on screen saying why.
  // These specs are the ones the form already collects; no extra fields are
  // asked of the rider.
  const deliverySpecs = useMemo(
    () => ({
      weightKg: deliveryAmount(draft.delivery.estimatedWeightKg, 'weight'),
      // TG-9 point 4: dispatch also checks the measures (find_best_drivers).
      lengthCm: deliveryAmount(draft.delivery.packageLengthCm, 'measure'),
      widthCm: deliveryAmount(draft.delivery.packageWidthCm, 'measure'),
      heightCm: deliveryAmount(draft.delivery.packageHeightCm, 'measure'),
      category: draft.delivery.packageCategory ?? undefined,
    }),
    [draft.delivery.estimatedWeightKg, draft.delivery.packageLengthCm, draft.delivery.packageWidthCm,
     draft.delivery.packageHeightCm, draft.delivery.packageCategory],
  );
  // The same form rules as the web (TG-9 point 6). A field typed wrong gets a
  // line under it; an empty required one is covered by the note above the button.
  const deliveryProblems = useMemo(() => deliveryDraftProblems(draft.delivery), [draft.delivery]);
  const deliveryFieldInvalid = (field: 'description' | 'recipient_name' | 'recipient_phone' | 'weight' | 'measures') =>
    deliveryProblems.some((p) => p.field === field && p.code === 'invalid');
  const { options: deliveryVehicleOptions } = useDeliveryVehicles(deliverySpecs, bicycleAvailable === true);
  const deliveryReasonLang: 'es' | 'en' | 'pt' =
    i18n.language?.startsWith('en') ? 'en' : i18n.language?.startsWith('pt') ? 'pt' : 'es';

  // Changing the weight or category can invalidate a vehicle already chosen.
  // Leaving it selected would let the rider book a delivery nobody can accept,
  // so the selection is cleared and they are asked to pick again.
  const selectedDeliveryOption = draft.delivery.deliveryVehicleType
    ? deliveryVehicleOptions.find((o) => o.type === draft.delivery.deliveryVehicleType)
    : undefined;
  useEffect(() => {
    if (selectedDeliveryOption && !selectedDeliveryOption.compatibility.compatible) {
      setDeliveryField('deliveryVehicleType', null);
    }
  }, [selectedDeliveryOption, setDeliveryField]);
  useEffect(() => {
    // A bicycle has no seat: choosing it clears "Acompaño el envío" (TG-4).
    if (draft.delivery.deliveryVehicleType === 'bicicleta' && draft.delivery.clientAccompanies) {
      setDeliveryField('clientAccompanies', false);
    }
    if (bicycleAvailable === false && draft.delivery.deliveryVehicleType === 'bicicleta') {
      setDeliveryField('deliveryVehicleType', null);
    }
  }, [bicycleAvailable, draft.delivery.deliveryVehicleType, draft.delivery.clientAccompanies, setDeliveryField]);

  // The same names the service picker uses, so the vehicle chips and the
  // note under them follow the app language (QA R9-06).
  const deliveryVehicleLabels = useMemo<Record<VehicleType, string>>(() => ({
    moto: t('service_type.moto_standard', { defaultValue: 'Moto' }),
    triciclo: t('service_type.triciclo_basico', { defaultValue: 'Triciclo' }),
    auto: t('service_type.auto_standard', { defaultValue: 'Auto' }),
    confort: t('service_type.auto_confort', { defaultValue: 'Confort' }),
    bicicleta: t('service_type.bicicleta_envio'),
  }), [t]);

  const deliveryBlockedNote = useMemo(() => {
    const blocked = deliveryVehicleOptions.filter((o) => !o.compatibility.compatible);
    if (blocked.length === 0) return null;
    if (blocked.length === deliveryVehicleOptions.length) {
      return t('delivery.no_vehicle_fits', {
        defaultValue: 'Ningún vehículo puede llevar este paquete. Revisa el peso o la categoría.',
      });
    }
    const first = blocked[0]!;
    const label = deliveryVehicleLabels[first.type];
    const reason = INCOMPATIBILITY_REASON_LABELS[first.compatibility.reason ?? '']?.[deliveryReasonLang];
    return reason ? `${label}: ${reason.toLowerCase()}` : null;
  }, [deliveryVehicleOptions, deliveryReasonLang, deliveryVehicleLabels, t]);

  // Compute selectedEstimate from allFareEstimates for the current service type.
  // Mensajería se cobra al precio del VEHÍCULO elegido (alinea con la web): resuelve
  // al slug del vehículo en vez del config plano de 'mensajeria'.
  // TG-106: and none without a vehicle. The flat 'mensajeria' price (3,371 in the
  // audit) matched no vehicle, and it was on the button of a delivery with none chosen.
  const deliveryVehicleChosen = !!draft.delivery.deliveryVehicleType;
  const selectedEstimateSlug: ServiceTypeSlug | null =
    draft.serviceType === 'mensajeria'
      ? (draft.delivery.deliveryVehicleType ? deliveryVehicleToSlug(draft.delivery.deliveryVehicleType) : null)
      : draft.serviceType;
  // A delivery reads its own copy of the vehicle's quote, without the zone minimum (00725).
  const selectedEstimate = selectedEstimateSlug
    ? estimateForRideMode(allFareEstimates?.[selectedEstimateSlug], draft.serviceType === 'mensajeria') ?? null
    : null;

  // 00665: validate the signup code's promotion without a tap, only for a
  // passenger ride the person pays (the rides the server applies it to). Same
  // conditions confirmRide uses for ride_mode and corporate_account_id. The
  // fare counts only once an estimate for the current route has landed:
  // requestEstimate clears the result before it fetches, and validating against
  // the previous route's fare in that window would show the wrong discount.
  const signupPromoFareCup = isFareEstimating || !fareEstimate
    ? 0
    : (selectedEstimate?.estimated_fare_cup ?? 0);
  const signupPromoEligible = draft.serviceType !== 'mensajeria' && !payer;
  // The field holds the signup code on a ride it doesn't apply to: "Aplicar"
  // is disabled and a caption says why (the effect below clears its result).
  const signupPromoBlocked =
    signupPromo != null && isSignupPromoCode(promoCode, signupPromo.code) && !signupPromoEligible;
  useEffect(() => {
    const action = signupPromoAction({
      promoCode,
      signupPromoCode: signupPromo?.code ?? null,
      hasResult: promoResult != null,
      validating: validatingPromo,
      fareCup: signupPromoFareCup,
      eligible: signupPromoEligible,
    });
    if (action === 'validate') void validatePromo({ auto: true });
    // Only the discount goes: a refusal is about the code, and says why again on a ride it applies to.
    else if (action === 'clear') useRideStore.getState().dropPromoDiscount();
  }, [promoCode, signupPromo?.code, promoResult, validatingPromo, signupPromoFareCup, signupPromoEligible, validatePromo, setPromoResult]);
  // TG-106: a code that was applied to a ride the rider cancelled comes back to
  // the next booking (cancelling released its use on the server) and is checked
  // again, without a tap, once that trip has its price. Same rule as the signup
  // code: only on a passenger ride the rider pays. On a delivery or a company
  // ride it stays in the field for the rider to apply or not. It never clears a
  // result: one there came from the rider's own tap.
  const carriedPromoCode = useRideStore((st) => (st.promoEntry.origin === 'carried' ? st.promoCode : null));
  const carriedIsSignupCode = !!signupPromo && isSignupPromoCode(carriedPromoCode ?? '', signupPromo.code);
  useEffect(() => {
    // The signup code has its own effect, above. Checking it here too undid that
    // effect's clear on a delivery, and the two validated and cleared without end.
    if (carriedIsSignupCode) return;
    const action = signupPromoAction({
      promoCode,
      signupPromoCode: carriedPromoCode,
      hasResult: promoResult != null,
      validating: validatingPromo,
      fareCup: signupPromoFareCup,
      eligible: signupPromoEligible,
    });
    if (action === 'validate') void validatePromo({ auto: true });
  }, [carriedIsSignupCode, promoCode, carriedPromoCode, promoResult, validatingPromo, signupPromoFareCup, signupPromoEligible, validatePromo]);

  // Live discount preview (promo + "Compartir viaje"). The share part follows
  // the server's rule (00559, shareRideDiscount) with the terms the server uses,
  // read from it (TG-106: 7 % and 4 seats were written in here, so a changed
  // setting showed a price the server would not charge). Without the terms
  // nothing is subtracted: the rider sees at most what the server charges.
  // passengerCount does NOT trigger a re-estimate, so gross stays stable while
  // only the overlay changes. The server is still authoritative.
  const grossCup = selectedEstimate?.estimated_fare_cup ?? 0;
  // The server discounts the fare without the stops (00633).
  const discountBase = discountBaseCup(selectedEstimate);
  const [shareTerms, setShareTerms] = useState<ShareRideTerms | null>(null);
  const refetchShareTerms = useCallback(() => {
    rideService.getShareRideTerms().then(setShareTerms).catch(() => setShareTerms(null));
  }, []);
  useRefreshOnFocus(refetchShareTerms);
  // What sharing saves with the seats the rider says they take, on or off.
  const sharePreview = draft.serviceType === 'triciclo_basico' && shareTerms
    ? shareRideDiscount({ base: discountBase, occupied: draft.passengerCount || 1, terms: shareTerms })
    : null;
  const shareOn = draft.serviceType === 'triciclo_basico' && draft.shareRide;
  const shareDiscountCup = shareOn && sharePreview ? sharePreview.discount : 0;
  const shareFreeSeats = sharePreview?.freeSeats ?? 0;
  // The seats the rider can say they take: up to capacity − 1, like the server.
  // The discount can count more seats than a triciclo has (shared_ride_seats, in the panel): nobody asks for those.
  const shareMaxOccupied = shareTerms ? Math.min(maxSharedOccupied(shareTerms), MAX_SEATS) : 3;
  const homeCodeInField = useRideStore((s) => s.promoEntry.origin === 'home');
  // A partner place at the destination and a code do not add up: the server takes the larger
  // (00559). For a company its limit is the company's own commission, which the preview does not
  // know, so there nothing is promised.
  const { discount: partnerDiscount, pending: partnerPending, unknown: partnerUnknown } = usePartnerDiscountRead(payer ? null : draft.dropoff?.location, discountBase, draft.serviceType === 'mensajeria' ? 'cargo' : 'passenger', selectedEstimate);
  const partnerDiscountCup = partnerDiscount?.discount_cup ?? 0;
  partnerNowRef.current = { cup: partnerDiscountCup, pending: partnerPending, unknown: partnerUnknown };
  // Nobody said what the place takes off: the home's code would be spent for nothing if it is more, so
  // it gives no discount and does not go, unless the rider asks for it. The line below says so (TG-467).
  const codeWaitsForTap = useRideStore(promoIsAutomatic) && !payer && partnerUnknown && !!promoResult?.valid;
  const promoDiscountCup = !payer && promoResult?.valid && !codeWaitsForTap ? (promoResult.discountAmount ?? 0) : 0;
  // The home's code loses to a larger discount of the place and is not sent then, so the price
  // waits for that answer (TG-84). A code the rider brought goes either way.
  const waitsForPlace = !payer && partnerPending && promoDiscountCup > 0 && homeCodeInField;
  const placeWins = partnerDiscountWins(promoDiscountCup, partnerDiscountCup);
  // Back from the map the code is checked again (see the effect that asks, below). Meanwhile, the whole
  // price, and its line waits.
  const recheckingPromo = useRideStore(promoToCheckAgain);
  const promoHolds = useRideStore(promoHoldsRequest);
  const codeInCheck = useRideStore((s) => s.promoEntry.beforeMap) > partnerDiscountCup && !payer && recheckingPromo;
  const bestDiscountCup = codeInCheck ? 0 : placeWins ? partnerDiscountCup : promoDiscountCup;
  const totalDiscountCup = Math.min(bestDiscountCup + shareDiscountCup, discountBase);
  const netCup = Math.max(0, grossCup - totalDiscountCup);
  const mixedWalletCup = Math.round(netCup * draft.walletRatio);
  const netTrc = (selectedEstimate?.estimated_fare_trc != null && grossCup > 0)
    ? Math.round(selectedEstimate.estimated_fare_trc * (netCup / grossCup))
    : selectedEstimate?.estimated_fare_trc;

  // More people than a shared trip takes (up to 6 fit in a triciclo, 00861): sharing is not
  // offered, and one turned on before the group grew goes off. The count is never lowered.
  const canShare = (draft.passengerCount || 1) <= shareMaxOccupied;
  useEffect(() => {
    if (draft.shareRide && !canShare) setShareRide(false);
  }, [draft.shareRide, canShare, setShareRide]);

  // "Compartir viaje" toggle.
  const handleShareRideToggle = (val: boolean) => {
    // Only the Triciclo is shared: turning it on chooses it, or a new price could change the vehicle.
    if (val) setServiceType(draft.serviceType);
    setShareRide(val);
  };

  // TG-106: the vehicle selected before the rider taps one: the last one used,
  // else the cheapest with seats for everyone (pickDefaultService). Decided once
  // the prices stopped arriving, so the selection does not hop while they land,
  // and never after the rider (or an entry point that names a vehicle) chose one.
  const applyDefaultServiceType = useRideStore((st) => st.applyDefaultServiceType);
  const [lastService, setLastService] = useState<string | null | undefined>(undefined);
  useEffect(() => {
    let cancelled = false;
    void readLastService(user?.id).then((v) => { if (!cancelled) setLastService(v); });
    return () => { cancelled = true; };
  }, [user?.id]);
  // Decided as soon as it can no longer change (decideDefaultService), and once
  // per trip and number of people: the refresh of the same trip's prices never
  // moves the selection, nor clears the error of a request that failed
  // (applyDefaultServiceType clears the store's error).
  const defaultPrices = useMemo(() => {
    const prices: PriceMap = {};
    for (const [slug, est] of Object.entries(allFareEstimates ?? {})) prices[slug as ServiceTypeSlug] = est?.estimated_fare_cup;
    return prices;
  }, [allFareEstimates]);
  // The automatic choice the rider already saw with a price in this booking. When its price fails (one more
  // stop, a lost answer) it stays, with the reason: no other vehicle is chosen for them. When its price
  // arrives, another trip decides again: what was the cheapest may cost far more there. Its own answer comes
  // first, or the vehicle would depend on which price landed before.
  const shownBefore = pricedSelection.current?.booking === promoBooking
    && pricedSelection.current.service === draft.serviceType
    && isDefaultableService(draft.serviceType)
    && fitsPassengers(draft.serviceType, draft.passengerCount || 1)
    && errorCode !== 'SERVICE_NOT_PRICED' && errorCode !== 'SERVICE_TYPE_INACTIVE';
  const shownHasNoPrice = shownBefore && !defaultPrices[draft.serviceType];
  const waitsForShown = shownHasNoPrice && pendingFares.includes(draft.serviceType);
  const keepPricedSelection = shownHasNoPrice && !waitsForShown;
  const defaultDecision = lastService === undefined || waitsForShown
    ? 'wait' as const
    : decideDefaultService({ prices: defaultPrices, pending: pendingFares, lastUsed: lastService, passengers: draft.passengerCount || 1 });
  const fareRoute = fareRouteOf(draft);
  const defaultKey = `${fareRoute}|${draft.passengerCount || 1}`;
  const [defaultDecidedFor, setDefaultDecidedFor] = useState<string | null>(null);
  useEffect(() => {
    if (draft.serviceTypeChosen || defaultDecision === 'wait' || !allFareEstimates) return;
    if (defaultDecidedFor === defaultKey) return;
    // It failed, so this trip is not decided yet: priced again, the answer decides like any other.
    if (keepPricedSelection) return;
    if (defaultDecision) applyDefaultServiceType(defaultDecision);
    // Nothing that fits has a price and the selection has no room for everyone:
    // not a decision. The button offers to price the trip again.
    else if (!fitsPassengers(draft.serviceType, draft.passengerCount || 1)) return;
    setDefaultDecidedFor(defaultKey);
  }, [draft.serviceTypeChosen, draft.serviceType, draft.passengerCount, defaultDecision, allFareEstimates, applyDefaultServiceType, defaultKey, defaultDecidedFor, keepPricedSelection]);
  // While the default can still change the selection the button prices nothing
  // (a tap would request a vehicle the selection then leaves), and an automatic
  // selection with no room for everyone is never requestable.
  const defaultSelection = defaultSelectionState({
    chosen: draft.serviceTypeChosen || keepPricedSelection,
    decision: defaultDecision,
    decided: defaultDecidedFor === defaultKey,
    selected: draft.serviceType,
    passengers: draft.passengerCount || 1,
  });
  useEffect(() => {
    if (!draft.pickup || !draft.dropoff) pricedSelection.current = null;
    else if (defaultSelection === 'ready' && fareEstimate && !isFareEstimating) {
      pricedSelection.current = { booking: promoBooking, service: draft.serviceType };
    }
  }, [draft.pickup, draft.dropoff, draft.serviceType, defaultSelection, fareEstimate, isFareEstimating, promoBooking, pricedSelection]);
  useHomePromo({
    code: homePromoCode,
    paused: !!payer,
    readyToPrefill: !!draft.pickup && !!draft.dropoff,
    eligible: signupPromoEligible,
    fareCup: defaultSelection === 'ready' && !isFareEstimating && fareEstimate
      ? discountBaseCup(selectedEstimate)
      : 0,
    validatingPromo,
    validatePromo,
  });

  const [savedLocations, setSavedLocations] = useState<SavedLocation[]>([]);
  // Includes 'waypoint' to match the existing UI branches that
  // handle stop-search. The setter for 'waypoint' isn't wired yet
  // (waypoints are added from a different entry point), but the
  // branches are ready for when it is — keeping the type union
  // aligned lets those code paths live without dead-comparison
  // warnings, and keeps the search UI future-proof.
  const [searchingField, setSearchingField] = useState<'pickup' | 'dropoff' | 'waypoint' | null>(null);
  const [pickupSuggestion, setPickupSuggestion] = useState<{
    latitude: number; longitude: number; address: string;
  } | null>(null);

  // Android back does what the visible controls do: the search panel's arrow
  // closes the panel, and the ✕ goes home discarding the draft. Without this
  // the press reached nothing on the home tab and Android closed the app.
  const closeBooking = () => {
    resetDraft();
    setFlowStep('idle');
    useRideStore.getState().finishMotoReplacement();
  };
  useAndroidBack(() => {
    if (searchingField) {
      setSearchingField(null);
      return true;
    }
    closeBooking();
    return true;
  });

  // Crowdsourcing — "Sugerir lugar" sheet visibility + snapshotted coords.
  // PR 3 of POI parity program. Coords default to user's location; we
  // could enhance later to use long-press on the map for "agregar aquí".

  /** Format fare based on payment method */
  const formatFare = useCallback((cupAmount: number, trcAmount?: number): string => {
    if (draft.paymentMethod === 'tricicoin') {
      return formatTRC(trcAmount ?? cupAmount);
    }
    return formatCUP(cupAmount);
  }, [draft.paymentMethod]);
  const [suggestionDismissed, setSuggestionDismissed] = useState(false);
  const [selectingDetailsExpanded, setSelectingDetailsExpanded] = useState(false);
  const [promoExpanded, setPromoExpanded] = useState(false);
  const { listRef: sheetListRef, sectionRef: promoFieldRef } = useRevealOnOpen(promoExpanded, SHEET_LIST_FADE);
  // TG-467: a code that could not be checked sends to «Aplicar». Closed, it opens and comes into view;
  // already open and scrolled away, it only comes back into view.
  const showPromoField = useCallback(() => {
    setPromoExpanded(true);
    revealSection(sheetListRef.current, promoFieldRef.current, SHEET_LIST_FADE);
  }, [sheetListRef, promoFieldRef]);
  // The answer to a tap on «Aplicar» lands under the field, half behind the edge of the list. Only
  // after a tap: a check the sheet makes by itself never moves the list.
  const promoMessageRef = useRef<View>(null);
  const [promoTapsAnswered, setPromoTapsAnswered] = useState(0);
  const applyPromo = useCallback(async () => {
    await validatePromo();
    setPromoTapsAnswered((n) => n + 1);
  }, [validatePromo]);
  useEffect(() => {
    if (promoTapsAnswered > 0) revealSection(sheetListRef.current, promoMessageRef.current, SHEET_LIST_FADE);
  }, [promoTapsAnswered, sheetListRef]);
  const revealTypedField = useRevealTypedField(sheetListRef, sheetBottom, SHEET_LIST_FADE);
  // null until read: an unread balance never claims the wallet falls short (TG-81).
  const [walletBalance, setWalletBalance] = useState<number | null>(null);
  // Read again on focus: the rider can leave to recharge and come back (TG-81).
  const refetchWalletBalance = useCallback(() => {
    if (!user?.id) return;
    walletService.getBalance(user.id).then((b) => setWalletBalance(b.available ?? 0)).catch(() => {});
  }, [user?.id]);
  useRefreshOnFocus(refetchWalletBalance);
  // A failed request reads the balance again: the check at the tap may have found
  // it short (the notice then offers its two ways out), or a recharge may have landed.
  useEffect(() => {
    if (error) refetchWalletBalance();
  }, [error, refetchWalletBalance]);

  // Nearest driver ETA
  const nearbyVehicles = useNearbyVehicles(
    draft.pickup?.location?.latitude,
    draft.pickup?.location?.longitude,
    draft.serviceType === 'mensajeria' && draft.delivery.deliveryVehicleType === 'bicicleta' ? 'bicicleta' : null,
  );

  // Pre-launch map QA: toggle that injects synthetic moving vehicles so
  // we can preview how peer markers render before real drivers are
  // online. Gated to dev/demo builds — never shown to real users.
  const vehiclePreviewAvailable =
    __DEV__ || process.env.EXPO_PUBLIC_DEMO_MODE === 'true';
  const [vehiclePreview, setVehiclePreview] = useState(false);
  useEffect(() => {
    if (!vehiclePreviewAvailable) return;
    AsyncStorage.getItem('client_vehicle_preview').then((val) => {
      if (val === '1') setVehiclePreview(true);
    }).catch(() => {});
  }, [vehiclePreviewAvailable]);
  const toggleVehiclePreview = useCallback(() => {
    setVehiclePreview((prev) => {
      const next = !prev;
      AsyncStorage.setItem('client_vehicle_preview', next ? '1' : '0').catch(() => {});
      return next;
    });
  }, []);
  // Center the preview on the user's location (NOT on pickup — the real
  // useNearbyVehicles needs a pickup, but the preview should work the
  // instant the map opens).
  const vehiclePreviewCenter = useMemo(
    () => (userCenter ? { lat: userCenter[1], lng: userCenter[0] } : null),
    [userCenter],
  );
  const previewVehicles = useTestVehicles(vehiclePreviewCenter, vehiclePreview);
  const nearestDriverETA = useMemo(() => {
    if (!draft.pickup?.location || !nearbyVehicles || nearbyVehicles.length === 0) return null;
    const distances = nearbyVehicles.map((v) => ({
      distance: haversineDistance(draft.pickup!.location, { latitude: v.latitude, longitude: v.longitude }),
    }));
    distances.sort((a, b) => a.distance - b.distance);
    const nearest = distances[0];
    if (!nearest) return null;
    return estimateVehicleEtaMinutes(nearest.distance);
  }, [draft.pickup?.location, nearbyVehicles]);

  // ETA per vehicle type (min ETA from nearby vehicles of that type)
  const etaByVehicleType = useMemo(() => {
    if (!nearbyVehicles || nearbyVehicles.length === 0 || !draft.pickup?.location) return {} as Record<string, number>;
    const result: Record<string, number> = {};
    for (const v of nearbyVehicles) {
      const dist = haversineDistance(draft.pickup!.location, { latitude: v.latitude, longitude: v.longitude });
      const etaMin = estimateVehicleEtaMinutes(dist);
      if (etaMin === null) continue;
      // Narrow through a local so `result[...]` doesn't resolve to
      // `number | undefined` under noUncheckedIndexedAccess.
      const existing = result[v.vehicle_type];
      if (existing === undefined || etaMin < existing) {
        result[v.vehicle_type] = etaMin;
      }
    }
    return result;
  }, [draft.pickup?.location, nearbyVehicles]);

  // A pick here is for this trip only. Each new trip starts with the default
  // from Settings (seeded from the profile below). The old "last used"
  // memory never applied: it only restored when the draft had no method, and
  // the draft always had one.
  const handlePaymentMethodChange = useCallback((method: 'cash' | 'tricicoin' | 'mixed') => {
    setPaymentMethod(method);
    // The reason under the button was about the old method (TG-81).
    useRideStore.getState().setError(null);
  }, [setPaymentMethod]);

  // Predictive pickup: suggest a better pickup point near a road
  useEffect(() => {
    setSuggestionDismissed(false);
    setPickupSuggestion(null);
    const loc = draft.pickup?.location;
    if (!loc) return;
    let cancelled = false;
    suggestPickupPoint(loc.latitude, loc.longitude).then((suggestion) => {
      if (!cancelled && suggestion) setPickupSuggestion(suggestion);
    });
    return () => { cancelled = true; };
  }, [draft.pickup?.location?.latitude, draft.pickup?.location?.longitude]);

  // Bug 11: Re-estimate fare when payment method changes
  // Bug 22/28: Clear promoResult so stale discount is not applied to new estimate
  const prevPaymentRef = useRef(draft.paymentMethod);
  useEffect(() => {
    if (draft.paymentMethod !== prevPaymentRef.current) {
      prevPaymentRef.current = draft.paymentMethod;
      const store = useRideStore.getState();
      store.dropPromoDiscount(true);
      const fe = store.fareEstimate;
      if (fe) requestEstimate();
    }
  }, [draft.paymentMethod, requestEstimate]);

  // PASS #3 PROMO-STALE: clear a validated promo when the service type changes.
  // The discount was validated against the previous service's fare; leaving it
  // would show a stale (possibly free-looking) price on the new fare. Mirrors
  // the payment-method effect above.
  // TG-106: the vehicle a delivery goes in counts too. The discount was priced
  // on the previous vehicle's fare, and the server prices it on the new one.
  // And so does the kind of ride: a Moto ride and a delivery by Moto share the
  // slug but not the quote (a zone minimum raises only the ride's, TG-36).
  const promoFareKey = `${draft.serviceType}|${selectedFareSlug(draft)}`;
  const prevServiceRef = useRef(promoFareKey);
  useEffect(() => {
    if (promoFareKey !== prevServiceRef.current) {
      prevServiceRef.current = promoFareKey;
      useRideStore.getState().dropPromoDiscount(true);
    }
  }, [promoFareKey]);

  // Load saved locations + ride preferences from the customer profile.
  //
  // The preferences half was missing, and that made the whole
  // /profile/ride-preferences screen decorative on mobile. It saves to
  // `customer_profiles.ride_preferences` correctly AND mirrors into the ride
  // store — but only the store copy ever reaches a ride (`useRide` sends
  // `rider_preferences` from the draft), and that store field is in-memory,
  // initialised to `{}` with no persistence, and wiped again by
  // `resetDraft()`. So the driver received your quiet-mode / temperature /
  // conversation / luggage choices only on rides booked in the same session
  // in which you happened to visit that screen. Cold start: nothing. The
  // column was read in exactly one place in the whole client — that screen,
  // reading back its own value.
  //
  // The web already seeds from the profile before booking
  // (apps/web/src/app/book/page.tsx). Seeding here, in the fetch that was
  // already happening, makes the saved preference mean what it says.
  useEffect(() => {
    if (!user?.id) return;
    customerService.ensureProfile(user.id).then((cp) => {
      setSavedLocations(cp.saved_locations ?? []);
      // QA R2-11: the Settings default was saved and never read, so every
      // trip started in cash. A method picked for this trip stays.
      useRideStore.getState().applyDefaultPaymentMethod(cp.default_payment_method);
      const saved = cp.ride_preferences;
      if (saved && Object.keys(saved).length > 0) {
        useRideStore.getState().setRidePreferences(saved);
      }
    }).catch(() => {});
  }, [user?.id]);

  // Auto-populate pickup from pre-fetched location (if empty or has only coordinates)
  useEffect(() => {
    if (!prefetchedPickup) return;
    const { pickup: currentPickup, bookingId } = useRideStore.getState().draft;
    // TG-355: only the address of that same point is brought. Another point stays, also when its
    // address is only a coordinate: the rider chose it, or it is where they are now.
    if (!currentPickup || (currentPickup.chosenFor !== bookingId && coordsEqual(currentPickup.location, prefetchedPickup.location)
      && currentPickup.address.match(/^-?\d+\.\d+/) && prefetchedPickup.address !== currentPickup.address)) {
      setAutomaticPickup(prefetchedPickup.address, prefetchedPickup.location);
    }
  }, [prefetchedPickup, setAutomaticPickup]);

  // When the home screen did not finish locating the rider (a quick tap, or
  // no GPS fix yet), keep looking from here. Runs after the effect above, so
  // a pickup it copied is left alone.
  usePickupFromGps();

  // Auto-open destination search when entering selecting flow without dropoff
  useEffect(() => {
    if (!draft.dropoff) {
      setSearchingField('dropoff');
    }
  }, []); // Only on mount

  // Auto-fetch estimates when both pickup and dropoff are set, or when waypoints change.
  // Track both lat AND lng so moving within same latitude band triggers a re-estimate.
  // Do NOT gate on !isFareEstimating: if route changes mid-flight, we'd skip and never retry
  // (isFareEstimating is not in deps, so returning to false doesn't re-run the effect).
  const waypointLocationKey = draft.waypoints.map((w) => w.location ? `${w.location.latitude},${w.location.longitude}` : 'null').join('|');
  useEffect(() => {
    if (draft.pickup?.location && draft.dropoff?.location) {
      requestEstimate();
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [draft.pickup?.location?.latitude, draft.pickup?.location?.longitude, draft.dropoff?.location?.latitude, draft.dropoff?.location?.longitude, waypointLocationKey, draft.scheduledAt?.getTime()]);

  // This sheet is built again when the map closes, and its new price drops the discount: the code the rider
  // had applied is checked again by itself (TG-355).
  useEffect(() => {
    if (recheckingPromo && !validatingPromo && !isFareEstimating) void validatePromo({ auto: true });
  }, [recheckingPromo, validatingPromo, isFareEstimating, validatePromo]);

  // BUG-223: auto-refresh fare estimate every 60s while the user is still
  // selecting a service. Surge multiplier and time-of-day rules can change
  // while the user is staring at the cards, so a stale estimate could
  // mismatch the actual fare charged. SelectingView only mounts during
  // flowStep='selecting', so unmount on confirm/cancel naturally clears
  // the interval. refreshEstimate keeps the promo code's result, which
  // requestEstimate clears (QA R5-08).
  useEffect(() => {
    if (!draft.pickup?.location || !draft.dropoff?.location) return;
    const intervalId = setInterval(() => {
      const { fareEstimatedAt } = useRideStore.getState();
      // Skip if a recent estimate (<55s ago) just landed — avoids hammering
      // the API on each render of this hook re-entry.
      if (fareEstimatedAt && Date.now() - fareEstimatedAt < 55_000) return;
      if (__DEV__) {
        // eslint-disable-next-line no-console
        console.log('[FareRefresh] auto-refreshing estimate (60s TTL)');
      }
      void refreshEstimate();
    }, 60_000);
    return () => clearInterval(intervalId);
  }, [draft.pickup?.location?.latitude, draft.pickup?.location?.longitude, draft.dropoff?.location?.latitude, draft.dropoff?.location?.longitude, refreshEstimate]);

  const isDelivery = draft.serviceType === 'mensajeria';
  // TG-79: a destination and no pickup (GPS off, permission denied, no fix
  // yet). The pickup is what is missing, so it is marked and asked for.
  const pickupMissing = !draft.pickup && !!draft.dropoff;
  const choosePickupText = isDelivery
    ? t('ride.choose_pickup_delivery', { defaultValue: 'Elige dónde recogemos el paquete' })
    : t('ride.choose_pickup', { defaultValue: 'Elige dónde te recogemos' });
  const pickupLine = shownAddress(draft.pickup?.address) || (pickupMissing
    ? choosePickupText
    : t('ride.enter_pickup', { defaultValue: 'Punto de recogida' }));
  const dropoffLine = shownAddress(draft.dropoff?.address) || t('ride.where_to', { defaultValue: '¿A dónde vas?' });
  /** The address of a row is its button for a screen reader (TG-476). */
  const addressButton = (field: 'pickup' | 'dropoff', line: string) => ({
    onPress: () => setSearchingField(field),
    suppressHighlighting: true,
    accessibilityRole: 'button' as const,
    accessibilityLabel: `${field === 'pickup' ? t('ride.pickup') : t('ride.dropoff')}: ${line}`,
  });
  // TG-83: a trip shorter than the minimum gets no price. Say so, never
  // "No pudimos calcular la tarifa" next to cards without a price.
  const tooClose = isTooCloseToRide(draft.pickup?.location, draft.dropoff?.location);
  // TG-357: a trip over the longest ride priced gets no price either, and "Reintentar" cannot change it.
  // The stops count too (TG-397), and then they are what to change.
  const tooFar = tooFarToRide(draft.pickup?.location, draft.dropoff?.location, pricedStops(draft));
  // TG-106: a point outside Cuba gets no price, and trying again cannot change that.
  // The same rule (and demo-mode skip) as requestEstimate.
  const outsideCuba = (p: { latitude: number; longitude: number } | undefined) =>
    process.env.EXPO_PUBLIC_DEMO_MODE !== 'true' && !!p && !isLocationInCuba(p.latitude, p.longitude);
  const pickupOutOfArea = outsideCuba(draft.pickup?.location);
  const dropoffOutOfArea = outsideCuba(draft.dropoff?.location);
  const deliveryComplete = isDeliveryDraftComplete(draft.delivery);
  // QA R5-05 / R5-11: what the request button says and whether it works.
  const ctaState = bookingCtaState({
    hasPickup: !!draft.pickup,
    hasDropoff: !!draft.dropoff,
    tooClose,
    tooFar: tooFar !== null,
    serviceUnavailable: motoChosenLocked,
    outOfArea: pickupOutOfArea || dropoffOutOfArea,
    noRoom: defaultSelection === 'no_room',
    hasEstimate: !!selectedEstimate && defaultSelection === 'ready',
    estimating: isFareEstimating || defaultSelection === 'wait' || waitsForPlace,
    isDelivery,
    deliveryComplete,
    deliveryVehicleChosen,
  });
  // TG-90: another hour, stop or point drops the price until the new one comes. What was on the
  // sheet because there was a price stays meanwhile, without an amount, so nothing moves.
  const showsFare = !!selectedEstimate && !tooClose;
  const hadFare = useRef('fare-box' in keptSizes); // Also before the map, in this same booking.
  if (showsFare) hadFare.current = true;
  else if (ctaState.kind !== 'calculating' && ctaState.kind !== 'no_price') hadFare.current = false;
  const keepsFare = !showsFare && hadFare.current;
  // In the place of an amount: a price that failed is not on its way.
  const noAmount = ctaState.kind === 'calculating' ? t('home.calculating', { defaultValue: 'Calculando...' }) : '—';
  const offersSharing = draft.serviceType === 'triciclo_basico' && canShare && ((selectedEstimate?.estimated_fare_cup ?? 0) > 0 || keepsFare);
  // TG-81: TriciCoin chosen and the balance does not cover it: warn before the tap.
  // The button stays on: the tap reads the balance fresh and decides (a gift may have landed).
  // It stays while the price on screen is asked for again, every minute: the sheet must not move for
  // that. Nor does it come then to a delivery that is not filled in yet.
  const canRequest = ctaState.kind === 'request' || (ctaState.kind === 'updating' && (!isDelivery || deliveryComplete));
  const walletShort =
    canRequest && draft.paymentMethod === 'tricicoin' && walletBalance !== null
    && !walletCoversFare(walletBalance, selectedEstimate?.estimated_fare_trc ?? 0);
  const walletShortText = t('ride.wallet_short_msg', { defaultValue: 'No tienes saldo suficiente. Recarga o paga en efectivo.' });

  // What a tap said about the balance was about the vehicle chosen then: another one may be covered.
  const fareSlug = selectedFareSlug(draft);
  useEffect(() => {
    const { error: said, setError } = useRideStore.getState();
    if (said === walletShortText) setError(null);
  }, [fareSlug, walletShortText]);

  // TG-106: where the trip is framed, measured in this screen's coordinates:
  // its height, the bottom of the address card and the top of the sheet.
  const [mapHeight, setMapHeight] = useState<number | null>(null);
  const [topBarBottom, setTopBarBottom] = useState<number | null>(null);
  const [sheetTop, setSheetTop] = useState<number | null>(null);
  // What stays under the list of the sheet: the button, and the line over it. The button alone until it is measured.
  const [sheetFooter, setSheetFooter] = useState(SHEET_BUTTON);
  // The notice of a short balance is measured on its own: it is over the button or in the list.
  const [walletNoticeHeight, setWalletNoticeHeight] = useState(0);
  // The line that says there is no connection, measured before there is one: the place of the notice counts it.
  const [offlineLine, setOfflineLine] = useState(0);
  const sheetPaddingBottom = (sheetBottom > 0 ? 0 : insets.bottom) + 8;
  const sheetShown = !searchingField && !!draft.pickup && !!draft.dropoff;
  // While the sheet is not in its place (searching an address, on the keyboard) the last framing stays.
  const pinReach = tripPinReach({
    pickup: draft.pickup?.location ?? null,
    dropoff: draft.dropoff?.location ?? null,
    stops: draft.waypoints.flatMap((wp) => (wp.location ? [wp.location] : [])),
  });
  const mapFitPadding = sheetShown && sheetBottom === 0 ? bookingMapPadding({ mapHeight, topReserved: topBarBottom, sheetTop, reach: pinReach }) : 'hold';
  const lineHeight = Math.max(0, sheetFooter - SHEET_BUTTON);
  const noticeMoved = useRef(false);
  // The trip keeps its strip of map: with stops the address card is tall and the sheet gives way
  // (TG-8). On the keyboard it is half the screen at most, and the notice stays where it was.
  const sheetLayout = mapHeight != null && topBarBottom != null
    ? bookingSheetLayout({
      mapHeight, topReserved: topBarBottom, isDelivery,
      fixed: SHEET_HANDLE_HEIGHT + SHEET_BUTTON + insets.bottom + 8, line: lineHeight, offlineLine,
      notice: walletShort ? walletNoticeHeight : 0, inListAlready: noticeMoved.current,
      largeText: fontScale > 1.3,
    })
    : null;
  // Only passive notices may join the list at large text sizes. Answers to a request
  // stay beside its button even when the rider has scrolled the list away (TG-8).
  const scrollPassiveNotices = fontScale > 1.3;
  const noticeInList = scrollPassiveNotices || (sheetLayout?.noticeInList ?? false);
  const addressRowsMaxHeight = scrollPassiveNotices && sheetShown && mapHeight != null
    ? addressCardMaxHeight({ mapHeight, top: topInset + 8, fixed: SHEET_HANDLE_HEIGHT + SHEET_BUTTON + insets.bottom + 8, line: lineHeight })
    : undefined;
  // Offline the banner makes the map shorter too, and a tap that failed says why in a line of any length.
  // A notice that went into the list then does not come back with the connection: the list would jump each time.
  if (!walletShort) noticeMoved.current = false;
  else if (noticeInList && lineHeight > 0) noticeMoved.current = true;
  // On the keyboard the logo of the map keeps its strip too, if the address card can step aside for it.
  const raisedLayout = sheetShown && sheetBottom > 0 && mapHeight != null
    ? keyboardSheetLayout({
      mapHeight, raised: sheetBottom, topInset, topReserved: topBarBottom ?? topInset,
      max: Platform.OS === 'android' ? keyboardSheetMaxHeight(mapHeight, sheetBottom, topInset) : mapHeight / 2,
      fixed: SHEET_HANDLE_HEIGHT + sheetFooter + sheetPaddingBottom + (walletShort && !noticeInList ? walletNoticeHeight : 0),
    })
    : null;
  const baseSheetMaxHeight: number | `${number}%` =
    raisedLayout?.maxHeight ?? (sheetBottom === 0 ? sheetLayout?.maxHeight : undefined) ?? '50%';
  const sheetMaxHeight = baseSheetMaxHeight;
  // The whole measured footer stays above the keyboard. Its scrolling sibling must
  // yield when a long fixed notice leaves less than a vehicle card of room.
  const sheetListMinHeight = typeof sheetMaxHeight === 'number'
    ? Math.max(0, Math.min(144, sheetMaxHeight - SHEET_HANDLE_HEIGHT - sheetFooter - sheetPaddingBottom - (walletShort && !noticeInList ? walletNoticeHeight : 0)))
    : 144;
  // The notice comes in at the start of the list, and the ways to pay are further down: it is brought
  // into view once, when the keyboard is out of the way. Afterwards the list is the rider's to move.
  // With large text the list is the place of every notice: that says nothing of there being one.
  const onKeyboard = sheetBottom > 0;
  const shortInList = walletShort && noticeInList;
  const noticeSeen = useRef(false);
  useEffect(() => {
    if (!shortInList) { noticeSeen.current = false; return; }
    if (onKeyboard || noticeSeen.current) return;
    noticeSeen.current = true;
    sheetListRef.current?.scrollTo({ y: 0, animated: true });
    sheetListRef.current?.flashScrollIndicators();
    // Android reads the notice as it appears. VoiceOver goes from the ways to pay to the button without passing it.
    if (Platform.OS === 'ios') AccessibilityInfo.announceForAccessibilityWithOptions(walletShortText, { queue: true });
  }, [shortInList, onKeyboard, sheetListRef, walletShortText]);
  const walletNotice = walletShort ? (
    <View testID="booking-sheet-notice" onLayout={(e) => setWalletNoticeHeight(e.nativeEvent.layout.height)} style={{ flexShrink: 0, marginBottom: noticeInList ? 8 : 0 }}>
      <WalletShortNotice
        onRecharge={() => router.push('/(tabs)/wallet')}
        onPayCash={() => handlePaymentMethodChange('cash')}
      />
    </View>
  ) : null;
  // TG-467: a code checked by itself that got no answer is in the field with no discount. Not where the
  // sign-up code does not apply: «Aplicar» is off there. With large text its four lines left the list
  // without one whole vehicle, so there it scrolls with the list. Nor when a company pays: the code waits (TG-486).
  const promoCheckNotice = !payer && selectedEstimate && !tooClose && !signupPromoBlocked
    ? <PromoCheckFailedLine waitsForTap={codeWaitsForTap} onPress={showPromoField} />
    : null;
  const routePillBottom: number | `${number}%` =
    mapHeight != null && sheetTop != null ? mapHeight - sheetTop + 8 : '52%';
  // What covers the map now, measured: the Mapbox logo and the "i" go in what is left free. The
  // distance, or the hint, is over the sheet only where it leaves them their strip.
  const [distanceHeight, setDistanceHeight] = useState(28);
  const [hintHeight, setHintHeight] = useState(28);
  const [pickupPanelHeight, setPickupPanelHeight] = useState<number | null>(null);
  const mapTop = raisedLayout?.hideCard ? topInset : topBarBottom;
  const overSheetTop = mapHeight != null && sheetTop != null ? sheetTop - 8 - (showDragHint ? hintHeight : distanceHeight) : null;
  const overSheetFits = overSheetTop == null || mapTop == null || overSheetTop - mapTop >= MAP_ORNAMENT_STRIP;
  const showsHint = !searchingField && showDragHint && overSheetFits;
  const showsDistance = !searchingField && !showDragHint && overSheetFits && !tooClose
    && (selectedEstimate?.estimated_distance_m ?? 0) > 0 && (selectedEstimate?.estimated_duration_s ?? 0) > 0;
  const asksPickup = !searchingField && pickupMissing;
  const ornamentCovers = {
    mapHeight,
    top: mapTop,
    bottom: coverFromTops(mapHeight, [
      sheetShown && sheetTop,
      sheetShown && (showsHint || showsDistance) && overSheetTop,
      asksPickup && mapHeight != null && pickupPanelHeight != null && mapHeight - pickupPanelHeight,
    ]),
  };
  // "Reintentar" prices the trip again; a request goes through confirmRide.
  // The code applied stays, and is checked with the new price.
  const onPressCta = ctaState.kind === 'no_price' ? () => { void refreshEstimate(); } : debouncedConfirmRide;
  const ctaPrice = ctaState.kind === 'request' || ctaState.kind === 'complete_delivery'
    ? (selectedEstimate ? (draft.scheduledAt ? t('common:schedule.approx_price', { price: formatFare(netCup, netTrc), defaultValue: 'aprox. {{price}}' }) : formatFare(netCup, netTrc)) : null)
    : null;
  const ctaLabel =
    ctaState.kind === 'select_locations'
      ? t('ride.select_locations', { defaultValue: 'Selecciona recogida y destino' })
      : ctaState.kind === 'too_close'
      ? t('ride.too_close_cta', { defaultValue: 'La recogida y el destino están muy cerca' })
      : ctaState.kind === 'too_far'
      ? t('ride.too_far_cta', { defaultValue: 'El viaje es demasiado largo' })
      : ctaState.kind === 'out_of_area'
      ? t('ride.out_of_area_title', { defaultValue: 'Fuera del área de servicio' })
      : ctaState.kind === 'service_unavailable'
      ? t('home.web_not_available', { defaultValue: 'No disponible' })
      : ctaState.kind === 'no_room'
      ? t('ride.no_room_cta', { defaultValue: 'No caben todos' })
      : ctaState.kind === 'choose_vehicle'
      ? t('delivery.choose_vehicle_cta', { defaultValue: 'Elige el vehículo del envío' })
      : ctaState.kind === 'calculating'
      ? t('home.calculating', { defaultValue: 'Calculando...' })
      : ctaState.kind === 'updating'
      ? t('home.updating_fare', { defaultValue: 'Actualizando tarifa…' })
      : ctaState.kind === 'no_price'
      ? t('home.retry_estimate', { defaultValue: 'Reintentar' })
      : isDelivery && !draft.scheduledAt
      ? t('ride.request_delivery', { defaultValue: 'Solicitar envío' })
      : `${draft.scheduledAt ? t('common:schedule.confirm', { defaultValue: 'Programar' }) : t('ride.request', { defaultValue: 'Solicitar viaje' })} ${t(`service_type.${draft.serviceType}` as const, { defaultValue: SERVICE_META[draft.serviceType]?.defaultLabel ?? draft.serviceType })}`;
  // TG-106: why there is no price, above the button that tries again.
  // TG-478: or why this vehicle cannot be requested for so many people.
  const noRoom = ctaState.kind === 'no_room' ? noRoomReason(draft.serviceType, draft.passengerCount || 1) : null;
  const fareProblem = noRoom
    ? noRoom === 'any'
      ? t('ride.no_room_any', { defaultValue: 'Ningún vehículo lleva a más de 6 personas. Baja el número de pasajeros.' })
      : noRoom === 'auto'
      ? t('ride.no_room_auto', { defaultValue: 'En auto caben 4 personas. Elige otro vehículo.' })
      : t('ride.no_room_moto', { defaultValue: 'En moto cabe 1 persona. Elige otro vehículo.' })
    : ctaState.kind === 'too_far'
    ? t(tooFar === 'stops' ? 'common:errors.ride_too_far_stops' : 'common:errors.ride_too_far', { km: MAX_RIDE_DISTANCE_M / 1000 })
    : ctaState.kind === 'no_price' || ctaState.kind === 'out_of_area'
    ? (error || t('ride.no_price', { defaultValue: 'No pudimos calcular la tarifa' }))
    : null;
  // TG-486: the company that pays may not pay this ride. It is said here, before the request. The kind
  // of ride does not wait for its price. What does not turn the button off gives way to what does: a tap
  // that failed (no connection), and the package not written yet.
  const payerSays = online && !tooClose && !fareProblem
    ? corporatePayerProblem({
      payer, accounts: companies.accounts, loaded: companies.loaded, pilotIds: corporatePilotIds, refusal: corporateRefusal, balance: payerBalance,
      ride: { serviceType: selectedFareSlug(draft), isDelivery, fareCup: grossCup, discounted: totalDiscountCup > 0, at: draft.scheduledAt?.getTime() ?? serverNowMs() },
    }, t)
    : null;
  const payerProblem = payerSays?.blocks || (!error && ctaState.kind !== 'complete_delivery' && ctaState.kind !== 'service_unavailable') ? payerSays : null;

  return (
    <View ref={rootRef} style={{ flex: 1 }} onLayout={(e) => setMapHeight(e.nativeEvent.layout.height)}>
      <StatusBar barStyle={mode === 'dark' ? 'light-content' : 'dark-content'} />
      {/* Opens only on demand here ("Avísame" with notifications off); the idle screen owns the automatic prompt. */}
      <NotificationPermissionSheet autoPrompt={false} />
      {/* Fullscreen map with route */}
      <RideMapView
        ref={mapRef}
        fullscreen
        pickupLocation={draft.pickup?.location ?? null}
        dropoffLocation={draft.dropoff?.location ?? null}
        routeCoordinates={routeCoordinates ?? null}
        routeGoesAround={goesAround}
        nearbyVehicles={vehiclePreview ? previewVehicles : (nearbyVehicles ?? [])}
        waypointLocations={draft.waypoints.filter((wp) => wp.location !== null).map((wp) => wp.location!)}
        // BUG-282 — open map at the user's actual location instead of the
        // demo-city fallback (São Paulo). userCenter resolves from cached
        // AsyncStorage instantly, then upgrades when GPS gives a fresh fix.
        initialUserCenter={userCenter}
        onLongPressMap={openPickerAt}
        onPickupDragEnd={handlePickupDragEnd}
        onDropoffDragEnd={handleDropoffDragEnd}
        showPlaces
        show3dBuildings={mapDetail}
        // The tile's label is ignored on purpose: the pin-confirm screen
        // reverse-geocodes the coordinate and shows the rider what it
        // actually found. Trusting the tile's label as the ride address
        // is exactly how a destination ends up saying one thing and
        // pointing at another.
        onPlacePress={(_name, lng, lat) => openPickerAt(lng, lat)}
        // TG-106: the trip in the band between the address card and the sheet.
        fitPadding={mapFitPadding}
        ornamentCovers={ornamentCovers}
      />

      {/* "Center on my location". This fullscreen map was the only one
          without it: the picker and the active ride both had a way back to
          the user, so panning away here left no way home except reopening
          the screen. */}
      {!searchingField && (
      <Pressable
        onPress={locateMe}
        disabled={isLocating}
        accessibilityRole="button"
        accessibilityLabel={t('ride.center_on_me', { defaultValue: 'Centrar en mi ubicación' })}
        style={{
          position: 'absolute',
          top: topInset + 80 + 44 + 12,
          right: 12,
          width: 44, height: 44, borderRadius: 22,
          ...overMap.surface,
          alignItems: 'center', justifyContent: 'center',
          shadowColor: '#000', shadowOpacity: 0.15, shadowRadius: 6, shadowOffset: { width: 0, height: 2 },
          elevation: 4,
          zIndex: 30,
        }}
      >
        {isLocating
          ? <ActivityIndicator size="small" color="#FF4D00" />
          : <Ionicons name="locate" size={22} color="#FF4D00" />}
      </Pressable>
      )}

      {/* Pre-launch map QA toggle — dev/demo only, never in production.
          When ON, the map shows synthetic moving vehicles so the team
          can preview how vehicle markers render before real drivers are
          online. Mirrors the driver app's equivalent toggle. */}
      {vehiclePreviewAvailable && (
        <Pressable
          onPress={toggleVehiclePreview}
          accessibilityRole="switch"
          accessibilityState={{ checked: vehiclePreview }}
          accessibilityLabel="Vehículos de prueba"
          style={({ pressed }) => ({
            position: 'absolute',
            top: topInset + 140,
            left: 12,
            width: 52,
            height: 52,
            borderRadius: 26,
            backgroundColor: vehiclePreview ? '#FF4D00' : 'rgba(8, 8, 12, 0.85)',
            borderWidth: 2,
            borderColor: '#FFFFFF',
            alignItems: 'center',
            justifyContent: 'center',
            shadowColor: '#000',
            shadowOpacity: 0.35,
            shadowRadius: 8,
            shadowOffset: { width: 0, height: 3 },
            elevation: 16,
            zIndex: 60,
            opacity: pressed ? 0.7 : 1,
          })}
        >
          <Ionicons name="car-sport" size={24} color="#FFFFFF" />
        </Pressable>
      )}


      {/* Floating top bar: [X] + compact address summary */}
      {!searchingField && !raisedLayout?.hideCard && (
        <View
          testID="address-bar"
          onLayout={(e) => setTopBarBottom(e.nativeEvent.layout.y + e.nativeEvent.layout.height)}
          style={{ position: 'absolute', top: topInset + 8, left: 12, right: 12, zIndex: 10, flexDirection: 'row', alignItems: 'flex-start', gap: 8 }}
        >
          {/* Close button — 44px touch target. Sticky-serviceType fix:
              closing SelectingView discards the whole draft (start fresh) so a
              half-configured mensajería order can't leak into the next trip. */}
          <Pressable onPress={closeBooking} accessibilityRole="button" accessibilityLabel={t('close', { ns: 'common' })} style={{ width: 44, height: 44, borderRadius: 22, ...overMap.surface, alignItems: 'center', justifyContent: 'center', elevation: 4, shadowColor: '#000', shadowOpacity: 0.12, shadowRadius: 4, shadowOffset: { width: 0, height: 2 }, marginTop: 2 }}>
            <Ionicons name="close" size={22} color={overMap.secondary} />
          </Pressable>

          {/* TG-476: a row is not one piece for a screen reader: its address is a button, and the
              details under it another one that VoiceOver could not reach. */}
          {/* Two compact address rows — tap to open fullscreen search; the
              map icon opens the pin picker ON the current point, keeping the
              label if the pin is confirmed where it is. */}
          <View style={{ flex: 1, ...overMap.surface, borderRadius: 14, elevation: 4, shadowColor: '#000', shadowOpacity: 0.12, shadowRadius: 6, shadowOffset: { width: 0, height: 2 }, overflow: 'hidden' }}>
          <AddressRows scrolls={scrollPassiveNotices} maxHeight={addressRowsMaxHeight}>
            <View style={{ flexDirection: 'row', alignItems: 'center', backgroundColor: pickupMissing ? overMap.tint : undefined }}>
              <Pressable accessible={false} onPress={() => setSearchingField('pickup')} style={{ flex: 1, flexDirection: 'row', alignItems: 'center', paddingLeft: 12, paddingRight: 8, paddingVertical: 12, minHeight: 44 }}>
                {/* The disc of its pin on the map. */}
                <View testID="address-pickup-dot" style={{ width: 10, height: 10, borderRadius: 5, backgroundColor: MAP_THEME[mode].pickup.disc, marginRight: 10 }} />
                <View style={{ flex: 1 }}>
                  <Text variant="body" numberOfLines={1} {...addressButton('pickup', pickupLine)} style={{ color: draft.pickup?.address ? overMap.ink : pickupMissing ? overMap.link : overMap.quiet }}>
                    {pickupLine}
                  </Text>
                  {adjusting === 'pickup' && (
                    <Text variant="caption" style={{ color: overMap.link }}>
                      {t('ride.adjusting', { defaultValue: 'Ajustando…' })}
                    </Text>
                  )}
                  {draft.pickup && (
                    <Pressable onPress={() => setDetailsTarget('pickup')} hitSlop={6} accessibilityRole="button" accessibilityLabel={[t('ride.add_details_pickup'), draft.pickup.notes].filter(Boolean).join(': ')} style={{ flexDirection: 'row', alignItems: 'center', marginTop: 2 }}>
                      <Ionicons name={draft.pickup.notes ? 'document-text' : 'add-circle-outline'} size={12} color={overMap.link} />
                      <Text variant="caption" numberOfLines={1} style={{ color: draft.pickup.notes ? overMap.secondary : overMap.link, marginLeft: 4, flex: 1 }}>
                        {draft.pickup.notes || t('ride.add_details', { defaultValue: 'Agregar detalles (apto, edificio, timbre)' })}
                      </Text>
                    </Pressable>
                  )}
                </View>
                <Ionicons name="pencil-outline" size={14} color={overMap.quiet} accessibilityElementsHidden importantForAccessibility="no" />
              </Pressable>
              {draft.pickup && (
                <Pressable
                  onPress={() => openPicker({ target: 'pickup', confirm: false, seed: draft.pickup!.location, keepAddress: true })}
                  accessibilityRole="button"
                  accessibilityLabel={t('ride.adjust_on_map', { defaultValue: 'Ajustar en el mapa' })}
                  hitSlop={4}
                  style={{ width: 44, height: 44, alignItems: 'center', justifyContent: 'center' }}
                >
                  <Ionicons name="map-outline" size={18} color={colors.brand.orange} />
                </Pressable>
              )}
            </View>
            <View style={{ height: 1, backgroundColor: overMap.divider, marginHorizontal: 12 }} />
            {/* TG-87: the stops, in order, between the pickup and the destination. */}
            <BookingStopRows waypoints={draft.waypoints} onRemove={removeWaypoint} />
            <View style={{ flexDirection: 'row', alignItems: 'center' }}>
              <Pressable accessible={false} onPress={() => setSearchingField('dropoff')} style={{ flex: 1, flexDirection: 'row', alignItems: 'center', paddingLeft: 12, paddingRight: 8, paddingVertical: 12, minHeight: 44 }}>
                <View style={{ width: 10, height: 10, borderRadius: 5, backgroundColor: colors.brand.orange, marginRight: 10 }} />
                <View style={{ flex: 1 }}>
                  <Text variant="body" numberOfLines={1} {...addressButton('dropoff', dropoffLine)} style={{ color: draft.dropoff?.address ? overMap.ink : overMap.quiet }}>
                    {dropoffLine}
                  </Text>
                  {adjusting === 'dropoff' && (
                    <Text variant="caption" style={{ color: overMap.link }}>
                      {t('ride.adjusting', { defaultValue: 'Ajustando…' })}
                    </Text>
                  )}
                  {draft.dropoff && (
                    <Pressable onPress={() => setDetailsTarget('dropoff')} hitSlop={6} accessibilityRole="button" accessibilityLabel={[t('ride.add_details_dropoff'), draft.dropoff.notes].filter(Boolean).join(': ')} style={{ flexDirection: 'row', alignItems: 'center', marginTop: 2 }}>
                      <Ionicons name={draft.dropoff.notes ? 'document-text' : 'add-circle-outline'} size={12} color={overMap.link} />
                      <Text variant="caption" numberOfLines={1} style={{ color: draft.dropoff.notes ? overMap.secondary : overMap.link, marginLeft: 4, flex: 1 }}>
                        {draft.dropoff.notes || t('ride.add_details', { defaultValue: 'Agregar detalles (apto, edificio, timbre)' })}
                      </Text>
                    </Pressable>
                  )}
                </View>
                <Ionicons name="pencil-outline" size={14} color={overMap.quiet} accessibilityElementsHidden importantForAccessibility="no" />
              </Pressable>
              {draft.dropoff && (
                <Pressable
                  onPress={() => openPicker({ target: 'dropoff', confirm: false, seed: draft.dropoff!.location, keepAddress: true })}
                  accessibilityRole="button"
                  accessibilityLabel={t('ride.adjust_on_map', { defaultValue: 'Ajustar en el mapa' })}
                  hitSlop={4}
                  style={{ width: 44, height: 44, alignItems: 'center', justifyContent: 'center' }}
                >
                  <Ionicons name="map-outline" size={18} color={colors.brand.orange} />
                </Pressable>
              )}
            </View>
            {/* TG-87: next to the addresses, not under every vehicle. */}
            {canAddStop(draft.waypoints) && (
              <AddStopRow
                onPress={() => {
                  if (needsNewStopSlot(draft.waypoints)) addWaypoint();
                  setSearchingField('waypoint');
                }}
              />
            )}
          </AddressRows>
          </View>

          {/* Swap button — 40px + hitSlop for 56px touch area */}
          {draft.pickup && draft.dropoff && (
            <Pressable onPress={() => { triggerHaptic('light'); swapPickupDropoff(); }} hitSlop={8} accessibilityRole="button" accessibilityLabel={t('ride.swap_locations_a11y', { defaultValue: 'Intercambiar recogida y destino' })} style={{ width: 40, height: 40, borderRadius: 20, ...overMap.surface, alignItems: 'center', justifyContent: 'center', elevation: 3, shadowColor: '#000', shadowOpacity: 0.1, shadowRadius: 3, shadowOffset: { width: 0, height: 1 }, marginTop: 14 }}>
              <Ionicons name="swap-vertical" size={18} color={overMap.quiet} />
            </Pressable>
          )}
        </View>
      )}

      {/* Notes for the driver at the chosen endpoint (00578). */}
      {detailsTarget && (
        <AddressDetailsSheet
          visible
          target={detailsTarget}
          address={shownAddress(draft[detailsTarget]?.address)}
          value={draft[detailsTarget]?.notes ?? null}
          onSave={(notes) => (detailsTarget === 'pickup' ? setPickupNotes(notes) : setDropoffNotes(notes))}
          onClose={() => setDetailsTarget(null)}
        />
      )}

      {/* One-time hint: the drag starts with a long-press on the pin. It takes the
          place of the distance for its seven seconds: at the top it was behind the
          address card, and under the card it was on the destination (TG-8). */}
      {showsHint && (
        <View testID="drag-hint" onLayout={(e) => setHintHeight(e.nativeEvent.layout.height)} pointerEvents="none" style={{ position: 'absolute', bottom: routePillBottom, left: 0, right: 0, alignItems: 'center', zIndex: 9 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', backgroundColor: 'rgba(17,17,17,0.85)', borderRadius: 20, paddingHorizontal: 12, paddingVertical: 7 }}>
            <Ionicons name="hand-left-outline" size={14} color="#fff" />
            <Text variant="caption" style={{ color: '#fff', marginLeft: 6 }}>
              {t('map.drag_hint', { defaultValue: 'Mantén presionado el pin para moverlo' })}
            </Text>
          </View>
        </View>
      )}

      {/* Fullscreen search panel — opens when user taps an address input */}
      {searchingField && (
        <SearchPanelList keyboard={searchKeyboard > 0 ? searchKeyboard + insets.bottom : 0} paddingTop={topInset + 8} backgroundColor={tokens.bg.paper}>
          {/* Header: back arrow + field label */}
          <View style={{ flexDirection: 'row', alignItems: 'center', marginBottom: 12 }}>
            <Pressable onPress={() => setSearchingField(null)} accessibilityRole="button" accessibilityLabel={t('back', { ns: 'common' })} style={{ width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center' }}>
              <Ionicons name="arrow-back" size={24} color={tokens.ink.primary} />
            </Pressable>
            <Text variant="h4" style={{ flex: 1, marginLeft: 8 }}>
              {searchingField === 'pickup'
                ? t('ride.enter_pickup', { defaultValue: 'Punto de recogida' })
                : searchingField === 'waypoint'
                  ? t('ride.add_stop_title', { defaultValue: 'Agregar parada' })
                  : t('ride.where_to', { defaultValue: '¿A dónde vas?' })}
            </Text>
          </View>

          {/* AddressSearchInput — always in search mode, auto-expanded with suggestions */}
          <AddressSearchInput
            autoExpand
            autoFocus
            near={userCenterLatLng}
            placeholder={searchingField === 'pickup'
              ? t('ride.enter_pickup', { defaultValue: 'Punto de recogida' })
              : searchingField === 'waypoint'
                ? t('ride.add_stop_placeholder', { defaultValue: 'Buscar parada intermedia' })
                : t('ride.where_to', { defaultValue: '¿A dónde vas?' })}
            onSelect={(address, location, meta) => {
              if (searchingField === 'pickup') {
                // "Usar mi ubicación" says "where I am": if they walk away afterwards, it is asked about.
                if (meta?.fromGps) setAutomaticPickup(address, location);
                else setPickup(address, location, meta?.notes);
                // Same 00537 rule as the dropoff branch below: a street or a
                // ZONE result asks the rider to confirm the pin. This branch
                // used to ignore the flag, so a zone picked as PICKUP was
                // committed at its centroid.
                if (meta?.confirmPin) {
                  setSearchingField(null);
                  openPicker({ target: 'pickup', confirm: true, keepAddress: true, zoneHint: !!meta.zoneLike });
                  return;
                }
              } else if (searchingField === 'waypoint') {
                // Update the last added waypoint (addWaypoint was called before opening search)
                const wpIdx = draft.waypoints.length - 1;
                if (wpIdx >= 0) updateWaypoint(wpIdx, address, location);
              } else {
                setDropoff(address, location, meta?.notes);
                // 00537 (incident b428022b): a geocoded street address can pin
                // far from the real destination (1,650 m in the incident, and
                // nobody noticed until the driver couldn't finish). For those
                // low-confidence picks, open the map ON the pin and ask "¿El
                // destino es aquí?" — confirming keeps the address; panning
                // fixes the coords before the ride is ever requested.
                if (meta?.confirmPin) {
                  setSearchingField(null);
                  openPicker({ target: 'dropoff', confirm: true, keepAddress: true, zoneHint: !!meta.zoneLike });
                  return;
                }
              }
              setSearchingField(null);
            }}
            savedLocations={savedLocations}
            recentAddresses={recentAddresses}
            predictions={searchingField === 'dropoff' ? predictions : undefined}
            showUseMyLocation={searchingField === 'pickup'}
            onPickOnMap={() => {
              const target = searchingField;
              setSearchingField(null);
              if (target) openPicker({ target, confirm: false, keepAddress: false });
            }}
          />
        </SearchPanelList>
      )}

      {/* Route distance/duration badge (floating above bottom panel)
          BUG-208 (8a): "min por ruta" was confusing — users read it as a
          per-route surcharge. BUG-221: also was using routeDurationS (OSRM
          default ~40 km/h ≈ 15 min for 9.9 km) which never matched any
          card below (triciclo 64, moto 25, auto 30, confort 28). Now uses
          the SELECTED service's estimated_duration_s (and, since TG-106, its
          estimated_distance_m too). */}
      {/* `> 0` twice over: a 0-metre route (dropoff == pickup) deserves no
          pill, and a bare numeric 0 in a JSX `&&` chain renders as a text
          node — a LogBox toast in dev, an Invariant CRASH in release. */}
      {/* TG-83: not for a trip that is too short to price ("0.0 km · ~1 min"); the sheet says why. */}
      {/* TG-106 (cross-review TG106-01): distance and time both come from the
          quote of the current trip. The map's route is asked for apart and
          keeps the previous trip's answer while it loads, so after swapping
          the points it could read another distance than the quote. No quote
          for this trip yet, no pill: the store drops another trip's prices. */}
      {showsDistance && (
        // TG-106: 8 pt above the sheet's real top ('52%' sat on the sheet once it grew).
        <View testID="route-distance" onLayout={(e) => setDistanceHeight(e.nativeEvent.layout.height)} style={{ position: 'absolute', bottom: routePillBottom, alignSelf: 'center', zIndex: 9, backgroundColor: colors.brand.orange, borderRadius: 20, paddingHorizontal: 14, paddingVertical: 6, elevation: 3, shadowColor: '#000', shadowOpacity: 0.15, shadowRadius: 4, shadowOffset: { width: 0, height: 2 } }}>
          <Text variant="caption" style={{ color: colors.neutral[950], fontWeight: '600' }}>
            {((selectedEstimate?.estimated_distance_m ?? 0) / 1000).toFixed(1)} km · ~{Math.ceil((selectedEstimate?.estimated_duration_s ?? 0) / 60)} min
          </Text>
        </View>
      )}

      {/* TG-79: in the vehicle sheet's place while there is no pickup to price from. */}
      {asksPickup && (
        <View
          testID="pickup-panel"
          onLayout={(e) => setPickupPanelHeight(e.nativeEvent.layout.height)}
          style={{
            position: 'absolute', bottom: 0, left: 0, right: 0, backgroundColor: tokens.bg.elev1, borderTopLeftRadius: 20, borderTopRightRadius: 20, elevation: 10, shadowColor: '#000', shadowOpacity: 0.15, shadowRadius: 10, shadowOffset: { width: 0, height: -3 }, paddingHorizontal: 16, paddingTop: 20, paddingBottom: insets.bottom + 16,
            maxHeight: mapHeight != null && topBarBottom != null ? pickupPanelMaxHeight({ mapHeight, topReserved: topBarBottom, fixed: insets.bottom + 36 }) : undefined,
          }}
        >
          {/* With no room for all of it and the logo of the map, it scrolls. */}
          <ScrollView testID="pickup-panel-list" style={{ flexShrink: 1 }} keyboardShouldPersistTaps="handled">
            <Text variant="h4" accessibilityRole="header">
              {choosePickupText}
            </Text>
            <Text variant="body" color="secondary" accessibilityLiveRegion="polite" style={{ marginTop: 4, marginBottom: 16 }}>
              {t('ride.choose_pickup_hint', { defaultValue: 'Con el punto de recogida te mostramos los vehículos y sus precios.' })}
            </Text>
            <Button
              title={t('ride.search_pickup', { defaultValue: 'Buscar la recogida' })}
              size="lg"
              fullWidth
              onPress={() => setSearchingField('pickup')}
            />
            <Button
              title={t('ride.pick_on_map', { defaultValue: 'Elegir en el mapa' })}
              variant="outline"
              size="lg"
              fullWidth
              onPress={() => openPicker({ target: 'pickup', confirm: false, keepAddress: false })}
              style={{ marginTop: 8 }}
            />
          </ScrollView>
        </View>
      )}

      {/* Bottom panel — services, payment, request (hidden during search) */}
      {!searchingField && (draft.pickup && draft.dropoff) && (
        // On the keyboard it goes over the address card and the map's buttons, and needs no safe area.
        <View
          ref={sheetRef}
          testID="booking-sheet"
          onLayout={(e) => setSheetTop(e.nativeEvent.layout.y)}
          style={{ position: 'absolute', bottom: sheetBottom, zIndex: sheetBottom > 0 ? 40 : undefined, left: 0, right: 0, backgroundColor: tokens.bg.elev1, borderTopLeftRadius: 20, borderTopRightRadius: 20, elevation: 10, shadowColor: '#000', shadowOpacity: 0.15, shadowRadius: 10, shadowOffset: { width: 0, height: -3 }, paddingHorizontal: 16, paddingTop: 12, paddingBottom: sheetPaddingBottom, maxHeight: sheetMaxHeight }}
        >
          {/* Android says how tall the keyboard is as it opens, and the number pad ends up lower:
              the gap shows the sheet's colour, not a strip of the map. */}
          {Platform.OS === 'android' && sheetBottom > 0 && (
            <View testID="booking-sheet-underlay" pointerEvents="none" style={{ position: 'absolute', top: '100%', left: 0, right: 0, height: sheetBottom, backgroundColor: tokens.bg.elev1 }} />
          )}
          <View style={{ alignSelf: 'center', width: 40, height: 4, borderRadius: 2, backgroundColor: mode === 'dark' ? tokens.ink.subtle : colors.neutral[300], marginBottom: 8 }} />
          {/* "handled": "Aplicar" answers the first tap with the keyboard open. With the notice in it
              the list may show nothing else, so its bar stays and says that there is more. */}
          <ScrollView ref={sheetListRef} testID="booking-sheet-list" style={fontScale > 1.3 ? { minHeight: sheetListMinHeight } : undefined} onFocus={revealTypedField} showsVerticalScrollIndicator={noticeInList} persistentScrollbar={noticeInList} keyboardShouldPersistTaps="handled" contentContainerStyle={{ paddingBottom: SHEET_LIST_FADE }}>
            {noticeInList && walletNotice}
            {scrollPassiveNotices && promoCheckNotice}
            {/* TG-83: why the cards below have no price, and what to change. */}
            {tooClose && (
              <View
                accessibilityLiveRegion="polite"
                style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 8, paddingHorizontal: 12, paddingVertical: 10, marginBottom: 8, borderRadius: 12, backgroundColor: mode === 'dark' ? tokens.bg.elev2 : colors.neutral[50] }}
              >
                <Ionicons name="information-circle-outline" size={18} color={mode === 'dark' ? tokens.ink.secondary : colors.neutral[600]} />
                <Text variant="caption" color="secondary" style={{ flex: 1 }}>
                  {t('ride.too_close_hint', {
                    meters: MIN_RIDE_DISTANCE_M,
                    defaultValue: 'Para ver los precios, elige un destino a más de {{meters}} m de la recogida.',
                  })}
                </Text>
              </View>
            )}
            {/* Paso 1+2: Service cards — vertical stack with ETA + trip duration */}
            {(motoCard.visible || draft.serviceType === 'moto_deportiva'
              ? (['triciclo_basico', 'moto_standard', 'moto_deportiva', 'auto_standard', 'auto_confort', 'mensajeria'] as const)
              : (['triciclo_basico', 'moto_standard', 'auto_standard', 'auto_confort', 'mensajeria'] as const)
            ).map((slug) => {
              const meta = SERVICE_META[slug];
              const motoLocked = slug === 'moto_deportiva' && motoLockedReason !== null;
              // The locked row also at the normal size: why it cannot be asked for in a company or
              // scheduled ride takes the line, and the name was left one letter to a line.
              const nameNeedsRoom = fontScale > 1 || motoLocked;
              // Mensajería muestra el precio del VEHÍCULO elegido (no su config
              // plano): resuelve al slug del vehículo. Alinea con la web.
              // TG-106: sin vehículo no hay precio (el plano no es de ningún vehículo).
              const est =
                slug === 'mensajeria'
                  ? (draft.delivery.deliveryVehicleType
                    ? estimateForRideMode(allFareEstimates?.[deliveryVehicleToSlug(draft.delivery.deliveryVehicleType)], true)
                    : undefined)
                  : allFareEstimates?.[slug];
              const deliveryWithoutVehicle = slug === 'mensajeria' && !draft.delivery.deliveryVehicleType;
              const isSelected = draft.serviceType === slug;
              const eta = etaByVehicleType[slug === 'moto_deportiva' ? 'moto_standard' : slug];
              const routeNote = isSelected && !motoLocked && !tooClose && est?.vehicle_route ? vehicleRouteNote(est, t) : null;
              return (
                <PressSink key={slug} disabled={motoLocked} accessible={motoLocked ? false : undefined} accessibilityRole="button" accessibilityState={{ disabled: motoLocked, selected: isSelected }} onPress={() => { triggerHaptic('light'); setServiceType(slug); }} style={{ ...(nameNeedsRoom ? vehicleRowWraps : null), ...(routeNote ? { flexWrap: 'wrap' as const } : null), flexDirection: 'row', alignItems: 'center', paddingHorizontal: 12, paddingVertical: 12, borderRadius: 12, marginBottom: 8, borderWidth: isSelected ? 2 : 1, borderStyle: motoLocked ? 'dashed' : 'solid', borderColor: isSelected ? colors.brand.orange : (mode === 'dark' ? tokens.line : colors.neutral[200]), backgroundColor: motoLocked ? lockedSurface : isSelected ? (mode === 'dark' ? tokens.accent.orangeGlow : '#FFF5F0') : (mode === 'dark' ? tokens.bg.elev2 : '#fff') }}>
                  <Image source={VEHICLE_ICONS[slug]} style={{ width: 36, height: 36, marginRight: 12, opacity: motoLocked ? 0.55 : 1 }} resizeMode="contain" />
                  <View style={{ flex: 1, ...(nameNeedsRoom ? vehicleNameRoom : null) }}>
                    <Text variant="body" style={{ fontWeight: '600' }}>{t(`service_type.${slug}` as const, { defaultValue: meta?.defaultLabel ?? slug })}</Text>
                    <Text variant="caption" color="tertiary" style={isSelected ? chosenHint : undefined}>
                      {t(`service_desc.${slug}` as const, { defaultValue: meta?.defaultDesc ?? '' })}{eta ? <Text style={{ color: MAP_COLORS.pickup }}> · {eta} min</Text> : null}
                    </Text>
                  </View>
                  {/* Its width decides how many lines the description takes. */}
                  <KeptRoom sizes={keptSizes} name={`price-${slug}`} filled={motoLocked || (!!est && !tooClose)} style={{ alignItems: 'flex-end' }}>
                    {motoLocked ? (
                      <>
                        <Text variant="caption" color="tertiary">
                          {motoLockedReason}
                        </Text>
                        {motoCard.waitlist !== 'none' ? (
                          <Pressable
                            onPress={() => { void (motoCard.waitlist === 'join' ? onNotifyMotoDeportiva() : onLeaveMotoDeportivaWaitlist()); }}
                            accessibilityRole="button"
                            hitSlop={8}
                            style={{ marginTop: 4, paddingHorizontal: 10, paddingVertical: 4, borderRadius: 999, borderWidth: 1, borderColor: colors.brand.orange }}
                          >
                            <Text variant="caption" style={{ color: chosenInk, fontWeight: '600' }}>
                              {motoCard.waitlist === 'join'
                                ? t('moto_deportiva.notify_me', { defaultValue: 'Avísame' })
                                : t('moto_deportiva.notify_joined', { defaultValue: 'Te avisaremos' })}
                            </Text>
                          </Pressable>
                        ) : null}
                      </>
                    ) : est && !tooClose ? (
                      <>
                        <Text variant="body" style={{ fontWeight: '700', color: isSelected ? chosenInk : tokens.ink.primary }}>{formatFare(est.estimated_fare_cup, est.estimated_fare_trc)}</Text>
                        {est.estimated_duration_s ? (
                          <Text variant="caption" color="tertiary" style={isSelected ? chosenHint : undefined}>{t('ride.trip_minutes', { minutes: Math.ceil(est.estimated_duration_s / 60), defaultValue: '~{{minutes}} min de viaje' })}</Text>
                        ) : null}
                        {slug === 'mensajeria' ? (
                          <Text variant="caption" color="tertiary" style={isSelected ? chosenHint : undefined}>{t('delivery.price_by_vehicle', { defaultValue: 'Según vehículo' })}</Text>
                        ) : null}
                      </>
                    ) : deliveryWithoutVehicle && !tooClose ? (
                      <Text variant="caption" color="tertiary" style={isSelected ? chosenHint : undefined}>{t('delivery.price_by_vehicle', { defaultValue: 'Según vehículo' })}</Text>
                    ) : !tooClose && pendingFares.includes(selectedFareSlug({ serviceType: slug, delivery: draft.delivery })) ? (
                      <ActivityIndicator
                        size="small"
                        color={colors.brand.orange}
                        accessibilityLabel={t('home.calculating', { defaultValue: 'Calculando...' })}
                      />
                    ) : null}
                  </KeptRoom>
                  {routeNote && (
                    <Text testID="vehicle-route-note" variant="caption" color="secondary" style={{ width: '100%', marginTop: 4 }}>
                      {routeNote}
                    </Text>
                  )}
                </PressSink>
              );
            })}

            {/* Delivery form — shown when mensajeria selected */}
            {draft.serviceType === 'mensajeria' && (
              <View style={{ backgroundColor: mode === 'dark' ? tokens.bg.elev2 : colors.neutral[50], borderRadius: 12, padding: 12, marginBottom: 8 }}>
                <Text variant="caption" color="secondary" style={{ fontWeight: '600', marginBottom: 8 }}>
                  {t('delivery.details', { defaultValue: 'Datos del envío' })}
                </Text>
                {/* Delivery vehicle selector — UX: the chips used to map
                     to ServiceTypeSlug values ('moto_standard', etc) but
                     the store's `deliveryVehicleType` field is the
                     short VehicleType ('moto'/'triciclo'/'auto') — the
                     two enums never matched so `=== vt` was always
                     false, leaving every chip visually unselected and
                     silently saving garbage. Switched to VehicleType so
                     selection actually sticks and `deliveryVehicleToSlug`
                     can do its job at submit time. */}
                <Text variant="caption" color="tertiary" style={{ marginBottom: 4 }}>{t('delivery.vehicle', { defaultValue: 'Vehículo de envío' })}</Text>
                {/* Five vehicles do not fit in one line of a small phone, and with larger text not even
                    four: "Triciclo" was cut in the middle at 200 %. Two to a line then (TG-480). The key draws
                    them again when the bicycle comes in later, like the services of the home. */}
                <View key={deliveryVehicleOptions.length > 4 ? 'threes' : 'line'} style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: 4 }}>
                  {deliveryVehicleOptions.map((opt) => {
                    const vt = opt.type;
                    const vLabel = deliveryVehicleLabels[vt];
                    const isSel = draft.delivery.deliveryVehicleType === vt;
                    // Dispatch enforces accepts_cargo, weight and category
                    // fail-closed (00326 + 00512). Picking a vehicle that
                    // cannot take this package no longer just under-matches —
                    // it produces ZERO offers and a ride that searches until
                    // the watchdog kills it, with nothing on screen explaining
                    // why. So the mismatch is surfaced here, before booking.
                    const blocked = !opt.compatibility.compatible;
                    const reason = blocked
                      ? INCOMPATIBILITY_REASON_LABELS[opt.compatibility.reason ?? '']?.[deliveryReasonLang] ?? null
                      : null;
                    // A delivery reads its own copy of the vehicle's quote (TG-36): a zone
                    // minimum raises only the passenger fare.
                    const vehicleEst = estimateForRideMode(allFareEstimates?.[deliveryVehicleToSlug(vt)], true);
                    return (
                      <Pressable
                        key={vt}
                        onPress={() => { if (!blocked) setDeliveryField('deliveryVehicleType', vt); }}
                        disabled={blocked}
                        accessibilityRole="button"
                        accessibilityState={{ selected: isSel, disabled: blocked }}
                        accessibilityLabel={reason ? `${vLabel} — ${reason}` : vLabel}
                        style={{ flexGrow: 1, flexBasis: fontScale > 1 ? '40%' : deliveryVehicleOptions.length > 4 ? '30%' : 0, paddingVertical: 8, borderRadius: 8, borderWidth: isSel ? 2 : 1, borderStyle: blocked ? 'dashed' : 'solid', borderColor: isSel ? colors.brand.orange : (mode === 'dark' ? tokens.line : colors.neutral[200]), backgroundColor: blocked ? lockedSurface : isSel ? (mode === 'dark' ? tokens.accent.orangeGlow : '#FFF5F0') : (mode === 'dark' ? tokens.bg.elev1 : '#fff'), alignItems: 'center' }}
                      >
                        <Text variant="caption" style={{ fontWeight: isSel ? '700' : '400', color: isSel ? chosenInk : (mode === 'dark' ? tokens.ink.secondary : colors.neutral[600]), fontSize: 11 }}>{vLabel}</Text>
                        {/* TG-106: what each vehicle costs for this delivery. */}
                        {vehicleEst && !tooClose ? (
                          <Text variant="caption" numberOfLines={1} adjustsFontSizeToFit style={{ fontSize: 10, color: isSel ? chosenInk : (mode === 'dark' ? tokens.ink.secondary : colors.neutral[600]) }}>
                            {formatFare(vehicleEst.estimated_fare_cup, vehicleEst.estimated_fare_trc)}
                          </Text>
                        ) : null}
                      </Pressable>
                    );
                  })}
                </View>
                {/* The reason in words, not just a dimmed chip: greying out
                    alone tells the rider nothing about what to change. */}
                {deliveryBlockedNote && (
                  <Text variant="caption" color="tertiary" style={{ marginBottom: 8, fontSize: 11 }}>
                    {deliveryBlockedNote}
                  </Text>
                )}
                {/* Recipient. TG-106: one row each; at half width the phone did not fit. */}
                <View style={{ marginBottom: 8 }}>
                  <Text variant="caption" color="tertiary" style={{ marginBottom: 2 }}>{t('delivery.recipient_name', { defaultValue: 'Destinatario' })}</Text>
                  <TextInput value={draft.delivery.recipientName} onChangeText={(v) => setDeliveryField('recipientName', v)} maxLength={DELIVERY_MAX_RECIPIENT_NAME} placeholder={t('delivery.recipient_name_placeholder', { defaultValue: 'Nombre' })} placeholderTextColor={mode === 'dark' ? subtleText.dark : subtleText.light} style={{ backgroundColor: mode === 'dark' ? tokens.bg.elev1 : '#fff', borderRadius: 8, borderWidth: 1, borderColor: mode === 'dark' ? tokens.line : colors.neutral[200], paddingHorizontal: 10, paddingVertical: 8, fontSize: 14, color: tokens.ink.primary }} />
                </View>
                <View style={{ marginBottom: 8 }}>
                  <Text variant="caption" color="tertiary" style={{ marginBottom: 2 }}>{t('delivery.recipient_phone', { defaultValue: 'Teléfono' })}</Text>
                  {/* "+53" is fixed: a Cuban number is typed as its 8 digits. One of another
                      country starts with "+", and then the prefix gives way. */}
                  <View style={{ flexDirection: 'row', alignItems: 'center', backgroundColor: mode === 'dark' ? tokens.bg.elev1 : '#fff', borderRadius: 8, borderWidth: 1, borderColor: mode === 'dark' ? tokens.line : colors.neutral[200], paddingHorizontal: 10 }}>
                    {!draft.delivery.recipientPhone.trim().startsWith('+') && (
                      <Text style={{ fontSize: 14, color: mode === 'dark' ? tokens.ink.secondary : colors.neutral[600], marginRight: 6 }}>+53</Text>
                    )}
                    <TextInput
                      value={draft.delivery.recipientPhone}
                      onChangeText={(v) => setDeliveryField('recipientPhone', v)}
                      placeholder="5XXXXXXX"
                      accessibilityLabel={t('delivery.recipient_phone_a11y', { defaultValue: 'Teléfono del destinatario' })}
                      placeholderTextColor={mode === 'dark' ? subtleText.dark : subtleText.light}
                      keyboardType="phone-pad"
                      style={{ flex: 1, paddingVertical: 8, fontSize: 14, color: tokens.ink.primary }}
                    />
                  </View>
                </View>
                {/* maxLength stops typing past the API's limits; a pasted or restored text can still be
                    longer on some keyboards, and then the field says so instead of only "marcados en rojo". */}
                {deliveryFieldInvalid('recipient_name') && (
                  <Text variant="caption" color="error" style={{ marginTop: -4, marginBottom: 8, fontSize: 11 }}>
                    {t('delivery.name_too_long', { max: DELIVERY_MAX_RECIPIENT_NAME, defaultValue: 'El nombre puede tener hasta {{max}} caracteres.' })}
                  </Text>
                )}
                {deliveryFieldInvalid('recipient_phone') && (
                  <Text variant="caption" color="error" style={{ marginTop: -4, marginBottom: 8, fontSize: 11 }}>
                    {t('delivery.phone_invalid', { defaultValue: 'Revisa el teléfono: un número cubano tiene 8 dígitos, y uno de otro país empieza con +.' })}
                  </Text>
                )}
                {/* Package category chips */}
                <Text variant="caption" color="tertiary" style={{ marginBottom: 4 }}>{t('delivery.package_category', { defaultValue: 'Categoría' })}</Text>
                <ScrollView horizontal showsHorizontalScrollIndicator={false} keyboardShouldPersistTaps="handled" style={{ marginBottom: 8 }}>
                  <View style={{ flexDirection: 'row', gap: 6 }}>
                    {/* UX/bugfix: chips used English keys ('documents',
                       'food', …) but PackageCategory is Spanish
                       ('documentos', 'comida', 'paquete_pequeno',
                       'paquete_grande', 'fragil'). The `=== cat` check
                       never matched and the `as PackageCategory` cast
                       saved invalid enum values that the backend then
                       rejected. Switched to the real values so
                       selection persists and survives the server
                       insert. */}
                    {(['documentos', 'comida', 'paquete_pequeno', 'paquete_grande', 'fragil'] as const).map((cat) => {
                      const catLabels: Record<typeof cat, string> = {
                        documentos: t('delivery.category_documents', { defaultValue: 'Documentos' }),
                        comida: t('delivery.category_food', { defaultValue: 'Alimentos' }),
                        paquete_pequeno: t('delivery.category_small_package', { defaultValue: 'Paquete pequeño' }),
                        paquete_grande: t('delivery.category_large_package', { defaultValue: 'Paquete grande' }),
                        fragil: t('delivery.category_fragile', { defaultValue: 'Frágil' }),
                      };
                      const isCatSel = draft.delivery.packageCategory === cat;
                      return (
                        <Pressable
                          key={cat}
                          onPress={() => setDeliveryField('packageCategory', cat)}
                          // Announced as chosen, like the vehicle chips (QA R9-07).
                          accessibilityRole="button"
                          accessibilityState={{ selected: isCatSel }}
                          accessibilityLabel={catLabels[cat]}
                          style={{ paddingHorizontal: 12, paddingVertical: 6, borderRadius: 16, borderWidth: 1, borderColor: isCatSel ? colors.brand.orange : (mode === 'dark' ? tokens.line : colors.neutral[200]), backgroundColor: isCatSel ? (mode === 'dark' ? tokens.accent.orangeGlow : '#FFF5F0') : (mode === 'dark' ? tokens.bg.elev1 : '#fff') }}>
                          <Text variant="caption" style={{ color: isCatSel ? chosenInk : (mode === 'dark' ? tokens.ink.secondary : colors.neutral[600]), fontWeight: isCatSel ? '600' : '400' }}>{catLabels[cat]}</Text>
                        </Pressable>
                      );
                    })}
                  </View>
                </ScrollView>
                {/* Description + Weight */}
                <TextInput value={draft.delivery.packageDescription} onChangeText={(v) => setDeliveryField('packageDescription', v)} maxLength={DELIVERY_MAX_DESCRIPTION} placeholder={t('delivery.description_placeholder', { defaultValue: 'Descripción del paquete' })} placeholderTextColor={mode === 'dark' ? subtleText.dark : subtleText.light} style={{ backgroundColor: mode === 'dark' ? tokens.bg.elev1 : '#fff', borderRadius: 8, borderWidth: 1, borderColor: mode === 'dark' ? tokens.line : colors.neutral[200], paddingHorizontal: 10, paddingVertical: 8, fontSize: 14, color: tokens.ink.primary, marginBottom: 8 }} />
                {deliveryFieldInvalid('description') && (
                  <Text variant="caption" color="error" style={{ marginTop: -4, marginBottom: 8, fontSize: 11 }}>
                    {t('delivery.description_too_long', { max: DELIVERY_MAX_DESCRIPTION, defaultValue: 'La descripción puede tener hasta {{max}} caracteres.' })}
                  </Text>
                )}
                {/* Bugfix: estimatedWeightKg is typed as string in the
                     store (matches the raw input). Keep the value as a
                     string — server-side parses to number via fare
                     estimate. Stripping non-digits keeps the input
                     numeric-looking without breaking the store type. */}
                <TextInput value={draft.delivery.estimatedWeightKg} onChangeText={(v) => setDeliveryField('estimatedWeightKg', v.replace(',', '.').replace(/[^0-9.]/g, ''))} placeholder={t('delivery.weight', { defaultValue: 'Peso estimado (kg)' })} placeholderTextColor={mode === 'dark' ? subtleText.dark : subtleText.light} keyboardType="numeric" style={{ backgroundColor: mode === 'dark' ? tokens.bg.elev1 : '#fff', borderRadius: 8, borderWidth: 1, borderColor: mode === 'dark' ? tokens.line : colors.neutral[200], paddingHorizontal: 10, paddingVertical: 8, fontSize: 14, color: tokens.ink.primary, marginBottom: 8 }} />
                {deliveryFieldInvalid('weight') && (
                  <Text variant="caption" color="error" style={{ marginTop: -4, marginBottom: 8, fontSize: 11 }}>
                    {t('delivery.weight_invalid', { defaultValue: 'El peso tiene que ser un número entre 0,1 y 1000 kg.' })}
                  </Text>
                )}
                {/* TG-9 point 4: the measures, optional. Dispatch checks them
                    against each vehicle, like the weight; the web already asked. */}
                <Text variant="caption" color="tertiary" style={{ marginBottom: 2 }}>{t('delivery.measures', { defaultValue: 'Medidas en cm (opcional)' })}</Text>
                <View style={{ flexDirection: 'row', gap: 8, marginBottom: 8 }}>
                  {([
                    ['packageLengthCm', t('delivery.length', { defaultValue: 'Largo' })],
                    ['packageWidthCm', t('delivery.width', { defaultValue: 'Ancho' })],
                    ['packageHeightCm', t('delivery.height', { defaultValue: 'Alto' })],
                  ] as const).map(([field, label]) => (
                    <TextInput
                      key={field}
                      value={draft.delivery[field]}
                      onChangeText={(v) => setDeliveryField(field, v.replace(',', '.').replace(/[^0-9.]/g, ''))}
                      placeholder={label}
                      accessibilityLabel={`${label} (cm)`}
                      placeholderTextColor={mode === 'dark' ? subtleText.dark : subtleText.light}
                      keyboardType="numeric"
                      style={{ flex: 1, backgroundColor: mode === 'dark' ? tokens.bg.elev1 : '#fff', borderRadius: 8, borderWidth: 1, borderColor: mode === 'dark' ? tokens.line : colors.neutral[200], paddingHorizontal: 10, paddingVertical: 8, fontSize: 14, color: tokens.ink.primary }}
                    />
                  ))}
                </View>
                {deliveryFieldInvalid('measures') && (
                  <Text variant="caption" color="error" style={{ marginTop: -4, marginBottom: 8, fontSize: 11 }}>
                    {t('delivery.measures_invalid', { defaultValue: 'Las medidas tienen que ser números mayores que 0.' })}
                  </Text>
                )}
                {/* Special instructions */}
                <TextInput value={draft.delivery.specialInstructions} onChangeText={(v) => setDeliveryField('specialInstructions', v)} maxLength={DELIVERY_MAX_INSTRUCTIONS} placeholder={t('delivery.instructions', { defaultValue: 'Instrucciones especiales (opcional)' })} placeholderTextColor={mode === 'dark' ? subtleText.dark : subtleText.light} style={{ backgroundColor: mode === 'dark' ? tokens.bg.elev1 : '#fff', borderRadius: 8, borderWidth: 1, borderColor: mode === 'dark' ? tokens.line : colors.neutral[200], paddingHorizontal: 10, paddingVertical: 8, fontSize: 14, color: tokens.ink.primary, marginBottom: 8 }} />
                {/* Client accompanies toggle. A bicycle has no seat (TG-4): no option. */}
                {draft.delivery.deliveryVehicleType !== 'bicicleta' && (
                <Pressable onPress={() => setDeliveryField('clientAccompanies', !draft.delivery.clientAccompanies)} style={{ flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 4 }}>
                  <Ionicons name={draft.delivery.clientAccompanies ? 'checkbox' : 'square-outline'} size={20} color={draft.delivery.clientAccompanies ? colors.brand.orange : colors.neutral[400]} />
                  <Text variant="caption" color="secondary">{t('delivery.accompany', { defaultValue: 'Acompaño el envío' })}</Text>
                </Pressable>
                )}
              </View>
            )}

            <NativeGuestRideForm />

            {/* TG-90 / TG-395: above what a new price can change. */}
            {scheduledRidesEnabled && (
              <ScheduleRideRow
                estimate={selectedEstimate}
                formatPrice={(cup) => formatFare(cup, cup)}
                value={draft.scheduledAt}
                onChange={setScheduledAt}
                // "Listo" came up behind the fixed button: a tap there books (iPhone 17).
                onWheelShown={(end) => revealSection(sheetListRef.current, end, SHEET_LIST_FADE)}
              />
            )}

            {/* Passenger count selector. Hidden when the nested "Compartir
                viaje" seats stepper is showing (tricycle + sharing on) so the
                rider is asked the passenger count only once. */}
            {draft.serviceType !== 'mensajeria' &&
              !(offersSharing && draft.shareRide) && (
              <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingVertical: 8, marginBottom: 4 }}>
                <Text variant="caption" color="secondary" style={{ fontWeight: '600' }}>{t('ride.passengers', { defaultValue: 'Pasajeros' })}</Text>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
                  <Pressable onPress={() => { triggerHaptic('light'); setPassengerCount(Math.max(1, (draft.passengerCount || 1) - 1)); }} hitSlop={8} style={{ width: 32, height: 32, borderRadius: 16, backgroundColor: colors.neutral[200], alignItems: 'center', justifyContent: 'center' }}>
                    <Text style={{ fontWeight: '700', color: colors.neutral[700] }}>−</Text>
                  </Pressable>
                  <Text variant="body" style={{ fontWeight: '700', minWidth: 20, textAlign: 'center' }}>{draft.passengerCount || 1}</Text>
                  <Pressable onPress={() => { triggerHaptic('light'); setPassengerCount(Math.min(MAX_SEATS, (draft.passengerCount || 1) + 1)); }} hitSlop={8} style={{ width: 32, height: 32, borderRadius: 16, backgroundColor: colors.neutral[200], alignItems: 'center', justifyContent: 'center' }}>
                    <Text style={{ fontWeight: '700', color: colors.neutral[700] }}>+</Text>
                  </Pressable>
                </View>
              </View>
            )}

            {/* TG-486: a company never pays the ride of another person. */}
            {!forSomeoneElse && <PayerChoice accounts={companies.accounts} />}

            {/* How the rider pays, when the ride is theirs. */}
            {!payer && (<>
            <Text variant="caption" color="secondary" style={{ marginBottom: 8, fontWeight: '600' }}>{t('ride.payment_method', { defaultValue: 'Método de pago' })}</Text>
            {/* With large text they take a line each, from a width of their own. With flex: 1 (basis 0) Yoga gave each
                one the height of its text in a column without width, and they covered what comes after the row. */}
            <View style={{ flexDirection: 'row', gap: 8, marginBottom: 8, ...(fontScale > 1.3 ? { flexWrap: 'wrap' } : null) }}>
              {(['cash', 'tricicoin', 'mixed'] as const).map((method) => {
                const chosen = draft.paymentMethod === method;
                const methodLabel = t(`payment.${method}` as const, { defaultValue: method === 'cash' ? 'Efectivo' : method === 'tricicoin' ? 'TriciCoin' : 'Mixto' });
                // TG-106: what each one means, under its name.
                const hint = method === 'cash'
                  ? t('ride.payment_cash_hint', { defaultValue: 'Al conductor' })
                  : method === 'tricicoin'
                  ? (walletBalance !== null ? t('ride.payment_balance', { amount: formatTRC(walletBalance), defaultValue: 'Saldo: {{amount}}' }) : null)
                  : t('ride.payment_mixed_hint', { defaultValue: 'TriciCoin + efectivo' });
                return (
                  <Pressable key={method} accessibilityRole="button" accessibilityLabel={methodLabel} accessibilityHint={hint ?? undefined} accessibilityState={{ selected: chosen }} onPress={() => handlePaymentMethodChange(method)} style={{ ...(fontScale > 1.3 ? { flexGrow: 1, flexBasis: 96 * Math.min(fontScale, 2), maxWidth: '100%' } : { flex: 1 }), paddingVertical: 10, paddingHorizontal: 4, minHeight: 52, borderRadius: 10, borderWidth: chosen ? 2 : 1, borderColor: chosen ? colors.brand.orange : (mode === 'dark' ? tokens.line : colors.neutral[200]), backgroundColor: chosen ? (mode === 'dark' ? tokens.accent.orangeGlow : '#FFF5F0') : (mode === 'dark' ? tokens.bg.elev2 : '#fff'), alignItems: 'center', justifyContent: 'center' }}>
                    <Text variant="caption" style={{ fontWeight: chosen ? '700' : '400', color: chosen ? chosenInk : (mode === 'dark' ? tokens.ink.secondary : colors.neutral[600]) }}>{methodLabel}</Text>
                    {hint ? (
                      <Text variant="caption" numberOfLines={fontScale > 1.3 ? undefined : 1} adjustsFontSizeToFit={fontScale <= 1.3} style={{ fontSize: 10, marginTop: 2, color: mode === 'dark' ? tokens.ink.secondary : colors.neutral[600] }}>{hint}</Text>
                    ) : null}
                  </Pressable>
                );
              })}
            </View>

            {/* Mixed payment slider */}
            {draft.paymentMethod === 'mixed' && (showsFare || keepsFare) && (
              <View testID="mixed-payment" style={{ backgroundColor: mode === 'dark' ? tokens.bg.elev2 : colors.neutral[50], borderRadius: 12, padding: 12, marginBottom: 8 }}>
                <View style={{ flexDirection: 'row', justifyContent: 'space-between', marginBottom: 8 }}>
                  <Text variant="caption" color="secondary">
                    {t('ride.mixed_wallet_pct', { defaultValue: 'Billetera: {{pct}}%', pct: Math.round(draft.walletRatio * 100) })}
                  </Text>
                  <Text variant="caption" color="secondary">
                    {t('ride.mixed_cash_pct', {
                      defaultValue: 'Efectivo: {{pct}}%',
                      pct: Math.round((1 - draft.walletRatio) * 100),
                    })}
                  </Text>
                </View>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                  <Pressable onPress={() => { triggerHaptic('light'); setWalletRatio(Math.max(0, draft.walletRatio - 0.1)); }} hitSlop={8} style={{ width: 40, height: 40, borderRadius: 20, backgroundColor: colors.neutral[200], alignItems: 'center', justifyContent: 'center' }}>
                    <Text style={{ fontWeight: '700', color: colors.neutral[700] }}>−</Text>
                  </Pressable>
                  <View style={{ flex: 1, height: 6, backgroundColor: colors.neutral[200], borderRadius: 3, overflow: 'hidden' }}>
                    <View style={{ width: `${draft.walletRatio * 100}%`, height: '100%', backgroundColor: colors.brand.orange, borderRadius: 3 }} />
                  </View>
                  <Pressable onPress={() => { triggerHaptic('light'); setWalletRatio(Math.min(1, draft.walletRatio + 0.1)); }} hitSlop={8} style={{ width: 40, height: 40, borderRadius: 20, backgroundColor: colors.neutral[200], alignItems: 'center', justifyContent: 'center' }}>
                    <Text style={{ fontWeight: '700', color: colors.neutral[700] }}>+</Text>
                  </Pressable>
                </View>
                <Text variant="caption" color="tertiary" style={{ textAlign: 'center', marginTop: 8 }}>
                  {showsFare ? t('ride.mixed_split_amounts', {
                    defaultValue: '{{wallet}} billetera + {{cash}} efectivo',
                    // Of what the rider pays: the server splits the fare after the discount (TG-36).
                    wallet: formatCUP(mixedWalletCup),
                    cash: formatCUP(netCup - mixedWalletCup),
                  }) : noAmount}
                </Text>
              </View>
            )}

            {/* Promo code */}
            <Pressable onPress={() => setPromoExpanded(!promoExpanded)} style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingVertical: 8 }}>
              <Text variant="caption" color="secondary" style={{ fontWeight: '600' }}>{t('ride.promo_code', { defaultValue: 'Código promocional' })}</Text>
              <Ionicons name={promoExpanded ? 'chevron-up' : 'chevron-down'} size={16} color={colors.neutral[400]} />
            </Pressable>
            {promoExpanded && (
              // TG-84: the list scrolls to it when it opens; it stayed half behind the fade and the footer.
              <View ref={promoFieldRef} collapsable={false}>
                <View style={{ flexDirection: 'row', gap: 8, marginBottom: 8 }}>
                  <View style={{ flex: 1, backgroundColor: colors.neutral[100], borderRadius: 10, paddingHorizontal: 12, justifyContent: 'center', minHeight: 44 }}>
                    <TextInput
                      value={promoCode}
                      onChangeText={setPromoCode}
                      placeholder={t('ride.enter_code', { defaultValue: 'Ingresa un código' })}
                      placeholderTextColor={subtleText.light}
                      style={{ fontSize: 14, color: colors.neutral[700], paddingVertical: 12 }}
                      autoCapitalize="characters"
                    />
                  </View>
                  {/* Not while pricing: validatePromo drops a result whose estimate is in flight. */}
                  <Button title={t('ride.apply', { defaultValue: 'Aplicar' })} size="sm" onPress={() => void applyPromo()} loading={validatingPromo} disabled={!promoCode.trim() || isFareEstimating || signupPromoBlocked} />
                </View>
                {signupPromoBlocked && (
                  <Text variant="caption" color="tertiary" style={{ marginBottom: 8 }}>
                    {t('ride.signup_promo_not_eligible', {
                      code: signupPromo?.signupCode ?? '',
                      defaultValue: 'El descuento de tu código {{code}} no aplica a envíos ni a viajes pagados por una empresa.',
                    })}
                  </Text>
                )}
              </View>
            )}
            </>)}
            {payer && promoCode.trim() !== '' && (
              <Text variant="caption" color="secondary" style={{ marginBottom: 8 }}>
                {t('corporate.promo_kept', { code: promoCode.trim().toUpperCase() })}
              </Text>
            )}
            {/* TG-106: an applied code is a line of the price below, not a second box here. */}
            {/* QA R5-08: an invalid code used to leave no message here. */}
            {!payer && promoResult && !promoResult.valid && !signupPromoBlocked && (
              <View ref={promoMessageRef} collapsable={false} style={{ marginBottom: 8 }}>
                <Text variant="caption" style={{ color: mode === 'dark' ? '#fca5a5' : '#b91c1c' }} accessibilityLiveRegion="polite">
                  {promoResult.error ?? t('ride.promo_invalid', { defaultValue: 'Código inválido' })}
                </Text>
              </View>
            )}

            {/* Compartir viaje (solo triciclo) — descuento por asiento libre */}
            {offersSharing && (
              <View style={{ marginBottom: 8 }}>
                <Pressable
                  onPress={() => { triggerHaptic('light'); handleShareRideToggle(!draft.shareRide); }}
                  style={{ flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 12, paddingHorizontal: 12, borderRadius: 12, borderWidth: draft.shareRide ? 1 : 0, borderColor: colors.brand.orange, backgroundColor: draft.shareRide ? (mode === 'dark' ? tokens.accent.orangeGlow : '#FFF5F0') : (mode === 'dark' ? tokens.bg.elev2 : colors.neutral[50]) }}
                  accessibilityRole="switch"
                  accessibilityState={{ checked: draft.shareRide }}
                  accessibilityLabel={t('ride.share_ride_toggle', { defaultValue: 'Compartir viaje' })}
                >
                  <Ionicons name="people-outline" size={22} color={draft.shareRide ? colors.brand.orange : colors.neutral[400]} />
                  <KeptRoom sizes={keptSizes} name="share-text" filled={!keepsFare} style={{ flex: 1 }}>
                    <Text variant="caption" style={{ fontWeight: '600', color: draft.shareRide ? chosenInk : (mode === 'dark' ? tokens.ink.secondary : colors.neutral[700]) }}>
                      {t('ride.share_ride_toggle', { defaultValue: 'Compartir viaje' })}
                    </Text>
                    <Text variant="caption" color="tertiary" style={draft.shareRide ? chosenHint : undefined}>
                      {/* TG-106: the amount, with the server's terms; without them, no amount. */}
                      {/* What it saves is the company's when the company pays: the price already shows it. */}
                      {payer
                        ? t('corporate.share_desc')
                        : keepsFare && draft.shareRide ? noAmount
                        : draft.shareRide && sharePreview && sharePreview.discount > 0
                        ? t('ride.share_ride_saving', { count: shareFreeSeats, amount: formatFare(sharePreview.discount), defaultValue: '{{count}} asientos libres: pagas {{amount}} menos' })
                        : !draft.shareRide && sharePreview && sharePreview.discount > 0
                        ? t('ride.share_ride_desc_amount', { amount: formatFare(sharePreview.discount), defaultValue: 'El conductor puede recoger a otras personas en los asientos libres. Pagas {{amount}} menos.' })
                        : t('ride.share_ride_desc', { defaultValue: 'El conductor puede recoger gente en los asientos libres y pagas menos' })}
                    </Text>
                  </KeptRoom>
                  <Switch
                    value={draft.shareRide}
                    onValueChange={(val) => handleShareRideToggle(val)}
                    // The row above is the switch for screen readers (QA R5-03).
                    accessibilityElementsHidden
                    importantForAccessibility="no-hide-descendants"
                    trackColor={{ false: '#D1D5DB', true: colors.brand.orange }}
                    thumbColor="white"
                  />
                </Pressable>
                {draft.shareRide && (
                  <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: 8, paddingHorizontal: 4 }}>
                    <Text variant="caption" color="secondary">{t('ride.share_ride_seats_q', { defaultValue: '¿Cuántos van contigo?' })}</Text>
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
                      <Pressable onPress={() => { triggerHaptic('light'); setPassengerCount(Math.max(1, (draft.passengerCount || 1) - 1)); }} hitSlop={8} style={{ width: 36, height: 36, borderRadius: 18, backgroundColor: colors.neutral[200], alignItems: 'center', justifyContent: 'center' }}>
                        <Text style={{ fontWeight: '700', color: colors.neutral[700] }}>−</Text>
                      </Pressable>
                      <Text variant="body" style={{ minWidth: 20, textAlign: 'center', fontWeight: '700' }}>{draft.passengerCount || 1}</Text>
                      <Pressable onPress={() => { triggerHaptic('light'); setPassengerCount(Math.min(shareMaxOccupied, (draft.passengerCount || 1) + 1)); }} hitSlop={8} style={{ width: 36, height: 36, borderRadius: 18, backgroundColor: colors.neutral[200], alignItems: 'center', justifyContent: 'center' }}>
                        <Text style={{ fontWeight: '700', color: colors.neutral[700] }}>+</Text>
                      </Pressable>
                    </View>
                  </View>
                )}
              </View>
            )}

            {/* Paso 4: Fare estimate summary box. Never for a trip too short to
                price (TG-83), even if a late answer for the previous trip lands.
                Under every control: its lines change with the hour and the discount, and
                over "Método de pago" each new price moved it (TG-90). While the price is
                asked again the box stays, without an amount: the list keeps its length. */}
            {(showsFare || keepsFare) && (
              <KeptRoom sizes={keptSizes} name="fare-box" filled={showsFare && !recheckingPromo} style={{ borderWidth: 2, borderColor: colors.brand.orange, borderRadius: 12, padding: 12, marginBottom: 8, backgroundColor: 'rgba(255,77,0,0.03)' }}>
                {!selectedEstimate || !showsFare ? (
                  <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
                    <Text variant="caption" color="secondary">{t('ride.estimated_fare', { defaultValue: 'Tarifa estimada' })}</Text>
                    <Text variant="caption" color="secondary">{noAmount}</Text>
                  </View>
                ) : (
                  <>
                    {/* With large text the price goes below its name: "1,989 CU" was cut at the edge. */}
                    <View testID="fare-box-price" style={{ flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', columnGap: 8 }}>
                      <Text variant="caption" color="secondary">{t('ride.estimated_fare', { defaultValue: 'Tarifa estimada' })}</Text>
                      <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'baseline', columnGap: 6, maxWidth: '100%' }}>
                        {totalDiscountCup > 0 && (
                          <Text variant="caption" style={{ color: mode === 'dark' ? colors.neutral[400] : subtleText.light, textDecorationLine: 'line-through' }}>{formatFare(grossCup, selectedEstimate.estimated_fare_trc)}</Text>
                        )}
                        <Text accessibilityLiveRegion="polite" style={{ fontSize: 18, fontWeight: '800' }}>{formatFare(netCup, netTrc)}</Text>
                      </View>
                    </View>
                    <Text variant="caption" color="secondary">
                      {[
                        `${(selectedEstimate.estimated_distance_m / 1000).toFixed(1)} km`,
                        `~${Math.ceil(selectedEstimate.estimated_duration_s / 60)} min`,
                        isUsableUsdCupRate(selectedEstimate.exchange_rate_usd_cup) ? `~$${(netCup / selectedEstimate.exchange_rate_usd_cup).toFixed(2)}` : null,
                      ].filter(Boolean).join(' · ')}
                    </Text>
                    {/* TG-36: what the price is made of and why, in the words of the receipt. */}
                    <View style={{ marginTop: 8 }}>
                      <FareLines
                        fare={quoteFareBreakdown(selectedEstimate, { promoCup: bestDiscountCup, shareCup: shareDiscountCup })}
                        tricicoin={draft.paymentMethod === 'tricicoin'}
                        discountFrom={placeWins && !codeInCheck ? partnerDiscount?.place_name
                          : signupPromo && isSignupPromoCode(promoCode, signupPromo.code) ? signupPromo.signupCode : promoCode.trim().toUpperCase()}
                        checkingDiscount={codeInCheck}
                        waitTerms={selectedEstimate.wait_terms}
                        scheduled={!!draft.scheduledAt}
                      />
                    </View>
                  </>
                )}
              </KeptRoom>
            )}
            {scrollPassiveNotices && !online && (
              <Text variant="caption" color="secondary" style={{ marginTop: 8, textAlign: 'center' }} accessibilityLiveRegion="polite">
                {t('ride.request_offline')}
              </Text>
            )}
          </ScrollView>
          {/* TG-106: the list fades out above the button instead of being cut by it. */}
          <View pointerEvents="none" style={{ height: 0 }}>
            <LinearGradient
              colors={[`${tokens.bg.elev1}00`, tokens.bg.elev1]}
              style={{ position: 'absolute', left: 0, right: 0, bottom: 0, height: SHEET_LIST_FADE }}
            />
          </View>
          {!noticeInList && walletNotice}
          <View testID="booking-sheet-footer" onLayout={(e) => setSheetFooter(e.nativeEvent.layout.height)} style={{ flexShrink: 0 }}>
          {/* TG-486: who pays is always by the button when it is not the rider, whatever part of the list is in
              view. Why the company would not, below, names it already: with large letters there is no room for both. */}
          {payer && !payerProblem && (
            <View testID="payer-line" style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, marginTop: 8 }}>
              <Ionicons name="business-outline" size={16} color={tokens.ink.secondary} />
              <Text variant="caption" style={{ flexShrink: 1, fontWeight: '600', color: tokens.ink.primary }} numberOfLines={2}>{t('corporate.riding_as', { company: payer.name })}</Text>
            </View>
          )}
          {walletShort && (
            <View
              testID="booking-offline-line"
              onLayout={(e) => setOfflineLine(e.nativeEvent.layout.height)}
              pointerEvents="none"
              aria-hidden
              style={{ position: 'absolute', left: 0, right: 0, opacity: 0 }}
            >
              <Text variant="caption" style={{ marginTop: 8, textAlign: 'center' }}>{t('ride.request_offline')}</Text>
            </View>
          )}
          {/* QA R5-05: the reason there is no price (e.g. a point outside Cuba).
              QA R5-11: a delivery needs its form before it can be requested. */}
          {/* TG-91 / TG-81: a request that failed says why here too; its toast was not seen over this sheet.
              The wallet notice and the error are not either-or: a short balance read before the tap
              must not hide why the tap failed (no connection). Only the notice's own words are not repeated,
              while it is over this line. */}
          {!online && !scrollPassiveNotices ? (
            // TG-113: no request without a connection; the button below is off too.
            <Text variant="caption" color="secondary" style={{ marginTop: 8, textAlign: 'center' }} accessibilityLiveRegion="polite">
              {t('ride.request_offline')}
            </Text>
          ) : fareProblem ? (
            // TG-106: why there is no price, in a red line above the button (as in #1461);
            // the button below tries again (not outside Cuba).
            <Text testID="fare-problem" variant="caption" color="error" style={{ marginTop: 8, textAlign: 'center' }} accessibilityLiveRegion="polite">
              {fareProblem}
            </Text>
          ) : payerProblem ? (
            <Text testID="payer-problem" variant="caption" color="error" style={{ marginTop: 8, textAlign: 'center' }} accessibilityLiveRegion="polite">
              {payerProblem.text}
            </Text>
          ) : ctaState.kind === 'service_unavailable' ? (
            // The chosen Moto Deportiva stopped being available: why, above a button that is off.
            <Text testID="service-unavailable" variant="caption" color="secondary" style={{ marginTop: 8, textAlign: 'center' }} accessibilityLiveRegion="polite">
              {t('service_type.moto_deportiva', { defaultValue: 'Moto Deportiva' })}: {motoLockedReason}
            </Text>
          ) : ctaState.kind === 'request' && error
            && !(walletShort && !noticeInList && error === walletShortText) ? (
            <Text variant="caption" color="error" style={{ marginTop: 8, textAlign: 'center' }} accessibilityLiveRegion="polite">
              {error}
            </Text>
          ) : ctaState.kind === 'complete_delivery' ? (
            <Text variant="caption" color="secondary" style={{ marginTop: 8, textAlign: 'center' }}>
              {deliveryProblems.some((p) => p.code === 'invalid')
                ? t('delivery.fix_hint', { defaultValue: 'Revisa los datos del envío marcados en rojo.' })
                : t('delivery.incomplete_hint', { defaultValue: 'Completa los datos del envío: qué envías, quién lo recibe, su teléfono y el vehículo.' })}
            </Text>
          ) : null}
          {/* The discount of the price on the button, once a code gives one: none for a trip with no price,
              and the place's when it is larger, as in the fare box. */}
          {selectedEstimate && !tooClose && promoDiscountCup > 0 && (
            <Text
              testID="fare-promo-line"
              variant="caption"
              style={{ color: tokens.ink.primary, marginTop: 4, fontWeight: '700', textAlign: 'center' }}
              accessibilityLiveRegion="polite"
            >
              {placeWins
                ? `${t('home.partner_discount_line', { place: partnerDiscount?.place_name ?? '', defaultValue: 'Descuento por ir a {{place}}' })}: −${formatFare(partnerDiscountCup)}`
                : signupPromo && isSignupPromoCode(promoCode, signupPromo.code)
                ? t('ride.signup_promo_applied', {
                    code: signupPromo.signupCode,
                    amount: formatFare(promoDiscountCup),
                    defaultValue: 'Descuento de tu código {{code}}: {{amount}}',
                  })
                : t('ride.promo_applied_line', {
                    code: promoCode.trim().toUpperCase(),
                    amount: formatFare(promoDiscountCup),
                    defaultValue: 'Código {{code}}: −{{amount}}',
                  })}
            </Text>
          )}
          {!scrollPassiveNotices && promoCheckNotice}
          {/* The name and price wrap onto separate lines when the text needs room.
              While the price on screen is priced again, the button says so and waits (TG-79).
              TG-113: off without a connection. */}
          <BookingRequestButton
            label={ctaLabel}
            price={ctaPrice}
            onPress={onPressCta}
            loading={ctaState.kind === 'calculating' || ctaState.kind === 'updating' || promoHolds}
            disabled={!online || ctaState.disabled || !!payerProblem?.blocks}
          />
          </View>
        </View>
      )}
    </View>
  );
}

// SelectingView old form code removed — now uses fullscreen map layout above

// ── Radar pulse animation for searching state ──────────────
function RadarPulseAnimation() {
  const ring1 = useRef(new Animated.Value(0)).current;
  const ring2 = useRef(new Animated.Value(0)).current;
  const ring3 = useRef(new Animated.Value(0)).current;
  const rings = [ring1, ring2, ring3];
  const still = useMotionLevel() === 'basic';

  useEffect(() => {
    if (still) return;
    // A sequence, so each round waits its delay again.
    const loops = rings.map((ring, i) => Motion.loop(Animated.sequence([
      Motion.timing(ring, { toValue: 1, duration: 2000, delay: i * 600, useNativeDriver: true }),
    ])));
    loops.forEach((loop) => loop.start());
    return () => loops.forEach((loop, i) => { loop.stop(); rings[i]!.setValue(0); });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [still]);

  return (
    <View style={{ width: 100, height: 100, alignItems: 'center', justifyContent: 'center' }}>
      {rings.map((ring, i) => (
        <Animated.View
          key={i}
          style={{
            position: 'absolute',
            width: 56,
            height: 56,
            borderRadius: 28,
            borderWidth: 2,
            borderColor: 'rgba(255,77,0,0.3)',
            opacity: ring.interpolate({ inputRange: [0, 1], outputRange: [0.6, 0] }),
            transform: [{ scale: ring.interpolate({ inputRange: [0, 1], outputRange: [0.8, 2.2] }) }],
          }}
        />
      ))}
      {/* Center dot with vehicle icon */}
      <View style={{
        width: 48, height: 48, borderRadius: 24,
        backgroundColor: colors.brand.orange,
        alignItems: 'center', justifyContent: 'center',
        shadowColor: colors.brand.orange, shadowOpacity: 0.35,
        shadowRadius: 12, shadowOffset: { width: 0, height: 4 }, elevation: 8,
      }}>
        <Ionicons name="car" size={22} color={colors.neutral[950]} />
      </View>
    </View>
  );
}

// ── Searching View ─────────────────────────────────────────

/** Left under a card that arrives while the rider waits, over the fixed buttons. */
const ARRIVED_CARD_ROOM = 12;

/** A finger already on its way when a card moves does not stop: for this long it touches nothing (ms). */
const MOVED_CARD_HOLD_MS = 600;

/** A move shorter than this leaves the same button under the finger. */
const SMALL_CARD_MOVE = 20;

function SearchingView() {
  const { t } = useTranslation('rider');
  // TG-91: offline, "Ampliando la búsqueda" read as if all was well.
  const online = useOnlineStatus();
  const { isTablet, screenHeight } = useResponsive();
  const { isLoading, error, errorCode, activeRide } = useRideStore();
  const { cancelRide, cancelRideWithOutcome } = useRideActions();
  const [cancelSearchId, setCancelSearchId] = useState<string | null>(null);
  const [cancelSearchTried, setCancelSearchTried] = useState(false);
  const [cancelSearchDisplayed, setCancelSearchDisplayed] = useState<RideCancelExpectation | null>(null);
  // TG-8: the search drew a line straight past the stops, and no stop.
  const stops = useRideStops(activeRide?.id, (n) => t('ride.stop_n', { n, defaultValue: 'Parada {{n}}' }));
  const waypointLocations = useStopPoints(stops);
  const { coordinates: routeCoordinates, goesAround } = useRoutePolyline(
    activeRide?.pickup_location ?? null,
    activeRide?.dropoff_location ?? null,
    waypointLocations,
    activeRide?.service_type,
  );
  // TG-107: a delivery searched like a ride ("Buscando conductor cercano…", last step
  // "En viaje", "Cancelar viaje") and never showed what goes or to whom.
  const isDelivery = isDeliveryRide(activeRide);
  const deliveryDetails = useRideDeliveryDetails(activeRide);
  // TG-109: a split ride back in the search (a driver canceled after an invitee accepted)
  // says the rider's own part, so the payment line waits for a read of its splits. An invitee can
  // still accept or decline here (00616), so the list is read again every 20 s, as on the web.
  const { splitsRead } = useRideSplitsRead(activeRide, 20_000);
  const splits = useRideStore((s) => s.splits);

  // ── Interactive searching: real-time driver presence ──
  const {
    searchingDrivers,
    acceptedDriver,
    isAcceptAnimating,
  } = useSearchingDrivers(activeRide?.id ?? null);

  // The same vehicles as on the booking map, so the search does not empty the street.
  // Once one accepted, that one is the only vehicle that matters: nobody else is asked for.
  const lookAround = acceptedDriver ? null : activeRide?.pickup_location;
  const nearbyVehicles = useNearbyVehicles(
    lookAround?.latitude ?? null,
    lookAround?.longitude ?? null,
    activeRide && serviceTypeToVehicleType(activeRide.service_type) === 'bicicleta' ? 'bicicleta' : null,
  );

  // ── Ride-offer stats (pending count + countdown + dispatch round) ──
  // Migration 00127 via useRideOfferStats. Polls every 3s.
  const offerStats = useRideOfferStats({
    rideId: activeRide?.id ?? null,
    enabled: activeRide?.status === 'searching',
  });

  // Support-assisted matching (00628): a vehicle-type change support proposed, answered here.
  const customerId = useAuthStore((s) => s.user?.id);
  const { proposal, dismiss: dismissProposal } = useServiceProposal(
    activeRide?.id ?? null,
    activeRide?.status === 'searching',
  );

  // TG-34: "Sube tu oferta" came in at 45 s under the end of the list, behind "Pide ayuda" and
  // "Cancelar viaje" (iPhone 17). Each card that arrives is brought into view once, when it does.
  /** The search whose raise card arrived: the card can go and come back in the same one. */
  const [fareRaiseArrival, setFareRaiseArrival] = useState<number | null>(null);
  /** When the buttons of the two cards last changed places (`performance.now()`). */
  const cardsMovedAtRef = useRef(-Infinity);
  const onCardsMoved = () => { cardsMovedAtRef.current = performance.now(); };
  const fareRaiseReveal = useRevealOnOpen(fareRaiseArrival, ARRIVED_CARD_ROOM, { onMovedAgain: onCardsMoved });
  const { sectionRef: proposalRef } = useRevealOnOpen(proposal?.id, ARRIVED_CARD_ROOM, { list: fareRaiseReveal });
  const onFareRaiseShown = () => {
    // Never away from a proposal the rider is answering: "+30 %" came to rest under "Aceptar".
    if (activeRide && !proposalRef.current) setFareRaiseArrival(searchStartedAtMs(activeRide));
  };

  // The proposal is drawn over the raise. When it goes, "+10 %" moves up to where "Aceptar" was; when it
  // comes, "Aceptar" lands where "+10 %" was. Neither asks for a confirmation, so while the raise has just
  // moved, both cards let a tap go by. A card that comes up alone moves nothing and answers at once.
  const raiseTopRef = useRef<number | null>(null);
  /** When the place of the raise last moved, also with no card in it yet: one can come up there. */
  const raiseMovedAtRef = useRef(-Infinity);
  const onRaiseLayout = ({ nativeEvent: { layout } }: LayoutChangeEvent) => {
    const from = raiseTopRef.current;
    if (from !== null && Math.abs(layout.y - from) < SMALL_CARD_MOVE) return;
    raiseTopRef.current = layout.y;
    if (from === null) return;
    raiseMovedAtRef.current = performance.now();
    if (layout.height > 0) onCardsMoved();
  };
  const justNow = (at: number) => performance.now() - at < MOVED_CARD_HOLD_MS;
  const cardsJustMoved = () => justNow(cardsMovedAtRef.current);
  const raiseJustMoved = () => cardsJustMoved() || justNow(raiseMovedAtRef.current);

  // Support can propose again before the first answer: the second proposal takes the same place.
  const proposalId = proposal?.id ?? null;
  const shownProposalRef = useRef<string | null>(null);
  useEffect(() => {
    if (proposalId && shownProposalRef.current && proposalId !== shownProposalRef.current) {
      cardsMovedAtRef.current = performance.now();
    }
    shownProposalRef.current = proposalId;
  }, [proposalId]);
  const onProposalDone = useCallback(
    async (proposalId: string, accepted: boolean) => {
      dismissProposal(proposalId);
      if (!accepted || !customerId || !activeRide) return;
      // Show the new type and price now, not at the next 3 s poll. Only while still searching:
      // a status change belongs to the poll, which fires its sounds and notices.
      const fresh = await rideService.getRideById(activeRide.id, customerId).catch(() => null);
      if (fresh?.status === 'searching') useRideStore.getState().updateRideFromRealtime(fresh);
    },
    [dismissProposal, customerId, activeRide],
  );

  // Live countdown based on earliest_expires_at. Ticks every 500ms.
  const [offerSecondsLeft, setOfferSecondsLeft] = useState<number | null>(null);
  useEffect(() => {
    if (!offerStats?.earliest_expires_at) {
      setOfferSecondsLeft(null);
      return;
    }
    const expiresMs = new Date(offerStats.earliest_expires_at).getTime();
    const tick = () => {
      // The phone's own clock, like every time the rider sees (R9-04). The server's,
      // guessed from the Date header of the answers, brought back the seconds of a
      // round that had ended after a late answer, and stayed wrong after the phone
      // slept or its hour was set, until the next quick answer.
      const remaining = Math.max(0, Math.ceil((expiresMs - Date.now()) / 1000));
      setOfferSecondsLeft(remaining);
    };
    tick();
    const id = setInterval(tick, 500);
    return () => clearInterval(id);
  }, [offerStats?.earliest_expires_at]);

  // Flash "Ampliando búsqueda…" when dispatch_round advances
  const prevRoundRef = useRef<number | null>(null);
  const [showExpandingMsg, setShowExpandingMsg] = useState(false);
  useEffect(() => {
    const round = offerStats?.dispatch_round ?? null;
    if (round !== null && prevRoundRef.current !== null && round > prevRoundRef.current) {
      setShowExpandingMsg(true);
      // UX: a text flash alone is easy to miss if the rider glances away
      // at the 30s mark. Pair it with a soft haptic tap so they feel the
      // search advance even without looking at the screen.
      triggerHaptic('light');
      const id = setTimeout(() => setShowExpandingMsg(false), 2500);
      return () => clearTimeout(id);
    }
    prevRoundRef.current = round;
  }, [offerStats?.dispatch_round]);

  // UX: drivers show an elapsed time counter so the rider can frame their
  // own wait — is this normal? am I stuck? — without counting in their head.
  // The counter also drives which reassurance the rider gets (searchWaitView).
  // TG-70: it is shown as "Buscando hace 1:02" (on the cancel button, a bare
  // "Cancelar viaje · 1:02" read as a countdown), and it counts from the
  // request, not from this screen's mount: a rider back from WhatsApp in an app
  // Android had killed keeps "Pide ayuda" and the long-wait notice.
  const elapsedSeconds = useSearchElapsedSeconds(activeRide);
  const elapsedLabel = (() => {
    const total = elapsedSeconds;
    const m = Math.floor(total / 60);
    const s = total % 60;
    return m > 0 ? `${m}:${String(s).padStart(2, '0')}` : `${s} s`;
  })();

  // UBER-2.1: progressive search messages with fade transitions. TG-70: the
  // line follows the search's age (searchMessagePhase: 15, 45 and 90 s), and
  // none of them names a number of drivers: that only comes from live offers
  // (shownDriverCount, below).
  const targetPhase = searchMessagePhase(elapsedSeconds);
  const [searchPhase, setSearchPhase] = useState<number>(targetPhase);
  const searchFadeAnim = useRef(new Animated.Value(1)).current;

  const fadeAndSetPhase = useCallback((phase: number) => {
    Motion.timing(searchFadeAnim, { toValue: 0, duration: 200, useNativeDriver: true }).start(({ finished }) => {
      if (!finished) return; // Component unmounted or animation interrupted
      setSearchPhase(phase);
      Motion.timing(searchFadeAnim, { toValue: 1, duration: 300, useNativeDriver: true }).start();
    });
  }, [searchFadeAnim]);

  const shownPhaseRef = useRef(targetPhase);
  useEffect(() => {
    if (shownPhaseRef.current === targetPhase) return;
    shownPhaseRef.current = targetPhase;
    fadeAndSetPhase(targetPhase);
  }, [targetPhase, fadeAndSetPhase]);

  // I3.1 REMOVED (2026-09-10): the 120s "search timed out" state and its
  // retry button. The server never times out while this screen is up —
  // `retry_dispatch_expired_rides` re-dispatches forever and the reaper only
  // touches rides whose `searching_seen_at` went stale, which the heartbeat
  // in useRideInit keeps fresh. So the failure screen was reporting something
  // that had not happened, on top of the 21 % of rides that get accepted
  // after the two-minute mark, and its retry button called `requestEstimate`
  // without restarting anything. See packages/utils/src/searchWait.ts.
  // One tested decision (packages/utils/src/searchWait.ts) instead of inline
  // conditionals a renderless test suite could never reach.
  const wait = searchWaitView({
    elapsedSeconds,
    pendingOfferCount: offerStats?.pending_count ?? 0,
    offerSecondsLeft,
  });
  const pastTypicalWait = wait.progress === 'sweep';

  // Moto Deportiva has a single pilot: after 2 minutes with no taker, offer a
  // regular moto for the same trip. Cancelling while searching is free.
  const offerMotoFallback = shouldOfferMotoFallback({
    serviceType: activeRide?.service_type,
    status: activeRide?.status,
    elapsedSeconds,
  });
  const switchToMoto = useCallback(async () => {
    const ride = activeRide;
    if (!ride) return;
    // The Moto is the same trip, stops included. They come from the server: the draft can
    // be another booking, or empty after a cold start. Unread, the ride is not canceled.
    let stops: Awaited<ReturnType<typeof rideService.getRideWaypoints>>;
    try {
      stops = await rideService.getRideWaypoints(ride.id);
    } catch {
      return;
    }
    const chosenPickup = await hadChosenPickup(ride.id);
    const outcome = await cancelRideWithOutcome('moto_deportiva_fallback', { status: ride.status,
      driver_id: ride.driver_id, driver_redispatch_at: ride.driver_redispatch_at ?? null }, ride.id);
    if (outcome !== 'canceled' || useAuthStore.getState().user?.id !== ride.customer_id) return;
    const state = useRideStore.getState();
    if (state.activeRidesById[ride.id] || state.pendingReviewsById[ride.id] || state.activeRide?.id === ride.id) return;
    state.startMotoReplacement(ride, [...stops]
      .sort((a, b) => a.sort_order - b.sort_order)
      .map((stop) => ({ address: stop.address, location: stop.location })), chosenPickup);
  }, [activeRide, cancelRideWithOutcome]);

  // UBER-2.1: Progress bar over the TYPICAL wait (79 % of accepted rides land
  // inside it). Once it is full the wait is simply slower than most — not
  // over — so the bar hands off to an indeterminate sweep rather than sitting
  // pinned at 100 %, which reads as a finished, stuck screen.
  const progressAnim = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    Animated.timing(progressAnim, {
      toValue: 1,
      duration: SEARCH_TYPICAL_WAIT_S * 1000,
      useNativeDriver: false,
    }).start();
    return () => { progressAnim.stopAnimation(); };
  }, [progressAnim]);

  const sweepAnim = useRef(new Animated.Value(0)).current;
  const [trackWidth, setTrackWidth] = useState(0);
  useEffect(() => {
    if (!pastTypicalWait || trackWidth <= 0) return;
    const loop = Animated.loop(
      Animated.timing(sweepAnim, { toValue: 1, duration: 1600, useNativeDriver: true }),
    );
    loop.start();
    return () => { loop.stop(); sweepAnim.setValue(0); };
  }, [pastTypicalWait, trackWidth, sweepAnim]);

  // Indexed by searchMessagePhase. TG-70: the third message used to be
  // t('home.drivers_evaluating', { count: 2 }), a fixed "2 conductores
  // evaluando…" shown with no offer at all, and the last one said "Pocos
  // conductores disponibles", which the app cannot know.
  const SEARCH_MESSAGES = [
    t('home.searching_best'),
    t('home.checking_nearby'),
    t('home.expanding_moment'),
    t('home.few_drivers'),
  ];

  // One count for the card header, its badge and the status line below it.
  const shownDriverCount = searchingDriverCount({
    pendingOfferCount: offerStats?.pending_count ?? 0,
    reviewingDriverCount: searchingDrivers.length,
  });

  // Drivers with the offer open on screen (presence), for hiding "Pide ayuda" (TG-107): the
  // button next to "1 conductor revisando tu solicitud" asked the rider to call support while a
  // driver was deciding. Presence and not the offer count: the stats answer gives only the
  // earliest expiry, and when its poll fails the app cannot know when the last offer ends.
  // presenceService empties the list when the channel drops, so nobody looking never hides it.
  const helpBlockingDriverCount = searchingDrivers.length;

  // Prefer live server-side state over the legacy time-based phases.
  const fallbackMessage = SEARCH_MESSAGES[searchPhase] ?? SEARCH_MESSAGES[0];
  const searchMessage = (() => {
    if (!online) {
      return t('home.searching_offline', { defaultValue: 'Sin conexión. Seguimos buscando unos minutos; verás al conductor cuando vuelva la red.' });
    }
    if (showExpandingMsg) {
      return t('home.expanding_moment', { defaultValue: 'Ampliando la búsqueda, un momento...' });
    }
    const pending = shownDriverCount;
    if (pending > 0) {
      if (offerSecondsLeft !== null && offerSecondsLeft > 0) {
        return t('home.drivers_evaluating_countdown', {
          count: pending,
          seconds: offerSecondsLeft,
        });
      }
      return t('home.drivers_evaluating', {
        count: pending,
      });
    }
    // No pending offers but still searching — either pre-dispatch, mid-retry, or last round.
    // UX: the literal "Sin conductores disponibles" felt terminal — riders
    // read it as "the app failed" and canceled. The search is actually
    // still running (dispatch_round 3 just means the zone widened); say so.
    if ((offerStats?.dispatch_round ?? 0) >= 3) {
      return t('home.no_drivers_final', {
        defaultValue: 'Buscando en un área más amplia…',
      });
    }
    return fallbackMessage;
  })();

  const searchSteps = useMemo(() => [
    // A quarter of a 360 dp phone: "Buscando conductor..." came out as
    // "Buscando cond…" (QA R2-03).
    { key: 'searching', label: t('ride.step_searching', { defaultValue: 'Buscando' }) },
    { key: 'accepted', label: t('ride.status_accepted') },
    { key: 'driver_en_route', label: t('ride.status_driver_en_route') },
    { key: 'in_progress', label: t(rideCopyKey('ride.status_in_progress', isDelivery)) },
  ], [t, isDelivery]);

  // QA R2-01: on a 360x800 dp phone "Cancelar viaje" ended up under the
  // bottom edge, below a map and two cards. The cancel button now sits outside
  // the scroll, always in view, and the map is shorter on short screens.
  const mapHeight = isTablet ? 300 : screenHeight < 860 ? 150 : 220;

  return (
    <View className="flex-1">
      <ScrollView
        ref={fareRaiseReveal.listRef}
        {...fareRaiseReveal.listProps}
        style={{ flex: 1 }}
        contentContainerStyle={{ flexGrow: 1, alignItems: 'center', paddingTop: 16 }}
        showsVerticalScrollIndicator={false}
      >
      {/* Map showing pickup + dropoff with route + searching drivers */}
      {activeRide && (
        <>
          <RideMapView
            pickupLocation={activeRide.pickup_location}
            dropoffLocation={activeRide.dropoff_location}
            routeCoordinates={routeCoordinates}
            waypointLocations={waypointLocations}
            rideStatus={activeRide.status}
            nearbyVehicles={acceptedDriver ? undefined : nearbyVehicles}
            searchingDrivers={searchingDrivers}
            acceptedDriverId={acceptedDriver?.driverId ?? null}
            isAcceptAnimating={isAcceptAnimating}
            routeGoesAround={goesAround}
            acceptedDriverLocation={acceptedDriver?.location ?? null}
            // BUG-218: pass driver vehicle type so the map shows the
            // correct vehicle icon (almendrón / moto / triciclo / confort)
            // instead of the generic blue dot fallback. TG-66: a Moto
            // Deportiva ride shows its pilots as the moto over the orange
            // glow, before and after one accepts.
            vehicleType={rideDriverMarkerType(activeRide.service_type, acceptedDriver?.vehicleType)}
            height={mapHeight}
          />
          <View className="h-3" />
        </>
      )}

      {/* Driver accepted — celebration card overlay */}
      {acceptedDriver && isAcceptAnimating && (
        <AcceptedDriverCard
          driver={acceptedDriver}
          onAnimationComplete={() => {
            // The normal ride status update flow will transition to 'active'
          }}
        />
      )}

      {/* BUG-293: radar dot now lives inside the DriverInfoMiniCard header.
           The standalone floating car icon felt disconnected from the rest
           of the searching state. */}

      {/* Interactive driver presence mini-card — now carries pickup/
           dropoff/fare so the rider has useful context while waiting. */}
      {!acceptedDriver && activeRide && (() => {
        // The ride's own unit, as every other screen of this ride (TG-102): a split one that
        // goes back to the search stays in CUP.
        const money = rideAmountFormatter(activeRide);
        // The fare the rider will pay, with the discount (promo, apology
        // coupon, shared ride) taken off, as the booking screen showed it.
        // The pre-discount fare goes struck through next to it.
        const fareDisplay = sayFigure(estimatedFigure(riderExpectedFareCup(activeRide)), money);
        const fareOriginalDisplay = (activeRide.discount_amount_cup ?? 0) > 0
          ? money(activeRide.estimated_fare_cup ?? 0)
          : null;
        const serviceSlug = activeRide.service_type;
        const serviceTypeLabel = serviceSlug
          ? t(`service_type.${serviceSlug}` as const, { defaultValue: String(serviceSlug) })
          : null;
        const durationS = activeRide.estimated_duration_s ?? null;
        const etaLabel = durationS && durationS > 0
          ? t('ride.trip_duration_min', {
              minutes: Math.ceil(durationS / 60),
            })
          : null;
        return (
          <DriverInfoMiniCard
            drivers={searchingDrivers}
            driverCount={shownDriverCount}
            isSearching
            pickupAddress={activeRide.pickup_address ?? null}
            dropoffAddress={activeRide.dropoff_address ?? null}
            fareDisplay={fareDisplay}
            fareOriginalDisplay={fareOriginalDisplay}
            etaLabel={etaLabel}
            serviceTypeLabel={serviceTypeLabel}
            isDelivery={isDelivery}
            packageLabel={deliveryDetails?.package_description?.trim() || null}
            recipientName={deliveryDetails?.recipient_name?.trim() || null}
          />
        );
      })()}
      {activeRide?.payment_method === 'corporate' && (
        <Text variant="caption" style={{ marginTop: -4, marginBottom: 8, textAlign: 'center', fontWeight: '600' }}>{t('corporate.paid_by_company')}</Text>
      )}

      {activeRide?.status === 'searching' && activeRide.scheduled_repriced_fare_cup != null && (
        <View style={{ width: '100%', paddingHorizontal: 16 }}>
          <ScheduledRidePriceNotice ride={activeRide} />
        </View>
      )}

      {/* TG-109: how much and how the rider pays, from the search on. */}
      {activeRide && <RidePaymentLine ride={activeRide} splits={splitsRead ? splits : null} />}

      {/* Fallback radar — visible only while the card itself isn't shown
           (e.g. when activeRide is null in an edge state). */}
      {!acceptedDriver && !activeRide && (
        <View style={{ alignItems: 'center', justifyContent: 'center', height: 100, marginBottom: 8 }}>
          <RadarPulseAnimation />
        </View>
      )}

      <StatusStepper
        steps={searchSteps}
        currentStep="searching"
        className="w-full mb-6"
      />

      {/* The search never "fails" while this screen is up — see the
           searchWaitView comment above. What changes over time is only how
           much the app explains itself. */}
      {!acceptedDriver ? (
        <>
          {proposal && (
            <View ref={proposalRef} collapsable={false} className="w-full px-8 mb-4">
              <ServiceProposalCard
                proposal={proposal}
                paymentMethod={activeRide?.payment_method}
                isSplit={!!activeRide?.is_split}
                sharedRide={!!activeRide?.shared_ride}
                justMoved={cardsJustMoved}
                onDone={(accepted) => void onProposalDone(proposal.id, accepted)}
              />
            </View>
          )}
          {activeRide && (
            <View ref={fareRaiseReveal.sectionRef} collapsable={false} onLayout={onRaiseLayout} className="w-full">
              <FareRaiseCard
                key={activeRide.id}
                ride={activeRide}
                justMoved={raiseJustMoved}
                onShown={onFareRaiseShown}
                onRaised={() => {
                  if (!customerId) return;
                  void rideService.getRideById(activeRide.id, customerId).then((fresh) => {
                    if (fresh?.status === 'searching') useRideStore.getState().updateRideFromRealtime(fresh);
                  }).catch(() => {});
                }}
              />
            </View>
          )}
          <Animated.View style={{ opacity: searchFadeAnim }}>
            <Text variant="bodySmall" color="secondary" className="mb-2 text-center">
              {searchMessage}
            </Text>
          </Animated.View>
          {/* Hints only while no offer is pending — a pending offer has its
               own live countdown and does not need reassurance on top. */}
          {wait.hint === 'typical' && (
            <Text variant="caption" color="tertiary" className="mb-4 text-center">
              {t('home.typical_wait_hint', { defaultValue: 'Normalmente menos de 2 minutos' })}
            </Text>
          )}
          {wait.hint === 'still_searching' && (
            <Text variant="caption" color="tertiary" className="mb-4 text-center">
              {t('home.still_searching_hint', { defaultValue: 'Seguimos buscando. Te avisamos en cuanto un conductor acepte.' })}
            </Text>
          )}
          {/* Past the 90th percentile the honest thing is to say it is slow
               AND to say what is still happening: the radius opened to the
               whole city at 45s, offline drivers were notified at 60s, and
               dispatch retries every minute for as long as this screen is
               open. This replaced a screen that claimed the search had
               failed while all of that was still running. */}
          {wait.longNotice && (
            <View className="w-full px-8 mb-4">
              <View
                style={{
                  flexDirection: 'row',
                  alignItems: 'flex-start',
                  gap: 10,
                  padding: 12,
                  borderRadius: 12,
                  backgroundColor: 'rgba(255,77,0,0.08)',
                }}
              >
                <Ionicons name="time-outline" size={18} color={colors.brand.orange} />
                <View style={{ flex: 1 }}>
                  <Text variant="bodySmall" className="mb-1">
                    {t('home.long_wait_title', { defaultValue: 'Está tardando más de lo normal' })}
                  </Text>
                  <Text variant="caption" color="tertiary">
                    {t('home.long_wait_body', {
                      defaultValue: 'Ampliamos la búsqueda a toda la ciudad y avisamos a los conductores desconectados. Puedes esperar o cancelar sin costo.',
                    })}
                  </Text>
                </View>
              </View>
            </View>
          )}

          {/* Thin progress bar over the search, like the "Buscando" step and
               the elapsed time under it: before the typical wait the bar fills;
               after it, an indeterminate sweep, because a full bar on a search
               that is still running reads as done. TG-107: a live offer no
               longer takes the bar; its countdown is in the line above. */}
          <View className="w-full px-8 mb-6">
            <View
              onLayout={(e) => setTrackWidth(e.nativeEvent.layout.width)}
              style={{ height: 3, backgroundColor: '#E5E7EB', borderRadius: 2, overflow: 'hidden' }}
            >
              {wait.progress === 'sweep' && trackWidth > 0 ? (
                <Animated.View
                  style={{
                    height: '100%',
                    width: trackWidth * 0.35,
                    backgroundColor: colors.brand.orange,
                    borderRadius: 2,
                    transform: [{
                      translateX: sweepAnim.interpolate({
                        inputRange: [0, 1],
                        outputRange: [-trackWidth * 0.35, trackWidth],
                      }),
                    }],
                  }}
                />
              ) : (
                <Animated.View
                  style={{
                    height: '100%',
                    backgroundColor: colors.brand.orange,
                    borderRadius: 2,
                    width: progressAnim.interpolate({ inputRange: [0, 1], outputRange: ['0%', '100%'] }),
                  }}
                />
              )}
            </View>
            <Text variant="caption" color="tertiary" className="mt-2 text-center">
              {t('home.searching_elapsed', { time: elapsedLabel, defaultValue: 'Buscando hace {{time}}' })}
            </Text>
          </View>

          {error && (online || errorCode !== 'NETWORK') && (
            <Text variant="bodySmall" color="error" className="mb-4 text-center">
              {error}
            </Text>
          )}
        </>
      ) : null}

      {offerMotoFallback && (
        <View
          style={{ marginBottom: 12, padding: 14, borderRadius: 12, borderWidth: 1, borderColor: colors.brand.orange, backgroundColor: 'rgba(255, 77, 0, 0.06)' }}
          accessibilityRole="alert"
        >
          <Text variant="body" style={{ fontWeight: '700' }}>
            {t('moto_deportiva.fallback_title', { defaultValue: 'La Moto Deportiva no respondió' })}
          </Text>
          <Text variant="bodySmall" color="secondary" style={{ marginTop: 4, marginBottom: 10 }}>
            {t('moto_deportiva.fallback_body', { defaultValue: 'Puedes pedir una Moto normal con el mismo destino.' })}
          </Text>
          <Button
            title={t('moto_deportiva.fallback_cta', { defaultValue: 'Cambiar a Moto' })}
            size="md"
            fullWidth
            onPress={() => { void switchToMoto(); }}
            disabled={isLoading}
          />
        </View>
      )}
      </ScrollView>

      {activeRide?.status === 'searching' && !activeRide.driver_id && activeRide.driver_redispatch_at && (
        <Text style={{ textAlign: 'center', paddingVertical: 12 }}>{t('ride.driver_redispatch_notice')}</Text>
      )}

      {/* TG-70: the two ways out of a slow search share this fixed area.
           "Pide ayuda" used to sit at the end of the scrolled content, and
           after 3 minutes the long-wait notice pushed it under this button. */}
      <View style={{ paddingTop: 12, paddingBottom: 8 }}>
      {!acceptedDriver && activeRide && (
        <SupportHelpButton ride={activeRide} elapsedSeconds={elapsedSeconds} reviewingDriverCount={helpBlockingDriverCount} />
      )}
      <Button
        /* TG-70: no clock here. "Cancelar viaje · 1:02" read as a countdown;
             the elapsed time has its own label under the progress bar. */
        title={t(rideCopyKey('ride.cancel_ride', isDelivery))}
        variant="outline"
        size="lg"
        fullWidth
        onPress={() => {
          // TG-114: our own sheet instead of an Alert. It keeps what was on screen when it opened, so
          // the server refuses the cancel if the ride changed meanwhile (master: displayed + id).
          setCancelSearchTried(false);
          setCancelSearchId(activeRide?.id ?? null);
          setCancelSearchDisplayed(activeRide
            ? { status: activeRide.status, driver_id: activeRide.driver_id ?? null, driver_redispatch_at: activeRide.driver_redispatch_at ?? null }
            : null);
        }}
        loading={isLoading}
      />
      </View>
      <CancelSearchSheet
        /* TG-65: the sheet shows only the search it was opened on. A redispatch while it is open (or a
             refusal that brings the new search) closes it: the rider sees the notice and taps again. */
        visible={!!cancelSearchId && activeRide?.id === cancelSearchId && isSameSearch(cancelSearchDisplayed, activeRide)}
        isLoading={isLoading}
        error={cancelSearchTried && !isLoading ? error : null}
        onClose={() => setCancelSearchId(null)}
        onConfirm={() => {
          // Acceptance or a new search can arrive while this sheet is open (it slides out). An assigned
          // ride has its own sheet; a new search needs a new tap.
          const current = useRideStore.getState();
          if (current.isLoading || current.activeRide?.id !== cancelSearchId || !isSameSearch(cancelSearchDisplayed, current.activeRide)) return;
          setCancelSearchTried(true);
          // TG-95: a code, not the sentence in the app's language (the web sends the same one).
          void cancelRide('rider_canceled', cancelSearchDisplayed ?? undefined, cancelSearchId);
        }}
      />
    </View>
  );
}

/** What the bar with the rider's rides shows, or null when there is no bar. */
function rideChoicesOf(state: ReturnType<typeof useRideStore.getState>, userId: string | undefined) {
  const { activeRidesById, pendingReviewsById, bookingStep, flowStep, guestRidesEnabled } = state;
  const rides = Object.values(activeRidesById).filter((ride) => ride.customer_id === userId);
  const reviews = Object.values(pendingReviewsById).filter((ride) => ride.customer_id === userId);
  const booking = flowStep === 'selecting';
  const canResumeNativeBooking = Platform.OS !== 'web' && !!bookingStep && !booking;
  if (!canResumeNativeBooking) {
    if (!rides.length && !reviews.length) return null;
    if (!guestRidesEnabled && rides.length < 2 && !reviews.length
      && !rides.some((ride) => ride.requester_rides_along === false)) return null;
  }
  return {
    rides: [...rides, ...reviews],
    canBook: !booking && (!!bookingStep || canBookBeside(rides, guestRidesEnabled)),
  };
}

/**
 * Whether the screen under them still has the clock over it. The bar of rides and
 * the notice of the connection (app-providers) are above every home screen and take
 * that space: whoever is under them must not leave it again.
 */
function useTopEdgeFree(): boolean {
  const notice = useTopNotice();
  const userId = useAuthStore((state) => state.user?.id);
  const choices = useRideStore((state) => rideChoicesOf(state, userId) !== null);
  return !notice && !choices;
}

function RideChoices() {
  const { t } = useTranslation('rider');
  const { shownAddress } = useShownAddress();
  const insets = useSafeAreaInsets();
  const notice = useTopNotice();
  const tokens = useTokens();
  const mode = useThemeStore((state) => state.resolvedScheme);
  const userId = useAuthStore((state) => state.user?.id);
  // Side by side, and one under the other with large text.
  const { fontScale } = useWindowDimensions();
  const state = useRideStore();
  const choices = rideChoicesOf(state, userId);
  if (!choices) return null;
  const { selectRide, resumeBooking, selectedRideId, bookingStep, isLoading } = state;
  const card = {
    flexGrow: 1, flexBasis: fontScale > 1.3 ? '100%' as const : 150, minHeight: 44, borderRadius: 12,
    paddingHorizontal: 12, paddingVertical: 8, backgroundColor: tokens.bg.elev1, borderWidth: 2, borderColor: tokens.line,
  };
  return (
    <View testID="ride-choices" style={{
      flexDirection: 'row', flexWrap: 'wrap', gap: 8, paddingHorizontal: 12, paddingBottom: 10,
      paddingTop: (notice ? 0 : insets.top) + 8, backgroundColor: tokens.bg.paper,
      borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: tokens.line,
    }}>
      {/* The clock is over this bar, not over the screen below. */}
      <StatusBar barStyle={mode === 'dark' ? 'light-content' : 'dark-content'} />
      {choices.rides.map((ride) => {
        const selected = ride.id === selectedRideId;
        return (
          <Pressable key={ride.id} accessibilityRole="button" disabled={isLoading}
            accessibilityState={{ selected }} aria-selected={selected}
            style={{ ...card, borderColor: selected ? tokens.ink.primary : tokens.line }}
            onPress={() => selectRide(ride.id)}>
            <Text variant="bodySmall" style={{ color: tokens.ink.primary, fontWeight: selected ? '700' : '600' }}>
              {t(ride.status === 'completed' ? 'guest_ride.rate'
                : ride.requester_rides_along === false ? 'guest_ride.guest_ride' : 'guest_ride.own_ride')}
            </Text>
            <Text variant="caption" numberOfLines={1} style={{ color: tokens.ink.secondary }}>{shownAddress(ride.dropoff_address)}</Text>
            {ride.status !== 'completed' && <Text variant="caption" style={{ color: tokens.ink.secondary }}>
              {t(ride.status === 'searching' ? 'ride.searching_driver' : 'ride.status_' + ride.status)}
            </Text>}
          </Pressable>
        );
      })}
      {choices.canBook && (
        <Pressable accessibilityRole="button" disabled={isLoading} onPress={resumeBooking}
          style={{ ...card, flexDirection: 'row', alignItems: 'center', gap: 8, justifyContent: 'flex-start' }}>
          <Ionicons name={bookingStep ? 'arrow-undo-outline' : 'add'} size={20} color={tokens.ink.primary} />
          <Text variant="bodySmall" style={{ color: tokens.ink.primary, fontWeight: '600', flexShrink: 1 }}>
            {t(bookingStep ? 'guest_ride.resume' : 'guest_ride.book_another')}
          </Text>
        </Pressable>
      )}
    </View>
  );
}

/** TG-65: the search a cancel sheet was opened on is still the one on screen. */
function isSameSearch(
  shown: RideCancelExpectation | null,
  ride: { status: string; driver_id?: string | null; driver_redispatch_at?: string | null } | null | undefined,
): boolean {
  return !!shown && !!ride && ride.status === 'searching' && shown.status === ride.status
    && shown.driver_id === (ride.driver_id ?? null) && shown.driver_redispatch_at === (ride.driver_redispatch_at ?? null);
}

export default function HomeScreen() {
  useFocusEffect(useCallback(() => { warmVehicleRoutes(); }, []));
  const content = Platform.OS === 'web' ? <WebHomeScreen /> : <NativeHomeScreen />;
  return <><RideChoices />{content}</>;
}
