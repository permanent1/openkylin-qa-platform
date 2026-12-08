import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdir, open, readdir, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { Client } from 'pg';
import { reportCoverage } from './verify-coverage.mjs';

const options = new Set(process.argv.slice(2));
assert.ok([...options].every((arg) => ['--public', '--coverage', '--strict-coverage', '--a1', '--a2','--a3'].includes(arg)), 'Unknown verification option');
const a1 = options.has('--a1');
const a2 = options.has('--a2');
const a3 = options.has('--a3');
const publicRun = options.has('--public');
const coverage = options.has('--coverage') || options.has('--strict-coverage');
const strict = options.has('--strict-coverage');
const identifier = 'w1316_' + Date.now().toString(36) + '_' + process.pid;
const output = resolve(process.env.W1316_RESULT_DIR ?? 'test-results/w13-w16', identifier);
const rawDir = join(output, 'raw-coverage');
const database = new URL(process.env.DATABASE_URL);
assert.ok(['127.0.0.1', 'localhost', '[::1]'].includes(database.hostname), 'Verification requires a local development database');
assert.equal(process.env.AUTH_MODE, 'development', 'Verification requires development authentication');
const apiPort = process.env.W1316_API_PORT ?? '4332';
const webPort = process.env.W1316_WEB_PORT ?? '5187';
const api = new URL('http://127.0.0.1:' + apiPort);
const web = new URL('http://127.0.0.1:' + webPort);
const arch = { x64: 'x86_64', arm64: 'arm64', riscv64: 'riscv64' }[process.arch];
assert.ok(arch && arch !== 'riscv64', 'Use verify:control-plane with a separate supported browser worker on RISC-V64');

await mkdir(output, { recursive: true });
if (coverage) await mkdir(rawDir);
const db = new Client({ connectionString: database.href });
await db.connect();
try {
  await db.query(`CREATE SCHEMA ${identifier}`);
} finally {
  await db.end();
}
database.searchParams.set('options', '-c search_path=' + identifier);
const env = {
  ...process.env, DATABASE_URL: database.href, JOURNEY_QUEUE_PREFIX: identifier,
  S3_BUCKET: identifier.replaceAll('_', '-'), API_HOST: api.hostname, API_PORT: apiPort, APP_ORIGIN: web.origin,
  COMMUNITY_PUBLIC_ENABLED: publicRun ? '1' : '0', W1316_COMMUNITY_PROFILE: publicRun ? 'public' : 'controlled',
  W1316_MATRIX: 'full', W1316_RUNNER_ARCH: arch, W1316_RESULT_DIR: output,
};
for (const phase of ['W34', 'W56', 'W78', 'W910', 'W1112']) {
  env[phase + '_TEST_API_URL'] = api.origin;
  env[phase + '_TEST_WEB_URL'] = web.origin;
}
if (coverage) {
  env.NODE_V8_COVERAGE = rawDir;
  env.W1316_BROWSER_COVERAGE = join(output, 'browser-coverage');
  await mkdir(env.W1316_BROWSER_COVERAGE);
}
const processes = [];
const status = {};

async function run(label, args, required = true, extraEnv = {}) {
  const child = spawn(process.execPath, args, { env: { ...env, ...extraEnv }, stdio: 'inherit' });
  const [code, signal] = await once(child, 'exit');
  status[label] = { code, signal };
  if (required && code !== 0) throw new Error(label + ' failed');
}

async function start(name, entry, args = [], cwd = process.cwd()) {
  const log = await open(join(output, name + '.log'), 'w');
  try {
    const child = spawn(process.execPath, [resolve('scripts/verify-service.mjs'), resolve(entry), ...args], {
      cwd, env, stdio: ['ignore', log.fd, log.fd, 'ipc'], windowsHide: true,
    });
    child.on('error', (error) => console.error(name, error.message));
    processes.push(child);
    return child;
  } finally {
    await log.close();
  }
}

async function waitForService(child, url) {
  for (let i = 0; i < 40 && child.exitCode === null; i++) {
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(1200) });
      if (response.ok && child.exitCode === null) return;
    } catch { /* Wait for the newly started service. */ }
    await delay(750);
  }
  throw new Error('Service did not become ready: ' + url + '. See logs in ' + output);
}

