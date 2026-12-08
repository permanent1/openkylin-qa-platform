import assert from 'node:assert/strict';import test from 'node:test';import {chromium} from 'playwright';
test('global page inventory distinguishes approval, coverage and frozen probe results',{timeout:60000},async()=>{
 const browser=await chromium.launch();try{const page=await browser.newPage({viewport:{width:1550,height:1000}});page.setDefaultTimeout(12000);
 const errors=[];page.on('pageerror',e=>errors.push(e.message));await page.goto(process.env.W78_TEST_WEB_URL);
 await page.getByLabel('密码',{exact:true}).fill(process.env.DEV_ADMIN_PASSWORD);await page.getByRole('button',{name:'登录',exact:true}).click();
 await page.getByRole('button',{name:'任务调度与执行',exact:true}).click();await page.getByRole('button',{name:'全局页面巡检',exact:true}).click();
 await page.getByRole('heading',{name:'全局页面巡检',exact:true}).waitFor();
 const get=async p=>(await(await page.request.get(process.env.W78_TEST_WEB_URL+'/api/v1'+p)).json()).data;
 const env=(await get('/environments')).find(e=>e.slug==='staging');await page.getByLabel('页面巡检环境').selectOption(env.id);
 await page.getByRole('button',{name:'新增页面',exact:true}).click();const dlg=page.getByRole('dialog',{name:'新增巡检页面'});
 await dlg.getByLabel('页面名称').fill('前端录入测试');await dlg.getByLabel('页面 URL').fill('/');
 const site=(await get('/sites?q=fixture-home')).find(s=>s.slug==='fixture-home');await dlg.getByLabel('所属站点').selectOption(site.id);
 // The API discovery regression already discovered '/', so use a separate approved fixture path.
 const me=await get('/me');const setup=await page.request.patch(process.env.W78_TEST_WEB_URL+'/api/v1/sites/'+site.id,{headers:{'X-CSRF-Token':me.csrfToken,'If-Match':'"r'+site.revision+'"'},data:{allowedReadPaths:[...site.allowedReadPaths,'/a2-browser-ui']}});assert.equal(setup.status(),200);
 await dlg.getByLabel('页面 URL').fill('/a2-browser-ui');
 await dlg.getByRole('checkbox').check();await dlg.getByLabel('预期标题包含').fill('受控');await dlg.getByLabel('预期正文包含').fill('内容');
 await dlg.getByRole('button',{name:'保存页面',exact:true}).click();await dlg.waitFor({state:'hidden'});
 const row=page.getByRole('table',{name:'页面资产清单'}).getByRole('row').filter({hasText:'前端录入测试'});await row.getByText('待审批',{exact:true}).waitFor();
 await row.getByRole('button',{name:'批准',exact:true}).click();const approve=page.getByRole('dialog',{name:'页面范围审批'});await approve.getByLabel('审批说明').fill('前端批准回环入口');await approve.getByRole('button',{name:'确认批准',exact:true}).click();await approve.waitFor({state:'hidden'});await row.getByText('已批准',{exact:true}).waitFor();
 await page.getByRole('button',{name:'立即巡检批准页面',exact:true}).click();const detail=page.getByRole('dialog',{name:'页面巡检结果'});await detail.getByText('本轮固定页面数',{exact:false}).waitFor();await detail.getByRole('button',{name:'关闭弹窗'}).click();
 await page.getByLabel('全局巡检间隔').fill('60');await page.getByRole('switch',{name:'启用定时巡检',exact:true}).click();await page.getByText('已启用 · 下次执行',{exact:false}).waitFor();await page.getByRole('switch',{name:'暂停定时巡检',exact:true}).click();
 await page.getByLabel('页面审批筛选').selectOption('APPROVED');await row.waitFor();await page.getByLabel('页面审批筛选').selectOption('');
 await row.getByRole('button',{name:'编辑',exact:true}).click();const edit=page.getByRole('dialog',{name:'编辑巡检页面'});await edit.getByLabel('页面名称').fill('前端编辑测试');await edit.getByRole('button',{name:'保存页面'}).click();await edit.waitFor({state:'hidden'});
 const changed=page.getByRole('table',{name:'页面资产清单'}).getByRole('row').filter({hasText:'前端编辑测试'});await changed.getByText('待审批',{exact:true}).waitFor();
 await changed.getByRole('button',{name:'排除',exact:true}).click();const exclude=page.getByRole('dialog',{name:'页面范围审批'});await exclude.getByLabel('审批说明').fill('不纳入测试范围');await exclude.getByRole('button',{name:'确认排除'}).click();await exclude.waitFor({state:'hidden'});await changed.getByText('已排除',{exact:true}).waitFor();
 for(const n of [1,2]){const r=await page.request.post(process.env.W78_TEST_WEB_URL+'/api/v1/pages',{headers:{'X-CSRF-Token':me.csrfToken},data:{environmentId:env.id,siteId:site.id,url:'/a2-browser-bulk-'+n,name:'批量UI '+n,core:false,expectedTitle:'',expectedText:''}});assert.equal(r.status(),201);}
 await page.getByLabel('页面审批筛选').selectOption('PENDING');await page.getByLabel('搜索巡检页面').fill('批量UI');await page.getByRole('button',{name:'刷新',exact:true}).click();
 const bulkTable=page.getByRole('table',{name:'页面资产清单',exact:true});await bulkTable.getByRole('checkbox',{name:'选择页面 批量UI 1',exact:true}).check();await page.getByRole('button',{name:'选择待审批',exact:true}).click();await page.getByText('已选 2 项',{exact:true}).waitFor();await page.getByRole('button',{name:'批量排除',exact:true}).click();
 const bulk=page.getByRole('dialog',{name:'页面范围审批',exact:true});await bulk.getByRole('button',{name:'取消',exact:true}).click();await page.getByRole('button',{name:'批量排除',exact:true}).click();await page.getByRole('dialog',{name:'页面范围审批',exact:true}).getByRole('button',{name:'确认排除',exact:true}).click();await bulk.waitFor({state:'hidden'});
 await page.getByText('暂无符合条件的页面。',{exact:true}).waitFor();const final=(await get('/pages?environmentId='+env.id)).filter(p=>p.name.startsWith('批量UI'));assert.equal(final.length,2);assert.ok(final.every(p=>p.status==='EXCLUDED'&&p.reason));assert.deepEqual(errors,[]);
 }finally{await browser.close();}
});

