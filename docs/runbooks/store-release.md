# Publishing the apps to the stores

`store-release.yml` builds both apps on EAS and publishes them to Google Play and the
App Store. Design: `docs/superpowers/specs/2026-11-22-store-release-automation-design.md`.

## One-time setup (Eduardo)

### Google Play service account

1. Google Cloud Console, in the project linked to Play Console (Play Console > Setup >
   API access shows it): IAM & Admin > Service accounts > Create service account. Name it
   `tricigo-store-release`. It needs no Google Cloud role.
2. APIs & Services > Library > "Google Play Android Developer API" > Enable.
3. In the service account: Keys > Add key > JSON. The file downloads once. Do not commit it
   or paste it anywhere but the GitHub secret below.
4. Play Console > Users and permissions > Invite new users: the service account e-mail. App
   permissions for TriciGo and TriciGo Conductor: "Release to production, exclude devices, and
   use Play App Signing", "Release apps to testing tracks" and "View app information". It can
   take up to 24 hours before the API accepts the account.

### App Store Connect key (recommended)

Users and Access > Integrations > App Store Connect API > a new key with the **App Manager**
role. Keep the Admin key `4842VLU5R9` out of GitHub.

### GitHub environment `stores`

Settings > Environments > New environment `stores`:

- Required reviewers: Eduardo. Leave "Prevent self-reviews" off.
- Deployment branches and tags: "Selected branches and tags", add `master` and `release/*`.
- Environment secrets:
  - `ASC_API_KEY_P8`: the whole content of the `.p8` file, including the BEGIN and END lines;
  - `ASC_KEY_ID` and `ASC_ISSUER_ID`;
  - `PLAY_SERVICE_ACCOUNT_JSON`: the whole content of the JSON key.

Then run the workflow in `check` mode from master. GitHub lists a manual workflow only once it
is on the default branch, so this first run happens after the merge.

## A release

1. Branch `release/<version>` from master, bump `expo.version` in both `app.json` files, and
   write `apps/<app>/store-metadata/es/release-notes.txt` (500 characters at most, in tú).
2. Push it and open the PR, but do not merge it yet: until both stores publish, OTA updates
   must keep targeting the version the fleet runs.
3. Actions > Publish to the stores > Run workflow, branch `release/<version>`, mode `draft`
   the first times, `review` once trusted.
4. When the builds finish, GitHub asks Eduardo to approve the `stores` deployment.
5. The run summary says what each store got. In `draft`, check both consoles and send.
6. After both stores publish: raise `client_latest_version` and `driver_latest_version`, then
   merge the release PR.

## When it stops

| Message | What to do |
|---|---|
| `version X is already WAITING_FOR_REVIEW` (or `IN_REVIEW`) | Nothing: it is already in review |
| `... is REJECTED; resubmit it from App Store Connect` | Fix it and resubmit from the console |
| `the version is DEVELOPER_REJECTED; only a version in PREPARE_FOR_SUBMISSION is sent` | The build and notes are set: send it from App Store Connect |
| `not sent to review: review submission ... is ...` | Another submission is open; send this one from the console |
| `empty review submission ... cannot be deleted by API` | Check App Store Connect before any new run |
| `Play will not send these changes to review automatically` | Send them from Play Console |
| `... is inProgress in production` (or `halted`) | Finish or halt the staged rollout in Play Console, then run again |
| `No finished EAS production build of <sha>` | The build job failed or was cancelled; run the workflow again |

Running again is safe: the builds of the same commit are reused, the App Store version is
reused while it is editable, Apple's copy of a build is not uploaded twice, and Play skips a
version code it already has.

**The reuse takes any finished `production` build of the commit and version, also one started
from a PC.** EAS does not report whether that build included uncommitted changes, so start
store builds by hand only from a clean checkout of the release commit (as the manual flow in
CLAUDE.md already does), or let the workflow build. The "Reuse or build" step prints the build
it took, with its id, so it can be checked in EAS.

## What the first real runs still have to confirm

- That Play accepts the ~126 MB `.aab` through the simple media upload. If it does not, the
  upload in `scripts/release/google-play.mjs` moves to the resumable protocol.
- How Play Console shows a `draft` production release next to the live one.
