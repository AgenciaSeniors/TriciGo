# Riders whose request found no driver

The panel route /missed-rides allows admin, super_admin and operator. The page checks riders.outreach through usePanelCan. The operator can open /promotions but lacks promotions.write. The link to create a coupon can still be visible. Only the admin guide describes configuring the promotion. See packages/utils/src/adminPanelAccess.ts and the missed-rides and promotions pages under apps/admin/src/app.

The page calls missedRideService.list and currentCoupon together. In migration 00674 the admin_missed_riders RPC filters pending rows by the last failed request and contacted rows by the last registered contact. The default period is 30 days. The other choices are 90 days and all dates. A pending rider has no recorded manual contact, met the wait threshold configured by support_alert_after_s and has no subsequent completed or disputed ride. A contacted rider can still appear after taking a ride. The page disables writing if the phone is missing, the rider has left the segment or another request is running.

A coupon read failure leaves the status unavailable. Only a successful
empty result shows the creation link. The list and coupon settle together,
so a slow list can delay the error. A list error still allows a successful
coupon result to appear. Retrying the coupon refreshes both reads without
recording contact. See `missedRideReads.screen.test.tsx` for role and
failure cases.

Migration 00674 checks is_ops_staff in the list, coupon and contact RPCs. The contact call checks the latest failure against the row seen by the operator. It can grant a coupon and registers a contact before the browser opens the prepared WhatsApp conversation. A blocked tab produces a fallback link. The log cannot verify delivery. The Spanish draft in packages/utils/src/missedRideOutreach.ts includes a discount only when the contact response supplies a usable coupon. A repeat contact may reuse that coupon. A confirmed phone cannot claim a second apology coupon, even on another account.

The grant_only setting is fixed at promotion creation. The promotion is private and can apply beyond the first ride. The rides_promo_grant trigger considers an eligible personal passenger ride without a chosen promotion. Migration 00681 also supports automatic grants through grant_missed_ride_apologies when missed_ride_auto_apology_enabled permits it. That process can issue a coupon and create a support message without recording a manual WhatsApp contact.

For a synthetic check, compare a pending row with an existing grant and a contacted row that rode again. Verify the different period fields and the disabled action on the latter. With a simulated blocked tab, check that the fallback link uses the prepared text. Do not contact a rider or issue a promotion to test this guide.
