export * from './currency';
export * from './useWalletExchangeRate';
export * from './date';
export * from './validation';
export * from './vehicleRequirements';
export * from './vehicleSeats';
export * from './ride-config';
export * from './bayStops';
export * from './cuba-geo';
export * from './geo';
export * from './rideLength';
// Pure turn-by-turn helpers (spoken instructions + maneuver arc-length),
// extracted from the driver hook so they're unit-testable without React Native.
export * from './navigation';
export * from './tripLeg';
export * from './vehicleRoutes';
export * from './vehicleRouteRules';
export * from './fareCalculator';
export * from './farePresentation';
export * from './moneyFigure';
export * from './ridePayment';
export * from './serverRounding';
export * from './ledger';
export * from './signupPromo';
export * from './campaignCode';
export { initAnalytics, trackEvent, identifyUser, resetAnalytics } from './analytics';
export type { AnalyticsEvent } from './analytics';
export {
  generateReceiptHTML,
  deriveReceiptNo,
  type ReceiptData,
  type PassengerReceiptData,
  type DriverReceiptData,
} from './receipt-template';
export { escapeHtml, serializeJsonLd, safeInternalPath } from './htmlSafety';
export { supportPanelLink } from './supportPanelLink';
export { openedDispute, driverDisputeRoute, riderDisputeRoute, DISPUTE_OPENED_EVENT, type OpenedDispute } from './disputePush';
export { supportTicketId, supportTicketRoute, SUPPORT_TICKET_PUSH_TYPE } from './supportTicketPush';
export { ticketAsksForRide, ticketRideLabel, ticketRidePlace, TICKET_RIDE_CATEGORIES, TICKET_RIDE_CHOICES } from './supportTicketForm';
export { triggerHaptic, triggerSelection } from './haptics';
export { playSound, triggerFeedback, registerSoundAssets } from './sounds';
export type { SoundEvent } from './sounds';
// Silences known-benign runtime warnings (ExpoKeepAwake / expo-av / SafeAreaView /
// push token network). Native-only; web stub is a no-op. Call once at app boot.
export { setupRuntimeLogging } from './setupRuntimeLogging';
// Shared Sentry noise filtering — used by all four apps' Sentry.init configs
// (network/connectivity noise + upstream deprecations) and kept in sync with
// the native console silencer above.
export {
  SENTRY_IGNORE_PATTERNS,
  SENTRY_DENY_URLS,
  BENIGN_CONSOLE_PATTERNS,
  BENIGN_REJECTION_PATTERNS,
  BENIGN_NETWORK_PATTERNS,
  BENIGN_INAPP_BROWSER_PATTERNS,
  isBenignSentryMessage,
  makeSentryBeforeSend,
} from './sentryNoise';
export type { MinimalSentryEvent, MinimalSentryHint } from './sentryNoise';
// No URL fragment reaches Sentry: the web gets the login session and the digest opt-out token there.
export { scrubUrlSecrets, stripUrlSecrets } from './sentryPrivacy';
export { isNetworkError } from './networkError';
export { isUnreadablePickedPhoto, pickErrorCode } from './photoPicker';
export { walletCoversFare, WALLET_FARE_MARGIN } from './walletCoverage';
export { useDebouncePress } from './useDebouncePress';
// BUG-marker-position-lag: smooth coordinate interpolation for Uber-style
// marker animation between discrete GPS samples. Used by RideMapView
// (driver + client) to avoid the "teleport every 1s" effect when the
// underlying MarkerView re-mounts on coord change.
export {
  useAnimatedCoordinate,
  lerpCoordinate,
  useAnimatedHeading,
  lerpHeading,
  HEADING_SNAP_THRESHOLD_DEG,
} from './animateCoordinate';
export type { AnimatedCoordinate } from './animateCoordinate';
// PR G (2026-05-25) — categorised debug logger for map/POI/ride flows.
// Use mapLogger.search / .viewport / .poiTap / .cameraProfile / etc. at
// the call sites you want to surface in Metro logs.
export { mapLogger, formatBbox } from './mapLogger';
export type {
  SearchEvent,
  ViewportEvent,
  PoiTapEvent,
  PoiSubmitEvent,
  CameraProfileEvent,
  MarkerHeadingEvent,
  GpsEvent,
  RouteEvent,
  TripLifecycleEvent,
} from './mapLogger';
export { generateHistoryCSV, generateWalletCSV, rideHistoryStatus, type RideHistoryStatus } from './historyExport';
export { appendNewById } from './listPaging';
export { csvCell } from './csvCell';
export { clusterDestinations, scorePredictions } from './destinationPredictor';
export { pinConfidence, pickerZoomFor, isNearScreenPoint, coordsEqual } from './mapPicker';
export { trimNotes, ADDRESS_NOTES_MAX } from './addressNotes';
export { resolveFixedPlaces, savedPlaceLabel, heldFixedSlot, kindAfterEdit } from './savedPlaces';
export type { FixedPlaceKind, FixedPlaces } from './savedPlaces';
export type { PinConfidence, ScreenPoint } from './mapPicker';
export type {
  RideHistoryEntry,
  DestinationCluster,
  PredictedDestination,
  PredictionReason,
} from './destinationPredictor';
export {
  SEARCH_DEBOUNCE_MS,
  searchResultCap,
  normalizeAddressLabel,
  proximityBucket,
  scoreSearchResult,
  rankSearchResults,
  capSearchResults,
  placeWrittenByName,
  searchResultEmoji,
  searchResultA11yLabel,
  shouldEnrichResult,
  historyMatchesQuery,
  isProviderStreetResult,
  filterProviderStreetsByLocalAnchor,
  LOCAL_STREET_TRUST_RADIUS_M,
  isZoneLevelResult,
  ZONE_LEVEL_CATEGORIES,
  usableStoredAddress,
} from './addressSearch';
export type { ScorableResult } from './addressSearch';
export { joinAddressParts } from './addressParts';
export { addressLostItsStreet, cleanAddress, isCubanPlaceName, shownAddress, shownName } from './addressPlaces';
export { categoryQueryCategories, filterCategoryQueryResults } from './categoryQuery';
export { isSamePlace, withoutPlacesShown, SAME_PLACE_MAX_DISTANCE_M } from './samePlace';
export type { PlaceLike } from './samePlace';
export { completeAddress, ownName, pickedLabel } from './pickedAddress';
export type { PickedPlace } from './pickedAddress';
export {
  cleanPlaceName,
  houseBehindStreet,
  isPlusCode,
  isCoordinateText,
  isNearText,
  isSameText,
  nearText,
  withoutNearText,
} from './addressText';
export { addChatMessage, chatMessageKey, isRideChatOpen, pendingChatBubble, RIDE_CHAT_OPEN_STATUSES, settlePendingBubble, shouldRefreshRideChatStatus, withPendingBubbles } from './rideChat';
export type { PendingChatBubble } from './rideChat';
export { QUICK_REPLIES, getQuickRepliesForRole } from './chatQuickReplies';
export type { QuickReply } from './chatQuickReplies';
export { getErrorMessage } from './errors';
export { readErrorKey } from './readErrors';
// Home announcement (CAMPAÑAS) CTA resolution — single source of truth shared
// by the client handler and the admin editor. Prevents cta_url values that
// would 404 (e.g. the web-only '/book' route on the mobile client).
export {
  resolveAnnouncementCta,
  isValidAnnouncementCta,
  announcementCtaWebHref,
  ANNOUNCEMENT_CTA_TARGETS,
} from './announcementCta';
export type { AnnouncementCtaAction, AnnouncementCtaTarget } from './announcementCta';
export { translateNetopiaError } from './netopia-errors';
export { deliveryVehicleToSlug, isCargoRide, isDeliveryForCargoOnly, isPackageCompatible, deliveryVehicleOptions, DELIVERY_VEHICLE_TYPES, BICYCLE_MAX_WEIGHT_KG, PACKAGE_CATEGORY_LABELS, INCOMPATIBILITY_REASON_LABELS } from './delivery';
export type { PackageSpecs, VehicleCargoCapabilities, CompatibilityResult, DeliveryVehicleOption } from './delivery';
export { hasOwnCountryCode, isValidContactPhone, normalizeContactPhone, withoutCubanCode } from './contactPhone';
export { allowsGuestRide, guestRideContactError, guestRideFields, normalizeGuestRideName } from './guestRide';
export type { GuestRideContact } from './guestRide';
export { isValidRecipientPhone, normalizeRecipientPhone, deliveryFormProblems, deliveryAmount, deliveryDetailsErrorText, DELIVERY_MAX_DESCRIPTION, DELIVERY_MAX_RECIPIENT_NAME, DELIVERY_MAX_INSTRUCTIONS } from './deliveryForm';
export type { DeliveryFormFields, DeliveryFormField, DeliveryFormProblem, DeliveryDetailsTextField } from './deliveryForm';
export { CORPORATE_RIDE_KINDS, corporateAllowedKinds, corporateRideKind, corporateAllowsRide, corporateRideRefusal, type CorporateLimits, type CorporateRefusal, CORPORATE_REQUEST_COMMENT_MAX, corporateRequestCommentTooLong, corporateRequestRidesText, corporateRequestRidesTooMany, CORPORATE_REQUEST_RIDES_MAX } from './corporatePolicy';
export { logger, setLogContext, clearLogContext } from './logger';
// Crash-proof star-rating formatter (rating_avg can be null for new accounts).
export { formatRating } from './rating';
export { isVersionOutdated } from './version';
export { shouldOfferFinishRide, isFinishAwaitingRider, FINISH_RIDE_RADIUS_M, finishCanCharge, finishCashFallbackApplies, FINISH_CASH_FALLBACK_AFTER_S } from './finishRide';
export {
  riderArrivalPrompt,
  riderArrivalPromptKey,
  rideWithArrivalAnswer,
  hasArrivalRequestColumns,
  isArrivalTarget,
  ARRIVAL_REQUEST_STATUS,
} from './arrivalRequest';
export type { ArrivalTarget, ArrivalRequestRide, RiderArrivalPrompt, ArrivalAnswerResult } from './arrivalRequest';
export type { FinishRideOfferInput, FinishRideRequestState, FinishRideSplits, FinishCashFallbackInput } from './finishRide';
export { shouldReportAppOpen, APP_OPEN_REPORT_INTERVAL_MS } from './appOpen';
export type { AppOpenReport } from './appOpen';
export { OVERLAY_PROMPT_COOLDOWN_MS, isXiaomiFamily, isPromptDue, nextOverlayStep } from './overlayPermission';
export type { OverlayStepInput, OverlayStep } from './overlayPermission';
export { fuzzyMatch, stripAccents } from './fuzzyMatch';
export { SHARE_BASE_URL, buildShareUrl } from './shareRide';
export { maxSharedOccupied, shareRideDiscount, type ShareRideTerms, type ShareRideDiscount } from './sharedRideDiscount';
export { MAP_STYLE_LIGHT, MAP_STYLE_DARK, MAP_STYLE_NAV_NIGHT, MAP_STYLE_FIRST_LABEL_LAYER_ID, MARKER, ROUTE, GLASS, MAP_COLORS } from './mapStyles';
export { mapboxOrnaments, mapboxWebOrnaments, placeMapOrnaments, MAP_ORNAMENT_STRIP, type MapOrnamentCovers, MAP_ORNAMENT_MARGIN, MAP_ORNAMENT_HEIGHT, MAPBOX_LOGO_WIDTH, MAP_ORNAMENT_ROW_WIDTH, coverFromTops, homeMapCovers, sheetMaxForFreeStrip, type HomeSheetPlace, createMapboxWebMap, setWebMapOrnamentsInset } from './mapOrnaments';
export type { MapOrnamentPosition, NativeMapOrnaments, MapCorner, WebMapOrnaments, WebMapboxConstructor, WebMapWithContainer, WebOrnamentCorners } from './mapOrnaments';
export {
  MAP_THEME, MAP_ROUTE, MAP_PICKUP_SIZE, VEHICLE_MARKER_LENGTH, VEHICLE_ARTWORK_LENGTH,
  mapStyleFor, mapBasePaint, camelPaint, routeDashArray, vehicleIconSize,
} from './mapBrand';
export type { MapThemeName, MapThemeTokens, MapLayerPaint, RouteStroke } from './mapBrand';
export { estimateVehicleEtaMinutes, formatVehicleEtaMinutes, formatVehicleDistance } from './mapCallout';
export { stepVehicles } from './animateVehicles';
export type { VehicleTarget, AnimatedVehicle, VehicleAnimState, StepOptions } from './animateVehicles';
export { POI_SOURCE_ID, POI_SOURCE_LAYER, POI_LAYER_ID, POI_MAKI_HIDDEN, POI_FALLBACK_ICON, poiFilter, poiIconImage, poiNameFromFeature } from './mapPoiLayer';
// BUG-295: per-vehicle-type rotation offset for misaligned marker assets.
export { VEHICLE_MARKER_ROTATION_OFFSET_DEG, vehicleMarkerRotationOffset, MOTO_DEPORTIVA_MARKER, serviceMarkerType, rideDriverMarkerType, driverMarkerLook } from './markers';
export type { DriverMarkerLook } from './markers';
// TG-8: the one list of vehicles a map can draw, and the names of their images.
export { MAP_VEHICLES, vehicleMarkerImage, isMapVehicle } from './markers';
export type { MapVehicle, VehicleMarkerImage } from './markers';
// BUG-296: POI category → visual group mapping (9 restrained groups).
export { POI_VISUAL_GROUPS, POI_OTHER_GROUP, poiVisualGroup } from './poiCategories';
export type { PoiVisualGroup } from './poiCategories';
// Pre-launch preview: synthetic moving vehicles for map QA (dev/demo only).
export { TEST_VEHICLE_TYPES, generateTestVehicles, stepTestVehicles } from './test-vehicles';
export type { TestVehicle } from './test-vehicles';

