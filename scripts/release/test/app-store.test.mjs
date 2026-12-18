import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import { createAsc, publishIos, findBuild } from '../app-store.mjs';
import { fakeFetch } from './fake-fetch.mjs';

const API = 'https://api.appstoreconnect.apple.com';
const pem = generateKeyPairSync('ec', { namedCurve: 'P-256' }).privateKey.export({ type: 'pkcs8', format: 'pem' });
const base = { appId: 'APP1', version: '1.8.1', buildNumber: '45', notes: 'Novedades', sleep: async () => {}, log: () => {} };
const asc = (fetchImpl) => createAsc({ keyId: 'K', issuerId: 'I', privateKeyPem: pem, fetchImpl, sleep: async () => {} });

const released = { id: 'v180', attributes: { versionString: '1.8.0', appVersionState: 'READY_FOR_DISTRIBUTION' } };
// fakeFetch serializes only the `json` field, so the build list goes inside it.
const buildRow = (state) => ({ json: { data: [{ id: 'B45', attributes: { processingState: state } }] } });
const routes = (over = {}) => ({
  [`GET ${API}/v1/builds`]: buildRow('VALID'),
  [`GET ${API}/v1/apps/APP1/appStoreVersions`]: { json: { data: [released] } },
  [`POST ${API}/v1/appStoreVersions`]: { status: 201, json: { data: { id: 'v181', attributes: { versionString: '1.8.1', appVersionState: 'PREPARE_FOR_SUBMISSION' } } } },
  [`GET ${API}/v1/appStoreVersions/v181/appStoreVersionLocalizations`]: { json: { data: [{ id: 'L1', attributes: { locale: 'es-ES', whatsNew: null } }] } },
  [`PATCH ${API}/v1/appStoreVersionLocalizations/L1`]: { json: { data: {} } },
  [`GET ${API}/v1/apps/APP1/appInfos`]: { json: { data: [{ id: 'I1', attributes: { state: 'READY_FOR_DISTRIBUTION' } }, { id: 'I2', attributes: { state: 'PREPARE_FOR_SUBMISSION' } }] } },
  [`GET ${API}/v1/appInfos/I2/ageRatingDeclaration`]: { json: { data: { attributes: { socialMedia: false, kidsAgeBand: null } } } },
  [`GET ${API}/v1/reviewSubmissions`]: { json: { data: [] } },
  [`POST ${API}/v1/reviewSubmissions`]: { status: 201, json: { data: { id: 'S1' } } },
  [`POST ${API}/v1/reviewSubmissionItems`]: { status: 201, json: { data: { id: 'SI1' } } },
  [`PATCH ${API}/v1/reviewSubmissions/S1`]: { json: { data: { id: 'S1', attributes: { state: 'WAITING_FOR_REVIEW' } } } },
  ...over,
});
const writes = (calls) => calls.filter((c) => c.method !== 'GET').map((c) => `${c.method} ${c.url.replace(API, '')}`);

test('check mode only reads', async () => {
  const { fetchImpl, calls } = fakeFetch(routes());
  const r = await publishIos({ ...base, asc: asc(fetchImpl), mode: 'check' });
  assert.equal(r.outcome, 'checked');
  assert.deepEqual(writes(calls), []);
});

test('draft creates the version with the build and sets the notes, without a submission', async () => {
  const { fetchImpl, calls } = fakeFetch(routes());
  const r = await publishIos({ ...base, asc: asc(fetchImpl), mode: 'draft' });
  assert.equal(r.outcome, 'draft');
  assert.deepEqual(writes(calls), ['POST /v1/appStoreVersions', 'PATCH /v1/appStoreVersionLocalizations/L1']);
  const created = JSON.parse(calls.find((c) => c.method === 'POST').body);
  assert.equal(created.data.attributes.releaseType, 'AFTER_APPROVAL');
  assert.deepEqual(created.data.relationships.build.data, { type: 'builds', id: 'B45' });
  assert.equal(JSON.parse(calls.find((c) => c.method === 'PATCH').body).data.attributes.whatsNew, 'Novedades');
});

test('review submits in order: submission, item, submitted', async () => {
  const { fetchImpl, calls } = fakeFetch(routes());
  const r = await publishIos({ ...base, asc: asc(fetchImpl), mode: 'review' });
  assert.equal(r.outcome, 'submitted');
  assert.deepEqual(writes(calls).slice(2), ['POST /v1/reviewSubmissions', 'POST /v1/reviewSubmissionItems', 'PATCH /v1/reviewSubmissions/S1']);
});

test('review with an open submission leaves a draft and creates no submission', async () => {
  const { fetchImpl, calls } = fakeFetch(routes({
    [`GET ${API}/v1/reviewSubmissions`]: { json: { data: [{ id: 'OLD', attributes: { state: 'UNRESOLVED_ISSUES' } }] } },
  }));
  const r = await publishIos({ ...base, asc: asc(fetchImpl), mode: 'review' });
  assert.equal(r.outcome, 'left-draft');
  assert.match(r.reason, /OLD is UNRESOLVED_ISSUES/);
  assert.ok(!writes(calls).includes('POST /v1/reviewSubmissions'));
});

