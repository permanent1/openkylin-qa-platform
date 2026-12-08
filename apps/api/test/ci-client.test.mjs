import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { spawn } from 'node:child_process';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import test from 'node:test';

test('CI transport retries transient submission with the same key, and never retries a denied token', { timeout: 20000 }, async () => {
 const dir = await mkdtemp(join(tmpdir(), 'openkylin-ci-client-'));
 const id = '11111111-1111-4111-8111-111111111111';
 const request = join(dir, 'request.json'); await writeFile(request, JSON.stringify({ trigger: 'CI', mode: 'STANDARD' }));
 let denied = false, submissions = 0; const keys = [];
 const server = createServer((req, res) => {
  res.setHeader('Content-Type', 'application/json');
  if (req.method === 'POST') { submissions++; keys.push(req.headers['idempotency-key']); if (denied || submissions === 1) return res.writeHead(denied ? 403 : 503).end('{}'); }
  const data = req.url.includes('gate-reviews') ? { status: 'PASS', ruleVersion: 1, summary: {} } : { batchId: id, status: 'PASSED', runIds: [id], gate: { id, status: 'PASS' } };
  res.end(JSON.stringify({ data }));
 }).listen(0, '127.0.0.1'); await once(server, 'listening');
 const execute = async () => {
  const child = spawn(process.execPath, ['scripts/ci-quality-gate.mjs', request], { env: { ...process.env, OPENKYLIN_API_URL: 'http://127.0.0.1:' + server.address().port, OPENKYLIN_CI_TOKEN: 'okexec_' + 'x'.repeat(43), OPENKYLIN_CI_TIMEOUT_MS: '10000' }, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
  let output = ''; child.stdout.on('data', b => output += b); child.stderr.on('data', b => output += b); const [code] = await once(child, 'exit'); return { code, output };
 };
 try { const success = await execute(); assert.equal(success.code, 0); assert.equal(submissions, 2); assert.equal(keys[0], keys[1]); assert.match(success.output, /PASS/); assert.ok(!success.output.includes('okexec_'));
  denied = true; submissions = 0; const failure = await execute(); assert.equal(failure.code, 2); assert.equal(submissions, 1); assert.match(failure.output, /403/);
 } finally { server.closeAllConnections(); await new Promise(r => server.close(r));
  assert.ok(resolve(dir).startsWith(join(resolve(tmpdir()), 'openkylin-ci-client-')));
  await rm(dir, { recursive: true, force: true }); }
});
