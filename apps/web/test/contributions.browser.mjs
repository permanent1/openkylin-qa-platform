import assert from 'node:assert/strict';import test from 'node:test';import {chromium} from 'playwright';import {randomUUID} from 'node:crypto';
test('contribution UI registers evidence without claiming a merged PR and exports the ledger',{timeout:60000},async()=>{
 const browser=await chromium.launch();try{const page=await browser.newPage({viewport:{width:1600,height:1000}});page.setDefaultTimeout(10000);const errors=[];page.on('pageerror',e=>errors.push(e.message));
 await page.goto(process.env.W78_TEST_WEB_URL);await page.getByLabel('密码',{exact:true}).fill(process.env.DEV_ADMIN_PASSWORD);await page.getByRole('button',{name:'登录',exact:true}).click();
 await page.getByRole('button',{name:'资产环境与权限',exact:true}).click();await page.getByRole('button',{name:'开源贡献与交付',exact:true}).click();
 await page.getByRole('button',{name:'登记仓库',exact:true}).click();const repo=page.getByRole('dialog',{name:'贡献仓库配置'});
 await repo.getByLabel('仓库名称').fill('浏览器贡献仓库');await repo.getByLabel('仓库地址').fill('https://gitee.com/a3-ui/'+randomUUID());await repo.getByRole('button',{name:'保存仓库'}).click();await repo.waitFor({state:'hidden'});
 await page.getByRole('button',{name:'登记贡献',exact:true}).click();const dlg=page.getByRole('dialog',{name:'登记开源贡献'});
 await dlg.getByLabel('贡献标题').fill('浏览器验证贡献计划');await dlg.getByLabel('公开作者用户名').fill('tester');await dlg.getByRole('button',{name:'保存贡献'}).click();await dlg.waitFor({state:'hidden'});
 const row=page.getByRole('table',{name:'贡献台账'}).getByRole('row').filter({hasText:'浏览器验证贡献计划'});await row.getByText('计划中',{exact:true}).waitFor();await row.getByText('未核验',{exact:true}).waitFor();
 await row.getByRole('button',{name:'编辑',exact:true}).click();const edit=page.getByRole('dialog',{name:'编辑开源贡献'});await edit.getByLabel('贡献标题').fill('浏览器编辑贡献计划');await edit.getByLabel('关联文档（每行一项）').fill('docs/OPERATIONS.md');await edit.getByRole('button',{name:'保存贡献'}).click();await edit.waitFor({state:'hidden'});
 const changed=page.getByRole('row').filter({hasText:'浏览器编辑贡献计划'});await changed.getByRole('button',{name:'核验历史'}).click();const history=page.getByRole('dialog',{name:'贡献核验历史'});await history.getByText('暂无核验记录').waitFor();await history.getByRole('button',{name:'关闭弹窗'}).click();
 await page.getByRole('listitem').filter({hasText:'浏览器贡献仓库'}).getByRole('button',{name:'配置仓库'}).click();const config=page.getByRole('dialog',{name:'贡献仓库配置'});await config.getByRole('checkbox').check();await config.getByLabel('确认依据').fill('隔离测试中确认');await config.getByRole('button',{name:'保存仓库'}).click();await config.waitFor({state:'hidden'});
 await changed.getByRole('button',{name:'编辑',exact:true}).click();const pushed=page.getByRole('dialog',{name:'编辑开源贡献'});
 for(const [label,v] of [['分支','feat/contribution'],['Commit SHA（40位）','b'.repeat(40)],['提交PR时间（ISO）','2026-12-01T01:00:00Z']])await pushed.getByLabel(label,{exact:true}).fill(v);
 await pushed.getByLabel('登记阶段',{exact:true}).selectOption('PUSHED');await pushed.getByLabel('贡献类别',{exact:true}).selectOption('DOCS');await pushed.getByRole('button',{name:'保存贡献'}).click();await pushed.waitFor({state:'hidden'});
 await page.route('**/api/v1/contributions/*/verify',r=>r.fulfill({status:503,contentType:'application/json',body:JSON.stringify({error:{code:'TEST_REMOTE_OFFLINE',message:'离线核验测试'}})}));
 await changed.getByRole('button',{name:'公开API核验'}).click();await page.getByRole('main').getByRole('alert').getByText('离线核验测试').waitFor();await page.unroute('**/api/v1/contributions/*/verify');
 await page.getByRole('row').filter({hasText:'编辑使核验失效'}).getByRole('button',{name:'核验历史'}).click();await page.getByRole('dialog',{name:'贡献核验历史'}).getByText('核验通过',{exact:false}).waitFor();await page.getByRole('dialog',{name:'贡献核验历史'}).getByRole('button',{name:'关闭弹窗'}).click();
 await page.getByLabel('贡献阶段筛选').selectOption('PUSHED');await changed.waitFor();await page.getByLabel('贡献阶段筛选').selectOption('');
 const json=async p=>(await(await page.request.get(process.env.W78_TEST_WEB_URL+'/api/v1'+p)).json()).data;
 const repository=(await json('/contribution-repositories')).find(r=>r.name==='浏览器贡献仓库'),me=await json('/me');
 const update=await page.request.patch(process.env.W78_TEST_WEB_URL+'/api/v1/contribution-repositories/'+repository.id,{headers:{'X-CSRF-Token':me.csrfToken,'If-Match':'"r'+repository.revision+'"'},data:{name:repository.name,url:repository.url,confirmed:true,confirmationNote:'后台更新确认依据'}});assert.equal(update.status(),200);
 await page.getByRole('button',{name:'刷新',exact:true}).click();await page.getByText('后台更新确认依据',{exact:true}).waitFor();
 const download=page.waitForEvent('download');await page.getByRole('button',{name:'导出台账 JSON'}).click();assert.equal((await download).suggestedFilename(),'contributions.json');assert.deepEqual(errors,[]);
 }finally{await browser.close();}
});
