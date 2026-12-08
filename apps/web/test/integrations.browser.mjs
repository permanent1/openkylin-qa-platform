import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { chromium } from 'playwright';
const web = process.env.W56_TEST_WEB_URL ?? 'http://127.0.0.1:5187';

test('API and CI integration creates scoped tokens, starts real runs, follows evidence and exports paged audit records', { timeout: 100000 }, async () => {
 const browser = await chromium.launch(); try {
  const page = await browser.newPage({ viewport: { width: 1550, height: 1000 } }); page.setDefaultTimeout(12000);
  const errors = []; page.on('pageerror', e => errors.push(e.message));
  await page.goto(web); await page.getByLabel('密码', { exact: true }).fill(process.env.DEV_ADMIN_PASSWORD ?? '123456'); await page.getByRole('button', { name: '登录', exact: true }).click();
  await page.getByRole('button', { name: '任务调度与执行', exact: true }).waitFor();
  const me = (await (await page.request.get(web + '/api/v1/me')).json()).data;
  const headers = { 'X-CSRF-Token': me.csrfToken };
  const call = async (path, data, extra = {}, status = data ? 201 : 200) => {
   const r = await page.request.fetch(web + '/api/v1' + path, { method: data ? 'POST' : 'GET', headers: { ...headers, ...extra }, data });
   assert.equal(r.status(), status, r.status() !== status ? await r.text() : undefined); return (await r.json()).data;
  };
  const env = (await call('/environments')).find(e => e.slug === 'staging'); const tag = randomUUID().slice(0, 8);
  const journey = await call('/journeys', { slug: 'integration-ui-' + tag, name: 'API与CI验收 ' + tag, persona: '开发者' });
  const source = { schemaVersion: '1.0.0', meta: { id: journey.slug, name: journey.name, persona: journey.persona, readOnly: true }, allowedSites: ['fixture-home'],
   steps: [{ id: 'home', name: '访问联调页面', siteId: 'fixture-home', action: 'goto', path: '/' }] };
  const version = await call('/journeys/' + journey.id + '/versions', { format: 'json', source: JSON.stringify(source), schemaVersion: '1.0.0', version: '1.0.0', validationEnvironmentId: env.id }, { 'If-Match': '"r1"' });
  const repository = 'quality-fixture/ui-' + tag;
  await call('/gate-rules', { repository, name: 'UI联调门禁 ' + tag, enabled: true, requiredJourneyIds: [journey.id], requiredChecks: ['DOM'], maxWarningCount: 10, maxDurationMs: 60000, requireApprovedVisualBaseline: false });
  const open = async () => { await page.getByRole('button', { name: '任务调度与执行', exact: true }).click(); await page.getByRole('button', { name: 'API / CI 触发', exact: true }).click(); };
  await open(); const panel = page.getByRole('region', { name: 'API 与 CI 任务触发' });
  await panel.getByLabel('执行环境', { exact: true }).selectOption(env.id); await panel.getByLabel('已发布旅程', { exact: true }).selectOption(version.id);
  async function createToken(kind) {
   await panel.getByRole('button', { name: '新建' + kind + '令牌' }).click();
   const dialog = page.getByRole('dialog', { name: '新建' + kind + '执行令牌' });
   await dialog.getByLabel('令牌名称').fill(kind + '验收 ' + tag); await dialog.getByRole('button', { name: '创建令牌', exact: true }).click(); await dialog.waitFor({ state: 'hidden' });
   const value = await panel.getByLabel('执行令牌', { exact: true }).inputValue(); assert.match(value, /^okexec_/); assert.ok(!(await page.locator('body').innerText()).includes(value)); return value;
  }
  const apiToken = await createToken('API');
  await panel.getByRole('button', { name: '查看令牌密钥' }).click();
  assert.equal(await panel.getByLabel('执行令牌', { exact: true }).getAttribute('type'), 'text');
  await panel.getByRole('button', { name: '隐藏令牌密钥' }).click();
  assert.equal(await panel.getByLabel('执行令牌', { exact: true }).getAttribute('type'), 'password');
  const downloadPromise = page.waitForEvent('download'); await panel.getByRole('button', { name: '下载请求 JSON' }).click(); const downloaded = await downloadPromise;
  const requestText = await readFile(await downloaded.path(), 'utf8'); assert.equal(JSON.parse(requestText).trigger, 'API'); assert.ok(!requestText.includes(apiToken));
  await panel.getByText('接入命令与请求预览').click(); assert.match(await panel.locator('pre').first().innerText(), /Idempotency-Key/); assert.ok(!(await panel.locator('pre').first().innerText()).includes('\n+'));
  const posted = page.waitForResponse(r => r.url().endsWith('/api/v1/run-batches') && r.request().method() === 'POST');
  await panel.getByRole('button', { name: '验证并触发API任务' }).click(); const response = await posted; assert.equal(response.status(), 202); const apiBatch = (await response.json()).data;
  const originalKey = response.request().headers()['idempotency-key'];
  const replay = await call('/run-batches', JSON.parse(requestText), { Authorization: 'Bearer ' + apiToken, 'Idempotency-Key': originalKey }, 202); assert.equal(replay.batchId, apiBatch.batchId);
  await panel.getByRole('status').filter({ hasText: '执行状态 PASSED' }).waitFor({ timeout: 25000 });
  await panel.getByRole('button', { name: '查看运行 ' + apiBatch.runIds[0].slice(0, 12) }).click(); await page.getByLabel('旅程 / 运行').waitFor(); assert.equal(await page.getByLabel('旅程 / 运行').inputValue(), apiBatch.runIds[0]);
  await page.getByRole('button', { name: '用户旅程与 DSL', exact: true }).click(); await page.getByRole('searchbox', { name: '搜索旅程' }).fill(journey.name);
  await page.getByRole('button', { name: '查看最新运行证据 ' + journey.name }).click(); assert.equal(await page.getByLabel('旅程 / 运行').inputValue(), apiBatch.runIds[0]);
  await open(); await panel.getByLabel('执行环境', { exact: true }).selectOption(env.id); await panel.getByLabel('已发布旅程', { exact: true }).selectOption(version.id);
  const tokenTable = page.getByRole('region', { name: '执行令牌管理' });
  const apiRow = tokenTable.getByRole('row').filter({ hasText: 'API验收 ' + tag });
  await apiRow.getByRole('button', { name: '查看详情' }).click();
  const tokenDetail = page.getByRole('dialog', { name: '执行令牌详情' });
  await tokenDetail.getByText('API验收 ' + tag, { exact: true }).waitFor();
  assert.ok(!(await tokenDetail.innerText()).includes(apiToken));
  await tokenDetail.getByRole('button', { name: '关闭', exact: true }).click();
  await tokenTable.getByRole('row').filter({ hasText: 'API验收 ' + tag }).getByRole('button', { name: '撤销令牌' }).click();
  await page.getByRole('dialog', { name: '撤销执行令牌' }).getByRole('button', { name: '确认撤销' }).click();
  await tokenTable.getByRole('row').filter({ hasText: 'API验收 ' + tag }).getByText('已撤销', { exact: true }).waitFor();
  await panel.getByLabel('执行令牌', { exact: true }).fill(apiToken); await panel.getByRole('button', { name: '验证并触发API任务' }).click();
  await panel.getByRole('alert').filter({ hasText: /无效|撤销/ }).waitFor();
  await apiRow.getByRole('button', { name: '删除令牌' }).click();
  await page.getByRole('dialog', { name: '删除执行令牌' }).getByRole('button', { name: '确认删除', exact: true }).click();
  await apiRow.waitFor({ state: 'detached' });
  await panel.getByLabel('触发方式', { exact: true }).selectOption('CI'); await panel.getByLabel('仓库', { exact: true }).fill(repository);
  await panel.getByLabel('提交 SHA').fill('b'.repeat(40)); await panel.getByLabel('PR 编号（可选）').fill('8'); await createToken('CI');
  await panel.getByLabel('仓库', { exact: true }).fill(repository + '-wrong'); await panel.getByRole('button', { name: '验证并触发CI任务' }).click(); await panel.getByRole('alert').filter({ hasText: /未授权/ }).waitFor();
  await panel.getByLabel('仓库', { exact: true }).fill(repository);
  const ciResponse = page.waitForResponse(r => r.url().endsWith('/api/v1/run-batches') && r.request().method() === 'POST');
  await panel.getByRole('button', { name: '验证并触发CI任务' }).click(); const ciReply = await ciResponse; assert.equal(ciReply.status(), 202); const ciBatch = (await ciReply.json()).data; assert.ok(ciBatch.gate);
  await panel.getByRole('status').filter({ hasText: /门禁 (PASS|WARN)/ }).waitFor({ timeout: 25000 });
  const ciRun = await call('/runs/' + ciBatch.runIds[0]); assert.equal(ciRun.trigger, 'CI'); assert.equal(ciRun.ci.pullRequestNumber, 8);
  await page.getByRole('button', { name: '资产环境与权限', exact: true }).click(); await page.getByRole('button', { name: '审计记录', exact: true }).click();
  const audit = page.getByRole('region', { name: '审计记录', exact: true }); await audit.getByRole('cell').first().waitFor();
  assert.equal(await audit.locator('tbody tr').count(), 10); const first = await audit.locator('tbody tr').first().innerText();
  await audit.getByRole('button', { name: '下一页', exact: true }).click(); await audit.getByText(/第 2 页/).waitFor();
  await audit.locator('[aria-busy="false"]').waitFor(); assert.notEqual(await audit.locator('tbody tr').first().innerText(), first);
  await audit.getByRole('button', { name: '上一页', exact: true }).click(); await audit.getByText(/第 1 页/).waitFor();
  await audit.locator('[aria-busy="false"]').waitFor();
  const exported = page.waitForEvent('download'); await audit.getByRole('button', { name: '下载审计记录 CSV' }).click(); const csv = await exported; assert.match(csv.suggestedFilename(), /\.csv$/);
  const csvText = await readFile(await csv.path(), 'utf8'); assert.match(csvText, /操作者/); assert.match(csvText, new RegExp('执行令牌')); assert.ok(!csvText.includes(apiToken));
  assert.deepEqual(errors, []);
 } finally { await browser.close(); }
});
