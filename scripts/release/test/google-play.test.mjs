import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import { planPlay, publishAndroid, createPlay, parseServiceAccount } from '../google-play.mjs';
import { fakeFetch } from './fake-fetch.mjs';

const PKG = 'app.tricigo.client';
const API = `https://androidpublisher.googleapis.com/androidpublisher/v3/applications/${PKG}`;
const UPLOAD = `https://androidpublisher.googleapis.com/upload/androidpublisher/v3/applications/${PKG}`;
const AAB = 'https://expo.dev/artifacts/eas/x.aab';
const sa = {
  client_email: 'ci@x.iam.gserviceaccount.com',
  token_uri: 'https://oauth2.googleapis.com/token',
  private_key: generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey.export({ type: 'pkcs8', format: 'pem' }),
};
const live = { name: '1.8.0 (40)', versionCodes: ['40'], status: 'completed' };
const args = { packageName: PKG, version: '1.8.1', versionCode: '41', aabUrl: AAB, notes: 'Novedades', log: () => {} };

const routes = (over = {}) => ({
  'POST https://oauth2.googleapis.com/token': { json: { access_token: 'ya29.token' } },
  [`POST ${API}/edits`]: { json: { id: 'E1' } },
  [`GET ${API}/edits/E1/tracks/production`]: { json: { track: 'production', releases: [live] } },
  [`GET ${AAB}`]: { bytes: Buffer.from('fake-aab') },
  [`POST ${UPLOAD}/edits/E1/bundles`]: { json: { versionCode: 41 } },
  [`PUT ${API}/edits/E1/tracks/production`]: { json: {} },
  [`POST ${API}/edits/E1:validate`]: { json: {} },
  [`POST ${API}/edits/E1:commit`]: { json: { id: 'E1' } },
  [`DELETE ${API}/edits/E1`]: { status: 204, text: '' },
  ...over,
});
const steps = (calls) => calls.map((c) => `${c.method} ${c.url.replace(API, '').replace(UPLOAD, 'UPLOAD').replace(AAB, 'AAB').split('?')[0]}`);
const play = (fetchImpl) => createPlay({ serviceAccount: sa, fetchImpl, sleep: async () => {} });

test('planPlay uploads a new version code as one release with es-419 notes', () => {
  const plan = planPlay({ releases: [live] }, { versionCode: '41', version: '1.8.1', status: 'draft', notes: 'N' });
  assert.equal(plan.upload, true);
  assert.deepEqual(plan.track, {
    track: 'production',
    releases: [{ name: '1.8.1 (41)', versionCodes: ['41'], status: 'draft', releaseNotes: [{ language: 'es-419', text: 'N' }] }],
  });
});

test('planPlay reuses a draft of the same version code and leaves a completed one alone', () => {
  const draft = { name: '1.8.1 (41)', versionCodes: ['41'], status: 'draft' };
  const again = planPlay({ releases: [live, draft] }, { versionCode: '41', version: '1.8.1', status: 'completed', notes: 'N' });
  assert.equal(again.upload, false);
  assert.equal(again.commit, true);
  assert.equal(again.track.releases[0].status, 'completed');
  const done = planPlay({ releases: [{ ...draft, status: 'completed' }] }, { versionCode: '41', version: '1.8.1', status: 'completed', notes: 'N' });
  assert.deepEqual([done.upload, done.commit, done.outcome], [false, false, 'already']);
});

test('planPlay stops on a staged or halted release of the same version code', () => {
  const staged = { name: '1.8.1 (41)', versionCodes: ['41'], status: 'inProgress' };
  const plan = planPlay({ releases: [staged] }, { versionCode: '41', version: '1.8.1', status: 'completed', notes: 'N' });
  assert.deepEqual([plan.commit, plan.outcome], [false, 'stopped']);
});

test('planPlay never replaces a staged or halted rollout of another version code', () => {
  for (const status of ['inProgress', 'halted']) {
    const other = { name: '1.8.0 (40)', versionCodes: ['40'], status, userFraction: 0.2 };
    const plan = planPlay({ releases: [live, other] }, { versionCode: '41', version: '1.8.1', status: 'draft', notes: 'N' });
    assert.deepEqual([plan.upload, plan.commit, plan.outcome], [false, false, 'stopped'], status);
    assert.match(plan.reason, /1\.8\.0 \(40\)/);
  }
});

