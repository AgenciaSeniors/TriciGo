import { test } from 'node:test';
import assert from 'node:assert/strict';
import { request, HttpError } from '../lib/http.mjs';
import { fakeFetch } from './fake-fetch.mjs';

const noSleep = async () => {};

test('request parses JSON and returns null on an empty body', async () => {
  const { fetchImpl } = fakeFetch({
    'GET https://x/a': { json: { ok: 1 } },
    'DELETE https://x/b': { status: 204, text: '' },
  });
  assert.deepEqual(await request('https://x/a', { fetchImpl }), { ok: 1 });
  assert.equal(await request('https://x/b', { method: 'DELETE', fetchImpl }), null);
});

test('a GET is retried on 503 and succeeds', async () => {
  let n = 0;
  const { fetchImpl, calls } = fakeFetch({
    'GET https://x/a': () => (++n < 3 ? { status: 503, text: 'busy' } : { json: { ok: 1 } }),
  });
  assert.deepEqual(await request('https://x/a', { fetchImpl, sleep: noSleep }), { ok: 1 });
  assert.equal(calls.length, 3);
});

test('a GET stops after 4 tries', async () => {
  const { fetchImpl, calls } = fakeFetch({ 'GET https://x/a': { status: 429, text: 'slow down' } });
  await assert.rejects(request('https://x/a', { fetchImpl, sleep: noSleep }), (e) => e instanceof HttpError && e.status === 429);
  assert.equal(calls.length, 4);
});

test('a POST is never retried, not even on 503', async () => {
  const { fetchImpl, calls } = fakeFetch({ 'POST https://x/a': { status: 503, text: 'busy' } });
  await assert.rejects(request('https://x/a', { method: 'POST', fetchImpl, sleep: noSleep }), HttpError);
  assert.equal(calls.length, 1);
});

test('a POST marked safe is retried', async () => {
  let n = 0;
  const { fetchImpl, calls } = fakeFetch({
    'POST https://x/a': () => (++n < 2 ? { status: 500, text: 'oops' } : { json: { id: 'e1' } }),
  });
  assert.deepEqual(await request('https://x/a', { method: 'POST', safeToRetry: true, fetchImpl, sleep: noSleep }), { id: 'e1' });
  assert.equal(calls.length, 2);
});

test('a 4xx is never retried and its body is in the error', async () => {
  const { fetchImpl, calls } = fakeFetch({ 'GET https://x/a': { status: 409, json: { errors: [{ code: 'STATE_ERROR' }] } } });
  await assert.rejects(request('https://x/a', { fetchImpl, sleep: noSleep }), /409.*STATE_ERROR/);
  assert.equal(calls.length, 1);
});

test('a network error on a GET is retried', async () => {
  let n = 0;
  const { fetchImpl, calls } = fakeFetch({
    'GET https://x/a': () => {
      if (++n < 2) throw new TypeError('fetch failed');
      return { json: { ok: 1 } };
    },
  });
  assert.deepEqual(await request('https://x/a', { fetchImpl, sleep: noSleep }), { ok: 1 });
  assert.equal(calls.length, 2);
});
