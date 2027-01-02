# Publish the apps to Google Play and the App Store from one workflow

Date: 2026-11-22. Status: draft for approval.

## Intent

Eduardo asked for a way to publish the passenger and driver apps to both stores without the
manual steps of every release: downloading the `.aab` files, dragging them into Play Console,
creating the App Store version, pasting the release notes and sending each app to review.

## Decisions taken with Eduardo on 2026-11-22

- **The mode is chosen on every run:** `check` (verify the keys and read the store state, write
  nothing), `draft` (leave everything loaded in both consoles) or `review` (send to review).
  The first real use is a `draft` run.
- **The store keys need Eduardo's approval on every run.** They live in a GitHub environment
  called `stores` that only accepts `master` and `release/*`, with Eduardo as required reviewer.
- **Release notes live in a file per app**, committed in the same PR as the version bump, and a
  CI check guards them.

## Where TriciGo starts (verified 2026-11-22)

- `.github/workflows/eas-build.yml` builds both apps on EAS from GitHub (manual dispatch or a
  `client-v*`/`driver-v*` tag). Its last run, on 2026-09-23, succeeded. It builds only: nothing
  is uploaded to a store.
- The store binaries are 1.8.0: passenger from `bed1b307` (2026-10-17), driver from `b6d5b628`
  (2026-10-15). The 1.8.1 builds planned for 2026-11-21 were never made.
- Store releases follow CLAUDE.md "Publicar una versión en las tiendas": the store builds come
  from a release branch (master plus the version bump), and the bump reaches `master` only after
  both stores publish. Until then OTA updates keep targeting the fleet's current version.
- **App Store:** the API key `4842VLU5R9` (role Admin) already uploads builds with `eas submit`
  and, by hand from Eduardo's PC, created the 1.7.3 and 1.8.0 versions, set `whatsNew` and sent
  them to review. CLAUDE.md and the memory note `project_apple_ios_launch` record the traps of
  that API (below).
- **Google Play:** there is no service account. `eas.json` points `submit.production.android`
  at `./google-service-account.json`, which does not exist, so every `.aab` is dragged into Play
  Console by Eduardo.
- Every GitHub secret is repository-level (`EXPO_TOKEN`, `SUPABASE_SERVICE_ROLE` and others),
  and the repository has no environments. A pull request opened from a branch of this repository
  runs its own copy of the workflows with those secrets.

## Design

### Files

| File | Purpose |
|---|---|
| `.github/workflows/store-release.yml` | The workflow |
| `scripts/release/lib/jwt.mjs` | ES256 (Apple) and RS256 (Google) tokens with `node:crypto` |
| `scripts/release/lib/http.mjs` | `fetch` wrapper: JSON, retries on 429/5xx only, error bodies in the message |
| `scripts/release/app-store.mjs` | App Store Connect: wait for the build, version, notes, review |
| `scripts/release/google-play.mjs` | Play Developer API: upload, notes, track, commit |
| `scripts/release/release-notes.mjs` | Reads and validates `release-notes.txt` |
| `scripts/release/*.test.mjs` | `node --test`, no network |
| `apps/<app>/store-metadata/es/release-notes.txt` | The release notes of each app |
| `docs/runbooks/store-release.md` | One-time setup and how to run it |

No new dependencies: Node 22 has `fetch` and `node:crypto`. Each script exports its decision
functions (pure, tested) and has a small CLI entry used by the workflow.

### The workflow

`workflow_dispatch` only, with three inputs:

- `app`: `both`, `client` or `driver`;
- `platform`: `all`, `ios` or `android` (for example, to send only iOS again);
- `mode`: `check`, `draft` or `review`, default `check`.

`permissions: contents: read`. `concurrency: store-release`, without cancelling a run in
progress. Third-party actions pinned by SHA and `eas-cli` pinned to 24.7.0, as in the EAS
workflows.

**Job 1, preflight** (no secrets):

- The ref is `refs/heads/master` or `refs/heads/release/*`. Anything else fails.
- Both `app.json` files have the same `expo.version`. That is the version being published.
- Each selected app has a non-empty `release-notes.txt` of at most 500 characters.

**Job 2, build** (`EXPO_TOKEN` only; skipped in `check` mode). One leg per app and platform.
If EAS already has a finished `production` build of this exact commit and version
(`eas build:list --git-commit-hash <sha> --status finished`), it is reused. Otherwise
`eas build --profile production --non-interactive --wait`. A failed upload is then retried
without paying for another 20-minute build.

**Job 3, publish** (`environment: stores`). It starts only when every build leg succeeded, so the
four binaries always come from the same commit. Then one leg per app and platform,
`fail-fast: false`, so a failure while publishing iOS does not stop Android. GitHub holds the job until Eduardo approves it, and the
store keys do not exist in the job before that. Each leg finds its build in EAS again by commit
and version, so no output has to travel between jobs. In `check` mode the job runs right after
preflight and only reads.