test('draft: token, edit, track, download, upload, track update, validate, commit', async () => {
  const { fetchImpl, calls } = fakeFetch(routes());
  const r = await publishAndroid({ ...args, play: play(fetchImpl), mode: 'draft', fetchImpl });
  assert.equal(r.outcome, 'draft');
  assert.deepEqual(steps(calls), [
    'POST https://oauth2.googleapis.com/token', 'POST /edits', 'GET /edits/E1/tracks/production', 'GET AAB',
    'POST UPLOAD/edits/E1/bundles', 'PUT /edits/E1/tracks/production', 'POST /edits/E1:validate', 'POST /edits/E1:commit',
  ]);
  const upload = calls.find((c) => c.url.startsWith(UPLOAD));
  assert.equal(new URL(upload.url).searchParams.get('uploadType'), 'media');
  assert.equal(upload.headers['Content-Type'], 'application/octet-stream');
  assert.equal(JSON.parse(calls.find((c) => c.method === 'PUT').body).releases[0].status, 'draft');
});

test('review sends the release as completed', async () => {
  const { fetchImpl, calls } = fakeFetch(routes());
  const r = await publishAndroid({ ...args, play: play(fetchImpl), mode: 'review', fetchImpl });
  assert.equal(r.outcome, 'submitted');
  assert.equal(JSON.parse(calls.find((c) => c.method === 'PUT').body).releases[0].status, 'completed');
});

test('check mode reads the track and deletes the edit', async () => {
  const { fetchImpl, calls } = fakeFetch(routes());
  const r = await publishAndroid({ ...args, play: play(fetchImpl), mode: 'check', fetchImpl });
  assert.equal(r.outcome, 'checked');
  assert.deepEqual(steps(calls).slice(1), ['POST /edits', 'GET /edits/E1/tracks/production', 'DELETE /edits/E1']);
});

test('a version code Play does not confirm fails and deletes the edit, with no commit', async () => {
  const { fetchImpl, calls } = fakeFetch(routes({ [`POST ${UPLOAD}/edits/E1/bundles`]: { json: { versionCode: 99 } } }));
  await assert.rejects(publishAndroid({ ...args, play: play(fetchImpl), mode: 'draft', fetchImpl }), /99.*41/);
  assert.ok(!steps(calls).includes('POST /edits/E1:commit'));
  assert.ok(steps(calls).includes('DELETE /edits/E1'));
});

test('an already completed version code commits nothing', async () => {
  const { fetchImpl, calls } = fakeFetch(routes({
    [`GET ${API}/edits/E1/tracks/production`]: { json: { track: 'production', releases: [{ name: '1.8.1 (41)', versionCodes: ['41'], status: 'completed' }] } },
  }));
  const r = await publishAndroid({ ...args, play: play(fetchImpl), mode: 'review', fetchImpl });
  assert.equal(r.outcome, 'already');
  assert.ok(!steps(calls).some((s) => s.includes(':commit') || s.includes('UPLOAD')));
});

test('a commit refused after a rejection asks for the console', async () => {
  const { fetchImpl } = fakeFetch(routes({
    [`POST ${API}/edits/E1:commit`]: { status: 400, json: { error: { message: 'Changes cannot be sent for review automatically. Please set the query parameter changesNotSentForReview to true.' } } },
  }));
  await assert.rejects(publishAndroid({ ...args, play: play(fetchImpl), mode: 'review', fetchImpl }), /Play Console/);
});

test('the upload is a POST and is not retried on 503', async () => {
  const { fetchImpl, calls } = fakeFetch(routes({ [`POST ${UPLOAD}/edits/E1/bundles`]: { status: 503, text: 'busy' } }));
  await assert.rejects(publishAndroid({ ...args, play: play(fetchImpl), mode: 'draft', fetchImpl }));
  assert.equal(calls.filter((c) => c.url.startsWith(UPLOAD)).length, 1);
});

test('a badly pasted service account key never shows up in the error', () => {
  // Low-entropy on purpose: the secret scanner (gitleaks) flags anything that looks like a key.
  const pasted = '{"private_key": PASTED HALF OF A KEY';
  assert.throws(() => parseServiceAccount(pasted), (err) => !err.message.includes('PASTED') && /not valid JSON/.test(err.message));
  assert.throws(() => parseServiceAccount('{"client_email":"x"}'), /no private_key/);
  assert.throws(() => parseServiceAccount(''), /must be set/);
  assert.equal(parseServiceAccount(JSON.stringify(sa)).client_email, sa.client_email);
});
