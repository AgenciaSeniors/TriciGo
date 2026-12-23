# Conditional trip insurance information

The registry marks trip-insurance as off: since TG-419 (20/12/2026) no screen offers the switch, whatever trip_insurance_enabled says. The guide explains the absence of the option first. It makes no promise of current availability, coverage, exclusions, premium rates, payout or an activation date.

Until TG-419 the control lived only in ReviewingView in apps/client/app/(tabs)/index.tsx, behind useFeatureFlag('trip_insurance_enabled'), insurance_available and a non-null insurance_premium_trc. Nothing had opened that view since April 2026 (the booking prices and requests from SelectingView), and TG-419 removed it. Neither the native booking step nor the public /book page offers the control, so turning the flag on shows nothing to the rider.

The ride store starts with insuranceSelected false and no screen calls setInsurance any more, so it stays false. The service in packages/api/src/services/ride.service.ts reads an active trip_insurance_configs row for the service and calculates the greater of the configured minimum and the rounded percentage of the fare. The estimate can carry a Spanish description even when the interface is in another language. The native confirmRide call still passes the selection (false) and a premium of 0 to createRide.

Migration 00101 contains historical configuration and seed data. Migration 00637 also gates premium pricing in tg_rides_validate_insurance on a true flag. Seed data cannot establish the live setting. CLAUDE.md records unresolved payment questions for cash and insufficient wallet balances. This guide does not resolve those questions or authorize enabling the feature.

Offering insurance again needs a new control in the booking step (SelectingView), its own review and a decision on the open payment questions above. No policy terms, real payment or environment changes are part of this documentation.
