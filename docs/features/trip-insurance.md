# Conditional trip insurance information

The registry marks trip-insurance as flag-controlled by trip_insurance_enabled on the native rider home. The guide explains the absence of the option first. It makes no promise of current availability, coverage, exclusions, premium rates, payout or an activation date.

At 211848f6 the control appears only in ReviewingView in apps/client/app/(tabs)/index.tsx. It requires useFeatureFlag('trip_insurance_enabled'), insurance_available and a non-null insurance_premium_trc. The flag hook defaults to false. The current normal flow stays in SelectingView when pricing finishes, as documented in apps/client/src/hooks/useRide.ts. No normal transition to ReviewingView was found. Treat the switch instructions as conditional. Neither the public /book page nor the inline native booking step offers this control.

The ride store starts with insuranceSelected false. If the review view renders, the switch updates the draft and FareBreakdownCard receives a separate premium. The service in packages/api/src/services/ride.service.ts reads an active trip_insurance_configs row for the service and calculates the greater of the configured minimum and the rounded percentage of the fare. The estimate can carry a Spanish description even when the interface is in another language. The native confirmRide call passes the selection and premium to createRide.

Migration 00101 contains historical configuration and seed data. Migration 00637 also gates premium pricing in tg_rides_validate_insurance on a true flag. Seed data cannot establish the live setting. CLAUDE.md records unresolved payment questions for cash and insufficient wallet balances. This guide does not resolve those questions or authorize enabling the feature.

For an isolated rendering check, compare the ordinary inline selection step with the review component under synthetic on and off flags, missing premium and an eligible fare. Check the separate line when selected and its removal when deselected. No policy terms, real payment or environment changes are part of this documentation.
