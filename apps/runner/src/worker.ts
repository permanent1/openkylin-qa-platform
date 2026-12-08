import { setTimeout as sleep } from 'node:timers/promises';
import { randomUUID } from 'node:crypto';
import { Queue, Worker } from 'bullmq';
import { Value } from '@sinclair/typebox/value';
import { Pool } from 'pg';
import { browsers, executionQueue, queueJobSchema, readFixtureOrigins } from '@openkylin/contracts';
import type { QueueJob, RunnerArchitecture } from '@openkylin/contracts';
import { engines, executeRun } from './browser.js';
import { RunStore } from './store.js';
import { EvidenceStorage } from './evidence-storage.js';
import { executePageProbe } from './pages.js';

async function main() {
  const arch: RunnerArchitecture | undefined = ({ x64: 'x86_64', arm64: 'arm64', riscv64: 'riscv64' } as const)[process.arch as 'x64' | 'arm64' | 'riscv64'];
  if (!arch) throw new Error('执行器平台架构未受支持');
  const origins = readFixtureOrigins(process.env);
  const databaseUrl = process.env.DATABASE_URL;
  const redis = URL.parse(process.env.REDIS_URL ?? '');
  if (!databaseUrl || !redis || !['redis:', 'rediss:'].includes(redis.protocol)) {
    throw new Error('请配置 DATABASE_URL 和 REDIS_URL');
  }
  const connection = {
    host: redis.hostname.replace(/^\[|\]$/g, ''), port: Number(redis.port || 6379),
    username: decodeURIComponent(redis.username) || undefined, password: decodeURIComponent(redis.password) || undefined,
    db: Number(redis.pathname.slice(1) || 0), connectTimeout: 3000, tls: redis.protocol === 'rediss:' ? {} : undefined,
  };
  const prefix = process.env.JOURNEY_QUEUE_PREFIX || 'openkylin';
  if (!/^[a-zA-Z0-9_-]{1,60}$/.test(prefix)) throw new Error('JOURNEY_QUEUE_PREFIX 格式无效');
  const supported = (await Promise.all(browsers.map(async (name) => {
    try {
      const browser = await engines[name].launch({ timeout: 15000 });
      await browser.close();
      return name;
    } catch {
      console.warn(`${name} is unavailable on this worker`);
      return null;
    }
  }))).filter((name) => name !== null);
  if (!supported.length) throw new Error('执行器无法启动任何浏览器，请检查 Playwright 安装');
  const database = new Pool({ connectionString: databaseUrl, connectionTimeoutMillis: 3000, statement_timeout: 5000, max: 10 });
  database.on('error', () => console.error('Runner database connection interrupted'));
  const store = new RunStore(database);
  const evidenceStorage = EvidenceStorage.fromEnvironment();
  const queues = new Map<string, Queue<QueueJob>>();
  const workers = supported.map((browser) => {
    const worker = new Worker<QueueJob>(executionQueue(arch, browser), async (job) => {
      if (!Value.Check(queueJobSchema, job.data)) throw new Error('Invalid journey queue message');
      const claim = await store.claim(job.data, { arch, browser });
      if (claim) await executeRun(store, claim, origins, evidenceStorage);
    }, { prefix, connection: { ...connection, maxRetriesPerRequest: null }, concurrency: 1 });
    worker.on('error', () => console.error('Journey worker connection interrupted'));
    worker.on('failed', () => console.error('Journey job failed before completion'));
    return worker;
  });
  const workerId = randomUUID();
  let heartbeatAt = 0;
  const stop = new AbortController();
  let pageWork:Promise<unknown>|undefined;
  const close = () => stop.abort();
  process.once('SIGINT', close);
  process.once('SIGTERM', close);
  console.log(`Journey workers started on ${arch}: ${supported.join(', ')}`);
  try {
    while (!stop.signal.aborted) {
      try {
        if (Date.now() >= heartbeatAt) {
          await database.query(`INSERT INTO runner_capabilities (id,arch,browsers,expires_at) VALUES ($1,$2,$3,now()+interval '15 seconds')
            ON CONFLICT (id) DO UPDATE SET expires_at=EXCLUDED.expires_at`, [workerId, arch, supported]);
          await database.query('DELETE FROM runner_capabilities WHERE expires_at < now()');
          heartbeatAt = Date.now() + 4000;
        }
        await store.recoverAbandoned();
        if(!pageWork&&supported.includes('chromium'))pageWork=executePageProbe(database,origins).catch(()=>console.error('Page probe deferred')).finally(()=>{pageWork=undefined;});
        for (let sent = 0; sent < 18; sent++) {
          const dispatched = await store.dispatch(async (job, target) => {
            const name = executionQueue(target.arch, target.browser);
            let queue = queues.get(name);
            if (!queue) {
              queue = new Queue<QueueJob>(name, {
                prefix, connection: { ...connection, maxRetriesPerRequest: 1, enableOfflineQueue: false, commandTimeout: 3000 },
              });
              queue.on('error', () => console.error('Journey queue interrupted'));
              queues.set(name, queue);
              await queue.waitUntilReady();
            }
            await queue.add('execute', job, { jobId: job.variantId, removeOnComplete: true, removeOnFail: true });
          });
          if (!dispatched) break;
        }
      } catch {
        console.error('Outbox delivery deferred');
      }
      await sleep(500, undefined, { signal: stop.signal }).catch(() => {});
    }
  } finally {
    await pageWork;
    await Promise.all([...workers.map((worker) => worker.close()), ...[...queues.values()].map((queue) => queue.close())]);
    await database.query('DELETE FROM runner_capabilities WHERE id=$1', [workerId]).catch(() => {});
    await database.end();
    evidenceStorage.close();
  }
}

main().catch((error: Error) => {
  console.error(error.message);
  process.exitCode = 1;
});
