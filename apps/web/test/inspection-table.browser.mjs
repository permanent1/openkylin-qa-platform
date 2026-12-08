import assert from 'node:assert/strict';
import test from 'node:test';
import { chromium } from 'playwright';

const web = process.env.W56_TEST_WEB_URL ?? 'http://127.0.0.1:5175';
const timestamp = '2026-12-02T02:00:00Z';

async function setup(browser, module, permissions = [], settings = {}) {
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
  page.setDefaultTimeout(5000);
  const errors = [];
  page.on('pageerror', error => { errors.push(error.message); console.log(error.message); });
  const env = { id: 'env-1', name: '公开环境', slug: 'community-public', kind: 'TEST', enabled: true, siteOrigins: { 'site-1': 'https://example.invalid' } };
  const policies = Array.from({ length: 9 }, (_, index) => ({ id: `policy-${index}`, name: `巡检策略 ${index + 1}`, state: index === 8 ? 'DOWN' : 'HEALTHY', enabled: true,
    intervalMinutes: 30, maxRetries: 2, failureThreshold: 3, recoveryThreshold: 2, failureStreak: 0, recoveryStreak: 0, lastObservedAt: timestamp, nextRunAt: timestamp, revision: 1 }));
  const pages = Array.from({ length: 9 }, (_, index) => ({ id: `page-${index}`, name: `巡检页面 ${index + 1}`, siteId: 'site-1', environmentId: env.id,
    url: `https://example.invalid/page-${index}`, core: false, source: 'MANUAL', status: index === 8 ? 'PENDING' : 'APPROVED', reason: '已核对', lastStatus: 'AVAILABLE', lastProbedAt: timestamp, revision: 1 }));
  const jobs = Array.from({ length: 9 }, (_, index) => ({ id: `job-${index}`, kind: 'PROBE', createdAt: timestamp, status: 'FINISHED', inventoryCount: 8, trigger: 'MANUAL', finishedAt: timestamp, items: [] }));
  await page.route('**/inspection-ui-test', route => route.fulfill({ contentType: 'text/html', body: `<!doctype html><html><head><script type="module">import RefreshRuntime from '/@react-refresh'; RefreshRuntime.injectIntoGlobalHook(window); window.$RefreshReg$ = () => {}; window.$RefreshSig$ = () => type => type; window.__vite_plugin_react_preamble_installed__ = true;</script></head><body><div id="root"></div><script type="module">import React from '/node_modules/.vite/deps/react.js';import ReactDOM from '/node_modules/.vite/deps/react-dom_client.js';import Component from '/src/journeys/${module}.tsx';import '/src/styles.css';ReactDOM.createRoot(document.getElementById('root')).render(React.createElement(Component,{identity:${JSON.stringify({ permissions, csrfToken: 'test' })},onRun:()=>{}}));</script></body></html>` }));
  const requests=[]; let incidentFinished=false, deletes=0;
  const deletedIncidents=new Set();
  await page.route('**/api/v1/**', async route => {
    const path = new URL(route.request().url()).pathname.replace('/api/v1', '');
    requests.push({path,method:route.request().method(),body:route.request().postDataJSON()});
    if(path.startsWith('/monitor-incidents/')&&route.request().method()==='DELETE'){
      deletedIncidents.add(path.split('/').at(-1));return route.fulfill({json:{data:{id:path.split('/').at(-1),deletedAt:timestamp}}});
    }
    if(path.startsWith('/monitor-policies/')&&route.request().method()==='DELETE'){
      if(settings.deleteFailure&&deletes++===0)return route.fulfill({status:409,json:{error:{code:'MONITOR_BUSY',message:'本轮巡检尚未归档'}}});
      const index=policies.findIndex(p=>p.id===path.split('/').at(-1));const [policy]=policies.splice(index,1);
      return route.fulfill({json:{data:{id:policy.id,deletedAt:timestamp}}});
    }
    if(path.startsWith('/monitor-policies/')&&route.request().method()==='PATCH'){
      const policy=policies.find(p=>p.id===path.split('/').at(-1));Object.assign(policy,route.request().postDataJSON(),{revision:policy.revision+1});
      return route.fulfill({json:{data:policy}});
    }
    if(path==='/monitor-incidents'&&settings.incidentDelay) await new Promise(r=>setTimeout(r,settings.incidentDelay));
    let data = [];
    if (path === '/environments') data = [env];
    else if (path === '/sites') data = [{ id: 'site-1', name: '测试站点', enabled: true }];
    else if (path === '/monitor-policies') data = policies;
    else if (path === '/monitor-incidents') data = policies.map((p, index) => ({ id: `incident-${index}`, policyName: p.name, status: index === 8 ? 'RESOLVED' : 'CONFIRMED', attribution: 'TARGET_HTTP', lastReason: 'HTTP 503', firstSeenAt: timestamp, confirmedAt: timestamp, resolvedAt: null })).filter(i=>!deletedIncidents.has(i.id));
    else if (path.endsWith('/observations')) data = [{ id: 'observation', observedAt: timestamp, outcome: 'PASSED', reason: '完成', config: policies[0], runIds: ['run-1'] }];
    else if (path === '/pages') data = pages;
    else if (path === '/pages/coverage') data = { approved: 8, covered: 7, ratio: .875, pending: 1, excluded: 0, failed: 0 };
    else if (path === '/page-probes') data = jobs;
    else if (path.startsWith('/page-probes/')) data = {...jobs.find(j => j.id === path.split('/').at(-1)),inventoryCount:12,
      items:Array.from({length:12},(_,index)=>({id:'result-'+index,status:'FINISHED',snapshot:{...pages[0],name:'结果页面 '+(index+1),url:'https://example.invalid/page-'+index},
        result:{status:index===11?'FAILED':index===10?'DEGRADED':'AVAILABLE',reason:index===11?'HTTP_404':index===10?'SLA_EXCEEDED':'OK',httpStatus:index===11?404:200,durationMs:123,title:'实际页面标题',method:'HEAD+GET',tls:'TLS_VALIDATED',browser:{title:'浏览器标题',textLength:500}}}))};
    else if (path === '/page-probe-schedule') data = { enabled: true, intervalMinutes: 60, nextRunAt: timestamp };
    if(path==='/monitor-incidents')incidentFinished=true;
    return route.fulfill({ json: { data, page: { nextCursor: null } } }).catch(()=>{});
  });
  await page.goto(web + '/inspection-ui-test');
  return { page, errors, requests, incidentFinished:()=>incidentFinished };
}