test('discovery previews candidates without enrolment and imports only named selections',{timeout:60000},async()=>{
 const browser=await chromium.launch();try{
 const p=await browser.newPage({viewport:{width:1550,height:1000}});p.setDefaultTimeout(12000);await p.goto(process.env.W78_TEST_WEB_URL);
 await p.getByLabel('密码',{exact:true}).fill(process.env.DEV_ADMIN_PASSWORD);await p.getByRole('button',{name:'登录',exact:true}).click();await p.getByRole('button',{name:'任务调度与执行',exact:true}).waitFor();
 const api=process.env.W78_TEST_WEB_URL+'/api/v1';
 const env=(await(await p.request.get(api+'/environments')).json()).data.find(e=>e.slug==='staging');
 const site=(await(await p.request.get(api+'/sites?q=fixture-home')).json()).data.find(s=>s.slug==='fixture-home');
 const seed={id:'f45b83cb-7d92-4bed-9314-0386ef7349f5',environmentId:env.id,siteId:site.id,url:site.origin+'/',name:'发现源首页',revision:1,status:'APPROVED',source:'MANUAL',core:false,expectedTitle:'',expectedText:'',reason:null,lastStatus:null,lastProbedAt:null};
 const candidates=[{siteId:site.id,url:site.origin+'/categories',name:'论坛版块',pathAuthorized:true},{siteId:site.id,url:site.origin+'/help',name:'帮助入口',pathAuthorized:false}];
 const job={id:'1a2a87d8-c232-49c0-b858-40f7a9da8b9a',environmentId:env.id,kind:'LINK',status:'FINISHED',inventoryCount:1,createdAt:new Date().toISOString(),finishedAt:new Date().toISOString(),cancelRequestedAt:null,trigger:'MANUAL',items:[{id:seed.id,pageId:seed.id,snapshot:seed,status:'FINISHED',result:{status:'AVAILABLE',reason:'DISCOVERY_REVIEW_REQUIRED',discovered:2,candidates}}]};
 let imported,inventory=[seed];
 await p.route('**/api/v1/pages?**',r=>r.fulfill({json:{data:inventory}}));await p.route('**/api/v1/page-probes?**',r=>r.fulfill({json:{data:[]}}));
 await p.route('**/api/v1/pages/discover',r=>r.fulfill({status:202,json:{data:job}}));
 await p.route('**/api/v1/pages/discover/import',async r=>{imported=r.request().postDataJSON();inventory.push({...seed,id:candidates[0].siteId+'-new',url:candidates[0].url,name:imported.pages[0].name,status:'APPROVED'});await r.fulfill({json:{data:{added:1,skipped:0,pages:[]}}});});
 await p.getByRole('button',{name:'任务调度与执行',exact:true}).click();await p.getByRole('button',{name:'全局页面巡检',exact:true}).click();await p.getByLabel('页面巡检环境').selectOption(env.id);
 const positions=await p.getByRole('heading').evaluateAll(h=>h.map(x=>x.textContent));assert.ok(positions.indexOf('页面巡检定时策略')<positions.indexOf('页面资产清单'));
 await p.getByRole('button',{name:'发现链接',exact:true}).click();const d=p.getByRole('dialog',{name:'发现页面候选'});await d.getByText('找到 2 个新导航候选').waitFor();assert.equal(imported,undefined);assert.equal(inventory.length,1);
 await d.getByRole('button',{name:'全选候选',exact:true}).click();assert.equal(await d.getByRole('button',{name:'添加并批准已选',exact:true}).isDisabled(),true);
 await d.getByRole('checkbox',{name:'选择候选 帮助入口',exact:true}).uncheck();await d.getByLabel('候选名称 '+candidates[0].url,{exact:true}).fill('命名后的版块入口');
 await d.getByRole('button',{name:'添加并批准已选',exact:true}).click();await d.waitFor({state:'hidden'});assert.equal(imported.pages.length,1);assert.equal(imported.approve,true);assert.equal(imported.pages[0].name,'命名后的版块入口');
 }finally{await browser.close();}
});