**Job 4, summary.** Writes the job summary: build numbers, the state in each store, and what is
still manual (raise `client_latest_version` and `driver_latest_version`, merge the version bump
once both stores publish).

### App Store (`app-store.mjs`)

Token: ES256 with `kid` = key id, `iss` = issuer id, `aud` = `appstoreconnect-v1`, `iat` 60 s in
the past (otherwise 401) and `exp` within 20 minutes; a new token per request batch. The app ids
come from `eas.json` (`ascAppId`).

1. **Upload** (`draft`, `review`): `eas submit -p ios --id <build> --non-interactive
   --no-auto-testflight-setup` (no TestFlight group is created as a side effect). The key is
   written to a temporary file that the job deletes, and the runner's copy of `eas.json` gets
   `ascApiKeyPath`, `ascApiKeyId` and `ascApiKeyIssuerId` in `submit.production.ios` (eas-cli
   24.7.0 reads the key only from there or from EAS). Nothing of it is committed. Apple has no
   REST API to upload a binary.
2. **Wait for processing:** poll `GET /v1/builds` filtered by app, build number and version
   every 60 s, for at most 60 minutes, until `processingState` is `VALID`. `INVALID` fails.
3. **Version** for the `versionString` being published:

   | State found | Action |
   |---|---|
   | No version with this string, and no other version in flight | Create it (`releaseType: AFTER_APPROVAL`) with the build |
   | `PREPARE_FOR_SUBMISSION` or `DEVELOPER_REJECTED` | Set this build and the notes |
   | `WAITING_FOR_REVIEW`, `IN_REVIEW`, `PENDING_DEVELOPER_RELEASE`, `READY_FOR_SALE` | Stop, change nothing |
   | `REJECTED`, `METADATA_REJECTED` | Stop: a resubmission after a rejection reuses the rejected submission, from the console |
   | Another version string still in flight | Stop |

4. **Notes:** `whatsNew` on the version's only localization, `es-ES`. A different set of
   localizations fails the run instead of guessing.
5. **Review** (`review` mode only), after these checks:
   - the build is `VALID` and attached, and `whatsNew` is set;
   - the age rating declaration of the editable app info has no `null` field other than the
     three known optional ones (`kidsAgeBand`, `gracRatingClassificationNumber`,
     `developerAgeRatingInfoUrl`);
   - no review submission of the app is open (`READY_FOR_REVIEW`, `WAITING_FOR_REVIEW`,
     `IN_REVIEW`, `UNRESOLVED_ISSUES`, `CANCELING`, `COMPLETING`).

   Then `POST /v1/reviewSubmissions`, `POST /v1/reviewSubmissionItems` and
   `PATCH {submitted: true}`.

Rules from earlier incidents (2026-09-09 and 2026-10-17):

- **Never create a second review submission.** The list endpoint once returned an empty list
  while two submissions existed, and the submission created on that basis could not be removed
  by API. That is why the script stops on every rejected state and only creates a submission
  for a version in `PREPARE_FOR_SUBMISSION` with no open submission.
- **No retries on 409 "Version is not ready to be submitted yet, please try again later".** The
  message lies: it means another submission is open. The run stops and leaves the version as a
  draft.
- **In doubt, leave a draft.** When a check cannot be answered, the run reports what it saw and
  tells Eduardo to send the version from the console.

### Google Play (`google-play.mjs`)

Token: RS256 JWT signed with the service account key (`iss` = `client_email`, scope
`https://www.googleapis.com/auth/androidpublisher`), exchanged at its `token_uri`.

All changes go in one edit:

1. `edits.insert`, then `tracks.get production`. If the production track has any release
   `inProgress` or `halted`, of this version code or another, the run stops: replacing the track
   would drop that rollout. It is handled in Play Console.
2. If the production track already has a release with this version code, it is not uploaded
   again: `draft` updates its notes, `review` moves a draft to `completed`, and a `completed`
   release is left alone (the edit is deleted, nothing committed).
3. Otherwise the `.aab` is downloaded from the EAS artifact URL and uploaded with
   `edits.bundles.upload` (`uploadType=media`, `application/octet-stream`). The version code
   Play returns must equal the EAS build's `appBuildVersion`.
4. `tracks.update production` with one release: name `<version> (<versionCode>)`, that version
   code, `releaseNotes` in `es-419`, and status `draft` or `completed`. The live release keeps
   serving until the new one is approved.
5. `edits.validate`, then `edits.commit`. With managed publishing off (as today), a committed
   `completed` release is reviewed and published on approval.
6. If the commit fails because an earlier change was rejected, the run stops and asks Eduardo to
   send it from Play Console. It does not set `changesNotSentForReview` on its own.

