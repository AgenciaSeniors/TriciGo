# Signing in and completing a profile

The rider and driver sign-in routes and web login have no global feature
flag. The SMS channel has its own pause switch, `sms_otp_paused` (00705).
The registry describes route availability. It cannot guarantee delivery
of a text or email. The instructions cover standard use. The rider and
web login forms use different phone controls in `DEMO_MODE`. The mobile
Apple option depends on native availability or the Android fallback.

## SMS and profile recovery

`authService.sendOTP` requests a code. Follow the returned wait or existing
code guidance. A resend action can be unavailable while the timer runs.
The two mobile login verification screens and web login submit six digits
automatically. On mobile, if verification succeeded and the profile read
failed, a retry resumes profile loading. The driver flow also reads the
driver profile through `driverService.getProfile`. Signing in alone does
not establish a driver's approval.

## Other entry points

- After social sign-in, the rider may still need to link a phone using
  `linkPhone` and `verifyPhoneLink` (00599) and supply a name. Marketing
  consent is optional. The web callback and profile steps preserve an
  intended destination until the last required step, with `/book` as fallback.
- The driver email screen calls `sendEmailLoginLink` for an address already
  confirmed in the profile. The single-use link expires after one hour.
  The separate web `/auth/email-confirmed` route calls `confirm-email` for
  profile confirmation. A confirmation is distinct from a sign-in request.
  Both apps handle sign-in links through `authLink` and the shared
  `decideAuthCallback` policy. Never publish codes or callback URLs.

Use the mobile `login.screen` suites, rider `verifyPhone.screen` and
web `login-otp-wait`, `loginEarlyForm.screen` and `loginReturn.screen`
with mocked services. Device handoff and actual delivery need separate
verification.
