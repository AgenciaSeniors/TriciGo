import { test } from 'node:test';
import assert from 'node:assert/strict';
import { decideVersion, missingAgeRatingFields, reviewBlockers, editableAppInfo } from '../lib/app-store-decide.mjs';

const v = (versionString, state, id = `v-${versionString}`) => ({
  id, type: 'appStoreVersions', attributes: { versionString, appVersionState: state, appStoreState: state },
});

test('no version and nothing in flight: create', () => {
  assert.deepEqual(decideVersion([v('1.8.0', 'READY_FOR_DISTRIBUTION')], '1.8.1'), { action: 'create' });
});

test('an editable version of this string is updated', () => {
  for (const state of ['PREPARE_FOR_SUBMISSION', 'DEVELOPER_REJECTED']) {
    const d = decideVersion([v('1.8.0', 'READY_FOR_DISTRIBUTION'), v('1.8.1', state)], '1.8.1');
    assert.equal(d.action, 'update', state);
    assert.equal(d.version.id, 'v-1.8.1');
  }
});

test('a version waiting for or in review is never touched', () => {
  for (const state of ['READY_FOR_REVIEW', 'WAITING_FOR_REVIEW', 'IN_REVIEW', 'PENDING_DEVELOPER_RELEASE', 'PROCESSING_FOR_DISTRIBUTION']) {
    const d = decideVersion([v('1.8.1', state)], '1.8.1');
    assert.equal(d.action, 'stop', state);
    assert.match(d.reason, new RegExp(state));
  }
});

test('incident 2026-09-09: a rejected version stops and points to the console', () => {
  for (const state of ['REJECTED', 'METADATA_REJECTED', 'INVALID_BINARY']) {
    const d = decideVersion([v('1.8.1', state)], '1.8.1');
    assert.equal(d.action, 'stop');
    assert.match(d.reason, /rejected submission/);
  }
});

test('an already released version stops', () => {
  assert.equal(decideVersion([v('1.8.1', 'READY_FOR_DISTRIBUTION')], '1.8.1').action, 'stop');
});

test('another version still in flight stops, whether or not this one exists', () => {
  assert.match(decideVersion([v('1.8.0', 'WAITING_FOR_REVIEW')], '1.8.1').reason, /1\.8\.0 is WAITING_FOR_REVIEW/);
  assert.equal(decideVersion([v('1.8.0', 'PREPARE_FOR_SUBMISSION'), v('1.8.1', 'PREPARE_FOR_SUBMISSION')], '1.8.1').action, 'stop');
});

test('the deprecated appStoreState is read when appVersionState is missing', () => {
  const old = { id: 'x', attributes: { versionString: '1.8.1', appStoreState: 'IN_REVIEW' } };
  assert.equal(decideVersion([old], '1.8.1').action, 'stop');
});

test('an unknown state stops instead of guessing', () => {
  assert.match(decideVersion([v('1.8.1', 'SOMETHING_NEW')], '1.8.1').reason, /unknown state SOMETHING_NEW/);
});

test('the three known optional age rating fields may be null; any other null blocks', () => {
  assert.deepEqual(
    missingAgeRatingFields({ violenceCartoonOrFantasy: 'NONE', kidsAgeBand: null, gracRatingClassificationNumber: null, developerAgeRatingInfoUrl: null }),
    [],
  );
  assert.deepEqual(missingAgeRatingFields({ socialMedia: null, kidsAgeBand: null }), ['socialMedia']);
});

test('editableAppInfo skips the live app info', () => {
  const infos = [
    { id: 'live', attributes: { state: 'READY_FOR_DISTRIBUTION' } },
    { id: 'next', attributes: { state: 'PREPARE_FOR_SUBMISSION' } },
  ];
  assert.equal(editableAppInfo(infos).id, 'next');
  assert.equal(editableAppInfo([infos[0]]), null);
});

const ready = {
  versionState: 'PREPARE_FOR_SUBMISSION', buildState: 'VALID', buildAttached: true, notesSet: true,
  missingAge: [], openSubmissions: [], appInfoFound: true,
};

test('reviewBlockers lists every missing condition, incident 2026-09-09 included', () => {
  assert.deepEqual(reviewBlockers(ready), []);
  const blockers = reviewBlockers({
    ...ready, buildState: 'PROCESSING', buildAttached: false, notesSet: false, missingAge: ['socialMedia'],
    openSubmissions: [{ id: 's1', attributes: { state: 'UNRESOLVED_ISSUES' } }],
  });
  assert.equal(blockers.length, 5);
  assert.match(blockers.join(' | '), /s1 is UNRESOLVED_ISSUES/);
});

test('only a version in PREPARE_FOR_SUBMISSION is sent to review from here', () => {
  const blockers = reviewBlockers({ ...ready, versionState: 'DEVELOPER_REJECTED' });
  assert.equal(blockers.length, 1);
  assert.match(blockers[0], /DEVELOPER_REJECTED/);
});