test('sitemap result distinguishes failure, absence, filtered results and legacy previews',{timeout:60000},async()=>{
 const browser=await chromium.launch();try{
  const p=await browser.newPage({viewport:{width:1550,height:1000}});p.setDefaultTimeout(12000);await p.goto(process.env.W78_TEST_WEB_URL);
  await p.getByLabel('密码',{exact:true}).fill(process.env.DEV_ADMIN_PASSWORD);await p.getByRole('button',{name:'登录',exact:true}).click();await p.getByRole('button',{name:'任务调度与执行',exact:true}).waitFor();
  const api=process.env.W78_TEST_WEB_URL+'/api/v1',env=(await(await p.request.get(api+'/environments')).json()).data.find(e=>e.slug==='staging');
  const seed={id:'d27f0727-6b9e-42c9-b7af-90856f8ac006',environmentId:env.id,siteId:'d27f0727-6b9e-42c9-b7af-90856f8ac007',url:'http://127.0.0.1:4175/',name:'地图测试源',revision:1,status:'APPROVED',source:'MANUAL',core:false,expectedTitle:'',expectedText:''};
  let result;await p.route('**/api/v1/pages?**',r=>r.fulfill({json:{data:[seed]}}));await p.route('**/api/v1/page-probes?**',r=>r.fulfill({json:{data:[]}}));
  await p.route('**/api/v1/pages/discover',r=>r.fulfill({status:202,json:{data:{id:'d27f0727-6b9e-42c9-b7af-90856f8ac008',environmentId:env.id,kind:'SITEMAP',status:'FINISHED',createdAt:new Date().toISOString(),finishedAt:new Date().toISOString(),inventoryCount:1,trigger:'MANUAL',items:[{id:seed.id,pageId:seed.id,snapshot:seed,status:'FINISHED',result}]}}}));
  await p.getByRole('button',{name:'任务调度与执行',exact:true}).click();await p.getByRole('button',{name:'全局页面巡检',exact:true}).click();await p.getByLabel('页面巡检环境').selectOption(env.id);
  for(const [value,message] of [
   [{status:'FAILED',reason:'page.evaluate: Error: INVALID_SITEMAP\nstack'},'旧任务把网页作为地图解析失败，请重新读取 Sitemap。'],
   [{status:'FAILED',reason:'SITEMAP_READ_FAILED',candidates:[]},'Sitemap 读取失败，请稍后重试。'],
   [{status:'AVAILABLE',reason:'SITEMAP_NOT_FOUND',candidates:[],sitemapSources:[{url:'https://a.test/sitemap.xml',httpStatus:404,outcome:'NOT_FOUND'}]},'站点未提供可读取的 Sitemap，可使用“发现链接”。'],
   [{status:'AVAILABLE',reason:'DISCOVERY_REVIEW_REQUIRED',candidates:[],discoveryScanned:100,discoverySkipped:100,discoveryTruncated:true},'找到 0 个新导航候选'],
   [{status:'AVAILABLE',reason:'SITEMAP_PARTIAL',candidates:[],discoveryScanned:7,sitemapSources:[{url:'https://a.test/sitemap.xml',outcome:'DOCUMENT_TOO_LARGE'}]},'部分子地图未完成读取，请展开查看原因；可用“发现链接”补充导航页面。'],
   [{status:'AVAILABLE',reason:'DISCOVERY_REVIEW_REQUIRED'},'旧版记录没有候选预览，请重新发现。']
  ]){result=value;await p.getByRole('button',{name:'读取 Sitemap',exact:true}).click();const d=p.getByRole('dialog',{name:'发现页面候选'});await d.getByText(message,{exact:true}).waitFor();assert.ok(await d.getByRole('button',{name:'添加到待审批',exact:true}).isDisabled());if(value.sitemapSources){await d.getByText('查看 Sitemap 读取结果（1）',{exact:true}).click();await d.getByText(value.reason==='SITEMAP_PARTIAL'?'— · 超过文件大小上限':'404 · 未提供',{exact:true}).waitFor();}if(value.discoveryTruncated)await d.getByText('已读取 100 条地址（达到本轮采样上限），仅保留尚未纳管的新导航页面。',{exact:true}).waitFor();await d.getByRole('button',{name:'关闭',exact:true}).click();}
 }finally{await browser.close();}
});

