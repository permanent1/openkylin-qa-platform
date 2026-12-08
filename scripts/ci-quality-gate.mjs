import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { setTimeout as sleep } from 'node:timers/promises';

const allowedResults = new Set(['PASS', 'WARN', 'BLOCK', 'SKIPPED']);
const runId = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i;

async function run() {
  const endpoint = new URL(process.env.OPENKYLIN_API_URL ?? 'http://127.0.0.1:4300');
  if (endpoint.username || endpoint.password || endpoint.pathname !== '/' || endpoint.search || endpoint.hash
    || (endpoint.protocol !== 'https:' && !(endpoint.protocol === 'http:' && ['127.0.0.1', 'localhost', '[::1]'].includes(endpoint.hostname)))) {
    throw new Error('请设置 HTTPS API 地址，或使用本机 HTTP 地址');
  }
  const token = process.env.OPENKYLIN_CI_TOKEN;
  if (!token || !process.argv[2]) throw new Error('需要 OPENKYLIN_CI_TOKEN 和 CI 请求 JSON 文件');
  const body = JSON.parse(await readFile(process.argv[2], 'utf8'));
  if (body.trigger !== 'CI' || body.mode !== 'STANDARD') throw new Error('请求须为正式 CI 任务');
  // Cover the default two queue windows plus the run budget and polling.
  const timeout = Number(process.env.OPENKYLIN_CI_TIMEOUT_MS ?? 360000);
  if (!Number.isInteger(timeout) || timeout < 1000 || timeout > 3600000) throw new Error('轮询时限须在 1000–3600000 ms 之间');
  const deadline = Date.now() + timeout;
  const key = process.env.OPENKYLIN_CI_IDEMPOTENCY_KEY ?? createHash('sha256').update(JSON.stringify(body)).digest('hex');
  const root = new URL('/api/v1/', endpoint);
  const request = async (path, init = {}) => {
    for (let attempt = 0; attempt < 3; attempt++) {
    const remaining = deadline - Date.now();
    if (remaining <= 0) throw new Error('等待门禁评审超时');
    let reply;
    try { reply = await fetch(new URL(path, root), {
      ...init, redirect: 'error', signal: AbortSignal.timeout(Math.min(10000, remaining)),
      headers: { Authorization: 'Bearer ' + token, Accept: 'application/json', ...init.headers },
    }); } catch {
      if (attempt === 2) throw new Error('质量平台网络请求失败，已补试两次');
      await sleep(Math.min(1000 * (attempt + 1), Math.max(0, deadline - Date.now()))); continue;
    }
    if ([408, 429, 502, 503, 504].includes(reply.status) && attempt < 2) {
      await reply.body?.cancel();
      await sleep(Math.min(1000 * (attempt + 1), Math.max(0, deadline - Date.now()))); continue;
    }
    if (!reply.ok) throw new Error('质量平台返回 HTTP ' + reply.status);
    return (await reply.json()).data;
    }
  };
  let batch = await request('run-batches', { method: 'POST', body: JSON.stringify(body),
    headers: { 'Content-Type': 'application/json', 'Idempotency-Key': key } });
  if (!runId.test(batch?.batchId ?? '')) throw new Error('平台未返回有效批次');
  const id = batch.batchId;
  while (!allowedResults.has(batch.gate?.status)) {
    if (!batch.gate) throw new Error('此历史批次没有门禁评审，请使用新幂等键触发');
    if (Date.now() >= deadline) throw new Error('等待门禁评审超时');
    await sleep(Math.min(1000, Math.max(0, deadline - Date.now())));
    batch = await request('run-batches/' + id);
  }
  if (!runId.test(batch.gate.id) || !batch.runIds.every((id) => runId.test(id))) throw new Error('平台未返回有效的运行和评审编号');
  const review = await request('gate-reviews/' + batch.gate.id);
  console.log(JSON.stringify({
    batchId: id, execution: batch.status, gate: review.status, ruleVersion: review.ruleVersion, checks: review.summary?.checks,
    reviewUrl: new URL('gate-reviews/' + batch.gate.id, root).href,
    reports: batch.runIds.map((id) => ({ runId: id, url: new URL('runs/' + id + '/report?format=json', root).href })),
  }));
  if (review.status === 'PASS' || review.status === 'WARN') return 0;
  if (review.status === 'SKIPPED') return process.env.OPENKYLIN_CI_ALLOW_SKIP === '1' ? 0 : 2;
  return review.status === 'BLOCK' ? 1 : 2;
}

try { process.exitCode = await run(); }
catch (error) {
  const message = error instanceof Error ? error.message : '未取得门禁结论';
  console.error(message.replace(/okexec_[A-Za-z0-9_-]+/g, '[redacted]'));
  process.exitCode = 2;
}
