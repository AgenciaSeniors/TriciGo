import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isReleaseRef, selectLegs, commonVersion } from '../preflight.mjs';

test('only master and release/* may publish', () => {
  assert.ok(isReleaseRef('refs/heads/master'));
  assert.ok(isReleaseRef('refs/heads/release/1.8.1'));
  assert.ok(!isReleaseRef('refs/heads/claude/release-1.8.1'));
  assert.ok(!isReleaseRef('refs/pull/1257/merge'));
  assert.ok(!isReleaseRef('refs/tags/release/1.8.1'));
  assert.ok(!isReleaseRef('refs/heads/master-old'));
});

test('selectLegs expands both apps and all platforms', () => {
  assert.deepEqual(selectLegs('both', 'all'), [
    { app: 'client', platform: 'ios' },
    { app: 'client', platform: 'android' },
    { app: 'driver', platform: 'ios' },
    { app: 'driver', platform: 'android' },
  ]);
  assert.deepEqual(selectLegs('driver', 'ios'), [{ app: 'driver', platform: 'ios' }]);
  assert.throws(() => selectLegs('web', 'all'), /app/);
  assert.throws(() => selectLegs('both', 'windows'), /platform/);
});

test('commonVersion requires the same expo.version in every app', () => {
  assert.equal(commonVersion({ client: '1.8.1', driver: '1.8.1' }), '1.8.1');
  assert.throws(() => commonVersion({ client: '1.8.1', driver: '1.8.0' }), /client 1\.8\.1, driver 1\.8\.0/);
  assert.throws(() => commonVersion({ client: '1.8', driver: '1.8' }), /x\.y\.z/);
});
