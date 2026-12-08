import assert from 'node:assert/strict';
import test from 'node:test';
import { publicCommunityEnvironment, publicCommunityPaths, publicCommunitySites } from '@openkylin/contracts';
import { compileJourney } from '../dist/journeys/compiler.js';

const selected = publicCommunitySites['public-home'];
const approvedPath = selected.paths[0];
const id = 'b03499c6-fc44-4391-b9db-7a13bf1ca0a3';
const slug = 'public-policy-test';
const context = () => ({
  environment: { id, slug: publicCommunityEnvironment, enabled: true, kind: 'STAGING', revisionId: id,
    variables: {}, credentialRefs: {}, defaults: {}, siteOrigins: { [id]: selected.origin } },
  sites: [{ id, enabled: true, slug: 'public-home', allowedReadPaths: [approvedPath, '/unregistered'], rateLimitPerSec: 5 }],
  defaults: { stepTimeoutMs: 5000, runTimeoutMs: 30000, maxRetries: 3, maxConcurrent: 3, rateLimitPerSec: 9, visualThresholdBps: 100 },
  fixtureOrigins: ['http://127.0.0.1:4175'],
  overrides: { rateLimitPerSec: 8, maxConcurrent: 3, maxRetries: 2 },
});
const source = (path = approvedPath, expectedText = 'openKylin') => ({ format: 'json', source: JSON.stringify({
  schemaVersion: '1.0.0', meta: { id: slug, name: '公开只读规则', persona: '社区小白', readOnly: true }, allowedSites: ['public-home'],
  steps: [
    { id: 'open', name: '打开官网', siteId: 'public-home', action: 'goto', path, maxRetries: 2 },
    { id: 'title', name: '核对标题', siteId: 'public-home', action: 'assertTitle', expectedText, match: 'contains', maxRetries: 1 },
  ],
}) });

test('the public community profile defaults to disabled and constrains every accepted navigation', () => {
  const prior = process.env.COMMUNITY_PUBLIC_ENABLED;
  try {
    delete process.env.COMMUNITY_PUBLIC_ENABLED;
    const hasIssue = (code, input = source(), env = context()) => {
      const { plan, validation } = compileJourney(input, slug, env);
      assert.equal(plan, undefined);
      assert.ok(validation.diagnostics.some((entry) => entry.code === code), JSON.stringify(validation));
    };
    hasIssue('COMMUNITY_PUBLIC_DISABLED');
    process.env.COMMUNITY_PUBLIC_ENABLED = '1';
    assert.deepEqual(publicCommunityPaths('__proto__', selected.origin), []);
    assert.deepEqual(publicCommunityPaths('public-home', 'https://example.com'), []);
    const clean = compileJourney(source(), slug, context());
    assert.equal(clean.validation.valid, true, JSON.stringify(clean.validation));
    const ciProfile = context();
    ciProfile.environment.slug = 'community-ci';
    assert.equal(compileJourney(source(), slug, ciProfile).validation.valid, true);
    ciProfile.environment.credentialRefs = { SESSION: 'private' };
    hasIssue('COMMUNITY_PUBLIC_DISABLED', source(), ciProfile);
    assert.deepEqual(clean.plan.sitePolicies[id].paths, [approvedPath, '/unregistered'].sort());
    assert.equal(clean.plan.sitePolicies[id].rateLimitPerSec, 1);
    assert.deepEqual(clean.plan.steps.map(({ maxRetries }) => maxRetries), [2, 2]);
    assert.equal(clean.plan.executionOptions.maxConcurrent, 1);
    assert.equal(clean.plan.executionOptions.rateLimitPerSec, 1);
    assert.equal(clean.plan.executionOptions.maxRetries, 2);
    assert.equal(clean.plan.steps[1].expectedText, 'openKylin');
    const shared = context();
    const sigId = 'b03499c6-fc44-4391-b9db-7a13bf1ca0a4';
    const sig = publicCommunitySites['public-sig'];
    shared.sites.push({ id: sigId, enabled: true, slug: 'public-sig', allowedReadPaths: [...sig.paths], rateLimitPerSec: 5 });
    shared.environment.siteOrigins[sigId] = sig.origin;
    const sharedSource = JSON.parse(source().source);
    sharedSource.allowedSites.push('public-sig');
    sharedSource.steps.push({ id: 'sig-open', name: '打开 SIG 平台', siteId: 'public-sig', action: 'goto', path: sig.paths[0] });
    const sharedResult = compileJourney({ format: 'json', source: JSON.stringify(sharedSource) }, slug, shared);
    assert.equal(sharedResult.validation.valid, true, JSON.stringify(sharedResult.validation));
    assert.equal(Object.keys(sharedResult.plan.sitePolicies).length, 2);
    assert.equal(sharedResult.plan.steps[2].siteId, sigId);
    assert.equal(compileJourney(source('/unregistered'), slug, context()).validation.valid, true);
    hasIssue('PATH_NOT_APPROVED', source('/not-configured'));
    hasIssue('INVALID_STEP', source('/%2e%2e/private'));
    hasIssue('INVALID_PATH', source('/../private'));
    hasIssue('MISSING_VARIABLE', source(approvedPath, '${PAGE_TITLE}'));
    for (const changes of [{ variables: { PAGE_TITLE: 'example' } }, { credentialRefs: { SESSION: 'private' } }, { kind: 'PRODUCTION' }]) {
      const env = context();
      Object.assign(env.environment, changes);
      hasIssue('COMMUNITY_PUBLIC_DISABLED', source(), env);
    }
    const env = context();
    env.environment.siteOrigins[id] = publicCommunitySites['public-forum'].origin;
    hasIssue('SITE_NOT_APPROVED', source(), env);
    env.environment.slug = 'staging';
    env.environment.siteOrigins[id] = selected.origin;
    hasIssue('SITE_NOT_APPROVED', source(), env);
  } finally {
    if (prior === undefined) delete process.env.COMMUNITY_PUBLIC_ENABLED;
    else process.env.COMMUNITY_PUBLIC_ENABLED = prior;
  }
});