/**
 * Extract initials from a name (e.g. "Carlos Garcia" → "CG").
 * Returns up to 2 characters, uppercase.
 */
export function getInitials(name: string): string {
  return name
    .split(' ')
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]?.toUpperCase() ?? '')
    .join('');
}
export { CUBAN_CITY_PACKS } from './mapboxOffline';
export type { ReceivedText, SearchBoxResult, StreetLine, TricigoCategory } from './geo';
export type { CubanParsed, CornerParsed } from './geo';
export { asReceived, bareStreetName, pointAddressText } from './geo';
export { jitterLocation } from './geo';
export { searchAddressSearchBox, searchPoisSupabase, searchStreetsSupabase, computeSpecificity, tricigoCategoryEmoji, mapExternalCategoryToTricigo, enrichWithCrossStreets, isGenericStreetAddress, isPlaceholderAddress, lookupIntersectionPoint, parseCubanAddress, suggestCrossStreetsSupabase } from './geo';
export { coverScale, cropOffsetBounds, clampCropOffset, computeCropRect, computeDisplayRect } from './imageCrop';
export type { CropInput, CropRect } from './imageCrop';
export { classifyPushPermission, shouldSpendPushPrompt, isPushSheetDue, PUSH_SHEET_RESHOW_MS, describePushError, isRetryablePushTokenError, shouldFallbackToProxy, pushTokenRetryDelayMs, PUSH_DETAIL_MAX_LEN, PUSH_TOKEN_MAX_ATTEMPTS } from './pushRegistration';
export type { PushPermissionState, PushPermissionSnapshot, PushRegistrationOutcome } from './pushRegistration';
export { RIDES_CHANNEL_ID, RIDE_OFFERS_CHANNEL_ID } from './pushChannels';

