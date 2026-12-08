import assert from 'node:assert/strict';
import { hostname, release } from 'node:os';

const expected = process.env.W1316_EXPECT_NODE_ARCH ?? 'riscv64';
assert.equal(process.arch, expected, 'Run the check with the target architecture Node.js binary');
if (expected === 'riscv64') assert.equal(process.platform, 'linux');
const api = new URL(process.env.W1112_TEST_API_URL ?? 'http://127.0.0.1:' + (process.env.API_PORT ?? 4300));
assert.ok(['localhost', '127.0.0.1', '[::1]'].includes(api.hostname), 'Check the local control plane');
const read = async (path) => {
  const response = await fetch(new URL('/api/v1' + path, api), { signal: AbortSignal.timeout(6000) });
  assert.equal(response.status, 200, path);
  return (await response.json()).data;
};
const live = await read('/health/live');
const ready = await read('/health/ready');
assert.ok(live);
assert.equal(ready.status, 'ready');
assert.deepEqual(ready.dependencies, { postgres: 'up', redis: 'up', minio: 'up' });
console.log(JSON.stringify({ verifiedAt: new Date().toISOString(), platform: process.platform, arch: process.arch,
  kernel: release(), nodeVersion: process.version, hostname: hostname(), dependencies: ready.dependencies }));
