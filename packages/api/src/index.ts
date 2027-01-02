export { pastDriverProfileService } from './services/past-driver-profile.service';
export type { PastDriverProfile } from './services/past-driver-profile.service';
export { getSupabaseClient, getSupabaseAdmin, setSupabaseClient } from './client';
export * from './schemas';
export * from './errors';
export { serverRefused } from './serverVerdict';
export { checkTip, giveTip, type TipKeeper, type TipMark, type TipOutcome, type TipTurn } from './tip/giveTip';
export { browserTipKeeper } from './tip/browserTipKeeper';
export type { SupabaseClient } from './client';
export { authService, isAccountDeletionRefusal, isForeignCodesUsedUp, isRateLimitError, isSmsPausedError } from './services/auth.service';
export type { RateLimitError, SmsPausedError } from './services/auth.service';
export { poiService, TRICIGO_CATEGORIES } from './services/poi.service';
export type { Poi, PoiInput, PoiSource, TriciGoCategory, PoiListFilters, PoiListResult } from './services/poi.service';
export { walletService } from './services/wallet.service';
export { rideService } from './services/ride.service';
export { fetchCarRoute, fetchVehicleRoute, routeOfQuote, routeForVehicle, fetchVehicleNavigationRoute, isVehicleRoutesOn, warmVehicleRoutes, resetVehicleRoutes, VEHICLE_ROUTES_FLAG } from './vehicleRoutes';
export type { SignupPromotion, RiderArrivalResponse } from './services/ride.service';
export { driverService, ACCEPT_PREFLIGHT_TIMEOUT_MS } from './services/driver.service';
export type { CurrentVehicleChange, VehicleRemoval, DestinationArrivalEligibility, ArrivalGateFields } from './services/driver.service';
export { reviewService } from './services/review.service';
export { adminService } from './services/admin.service';
export type { PendingAccountSummary, PendingAccountDeletability, AdminRideMessage } from './services/admin.service';
export {
  DOC_REJECTION_PRESETS,
  buildRejectionMessage,
  labelForCode as docRejectionLabelForCode,
} from './services/_driverDocRejectionPresets';
export type { DocRejectionPreset } from './services/_driverDocRejectionPresets';
export { queryKeys } from './queries/keys';
export { createStorageAdapter } from './storage';
export type { StorageAdapter, StorageAdapterOptions } from './storage';
export { configureStorage, didAuthStorageReadFail, storedSessionUserId, AUTH_STORAGE_KEY } from './client';
export { setNetworkFailureListener } from './client';
export { serverNowMs, serverClockOffsetMs } from './serverClock';
export { completeAuthCallback } from './authCallback';
export type { AuthCallbackHooks, AuthCallbackOutcome } from './authCallback';
export { uploadFileFromUri, isDocumentLockedError, isUploadFailedError, UploadFailedError, uploadFailureKind, UPLOAD_MAX_MB } from './services/_storage-upload';
export type { UploadFailureKind } from './services/_storage-upload';
export { customerService } from './services/customer.service';
export { chatService, isFinalChatSendError } from './services/chat.service';
export { onAccountDeleted } from './accountDeletion';
export { createChatQueue } from './chatQueue';
export type { ChatQueue, ChatQueueObserver, ChatQueueStorage, ChatQueueWatcher, QueuedChatMessage } from './chatQueue';
export { incidentService } from './services/incident.service';
export { notificationService, PushBatchError, rideReceiptErrorReason, type PanelInboxNotification, type PanelInboxStats } from './services/notification.service';
export type { RideReceiptErrorReason, UnreadSnapshot } from './services/notification.service';
export { deviceService } from './services/device.service';
export type {
  RegisterLoginDeviceInput,
  KnownDevice,
  ReportAppOpenInput,
  ReportAppOpenOutcome,
  DriverLaunchResult,
  ReportDriverOverlayInput,
  ReportDriverOverlayOutcome,
} from './services/device.service';
export { locationService } from './services/location.service';
export { matchingService } from './services/matching.service';
export { fraudService } from './services/fraud.service';
export { supportService } from './services/support.service';
export { referralService, REFERRAL_AMOUNT_KEYS, REFERRAL_ERROR_MESSAGES } from './services/referral.service';
export type { InviteCodeResult, ReferralAmountKey, ReferralAmounts, ReferralErrorCode, ReferralReview } from './services/referral.service';
export { acquisitionCodeService, ACQUISITION_CODE_PATTERN, normalizeAcquisitionCode } from './services/acquisition-code.service';
export type {
  AcquisitionCode,
  AcquisitionCodeStats,
  AcquisitionChannel,
  AcquisitionAudience,
  NewAcquisitionCode,
} from './services/acquisition-code.service';
export { launchPulseService, driverOutreachService, selectPushReach, type PushReachFraction, type PushReachSnapshot } from './services/launch-pulse.service';
export type {
  LaunchPulse,
  LaunchPulseWeek,
  LaunchPulseNow,
  IncompleteDriverSignup,
  OutreachChannel,
} from './services/launch-pulse.service';
export { rideAssistService, RIDE_ASSIST_UNAVAILABLE, isProposalGone } from './services/ride-assist.service';
export { AppError } from './errors';
export { fareRaiseService, FARE_RAISE_UNAVAILABLE } from './services/fare-raise.service';
export { rideOfferService } from './services/ride-offer.service';
export type { RideOfferRejectStatus } from './services/ride-offer.service';
export type { FareRaiseResult, RideFareRaises, FareRaiseRow } from './services/fare-raise.service';
export type {
  SupportWaitingRide,
  AssistOwner,
  ServiceProposal,
  RideAssistContext,
  RideAssistOffer,
  RideAssistProposal,
  AssistCandidate,
  RideOfferStatus,
  ServiceProposalStatus,
  ServiceChangeMode,
  SupportOfferMode,
  ActiveRideAction,
  ActiveRideChargePreview,
  ActiveRideContext,
  ActiveRideAdvanceResult,
  ActiveRideCompleteResult,
} from './services/ride-assist.service';
export { supportContactService } from './services/support-contact.service';
export { supportShiftService } from './services/support-shift.service';
export type { SupportShiftStatus, SupportShiftChange } from './services/support-shift.service';
export { parcelService, parcelRefusal, PARCEL_NOTE_MIN, PARCEL_NOTE_MAX } from './services/parcel.service';
export type { DriverParcel, ParcelReason, ParcelRefusal, ParcelState } from './services/parcel.service';
export { deliveryService, DELIVERY_OTP_LOCKOUT_SECONDS } from './services/delivery.service';
export type { DeliveryBusiness, DeliveryDetails, OfferPackage, PublicDeliveryView, ValidateOtpResult, CreateDeliveryParams } from './services/delivery.service';
export { nearbyService } from './services/nearby.service';
export { exchangeRateService, isElToqueSource, type ConfirmedRate } from './services/exchange-rate.service';
export { presenceService } from './services/presence.service';
export { realtimeStatusLogger } from './services/_realtime-status';
export {
  initOfflineQueue,
  registerOfflineMutation,
  setOnlineStatus,
  onDeviceReconnect,
  getOnlineStatus,
  executeOrQueue,
  getPendingCount,
  getPendingMutations,
  getProcessingStatus,
  getFailedMutations,
  retryFailedMutation,
  discardFailedMutation,
  setOfflineQueueAccount,
  onQueueChange,
  onQueuedWorkSent,
} from './lib/offlineQueue';
export type { QueuedMutation, ProcessingStatus } from './lib/offlineQueue';
export { registerAllOfflineMutations, sendCardTicketOrQueue, sendReviewOrQueue, sendTicketOrQueue } from './lib/offlineMutations';
export { MAX_ASSISTANT_QUESTION, useAssistantChat } from './hooks/useAssistantChat';
export type { AssistantChat, AssistantExchange } from './hooks/useAssistantChat';
export { useFeatureFlag, useFeatureFlagState } from './hooks/useFeatureFlag';
export { getGuestRidesEnabled, useGuestRidesEnabled, useRideGuestLabel } from './hooks/useGuestRidesEnabled';
export { useIncidentHistory } from './hooks/useIncidentHistory';
export { useRideReviewCheck } from './hooks/useRideReviewCheck';
export { useKeptReview } from './hooks/useKeptReview';
export type { RideReviewState } from './hooks/useRideReviewCheck';
export { useSupportPhones } from './hooks/useSupportPhones';
export { cmsService, type CmsContent } from './services/cms.service';
export { questService } from './services/quest.service';
export { blogService, type BlogPost } from './services/blog.service';
export { announcementService, type HomeAnnouncement } from './services/announcement.service';
export { promotionService, type Promotion, type PromotionType, type ActivePromotion } from './services/promotion.service';
export {
  campaignService,
  type NewCampaign,
  type CampaignChannel,
  type CampaignAudience,
  type CampaignSegment,
  type CampaignSendResult,
  type CampaignChannelResult,
  PASSENGER_ONLY_SEGMENTS,
  PICKUP_PROVINCE_UNKNOWN,
  type SegmentCountKey,
  type SegmentUser,
  type SegmentPage,
} from './services/campaign.service';
export {
  teamService,
  type TeamRole,
  type TeamMember,
  type TeamInvitation,
  type TeamListing,
  type InvitationSent,
  type PublicInvitation,
  type PublicInvitationStatus,
  type InvitationCodeSent,
  type InvitationCodeAccepted,
} from './services/team.service';
export {
  panelReadService,
  parseProductFailures,
  CHURN_NEVER_RODE_DAYS,
  type ProductFailures,
  type CanceledByRole,
  type PanelRide,
  type PanelDriverRow,
  type PanelDriverListItem,
  type PanelRideFilters,
  type PanelDriverFilters,
  type DriverConnectionFilter,
  type DriverTripsFilter,
  type DriverRegisteredFilter,
  type PanelRideDetail,
  type PanelDriverDocument,
  type PanelChurnRisk,
  type PanelDriverDetail,
  type PanelUserDetail,
  type PanelDispute,
  type PanelIncident,
  type PanelIncidentDetail,
  type PanelLostItem,
  type TestAccountsFilter,
} from './services/panel-read.service';
export { missingTestAccountColumn, resetTestAccountsProbe } from './services/_test-accounts';
export {
  marketingStatsService,
  type PromoCodePerformance,
  type ReferralCodePerformance,
} from './services/marketing-stats.service';
export { paymentService, isBillingCountryNeeded, isCardRegionRefusal, isRechargeShortfallNotShown } from './services/payment.service';
export type { CardRegionRefusal, RechargeCheck, RechargeResult } from './services/payment.service';
export {
  corporateService,
  cubaMonthNow,
  CORPORATE_RIDES_CHANGED,
  CORPORATE_REQUEST_SESSION_CHANGED,
  CORPORATE_REQUEST_KEY_CONFLICT,
  type CorporatePreferredPayment,
  type CorporateRequestReceipt,
} from './services/corporate.service';
export { businessService, type BusinessInvitation, type BusinessPerson, type BusinessPickup, type MyBusiness, type MyBusinessInvitation } from './services/business.service';
export {
  businessDeliveryService, type BookedDelivery, type BusinessLinkAction, type BusinessLinkAnswer, type BusinessParcel, type BusinessQuote,
  type BusinessShipment, type BusinessShipmentCursor, type BusinessShipmentDetail, type BusinessShipmentFilters, type BusinessShipmentState,
  type SettledRequest,
} from './services/business-delivery.service';
export { businessParcelService, type AuthorizedReturn, type BusinessPending, type OpenParcel, type ParcelReturn, type ParcelStateRow, type ReturnQuote, type ShopParcel, type ShopParcelState } from './services/business-parcel.service';
export {
  businessCaseService, type BusinessCharge, type BusinessClaim, type BusinessClaimKind, type BusinessClaimStatus, type BusinessCorrection, type OpsBusinessClaim,
} from './services/business-case.service';
export {
  corporateRequestKeys,
  corporateRequestKeyName,
  newCorporateRequestId,
  CORPORATE_REQUEST_KEY_STORAGE_FAILED,
  CORPORATE_REQUEST_KEY_CORRUPT,
  CORPORATE_REQUEST_KEY_LOCK_UNAVAILABLE,
  processLock,
  webLocks,
  type CorporateRequestKeyLock,
  type CorporateRequestPointer,
  type CorporateRequestKeys,
  type CorporateRequestKeyStore,
} from './services/corporate-request-key';
export {
  corporateRequestFlow,
  corporateRequestSessionUser,
  isCorporateRequestOwner,
  type CorporateRequestFlow,
  type CorporateRequestOutcome,
  type CorporateRequestDraft,
  type CorporateRequestRecovery,
} from './services/corporate-request-flow';
export { fleetService } from './services/fleet.service';
export type { FleetRequestAnswer, FleetRequestCompany, FleetRequestDetails } from './services/fleet.service';
export { motoDeportivaService } from './services/moto-deportiva.service';
export type { MotoDeportivaPilot, MotoDeportivaOverview, MotoDeportivaMetrics, MotoDeportivaSubscriber } from './services/moto-deportiva.service';
export { buildFleetRequest, createFleetRequestSubmission } from './services/fleetRequestSubmission';
export type { FleetRequestFormValues } from './services/fleetRequestSubmission';
export { accountOpsService } from './services/account-ops.service';
export type { AccountAction, AccountHistoryEntry, OpenRide } from './services/account-ops.service';
export { onboardingService, ONBOARDING_UNAVAILABLE } from './services/onboarding.service';
export type {
  DriverDecision,
  ReviewDecision,
  OutreachChannelCode,
  ApprovalBonus,
  ApprovalBonusStatus,
  DriverStatusResult,
} from './services/onboarding.service';
export { caseOpsService, CASES_UNAVAILABLE } from './services/case-ops.service';
export { assistantService, ASSISTANT_UNAVAILABLE } from './services/assistant.service';
export { riderAssistantService } from './services/rider-assistant.service';
export type { ReviewRequestRefusal } from './services/assistant.service';
export { supportFaqService, SUPPORT_FAQS_UNAVAILABLE } from './services/support-faq.service';
export type { DisputeEscalation, IncidentDecision, RefundResolution, NoRefundResolution } from './services/case-ops.service';
export { missedRideService, MISSED_RIDES_UNAVAILABLE } from './services/missed-ride.service';
export { driverCancellationService, DRIVER_CANCELLATIONS_UNAVAILABLE } from './services/driver-cancellation.service';
export type {
  DriverCancellationRow, DriverCancellationFilters, DriverCancellationSummary, DriverCancellationReviewReason,
} from './services/driver-cancellation.service';
export type {
  MissedRider, MissedRideCoupon, MissedRiderContact, MissedRiderView, MissedRiderCouponStatus, MissedRideCouponReason,
} from './services/missed-ride.service';
export { vehicleReviewService, VEHICLES_UNAVAILABLE, type VehicleReviewCard, type VehicleReviewDecision, type VehicleReviewDocument, type VehicleReviewDriver, type VehicleReviewLicense, type VehicleReviewResult, type VehicleSamePlate } from './services/vehicle-review.service';
export { invoiceService } from './services/invoice.service';
export { trustedContactService } from './services/trusted-contact.service';
export { disputeService } from './services/dispute.service';
export { lostItemService } from './services/lost-item.service';
export { recurringRideService } from './services/recurring-ride.service';
export { cityService } from './services/city.service';
export { suggestionsService } from './services/suggestions.service';
export { trackValidationEvent, logRideValidationEvent } from './services/validation.service';
export { blockService } from './services/block.service';
export {
  partnerPlaceService,
  type AdminPartnerPlace,
  type AdminPartnerPlaceInput,
} from './services/partner-place.service';

export type { PanelPageOptions, PanelPageResult } from './pagination';
export { parsePostgisPoint } from './services/_postgis-point';
export type { PostgisPoint } from './services/_postgis-point';
export type { PoiSubmission } from './services/poi.service';

export { panelMetricsService, panelMetricPeriod, shiftHavanaDate, TEST_ACCOUNTS_UNAVAILABLE, PROVINCE_REPORT_UNAVAILABLE, parseProvinceReport, type ProvinceReportRow, type MetricPeriodSelection, type MetricPeriodBounds, type PanelFunnel, type ReportRide, type ReportDay, type ReportForecastDay, type PanelReports, type PanelReportsComplete, type PanelReportsLimited } from './services/panel-metrics.service';
