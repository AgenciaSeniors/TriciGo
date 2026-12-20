# Driver availability and breaks

At 211848f6 the driver home route apps/driver/app/(tabs)/index.tsx uses HomeBottomSheet for shift controls. The core availability control has no rollout flag in the inventory. Notifications, permission prompts and the selected vehicle can affect what a driver sees. The notification center flag controls the inbox entry, not the driver's ability to go online.

The offline sheet disables the control while a change is pending, the account is ineligible or the app cannot reach the network. The work vehicle label comes from driverService.getVehicle. The change link to /profile/vehicles is offered only offline. Migration 00745 added vehicle selection and the API checks for an active vehicle when connecting. A missing vehicle and a missing session have separate recovery messages.

The native home checks foreground location access before calling setDriverAvailability in apps/driver/src/hooks/useDriverLocation.ts. LocationPermissionSheet can retry when the user returns from settings. The background location disclosure is a separate step. The app updates its online state after driverService.setOnlineStatus succeeds. A missing position can still prevent offers while the account is online. The position warning has its own retry and the notification warning opens settings.

The break control calls driverService.setBreakStatus. A driver cannot start a break or disconnect with an active trip. Resume and full disconnect are separate controls while on break. Consult homeOfflineSheet.screen.test.tsx, homeWorkVehicle.screen.test.tsx and homeLocationBanner.screen.test.tsx under apps/driver/src/screens/__tests__ for synthetic checks. Verify the disabled state, a location retry and the offline vehicle picker without creating a live shift.
