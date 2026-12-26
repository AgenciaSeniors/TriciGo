# Driver documents

The driver app has separate registration and profile flows. There is no
feature flag for the profile list. The rejection email can open the app
or land on `/app/driver/profile/documents`. The web page links to the
app and stores. It has no upload form.

- During registration, `onboarding.store.ts` requires ID, selfie, driver's
  license, vehicle registration and vehicle photo. The operating license
  is optional for this step. On resume, even a previously rejected file
  can count as uploaded. A rejected application links back to the full
  document step from `onboarding/pending.tsx`.
- Under Profile, `driverService.getDocumentVerificationStatus` reads
  `driver_documents` newest first and keeps one row per document type. The
  registration, vehicle photo and operating license keep one per vehicle.
  The newest row wins even when an older one was verified. Only an
  unverified document with a rejection reason offers re-upload. Other
  unverified rows appear pending. The app
  refreshes on focus and after upload. The five most recent selfie checks
  are a separate, optional history.
- ID, both licenses and registration accept an image or PDF. The profile
  image option for these types opens the gallery. Registration also offers
  a camera. Selfies and vehicle photos have camera and gallery options.
  `driverService.uploadDocument` uploads a new object and inserts a row.
  Migrations 00650 and 00709 cover document ownership and file protection.
  The app translates a `document_locked` refusal from `storage-upload`.
- The profile document list names the vehicle of each vehicle document, and
  its re-upload sends that vehicle's ID (TG-173). It stops if the vehicle or
  the driver changed while the picker was open. `profile/edit-vehicle.tsx`
  also sends the ID for the registration and photo. That form requires all three photos,
  including the driver’s license, and has no operating license slot.

Check with synthetic documents and stubbed uploads. Compare rejected,
pending and verified cards, a canceled picker, an unreadable photo and
a failed retry. With two vehicles, verify the association of the new
document separately from its review status.
