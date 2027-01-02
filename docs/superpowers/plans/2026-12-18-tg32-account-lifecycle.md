# TG-32 — Driver registration and account deletion

1. Compare the registered mobile and web pages against master and trace the
   confirmation fields, submission requirements and refusal states. Keep
   the two account roles and the web entry points distinct.
2. Remove only driver-sign-up and account-deletion from pending. Require
   the coverage check to identify both notes and all three Spanish guides.
3. Add the technical notes and guides in Spanish, English and Portuguese.
   Compare labels and routes against source, run coverage and related
   local tests. Use simulated responses only. Do not create an account,
   send documents, delete data or publish any content.

## Verification

- On 7ff978d5, dropping just these two pending entries made
  `node scripts/check-docs.mjs` exit 1 with the five expected omissions.
  After adding the notes and guides, the default check and
  `--base 7ff978d5` passed with 228 screens, 87 features, 46 pending
  entries and 9 exceptions. All 15 checker tests and i18n parity passed.
- Compared the nine registered routes with master fe8bd99d. Checked
  72 highlighted captions against the exact locale keys and source,
  30 article screen references and the confirmation word in nine
  localized files on both revisions.
- Local Vitest selections passed 59 driver tests (account deletion,
  onboarding forms and documents, dark buttons, progress and camera
  recovery), 18 rider settings tests, 5 web tests (account deletion
  and driver store links) and 95 API tests (auth and onboarding).
- An additional temporary web fixture ran 18 checks. In each language,
  signed out and loading states showed a help link and no deletion form.
  With a simulated session, partial input kept confirmation disabled.
  Entering the word in lowercase with surrounding spaces allowed one
  request. Fake HTTP 409 responses for each of the four user blockers
  showed their supplied message and re-enabled confirmation. These
  tests exercise jsdom with a fake backend, without live data or devices.
