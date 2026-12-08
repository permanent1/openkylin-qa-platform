import assert from 'node:assert/strict';
import test from 'node:test';
import { buildApp } from '../dist/app.js';

const available = async () => {};

test('liveness remains up without calling any dependency', async (context) => {
  const probe = context.mock.fn(async () => { throw new Error('dependency error'); });
  const app = await buildApp({ probes: { postgres: probe, redis: probe, minio: probe } });
  context.after(() => app.close());
  const response = await app.inject('/api/v1/health/live');
  assert.equal(response.statusCode, 200);
  assert.equal(response.headers['cache-control'], 'no-store');
  assert.deepEqual(response.json(), { data: { status: 'alive' } });
  assert.equal(probe.mock.callCount(), 0);
});

test('readiness succeeds and advertises its contract', async (context) => {
  const app = await buildApp({ probes: { postgres: available, redis: available, minio: available } });
  context.after(() => app.close());
  const response = await app.inject('/api/v1/health/ready');
  assert.equal(response.statusCode, 200);
  assert.deepEqual(response.json(), { data: { status: 'ready', dependencies: { postgres: 'up', redis: 'up', minio: 'up' } } });
  const specification = (await app.inject('/api/v1/openapi.json')).json();
  assert.ok(specification.paths['/api/v1/health/live'].get.responses['200']);
  assert.ok(specification.paths['/api/v1/health/ready'].get.responses['503']);
  const missing = await app.inject('/api/v1/unknown');
  assert.equal(missing.statusCode, 404);
  assert.equal(missing.json().error.code, 'NOT_FOUND');
});

test('a dependency failure returns 503 without disclosing underlying errors', async (context) => {
  const app = await buildApp({ probes: {
    postgres: available,
    redis: async () => { throw new Error('private redis details'); },
    minio: available,
  } });
  context.after(() => app.close());
  const response = await app.inject('/api/v1/health/ready');
  assert.equal(response.statusCode, 503);
  assert.ok(response.json().error.requestId);
  assert.equal(response.json().error.code, 'DEPENDENCIES_NOT_READY');
  assert.deepEqual(response.json().error.details.dependencies, { postgres: 'up', redis: 'down', minio: 'up' });
  assert.doesNotMatch(response.body, /private redis details/);
});