test('token details are wide, administrator can copy ID and non-administrator sees only a mask',{timeout:60000},async()=>{
 const browser=await chromium.launch();try{const context=await browser.newContext({viewport:{width:1500,height:1000},permissions:['clipboard-read','clipboard-write']});const p=await context.newPage();p.setDefaultTimeout(12000);
 await p.goto(process.env.W78_TEST_WEB_URL);await p.getByLabel('密码',{exact:true}).fill(process.env.DEV_ADMIN_PASSWORD);await p.getByRole('button',{name:'登录',exact:true}).click();await p.getByRole('button',{name:'任务调度与执行',exact:true}).waitFor();
 const me=(await(await p.request.get(process.env.W78_TEST_WEB_URL+'/api/v1/me')).json()).data;
 const id='b6fa9840-2b4d-4948-a599-8da2a6c4fb78';const token={id,name:'弹窗验证令牌',scopes:['run:trigger','run:read'],environmentIds:[],repository:null,createdAt:new Date().toISOString(),expiresAt:new Date(Date.now()+86400000).toISOString(),revokedAt:null};
 await p.route('**/api/v1/tokens',r=>r.fulfill({json:{data:[token]}}));await p.route('**/api/v1/tokens/'+id,r=>r.fulfill({json:{data:token}}));
 async function open(){await p.getByRole('button',{name:'任务调度与执行',exact:true}).click();await p.getByRole('button',{name:'API / CI 触发',exact:true}).click();await p.getByRole('region',{name:'执行令牌管理',exact:true}).getByRole('button',{name:'查看详情',exact:true}).click();}
 await open();let d=p.getByRole('dialog',{name:'执行令牌详情',exact:true});assert.ok((await d.boundingBox()).width>=740);await d.getByRole('button',{name:'复制令牌 ID',exact:true}).click();assert.equal(await p.evaluate(()=>navigator.clipboard.readText()),id);
 const rect=await d.locator('code').evaluate(x=>({height:x.getBoundingClientRect().height,lineHeight:parseFloat(getComputedStyle(x).lineHeight),width:x.clientWidth,scrollWidth:x.scrollWidth}));assert.ok(rect.height<rect.lineHeight*2+16);assert.equal(rect.width,rect.scrollWidth);
 await d.getByRole('button',{name:'关闭',exact:true}).click();await p.route('**/api/v1/me',r=>r.fulfill({json:{data:{...me,permissions:me.permissions.filter(v=>v!=='rbac:write')}}}));await p.reload();await open();d=p.getByRole('dialog',{name:'执行令牌详情',exact:true});await d.getByText('************************************',{exact:true}).waitFor();assert.equal(await d.getByRole('button',{name:'复制令牌 ID'}).count(),0);assert.ok(!(await d.innerText()).includes(id));
 }finally{await browser.close();}
});
