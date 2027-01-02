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

const reviewersRule = { type: 'required_reviewers', reviewers: [{ type: 'User', reviewer: { login: 'owner' } }] };
const protectedEnv = { protection_rules: [reviewersRule], deployment_branch_policy: { protected_branches: false, custom_branch_policies: true } };
const goodPolicies = [{ name: 'master', type: 'branch' }, { name: 'release/*', type: 'branch' }];

test('the stores environment must exist, have a reviewer and accept only master and release/*', async () => {
  const { environmentProblems } = await import('../preflight.mjs');
  assert.deepEqual(environmentProblems(protectedEnv, goodPolicies), []);
  assert.match(environmentProblems(null, [])[0], /does not exist/);
  assert.match(environmentProblems({ ...protectedEnv, protection_rules: [] }, goodPolicies)[0], /no required reviewer/);
  assert.match(environmentProblems({ ...protectedEnv, deployment_branch_policy: null }, [])[0], /only selected branches/);
  assert.match(
    environmentProblems({ ...protectedEnv, deployment_branch_policy: { protected_branches: true, custom_branch_policies: false } }, [])[0],
    /only selected branches/,
  );
  assert.match(environmentProblems(protectedEnv, [...goodPolicies, { name: '*', type: 'branch' }])[0], /pattern "\*"/);
  assert.match(environmentProblems(protectedEnv, [{ name: 'release/*', type: 'tag' }])[0], /tag pattern/);
});
