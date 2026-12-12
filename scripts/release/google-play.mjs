// Google Play part of store-release.yml. Everything goes in one edit: an error
// before the commit deletes it and leaves nothing in Play Console.
// CLI: node scripts/release/google-play.mjs --app client --mode check|draft|review \
//        [--version 1.8.1 --version-code 41 --aab-url <EAS url> --notes-file <path>]
// Env: PLAY_SERVICE_ACCOUNT_JSON (the content of the service account JSON key).
// Exit codes: 0 done, 2 stopped on purpose, 1 error.
import { appendFileSync, readFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { pathToFileURL } from 'node:url';
import { request, jsonBody } from './lib/http.mjs';
import { googleAssertion } from './lib/jwt.mjs';
import { checkNotes } from './release-notes.mjs';

const HOST = 'https://androidpublisher.googleapis.com';

export function planPlay(track, { versionCode, version, status, notes }) {
  const code = String(versionCode);
  const releases = track?.releases ?? [];
  // tracks.update replaces the whole list: a staged or halted rollout of another version
  // code would be dropped with its userFraction. That stays in Play Console.
  const staged = releases.find(
    (r) => ['inProgress', 'halted'].includes(r.status) && !(r.versionCodes ?? []).map(String).includes(code),
  );
  if (staged) {
    return { upload: false, commit: false, outcome: 'stopped', reason: `${staged.name} is ${staged.status} in production; finish or halt it in Play Console first` };
  }
  const existing = releases.find((r) => (r.versionCodes ?? []).map(String).includes(code));
  const release = { name: `${version} (${code})`, versionCodes: [code], status, releaseNotes: [{ language: 'es-419', text: notes }] };
  const update = { track: 'production', releases: [release] };
  if (!existing) return { upload: true, commit: true, track: update };
  if (existing.status === 'completed') {
    return { upload: false, commit: false, outcome: 'already', reason: `version code ${code} is already completed in production` };
  }
  if (existing.status !== 'draft') {
    return { upload: false, commit: false, outcome: 'stopped', reason: `version code ${code} is ${existing.status} in production; change it in Play Console` };
  }
  return { upload: false, commit: true, track: update };
}

export function createPlay({ serviceAccount, fetchImpl, sleep }) {
  let token;
  const auth = async () => {
    if (token) return token;
    const assertion = googleAssertion({
      clientEmail: serviceAccount.client_email,
      privateKeyPem: serviceAccount.private_key,
      tokenUri: serviceAccount.token_uri,
    });
    const res = await request(serviceAccount.token_uri, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion }).toString(),
      fetchImpl,
      sleep,
      safeToRetry: true,
    });
    token = res.access_token;
    if (process.env.GITHUB_ACTIONS) console.log(`::add-mask::${token}`);
    return token;
  };
  const call = async (method, url, { payload, bytes, safeToRetry } = {}) => {
    const headers = { Authorization: `Bearer ${await auth()}` };
    let body;
    if (payload) {
      const json = jsonBody(payload);
      Object.assign(headers, json.headers);
      body = json.body;
    }
    if (bytes) {
      headers['Content-Type'] = 'application/octet-stream';
      body = bytes;
    }
    return request(url, { method, headers, body, fetchImpl, sleep, safeToRetry });
  };
  return { call };
}