async function waitForRunner(child) {
  const client = new Client({ connectionString: env.DATABASE_URL });
  await client.connect();
  try {
    const browsers = publicRun ? ['chromium'] : ['chromium', 'firefox', 'webkit'];
    for (let i = 0; i < 45 && child.exitCode === null; i++) {
      const { rows } = await client.query('SELECT browsers FROM runner_capabilities WHERE arch=$1 AND expires_at>now()', [arch]);
      if (browsers.every((browser) => rows.some((entry) => entry.browsers.includes(browser)))) return;
      await delay(750);
    }
  } finally {
    await client.end();
  }
  throw new Error('Runner did not advertise the required browsers. See ' + join(output, 'runner.log'));
}

async function stop(child, capture) {
  if (child.exitCode !== null || child.signalCode !== null) return;
  if (capture && child.connected) {
    const captured = once(child, 'message');
    child.send('coverage', (error) => { if (error) console.error(error.message); });
    const result = await Promise.race([captured, delay(3000)]);
    if (result?.[0] !== 'coverage-ready') status.coverageFlush = { code: 1, signal: null };
  }
  const exited = once(child, 'exit');
  child.kill();
  await Promise.race([exited, delay(3000)]);
}

try {
  for (const origin of [api, web]) {
    const serving = await fetch(origin, { signal: AbortSignal.timeout(500) }).then(() => true, () => false);
    assert.ok(!serving, 'Verification port already serves HTTP: ' + origin.port);
  }
  await run('migrations', ['apps/api/dist/migrate.js']);
  await run('seed', ['apps/api/dist/seed.js', publicRun ? '--community-public-only' : '--community-journeys']);
  await run('storage', ['apps/api/dist/init-storage.js']);
  const apiProcess = await start('api', 'apps/api/dist/server.js');
  await waitForService(apiProcess, new URL('/api/v1/health/ready', api));
  const runnerProcess = await start('runner', 'apps/runner/dist/worker.js');
  const webProcess = await start('web', 'node_modules/vite/bin/vite.js', ['--port', webPort, '--strictPort'], resolve('apps/web'));
  await waitForService(webProcess, web);
  await waitForRunner(runnerProcess);
  await run('control-plane', ['scripts/verify-control-plane.mjs'], true, { W1316_EXPECT_NODE_ARCH: process.arch });
  if (!a1 && !a2 && !a3) await run('community', ['--test', 'apps/api/test/community-journeys.integration.mjs'], false);

  if (!publicRun) {
    const foundation = (await readdir('apps/api/test')).filter((file) => file.endsWith('.test.mjs')).map((file) => 'apps/api/test/' + file);
    await run('unit', ['--test', ...foundation, 'apps/runner/test/visual.test.mjs', 'apps/runner/test/readonly-assets.test.mjs'], false);
    const integration = a3 ? ['contributions'] : a2 ? ['pages'] : a1 ? ['monitoring','monitor-deletion'] : ['catalog', 'journeys', 'evidence', 'gates', 'dashboard','dashboard-latest', 'scheduling', 'monitoring','monitor-deletion','pages','contributions','run-deletion'];
    await run('api-regressions', ['--test', '--test-concurrency=1', ...integration.map((name) => 'apps/api/test/' + name + '.integration.mjs')],
      false, { W78_TEST_DATABASE_URL: env.DATABASE_URL, W78_TEST_REDIS_URL: env.REDIS_URL });
    const browser = (await readdir('apps/web/test')).filter((file) => file.endsWith('.browser.mjs') && (!a1 || ['monitoring.browser.mjs', 'public-run.browser.mjs'].includes(file)) && (!a2 || file==='pages.browser.mjs') && (!a3 || file==='contributions.browser.mjs')).map((file) => 'apps/web/test/' + file);
    const preload = coverage ? ['--import', './scripts/verify-browser-coverage.mjs'] : [];
    await run('browser-regressions', [...preload, '--test', '--test-concurrency=1', ...browser], false);
    if (coverage) {
      // Seeding validates and publishes definitions using local services only.
      await run('public-definitions', ['apps/api/dist/seed.js', '--community-public-only'], false, { COMMUNITY_PUBLIC_ENABLED: '1' });
    }
  }
} finally {
  await Promise.all(processes.map((child) => stop(child, coverage)));
  await writeFile(join(output, 'verification.json'), JSON.stringify({ generatedAt: new Date().toISOString(),
    platform: process.platform, arch: process.arch, nodeVersion: process.version, profile: env.W1316_COMMUNITY_PROFILE,
    databaseSchema: identifier, evidenceBucket: env.S3_BUCKET, status }, null, 2) + '\n');
  console.log('Verification results:', output);
  if (coverage) await reportCoverage(output, rawDir, strict, a3 ? 'a3' : a2 ? 'a2' : a1 ? 'a1' : 'phase');
}
if (Object.values(status).some(({ code }) => code !== 0)) process.exitCode = 1;