test('monitor tables paginate, reset filters and retain read-only history', { timeout: 30000 }, async () => {
  const browser = await chromium.launch();
  try {
    const { page, errors } = await setup(browser, 'LiveMonitors');
    const table = page.getByRole('table', { name: '持续巡检策略列表' });
    await table.waitFor();
    assert.equal(await table.locator('tbody tr').count(), 7);
    const pager = page.getByRole('navigation', { name: '巡检策略分页' });
    await pager.getByRole('button', { name: '下一页' }).click();
    assert.equal(await table.locator('tbody tr').count(), 2);
    await page.getByLabel('巡检状态筛选').selectOption('DOWN');
    await table.getByText('巡检策略 9', { exact: true }).waitFor();
    assert.equal(await table.locator('tbody tr').count(), 1);
    await pager.getByText('第 1 / 1 页').waitFor();
    assert.equal(await page.getByRole('button', { name: '新增巡检策略', exact: true }).isDisabled(), true);
    assert.equal(await table.getByRole('button', { name: '编辑策略' }).isDisabled(), true);
    assert.equal(await table.getByRole('switch').isDisabled(),true);
    assert.equal(await table.getByRole('button', { name: '删除策略' }).count(),0);
    await table.getByRole('button', { name: '观测历史' }).click();
    await page.getByRole('dialog').getByRole('button', { name: /查看运行与节点证据/ }).waitFor();
    assert.deepEqual(errors, []);
  } finally { await browser.close(); }
});

test('monitor policies display before slow incidents and switches persist confirmed state', {timeout:30000},async()=>{
 const browser=await chromium.launch();try{
  const {page,requests,incidentFinished,errors}=await setup(browser,'LiveMonitors',['schedule:write','run:trigger'],{incidentDelay:4000});
  const row=page.getByRole('table',{name:'持续巡检策略列表'}).locator('tbody tr').first();
  await row.getByText('巡检策略 1',{exact:true}).waitFor();
  assert.equal(incidentFinished(),false,'incident history must not block the policy table');
  const toggle=row.getByRole('switch');assert.equal(await toggle.getAttribute('aria-checked'),'true');
  await toggle.click();await row.getByText('已暂停',{exact:true}).waitFor();
  assert.equal(await toggle.getAttribute('aria-checked'),'false');
  assert.ok(requests.some(r=>r.method==='PATCH'&&r.body.enabled===false));
  const cell=row.locator('td').first();assert.ok((await cell.innerText()).startsWith('可用'));
  const style=await row.getByRole('button',{name:'编辑策略'}).evaluate(e=>getComputedStyle(e).borderTopStyle);assert.equal(style,'solid');
  assert.deepEqual(errors,[]);
 }finally{await browser.close();}
});

test('page inventory and job history paginate with visible permission controls', { timeout: 30000 }, async () => {
  const browser = await chromium.launch();
  try {
    const { page, errors } = await setup(browser, 'LivePages');
    const table = page.getByRole('table', { name: '页面资产清单' });
    await table.getByText('巡检页面 1', { exact: true }).waitFor();
    assert.equal(await table.locator('tbody tr').count(), 7);
    await page.getByRole('navigation', { name: '页面资产分页' }).getByRole('button', { name: '下一页' }).click();
    assert.equal(await table.locator('tbody tr').count(), 2);
    await page.getByLabel('页面审批筛选').selectOption('PENDING');
    await table.getByText('巡检页面 9', { exact: true }).waitFor();
    assert.equal(await table.locator('tbody tr').count(), 1);
    assert.equal(await page.getByRole('button', { name: '新增页面', exact: true }).isDisabled(), true);
    assert.equal(await table.getByRole('button', { name: '批准', exact: true }).isDisabled(), true);
    assert.equal(await page.getByLabel('全局巡检间隔').inputValue(), '60');
    assert.equal(await page.getByLabel('全局巡检间隔').isDisabled(), true);
    const history = page.getByRole('table', { name: '最近页面巡检与发现' });
    assert.equal(await history.locator('tbody tr').count(), 7);
    await page.getByRole('navigation', { name: '页面巡检记录分页' }).getByRole('button', { name: '下一页' }).click();
    assert.equal(await history.locator('tbody tr').count(), 2);
    await history.getByRole('button', { name: '查看结果' }).first().click();
    await page.getByRole('dialog', { name: '页面巡检结果' }).waitFor();
    assert.deepEqual(errors, []);
  } finally { await browser.close(); }
});