export async function publishAndroid({ play, packageName, version, versionCode, aabUrl, notes, mode, fetchImpl = globalThis.fetch, log = console.log }) {
  const api = `${HOST}/androidpublisher/v3/applications/${packageName}`;
  const edit = await play.call('POST', `${api}/edits`, { payload: {}, safeToRetry: true });
  const editUrl = `${api}/edits/${edit.id}`;
  let committed = false;
  try {
    const track = await play.call('GET', `${editUrl}/tracks/production`);
    if (mode === 'check') {
      const releases = (track.releases ?? []).map((r) => `${r.name} ${r.status}`).join(', ') || 'none';
      return { outcome: 'checked', reason: `production track: ${releases}` };
    }
    const plan = planPlay(track, { versionCode, version, status: mode === 'review' ? 'completed' : 'draft', notes });
    if (!plan.commit) return { outcome: plan.outcome, reason: plan.reason };
    if (plan.upload) {
      const res = await fetchImpl(aabUrl);
      if (!res.ok) throw new Error(`could not download the .aab from EAS: HTTP ${res.status}`);
      const bytes = Buffer.from(await res.arrayBuffer());
      log(`uploading ${(bytes.length / 1e6).toFixed(1)} MB to Play`);
      const uploaded = await play.call('POST', `${HOST}/upload/androidpublisher/v3/applications/${packageName}/edits/${edit.id}/bundles?uploadType=media`, { bytes });
      if (String(uploaded.versionCode) !== String(versionCode)) {
        throw new Error(`Play read version code ${uploaded.versionCode} from the .aab, but EAS built ${versionCode}`);
      }
    }
    await play.call('PUT', `${editUrl}/tracks/production`, { payload: plan.track });
    await play.call('POST', `${editUrl}:validate`, { payload: {}, safeToRetry: true });
    try {
      await play.call('POST', `${editUrl}:commit`, { payload: {} });
    } catch (err) {
      if (/changesNotSentForReview/.test(err.message)) {
        throw new Error(`${err.message}\nPlay will not send these changes to review automatically after a rejection: send them from Play Console.`);
      }
      throw err;
    }
    committed = true;
    return mode === 'review'
      ? { outcome: 'submitted', reason: `${version} (${versionCode}) sent to review in production` }
      : { outcome: 'draft', reason: `${version} (${versionCode}) is a draft in production` };
  } finally {
    if (!committed) {
      await play.call('DELETE', editUrl).catch((err) => log(`could not delete edit ${edit.id}: ${err.message}`));
    }
  }
}

// Fixed messages only: Node's JSON.parse error quotes part of the input, which here is a secret.
export function parseServiceAccount(raw) {
  if (!raw) throw new Error('PLAY_SERVICE_ACCOUNT_JSON must be set');
  let sa;
  try {
    sa = JSON.parse(raw);
  } catch {
    throw new Error('PLAY_SERVICE_ACCOUNT_JSON is not valid JSON: paste the whole key file again');
  }
  for (const field of ['client_email', 'private_key', 'token_uri']) {
    if (typeof sa?.[field] !== 'string' || !sa[field]) {
      throw new Error(`PLAY_SERVICE_ACCOUNT_JSON has no ${field}: paste the whole key file again`);
    }
  }
  return sa;
}

function summary(line) {
  console.log(line);
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${line}\n`);
}

async function main(argv) {
  const { values } = parseArgs({
    args: argv,
    options: {
      app: { type: 'string' }, mode: { type: 'string' }, version: { type: 'string' },
      'version-code': { type: 'string' }, 'aab-url': { type: 'string' }, 'notes-file': { type: 'string' },
    },
  });
  if (!['check', 'draft', 'review'].includes(values.mode)) throw new Error(`unknown mode ${values.mode}`);
  const play = createPlay({ serviceAccount: parseServiceAccount(process.env.PLAY_SERVICE_ACCOUNT_JSON) });
  const packageName = JSON.parse(readFileSync(`apps/${values.app}/app.json`, 'utf8')).expo.android.package;
  let notes = '';
  if (values.mode !== 'check') {
    const checked = checkNotes(readFileSync(values['notes-file'], 'utf8'));
    if (checked.problems.length) throw new Error(`${values['notes-file']}: ${checked.problems.join(', ')}`);
    notes = checked.text;
  }
  const result = await publishAndroid({
    play, packageName, version: values.version, versionCode: values['version-code'], aabUrl: values['aab-url'], notes, mode: values.mode,
  });
  summary(`- Google Play, ${values.app}: **${result.outcome}**. ${result.reason}`);
  process.exitCode = result.outcome === 'stopped' ? 2 : 0;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  main(process.argv.slice(2)).catch((err) => {
    console.error(`::error::${err.message}`);
    process.exitCode = 1;
  });
}
