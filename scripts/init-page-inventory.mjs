import assert from 'node:assert/strict';
import {mkdir,writeFile} from 'node:fs/promises';
import {randomUUID} from 'node:crypto';
import {setTimeout as sleep} from 'node:timers/promises';
import {normalizePageUrl,publicCommunityPaths} from '../packages/contracts/dist/index.js';

// Defaults to a reviewable dry run. Only current, registered community paths are considered.
const args=new Set(process.argv.slice(2));assert.ok([...args].every(x=>['--apply','--approve','--probe'].includes(x)));
assert.ok(!args.has('--probe')||args.has('--approve')&&args.has('--apply'),'--probe requires --apply --approve');
const root=new URL(process.env.PAGE_API_URL??'http://127.0.0.1:4300');
assert.ok(['127.0.0.1','localhost'].includes(root.hostname),'Use the local platform API');
const headers={};
async function call(path,method='GET',body,extra={}){
 const r=await fetch(new URL('/api/v1'+path,root),{method,headers:{...headers,...extra,...(body&&{'Content-Type':'application/json'})},body:body&&JSON.stringify(body),signal:AbortSignal.timeout(10000)});
 const payload=r.status===204?null:await r.json();if(!r.ok)throw Error(path+': '+(payload?.error?.code??r.status));return {data:payload?.data,response:r};
}
const login=await call('/auth/login','POST',{username:'admin',password:process.env.DEV_ADMIN_PASSWORD});
headers.Cookie=login.response.headers.get('set-cookie').split(';')[0];headers['X-CSRF-Token']=(await call('/me')).data.csrfToken;
async function list(path){let cursor;const result=[];do{const r=await fetch(new URL('/api/v1'+path+(cursor?'?cursor='+cursor:''),root),{headers});assert.ok(r.ok);const p=await r.json();result.push(...p.data);cursor=p.page.nextCursor;}while(cursor);return result;}
const env=(await list('/environments')).find(e=>e.slug==='community-public');assert.ok(env?.enabled);
const sites=(await list('/sites')).filter(s=>s.slug.startsWith('public-')&&s.enabled).sort((a,b)=>Number(a.slug==='public-home')-Number(b.slug==='public-home')),inventory=(await call('/pages?environmentId='+env.id)).data;
const records=[],omitted=[],seen=new Set();
for(const s of sites){
 const origin=env.siteOrigins[s.id];if(!origin)continue;
 for(const path of publicCommunityPaths(s.slug,origin,s.allowedReadPaths)){
  const url=normalizePageUrl(path,origin);if(!url){omitted.push({site:s.name,path,reason:'登录、账号、下载或非普通只读页面不纳入全局探测'});continue;}
  if(seen.has(url)){omitted.push({site:s.name,path,reason:'共享 URL 已归属到专属平台，不重复计算页面'});continue;}seen.add(url);
  let page=inventory.find(p=>p.siteId===s.id&&p.url===url);
  const core=s.slug==='public-home'&&path==='/index-cn.html'||s.slug==='public-docs'&&path==='/zh/home';
  if(args.has('--apply')&&!page)page=(await call('/pages','POST',{environmentId:env.id,siteId:s.id,url,name:s.name+' · '+path,core,expectedTitle:core?'openKylin':'',expectedText:core?'openKylin':''})).data;
  if(args.has('--apply')&&args.has('--approve')&&page?.status==='PENDING')page=(await call('/pages/'+page.id+'/approve','POST',{status:'APPROVED',reason:'按当前已登记社区只读路径初始化；不扩展资产授权'},{'If-Match':'"r'+page.revision+'"'})).data;
  records.push({site:s.name,url,core,id:page?.id,status:page?.status??'DRY_RUN'});
 }
}
await mkdir('test-results/a2-public',{recursive:true});
const output={generatedAt:new Date().toISOString(),records,omitted};
if(args.has('--probe')){
 const job=(await call('/page-probes','POST',{environmentId:env.id},{'Idempotency-Key':randomUUID()})).data;
 console.log('Queued page probe '+job.id+' ('+job.inventoryCount+' pages)');
 for(let i=0;i<600;i++){const d=(await call('/page-probes/'+job.id)).data;if(d.finishedAt){output.probe=d;break;}await sleep(1000);}
 assert.ok(output.probe,'Probe still running; inspect the task in the UI');
 output.coverage=(await call('/pages/coverage?environmentId='+env.id)).data;
}
await writeFile('test-results/a2-public/initialization.json',JSON.stringify(output,null,2)+'\n');
console.log(JSON.stringify({pages:records.length,omitted:omitted.length,coverage:output.coverage,results:output.probe?.items.map(i=>({url:i.snapshot.url,status:i.result?.status,reason:i.result?.reason}))},null,2));