An error before the commit leaves nothing in Play Console.

`check` mode inserts an edit, reads the production track and deletes the edit.

### Release notes

`apps/client/store-metadata/es/release-notes.txt` and the same for the driver. One text serves
both stores (`es-419` in Play, `es-ES` in the App Store). The check, run in CI and in preflight:

- not empty, at most 500 characters after normalizing line endings (Play's limit; the App
  Store's is higher);
- the voseo guard of `packages/utils/src/__tests__/copyTuteo.test.ts` also reads these files.

### Modes

| | `check` | `draft` | `review` |
|---|---|---|---|
| Builds | no | yes (or reused) | yes (or reused) |
| Approval needed | yes | yes | yes |
| App Store | reads app, versions, builds | uploads, version, build, notes | same, then sends to review |
| Play | reads the production track | uploads, `draft` release with notes | same, `completed` |

## Security

- The four secrets live only in the `stores` environment: `ASC_API_KEY_P8` (the content of the
  `.p8`), `ASC_KEY_ID`, `ASC_ISSUER_ID` and `PLAY_SERVICE_ACCOUNT_JSON`.
- The environment's deployment branches are `master` and `release/*`. GitHub matches that rule
  against the run's `GITHUB_REF`, and a `pull_request` run has `refs/pull/N/merge`, so a pull
  request cannot use the keys even if it edits a workflow.
- Eduardo is the required reviewer, and a job cannot read environment secrets before the
  approval. "Prevent self-reviews" stays off, because Eduardo launches the runs.
- Claude never approves a run, even though the API would accept the approval from Eduardo's
  token, and never reads or loads the keys.
- GitHub creates a missing environment, unprotected, the first time a job names it. The preflight
  reads `stores` with the run's token (`actions: read`) and fails when it is missing, has no
  required reviewer, or accepts anything other than the branches `master` and `release/*`, so the
  publish job never names it in that state. It also fails when `store-release.yml` or
  `scripts/release/` differ from master.
- The publish job does not install the repository's dependencies, so no install script runs
  where the keys are: it finds the build from a minimal EAS project folder. Only the iOS upload
  installs them, with `--ignore-scripts`, because `eas submit` reads the app's config. `eas submit`
  sends the `.p8` to Expo's servers, which upload the build; the manual flow did the same.
- The binary's download link is never printed: the logs of this repository are public.
- Recommended: a new App Store Connect key with the App Manager role for CI, instead of the
  Admin key `4842VLU5R9`. App Manager can upload builds, edit versions and submit them.
- Every script masks the tokens it creates (`::add-mask::`) and never prints a key or a token.

## Errors and reruns

- Every step is safe to run again: builds are reused by commit, the App Store version is reused
  while it is editable, and Play skips a version code it already has.
- GET, PUT, PATCH and DELETE are retried on 429, 5xx and network errors, with backoff (at most 4
  tries). A POST is never retried unless the call is marked safe (the Google token exchange and
  opening a Play edit). A 4xx is never retried and its body goes into the error.
- Timeouts: build legs 60 minutes, iOS publish legs 90 minutes (upload plus processing), Android
  publish legs 30 minutes.

## Testing

- `node --test scripts/release/*.test.mjs`, added to CI next to the other script tests:
  - token signing: header, claims, and a signature that verifies with the public key;
  - the App Store decision table, including the two incidents (rejected version, open
    submission) and every state in the table above;
  - the Play request builder: one release, the right status and notes, and the reuse cases;
  - the release notes check: 500 characters, empty file, CRLF, voseo;
  - the HTTP wrapper: retries on 429 and 5xx only.
- After Eduardo loads the keys: a `check` run.
- First real use: 1.8.1 in `draft`, looked at in both consoles before sending.

## One-time setup (Eduardo)

1. **Google Play service account:** create it in Google Cloud, enable the Google Play Android
   Developer API, invite its e-mail in Play Console (Users and permissions) with release
   permissions on both apps, and download its JSON key. `docs/runbooks/store-release.md` has the
   steps.
2. **GitHub environment `stores`:** required reviewer Eduardo, deployment branches `master` and
   `release/*`, and the four secrets.
3. Optional: the App Manager key for the App Store.

## Out of scope

- Staged rollout in Play (the release goes to 100 %, as today).
- Screenshots, descriptions and other store listing fields.
- Raising `client_latest_version`/`driver_latest_version` and merging the version bump: they
  stay manual and the summary lists them.
- Resubmitting after a rejection and changing the build of a version already waiting for
  review: they stay in the consoles.

## Open points to confirm on the first runs

- The size limit of the simple media upload for a 126 MB `.aab`. If Play rejects it, the
  upload moves to the resumable protocol.
- How Play shows a `draft` production release next to the live one, checked in the console after
  the first `draft` run.
