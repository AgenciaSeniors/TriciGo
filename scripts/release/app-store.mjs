// App Store Connect part of store-release.yml.
// CLI:
//   node scripts/release/app-store.mjs has-build --app client --version 1.8.1 --build-number 45
//     exits 0 when Apple already has that build (the upload is skipped), 3 when not.
//   node scripts/release/app-store.mjs publish --app client --mode check|draft|review \
//     [--version 1.8.1 --build-number 45 --notes-file apps/client/store-metadata/es/release-notes.txt]
// Env: ASC_KEY_ID, ASC_ISSUER_ID, ASC_API_KEY_P8 (the content of the .p8).
// Exit codes: 0 done, 2 stopped or left as a draft on purpose (the summary says why), 1 error.
import { appendFileSync, readFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { pathToFileURL } from 'node:url';
import { request, jsonBody } from './lib/http.mjs';
import { appleToken } from './lib/jwt.mjs';
import { checkNotes } from './release-notes.mjs';
import {
  decideVersion, editableAppInfo, missingAgeRatingFields, reviewBlockers, OPEN_SUBMISSION_STATES, versionState,
} from './lib/app-store-decide.mjs';

const API = 'https://api.appstoreconnect.apple.com';
const POLL_MS = 60_000;
const MAX_WAIT_MS = 60 * 60_000;

export function createAsc({ keyId, issuerId, privateKeyPem, fetchImpl, sleep }) {
  let cached = null;
  const token = () => {
    // A token lives 14 minutes; renew it after 10 so a long build wait never sends an expired one.
    if (!cached || Date.now() - cached.at > 10 * 60_000) {
      cached = { value: appleToken({ keyId, issuerId, privateKeyPem }), at: Date.now() };
      if (process.env.GITHUB_ACTIONS) console.log(`::add-mask::${cached.value}`);
    }
    return cached.value;
  };
  const call = (method, path, payload, { safeToRetry } = {}) => {
    const extra = payload ? jsonBody(payload) : { headers: {} };
    return request(`${API}${path}`, {
      method,
      headers: { Authorization: `Bearer ${token()}`, ...extra.headers },
      body: extra.body,
      fetchImpl,
      sleep,
      safeToRetry,
    });
  };
  return {
    get: (path) => call('GET', path),
    post: (path, payload) => call('POST', path, payload),
    patch: (path, payload, options) => call('PATCH', path, payload, options),
  };
}

export async function findBuild(asc, { appId, version, buildNumber }) {
  const q = new URLSearchParams({
    'filter[app]': appId,
    'filter[version]': String(buildNumber),
    'filter[preReleaseVersion.version]': version,
    limit: '1',
  });
  const res = await asc.get(`/v1/builds?${q}`);
  return res.data[0] ?? null;
}

async function waitForValidBuild(asc, args, { sleep, log }) {
  const start = Date.now();
  for (let i = 0; ; i++) {
    const build = await findBuild(asc, args);
    const state = build?.attributes.processingState ?? 'NOT_FOUND';
    if (state === 'VALID') return build;
    if (state === 'INVALID' || state === 'FAILED') throw new Error(`Apple marked build ${args.buildNumber} as ${state}`);
    if (Date.now() - start > MAX_WAIT_MS) throw new Error(`build ${args.buildNumber} is still ${state} after 60 minutes`);
    if (i % 5 === 0) log(`waiting for Apple to process build ${args.buildNumber} (${state})`);
    await sleep(POLL_MS);
  }
}

async function listVersions(asc, appId) {
  const q = new URLSearchParams({ 'filter[platform]': 'IOS', limit: '200' });
  return (await asc.get(`/v1/apps/${appId}/appStoreVersions?${q}`)).data;
}

async function setNotes(asc, versionId, notes) {
  const locs = (await asc.get(`/v1/appStoreVersions/${versionId}/appStoreVersionLocalizations`)).data;
  if (locs.length !== 1 || locs[0].attributes.locale !== 'es-ES') {
    throw new Error(`expected one es-ES localization, found: ${locs.map((l) => l.attributes.locale).join(', ') || 'none'}`);
  }
  if (locs[0].attributes.whatsNew !== notes) {
    await asc.patch(`/v1/appStoreVersionLocalizations/${locs[0].id}`, {
      data: { type: 'appStoreVersionLocalizations', id: locs[0].id, attributes: { whatsNew: notes } },
    });
  }
}

export async function publishIos({ asc, appId, version, buildNumber, notes, mode, sleep, log = console.log }) {
  if (mode === 'check') {
    const versions = await listVersions(asc, appId);
    const live = versions.filter((v) => versionState(v) === 'READY_FOR_DISTRIBUTION').map((v) => v.attributes.versionString);
    const decision = version ? decideVersion(versions, version) : null;
    return { outcome: 'checked', reason: `live ${live.join(', ') || 'none'}${decision ? `; ${version}: ${decision.action}${decision.reason ? ` (${decision.reason})` : ''}` : ''}` };
  }

  const build = await waitForValidBuild(asc, { appId, version, buildNumber }, { sleep, log });
  const decision = decideVersion(await listVersions(asc, appId), version);
  if (decision.action === 'stop') return { outcome: 'stopped', reason: decision.reason };

  let versionId;
  if (decision.action === 'create') {
    const created = await asc.post('/v1/appStoreVersions', {
      data: {
        type: 'appStoreVersions',
        attributes: { platform: 'IOS', versionString: version, releaseType: 'AFTER_APPROVAL' },
        relationships: { app: { data: { type: 'apps', id: appId } }, build: { data: { type: 'builds', id: build.id } } },
      },
    });
    versionId = created.data.id;
  } else {
    versionId = decision.version.id;
    await asc.patch(`/v1/appStoreVersions/${versionId}/relationships/build`, { data: { type: 'builds', id: build.id } });
  }
  await setNotes(asc, versionId, notes);
  if (mode === 'draft') return { outcome: 'draft', reason: `version ${version} has build ${buildNumber} and the notes` };

  const info = editableAppInfo((await asc.get(`/v1/apps/${appId}/appInfos`)).data);
  const missingAge = info
    ? missingAgeRatingFields((await asc.get(`/v1/appInfos/${info.id}/ageRatingDeclaration`)).data.attributes)
    : [];
  const q = new URLSearchParams({ 'filter[app]': appId, 'filter[platform]': 'IOS', 'filter[state]': OPEN_SUBMISSION_STATES.join(','), limit: '10' });
  const openSubmissions = (await asc.get(`/v1/reviewSubmissions?${q}`)).data;
  const blockers = reviewBlockers({
    versionState: decision.action === 'create' ? 'PREPARE_FOR_SUBMISSION' : versionState(decision.version),
    buildState: build.attributes.processingState, buildAttached: true, notesSet: Boolean(notes),
    missingAge, openSubmissions, appInfoFound: Boolean(info),
  });
  if (blockers.length) {
    return { outcome: 'left-draft', reason: `not sent to review: ${blockers.join('; ')}. Send it from App Store Connect.` };
  }

  const submission = await asc.post('/v1/reviewSubmissions', {
    data: { type: 'reviewSubmissions', attributes: { platform: 'IOS' }, relationships: { app: { data: { type: 'apps', id: appId } } } },
  });
  const submissionId = submission.data.id;
  try {
    await asc.post('/v1/reviewSubmissionItems', {
      data: {
        type: 'reviewSubmissionItems',
        relationships: {
          reviewSubmission: { data: { type: 'reviewSubmissions', id: submissionId } },
          appStoreVersion: { data: { type: 'appStoreVersions', id: versionId } },
        },
      },
    });
  } catch (err) {
    throw new Error(`${err.message}\nThe empty review submission ${submissionId} now exists and cannot be deleted by API: check App Store Connect before running again.`);
  }
  try {
    // Never retried: a 5xx may come after Apple already submitted the version.
    await asc.patch(
      `/v1/reviewSubmissions/${submissionId}`,
      { data: { type: 'reviewSubmissions', id: submissionId, attributes: { submitted: true } } },
      { safeToRetry: false },
    );
  } catch (err) {
    if (err.status === 409) {
      throw new Error(`${err.message}\nApple says the version is not ready: do not retry. Another submission is usually open; check App Store Connect.`);
    }
    throw new Error(`${err.message}\nThe version may already be submitted (review submission ${submissionId}): check App Store Connect before running again.`);
  }
  return { outcome: 'submitted', reason: `version ${version} (build ${buildNumber}) is waiting for review` };
}

function credentials() {
  const { ASC_KEY_ID, ASC_ISSUER_ID, ASC_API_KEY_P8 } = process.env;
  if (!ASC_KEY_ID || !ASC_ISSUER_ID || !ASC_API_KEY_P8) throw new Error('ASC_KEY_ID, ASC_ISSUER_ID and ASC_API_KEY_P8 must be set');
  return { keyId: ASC_KEY_ID, issuerId: ASC_ISSUER_ID, privateKeyPem: ASC_API_KEY_P8 };
}

function appStoreId(app) {
  return JSON.parse(readFileSync(`apps/${app}/eas.json`, 'utf8')).submit.production.ios.ascAppId;
}

function summary(line) {
  console.log(line);
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${line}\n`);
}

async function main(argv) {
  const { positionals, values } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: {
      app: { type: 'string' }, mode: { type: 'string' }, version: { type: 'string' },
      'build-number': { type: 'string' }, 'notes-file': { type: 'string' },
    },
  });
  const asc = createAsc(credentials());
  const appId = appStoreId(values.app);
  if (positionals[0] === 'has-build') {
    const build = await findBuild(asc, { appId, version: values.version, buildNumber: values['build-number'] });
    console.log(build ? `Apple already has build ${values['build-number']}` : `Apple does not have build ${values['build-number']}`);
    process.exitCode = build ? 0 : 3;
    return;
  }
  if (positionals[0] !== 'publish') throw new Error('usage: app-store.mjs has-build|publish ...');
  if (!['check', 'draft', 'review'].includes(values.mode)) throw new Error(`unknown mode ${values.mode}`);
  let notes = '';
  if (values.mode !== 'check') {
    const checked = checkNotes(readFileSync(values['notes-file'], 'utf8'));
    if (checked.problems.length) throw new Error(`${values['notes-file']}: ${checked.problems.join(', ')}`);
    notes = checked.text;
  }
  const result = await publishIos({
    asc, appId, version: values.version, buildNumber: values['build-number'], notes, mode: values.mode,
    sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  });
  summary(`- App Store, ${values.app}: **${result.outcome}**. ${result.reason}`);
  process.exitCode = ['stopped', 'left-draft'].includes(result.outcome) ? 2 : 0;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  main(process.argv.slice(2)).catch((err) => {
    console.error(`::error::${err.message}`);
    process.exitCode = 1;
  });
}