test('administrator confirms policy deletion and a failed request preserves the row', {timeout:30000},async()=>{
 const browser=await chromium.launch();try{
  const {page,requests,errors}=await setup(browser,'LiveMonitors',['run:read','schedule:write','run:trigger','rbac:write'],{deleteFailure:true});
  const table=page.getByRole('table',{name:'持续巡检策略列表'}),row=table.getByRole('row').filter({hasText:'巡检策略 1'});
  await row.waitFor();assert.equal(await row.getByRole('button',{name:'删除策略'}).isDisabled(),true);
  await row.getByRole('switch').click();await row.getByText('已暂停',{exact:true}).waitFor();
  await row.getByRole('button',{name:'删除策略'}).click();let dialog=page.getByRole('dialog',{name:'删除巡检策略'});
  await dialog.getByRole('button',{name:'取消',exact:true}).click();assert.equal(requests.filter(r=>r.method==='DELETE').length,0);
  await row.getByRole('button',{name:'删除策略'}).click();dialog=page.getByRole('dialog',{name:'删除巡检策略'});
  await dialog.getByRole('button',{name:'确认删除',exact:true}).click();await dialog.getByRole('alert').getByText('本轮巡检尚未归档',{exact:false}).waitFor();assert.equal(await row.count(),1);
  await dialog.getByRole('button',{name:'确认删除',exact:true}).click();await dialog.waitFor({state:'hidden'});await row.waitFor({state:'detached'});
  assert.equal(requests.filter(r=>r.method==='DELETE').length,2);assert.deepEqual(errors,[]);
 }finally{await browser.close();}
});

test('probe result dialog uses a compact paginated table and keeps technical details expandable', {timeout:30000},async()=>{
 const browser=await chromium.launch();try{
  const {page,errors}=await setup(browser,'LivePages');
  await page.getByRole('table',{name:'最近页面巡检与发现'}).getByRole('button',{name:'查看结果'}).first().click();
  const dialog=page.getByRole('dialog',{name:'页面巡检结果'}),table=dialog.getByRole('table',{name:'页面巡检结果明细'}),pager=dialog.getByRole('navigation',{name:'页面巡检结果分页'});
  await table.waitFor();assert.equal(await table.locator('tbody tr').count(),5);
  assert.ok((await dialog.boundingBox()).height<600);
  await pager.getByRole('button',{name:'下一页'}).click();await table.getByText('结果页面 6',{exact:true}).waitFor();
  await pager.getByRole('button',{name:'下一页'}).click();assert.equal(await table.locator('tbody tr').count(),2);
  await dialog.getByLabel('页面巡检结果筛选').selectOption('FAILED');assert.equal(await table.locator('tbody tr').count(),1);
  await table.getByText('HTTP_404',{exact:true}).first().waitFor();await pager.getByText('第 1 / 1 页').waitFor();
  await table.locator('summary').click();await table.getByText('实际页面标题',{exact:true}).waitFor();await table.getByText('浏览器正文 500 字符',{exact:false}).waitFor();
  await page.setViewportSize({width:900,height:700});assert.ok((await dialog.boundingBox()).height<600);
  await dialog.getByRole('button',{name:'关闭弹窗'}).click();assert.deepEqual(errors,[]);
 }finally{await browser.close();}
});

test('administrator archives a fault event after confirmation', {timeout:30000},async()=>{
 const browser=await chromium.launch();try{
  const {page,requests,errors}=await setup(browser,'LiveMonitors',['run:read','schedule:write','run:trigger','rbac:write']);
  const row=page.getByRole('table',{name:'故障恢复事件列表'}).getByRole('row').filter({hasText:'巡检策略 1'});await row.getByRole('button',{name:'删除事件',exact:true}).click();
  const dialog=page.getByRole('dialog',{name:'删除故障与恢复事件'});await dialog.getByRole('button',{name:'取消',exact:true}).click();assert.equal(requests.filter(r=>r.method==='DELETE').length,0);
  await row.getByRole('button',{name:'删除事件',exact:true}).click();await dialog.getByRole('button',{name:'确认删除事件'}).click();await dialog.waitFor({state:'hidden'});await row.waitFor({state:'detached'});
  assert.ok(requests.some(r=>r.method==='DELETE'&&r.path==='/monitor-incidents/incident-0'));assert.deepEqual(errors,[]);
 }finally{await browser.close();}
});



