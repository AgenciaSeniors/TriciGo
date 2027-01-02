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

The key does not stay only in GitHub: `eas submit` uploads the build from Expo's servers, so it
sends them the content of the `.p8`. The manual flow already did the same. That is one more
reason for a key with the App Manager role and not the Admin one.

### GitHub environment `stores`

**Create it before the first run, with its reviewer and branches already set.** GitHub creates a
missing environment, with no protection, the first time a job names it, and secrets added later
to that environment would reach any branch without approval. The preflight refuses to go on
when `stores` is missing, has no reviewer, or accepts other branches, so the publish job never
names it in that state.

Settings > Environments > New environment `stores`:

- Required reviewers: Eduardo. Leave "Prevent self-reviews" off.
- Deployment branches and tags: "Selected branches and tags", add `master` and `release/*`.
- Environment secrets:
  - `ASC_API_KEY_P8`: the whole content of the `.p8` file, including the BEGIN and END lines;
  - `ASC_KEY_ID` and `ASC_ISSUER_ID`;
  - `PLAY_SERVICE_ACCOUNT_JSON`: the whole content of the JSON key.

Then run the workflow in `check` mode from master. GitHub lists a manual workflow only once it
is on the default branch, so this first run happens after the merge.

### Sentry token in EAS

A store build uploads the source map of the JS bundle it embeds, so that the errors of that
version show the code in Sentry (TG-55). The Sentry Expo plugin in each `app.json` does it
inside Gradle and Xcode, on the EAS servers, which never see the GitHub secrets. It reads the
token from an EAS environment variable:

- Sentry > Settings > Auth Tokens (organization `agencia-senores`): a new organization token. It
  covers source maps and debug files, and nothing else. The same rotation as TG-22: the
  `SENTRY_AUTH_TOKEN` secret in GitHub can take this same token.
- expo.dev > account `edua2005` > Environment variables (account level, so it covers both
  apps), or each project's Environment variables: `SENTRY_AUTH_TOKEN`, visibility **Secret**,
  environment **production** only. Never in `eas.json` or `app.json`: they are public.

Without it, every production build fails while it bundles the JS, with `Auth token is required
for this request` in the log. That is on purpose: a 2.0.0 whose errors arrive minified is caught
before it reaches the stores. If Sentry itself is down on release day, a production-environment
variable `SENTRY_ALLOW_FAILURE=true` lets the build finish without the maps; delete it right
after, because the maps of that build are lost (EAS does not keep them).

An Android store build also runs R8, which renames the classes. Its crashes can only be read with
the `mapping.txt` of that same build, so the build sends it to Sentry too (`experimental_android`
in the Sentry plugin of each `app.json`), with the same token. Google Play needs nothing: it takes
the file from the app bundle.
`SENTRY_ALLOW_FAILURE` does not cover this upload. With Sentry down,
`SENTRY_DISABLE_NATIVE_DEBUG_UPLOAD=true` skips it: keep the `.aab`, because the file can be taken
out of it and uploaded later.

Preview builds (`eas.json`, profile `preview`) and the QA APK of `android-apk.yml` set
`SENTRY_DISABLE_AUTO_UPLOAD=true`: they have no token and their maps are not wanted. Debug
builds (dev clients) never upload.

## Who launches and who approves

- Eduardo approves every `stores` deployment, from GitHub (web or app). **No agent approves
  one**, even though Eduardo's token would let it (`POST .../pending_deployments`): the approval
  is the human stop of this flow.
- An agent dispatches the workflow only with Eduardo's OK for that run, as with the OTA
  workflows.
- The approval protects against a changed workflow, not the preflight: a branch can drop the
  preflight. The preflight only catches mistakes (a release branch whose workflow or scripts
  differ from master stops there).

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
| EAS build log: `error: sentry-cli - ... Auth token is required` | Add `SENTRY_AUTH_TOKEN` in EAS (Sentry token in EAS, above), then run again |
| `the GitHub environment "stores" does not exist` (or `has no required reviewer`) | Set up `stores` as above |
| `store-release.yml or scripts/release differ from master` | Merge master into the release branch |
| `The version may already be submitted` | Look in App Store Connect before running again |
| `eas submit` fails reading the app config | The iOS leg installs with `--ignore-scripts`; if a config plugin needs an install script, the fix goes in the workflow |

Running again is safe: the builds of the same commit are reused, the App Store version is
reused while it is editable, Apple's copy of a build is not uploaded twice, and Play skips a
version code it already has.

**The reuse takes any finished `production` build of the commit and version, also one started
from a PC.** The build list eas-cli prints does not say whether that build included uncommitted
changes (EAS knows it, but `build:list --json` does not include it), so start
store builds by hand only from a clean checkout of the release commit (as the manual flow in
CLAUDE.md already does), or let the workflow build. The "Reuse or build" step prints the build
it took, with its id, so it can be checked in EAS. It never prints the download link of the
binary: this repository and its logs are public.

## What the first real runs still have to confirm

- That Play accepts the ~126 MB `.aab` through the simple media upload. If it does not, the
  upload in `scripts/release/google-play.mjs` moves to the resumable protocol.
- How Play Console shows a `draft` production release next to the live one.
- That the build log of each app and platform shows the Sentry upload (`sentry-cli` lines in the
  JS bundle step, and the upload of the ProGuard mapping on Android), and that a test error from
  the store build shows the code in `tricigo-mobile`.
