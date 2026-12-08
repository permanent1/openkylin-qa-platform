import assert from 'node:assert/strict';
import test from 'node:test';
import { chromium } from 'playwright';
const web=process.env.W56_TEST_WEB_URL??'http://127.0.0.1:5175';
test('business mutations show bottom-right green/red feedback above a dialog; reads remain quiet', {timeout:30000},async()=>{
 const browser=await chromium.launch();try{
  const page=await browser.newPage({viewport:{width:1440,height:900}});page.setDefaultTimeout(5000);const errors=[];page.on('pageerror',e=>errors.push(e.message));
  await page.route('**/notice-test',route=>route.fulfill({contentType:'text/html',body:`<!doctype html><html><head><meta charset="utf-8"><script type="module">import R from '/@react-refresh';R.injectIntoGlobalHook(window);window.$RefreshReg$=()=>{};window.$RefreshSig$=()=>t=>t;window.__vite_plugin_react_preamble_installed__=true;</script></head><body><div id="root"></div><dialog id="dialog"><button id="ok">保存</button><button id="bad">删除</button><button id="validation">校验</button></dialog><button id="show">打开弹窗</button><script type="module">import React from '/node_modules/.vite/deps/react.js';import ReactDOM from '/node_modules/.vite/deps/react-dom_client.js';import ToastHost from '/src/catalog/ToastHost.tsx';import {writeResource,getResource} from '/src/catalog/client.ts';import '/src/styles.css';ReactDOM.createRoot(document.getElementById('root')).render(React.createElement(ToastHost));document.getElementById('show').onclick=()=>document.getElementById('dialog').showModal();for(const [id,path,method] of [['ok','/settings/test','PATCH'],['bad','/broken','DELETE'],['validation','/journeys/test/validate','POST']])document.getElementById(id).onclick=()=>writeResource(path,{method,csrf:'test',body:{}}).catch(()=>{});window.readTest=()=>getResource('/settings/test');</script></body></html>`}));
  await page.route('**/api/v1/**',route=>{
   if(route.request().url().endsWith('/broken'))return route.fulfill({status:409,json:{error:{message:'当前仍在执行'}}});
   return route.fulfill({json:{data:route.request().url().endsWith('/validate')?{valid:false}:{saved:true}}});
  });
  await page.goto(web+'/notice-test');await page.waitForFunction(()=>window.readTest);await page.evaluate(()=>window.readTest());assert.equal(await page.getByRole('status').count(),0);
  await page.getByRole('button',{name:'打开弹窗'}).click();await page.getByRole('button',{name:'保存',exact:true}).click();
  const success=page.getByRole('status');await success.waitFor();assert.equal(await success.evaluate(e=>getComputedStyle(e).backgroundColor),'rgb(0, 135, 90)');
  const box=await success.boundingBox();assert.ok(box.x>900&&box.y>700);
  await success.getByRole('button',{name:'关闭操作提醒'}).click();await success.waitFor({state:'detached'});
  await page.getByRole('button',{name:'删除',exact:true}).click();const error=page.getByRole('alert');await error.getByText('当前仍在执行').waitFor();assert.equal(await error.evaluate(e=>getComputedStyle(e).backgroundColor),'rgb(198, 40, 61)');
  await error.getByRole('button').click();await page.getByRole('button',{name:'校验',exact:true}).click();await page.getByRole('alert').getByText('校验未通过，请检查页面中的问题').waitFor();
  await page.getByRole('alert').waitFor({state:'detached',timeout:7000});assert.deepEqual(errors,[]);
 }finally{await browser.close();}
});

test('administrator deletes an unused journey from its row with confirmation', {timeout:40000},async()=>{
 const browser=await chromium.launch();try{
  const page=await browser.newPage({viewport:{width:1550,height:1000}});page.setDefaultTimeout(12000);const errors=[];page.on('pageerror',e=>errors.push(e.message));
  await page.goto(web);await page.getByLabel('密码',{exact:true}).fill(process.env.DEV_ADMIN_PASSWORD);await page.getByRole('button',{name:'登录',exact:true}).click();
  await page.getByRole('button',{name:'用户旅程与 DSL',exact:true}).waitFor();
  const me=(await(await page.request.get(web+'/api/v1/me')).json()).data;
  const name='可删除旅程 '+crypto.randomUUID().slice(0,8);const r=await page.request.post(web+'/api/v1/journeys',{headers:{'X-CSRF-Token':me.csrfToken},data:{name,slug:'delete-'+crypto.randomUUID(),persona:'开发者'}});assert.equal(r.status(),201);
  await page.getByRole('button',{name:'用户旅程与 DSL',exact:true}).click();await page.getByRole('searchbox',{name:'搜索旅程'}).fill(name);
  const row=page.getByRole('table',{name:'用户旅程列表'}).getByRole('row').filter({hasText:name});await row.getByRole('button',{name:'删除旅程 '+name}).click();
  const dialog=page.getByRole('dialog',{name:'删除用户旅程'});await dialog.getByRole('button',{name:'取消',exact:true}).click();await row.waitFor();
  await row.getByRole('button',{name:'删除旅程 '+name}).click();await dialog.getByRole('button',{name:'确认删除旅程'}).click();await dialog.waitFor({state:'hidden'});await row.waitFor({state:'detached'});
  await page.getByRole('status').getByText('删除成功',{exact:true}).waitFor();
  assert.deepEqual(errors,[]);
 }finally{await browser.close();}
});