export {
  SCHEDULE_MIN_ADVANCE_MIN,
  SCHEDULE_MAX_ADVANCE_DAYS,
  SCHEDULE_PROBLEM_TEXT,
  scheduleProblem,
  defaultScheduleAt,
  scheduleLimits,
  scheduleFromField,
  scheduleToField,
  scheduleDayToCalendar,
  scheduleFromPicker,
  scheduleToPicker,
  scheduleWithDay,
  SCHEDULE_PICKER_TIME_ZONE,
  formatScheduledAt,
  formatScheduledDay,
  formatScheduledHour,
  isWaitingForItsTime,
  isScheduledRideLive,
  scheduledRideMayMove,
  SCHEDULED_DETAIL_REFRESH_MS,
  waitStartsAt,
} from './scheduleRide';
export type { ScheduleProblem, ScheduledRideLike, WaitStartRideLike } from './scheduleRide';
export {
  SEARCH_TYPICAL_WAIT_S,
  SEARCH_LONG_WAIT_S,
  searchWaitStage,
  searchWaitView,
  searchHelpAvailable,
  searchingDriverCount,
  searchElapsedSeconds,
  searchStartedAtMs,
  searchMessagePhase,
  rideShortCode,
  supportHelpWhatsAppText,
} from './searchWait';
export {
  DEFAULT_FARE_RAISE_CONFIG,
  fareRaiseAmount,
  fareRaiseOptions,
  fareRaiseCardState,
  fareRaiseEligible,
  parseFareRaiseSteps,
} from './fareRaise';
export type { FareRaiseConfig, FareRaiseOption, FareRaiseCardState } from './fareRaise';
export {
  equalSplitSharePct,
  splitAmountTrc,
  requesterShareTrc,
  isChargedSplit,
  canInviteToSplit,
  canWithdrawSplit,
  completedSplitBreakdown,
  inviteeShareTrc,
  settledSplitFare,
  requesterOwnPayment,
} from './fareSplit';
export type {
  CompletedSplitStatus,
  CompletedSplitParticipant,
  CompletedSplitBreakdown,
  InviteeFareInput,
  OwnPaymentRide,
  OwnPaymentSplit,
} from './fareSplit';
export { isSilentPush } from './silentPush';
export type { PushContentLike } from './silentPush';
export type {
  SearchWaitStage,
  SearchWaitInput,
  SearchWaitView,
  SearchingDriverCountInput,
  SearchStartRide,
  SupportHelpLine,
  SupportHelpRide,
} from './searchWait';
export { REQUIRED_DRIVER_DOCS, driverDocLabel, whatsAppDigits, waMeLink, incompleteSignupMessage } from './driverOutreach';
export type { IncompleteSignupMessageInput } from './driverOutreach';
export {
  SUPPORT_PHONES_CONFIG_KEY,
  SUPPORT_WHATSAPP_PHONES,
  parseSupportPhone,
  parseSupportPhones,
  resolveSupportPhones,
  primarySupportPhone,
  formatSupportPhone,
  supportWhatsAppUrl,
  orderSupportPhones,
  supportHelpPhone,
  readCachedSupportPhone,
  resolveSupportPhone,
  SUPPORT_PHONE_CACHE_KEY,
} from './supportContact';
export type { SupportContactResult, SupportPhoneStore } from './supportContact';
export { apologyDiscountText, cubaDayMonth, missedRideApologyMessage } from './missedRideOutreach';
export type { ApologyCoupon, MissedRideMessageInput } from './missedRideOutreach';
export { EMAIL_NOTICE_SNOOZE_MS, emailNoticeVisible, emailNoticeErrorKey, profileEmailSavePlan } from './emailNotice';
export type { EmailNoticeErrorKey } from './emailNotice';
export { createLatestLoader } from './latestLoader';
export type { LatestLoader } from './latestLoader';
export {
  ACTIVE_RIDE_POLL_MS,
  ACTIVE_RIDE_RETRY_MS,
  isLiveActiveRide,
  startActiveRidePoller,
  startActiveRidesPoller,
} from './activeRidePoller';
export type { ActiveRideLike, ActiveRidePollerOptions, PollerWakeSignals } from './activeRidePoller';
export { assistOwnership, sortWaitingForViewer } from './supportOwnership';
export type { AssistOwnership } from './supportOwnership';
export { shortAddress, riderAssistMessage, activeDriverAssistMessage } from './assistWhatsApp';
export type { AssistWhatsAppMessage } from './assistWhatsApp';
export * from './motoDeportiva';
export { rideEtaPhase, pickRideEtaMinutes, polylineLengthM, estimateTripProgress } from './rideProgress';
export { sameStops, routeVisitsStops, pickTripRoute, tripLeftGuessM, LEG_MATCH_M } from './rideProgress';
export type { RideEtaPhase, PhasedEta, TripProgressInput, TripProgressEstimate, TripProgressSource, TripRoute } from './rideProgress';
export * from './cancellationReason';
export * from './companyOpenRides';
export { cancelPenaltyNotice } from './cancelPenaltyNotice';
export type { CancelPenaltyNotice } from './cancelPenaltyNotice';

export { localizeMapboxAddress } from './mapboxAddress';
export { mapLabelLocale } from './mapLabelLocale';
export { shouldSheetCloseOnBack } from './sheetBack';
export * from './otpWait';

export { shouldAskForStoreReview, STORE_REVIEW_MIN_DAYS } from './storeReview';
export type { StoreReviewInput } from './storeReview';
export { devicePlatformLabel } from './devicePlatform';
export { DRIVER_SIGNAL_MAX_AGE_MS, hasRecentSignal } from './driverSignal';
export { ASSISTANT_CHARACTERS, assistantHeadline, isAssistantCharacter, isRiderCharacter, RIDER_CHARACTERS } from './assistant';
export { soundsLikeDanger, soundsLikeRiderDanger } from './danger';
export { fixedPlaceNamed, quoteMoment } from './quoteRequest';
export type { AssistantHeadline, AssistantHeadlineKind, AssistantQuestionKey } from './assistant';
export * from './rideDetailRoute';

export { SEARCH_CATEGORIES } from './searchCategories';

export { mapOsmCategoryToTricigo } from './osmCategory';

export { scheduledForecastMessage, scheduledRidePriceMessage, canCancelScheduledPriceRise, scheduledPriceIsHigher } from './scheduledPrice';