test('the 409 "not ready" on submit is not retried', async () => {
  const { fetchImpl, calls } = fakeFetch(routes({
    [`PATCH ${API}/v1/reviewSubmissions/S1`]: { status: 409, json: { errors: [{ detail: 'Version is not ready to be submitted yet, please try again later' }] } },
  }));
  await assert.rejects(publishIos({ ...base, asc: asc(fetchImpl), mode: 'review' }), /do not retry/);
  assert.equal(calls.filter((c) => c.method === 'PATCH' && c.url.endsWith('/S1')).length, 1);
});

test('a 5xx on submit is not retried and says the version may already be submitted', async () => {
  const { fetchImpl, calls } = fakeFetch(routes({
    [`PATCH ${API}/v1/reviewSubmissions/S1`]: { status: 502, text: 'Bad Gateway' },
  }));
  await assert.rejects(publishIos({ ...base, asc: asc(fetchImpl), mode: 'review' }), /may already be submitted \(review submission S1\)/);
  assert.equal(calls.filter((c) => c.method === 'PATCH' && c.url.endsWith('/S1')).length, 1);
});

test('a failed item leaves a clear message about the empty submission', async () => {
  const { fetchImpl } = fakeFetch(routes({
    [`POST ${API}/v1/reviewSubmissionItems`]: { status: 409, json: { errors: [{ code: 'ITEM_PART_OF_ANOTHER_SUBMISSION' }] } },
  }));
  await assert.rejects(publishIos({ ...base, asc: asc(fetchImpl), mode: 'review' }), /empty review submission S1/);
});

test('an existing editable version gets this build and the notes', async () => {
  const draft = { id: 'v181', attributes: { versionString: '1.8.1', appVersionState: 'PREPARE_FOR_SUBMISSION' } };
  const { fetchImpl, calls } = fakeFetch(routes({
    [`GET ${API}/v1/apps/APP1/appStoreVersions`]: { json: { data: [released, draft] } },
    [`PATCH ${API}/v1/appStoreVersions/v181/relationships/build`]: { status: 204, text: '' },
  }));
  const r = await publishIos({ ...base, asc: asc(fetchImpl), mode: 'draft' });
  assert.equal(r.outcome, 'draft');
  assert.deepEqual(writes(calls), ['PATCH /v1/appStoreVersions/v181/relationships/build', 'PATCH /v1/appStoreVersionLocalizations/L1']);
});

test('a DEVELOPER_REJECTED version gets the build and notes but is never submitted from here', async () => {
  const canceled = { id: 'v181', attributes: { versionString: '1.8.1', appVersionState: 'DEVELOPER_REJECTED' } };
  const { fetchImpl, calls } = fakeFetch(routes({
    [`GET ${API}/v1/apps/APP1/appStoreVersions`]: { json: { data: [released, canceled] } },
    [`PATCH ${API}/v1/appStoreVersions/v181/relationships/build`]: { status: 204, text: '' },
  }));
  const r = await publishIos({ ...base, asc: asc(fetchImpl), mode: 'review' });
  assert.equal(r.outcome, 'left-draft');
  assert.match(r.reason, /DEVELOPER_REJECTED/);
  assert.deepEqual(writes(calls), ['PATCH /v1/appStoreVersions/v181/relationships/build', 'PATCH /v1/appStoreVersionLocalizations/L1']);
});

test('a version already waiting for review stops without writing', async () => {
  const waiting = { id: 'v181', attributes: { versionString: '1.8.1', appVersionState: 'WAITING_FOR_REVIEW' } };
  const { fetchImpl, calls } = fakeFetch(routes({ [`GET ${API}/v1/apps/APP1/appStoreVersions`]: { json: { data: [released, waiting] } } }));
  const r = await publishIos({ ...base, asc: asc(fetchImpl), mode: 'review' });
  assert.equal(r.outcome, 'stopped');
  assert.deepEqual(writes(calls), []);
});

test('the build wait polls until VALID and fails on INVALID', async () => {
  let n = 0;
  const { fetchImpl } = fakeFetch(routes({ [`GET ${API}/v1/builds`]: () => (++n < 3 ? { json: { data: [] } } : buildRow('VALID')) }));
  assert.equal((await publishIos({ ...base, asc: asc(fetchImpl), mode: 'draft' })).outcome, 'draft');
  const bad = fakeFetch(routes({ [`GET ${API}/v1/builds`]: buildRow('INVALID') }));
  await assert.rejects(publishIos({ ...base, asc: asc(bad.fetchImpl), mode: 'draft' }), /INVALID/);
});

test('findBuild filters by app, build number and version', async () => {
  const { fetchImpl, calls } = fakeFetch({ [`GET ${API}/v1/builds`]: buildRow('PROCESSING') });
  const b = await findBuild(asc(fetchImpl), { appId: 'APP1', version: '1.8.1', buildNumber: '45' });
  assert.equal(b.id, 'B45');
  const url = new URL(calls[0].url);
  assert.equal(url.searchParams.get('filter[app]'), 'APP1');
  assert.equal(url.searchParams.get('filter[version]'), '45');
  assert.equal(url.searchParams.get('filter[preReleaseVersion.version]'), '1.8.1');
});
