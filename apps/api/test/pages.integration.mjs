import assert from 'node:assert/strict';
import test from 'node:test';
import { randomUUID } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import { Pool } from 'pg';
const base = process.env.W78_TEST_API_URL;
test('page inventory approval, immutable probe denominator, discovery and response validation', { timeout: 180000 }, async () => {
 const h = {}; const call = async (p, method='GET', data, status=200, extra={}) => {
  const r=await fetch(base+'/api/v1'+p,{method,headers:{...h,...extra,...(data&&{'Content-Type':'application/json'})},body:data&&JSON.stringify(data)});
  const body=r.status===204?{}:await r.json();assert.equal(r.status,status,JSON.stringify(body));return {data:body.data,response:r};
 };
 const l=await call('/auth/login','POST',{username:'admin',password:process.env.DEV_ADMIN_PASSWORD},204);
 h.Cookie=l.response.headers.get('set-cookie').split(';')[0];h['X-CSRF-Token']=(await call('/me')).data.csrfToken;
 await call('/pages?environmentId='+randomUUID());
 const env=(await call('/environments')).data.find(e=>e.slug==='staging'); const site=(await call('/sites?q=fixture-docs')).data.find(s=>s.slug==='fixture-docs');
 const listed=await call('/pages?environmentId='+env.id);assert.ok(Array.isArray(listed.data));
 await call('/sites/'+site.id,'PATCH',{allowedReadPaths:[...new Set([...site.allowedReadPaths,'/guide','/a2-discover','/a2-direct','/a2-sitemap.xml','/a2-soft','/a2-empty','/a2-redirect','/a2-head','/a2-slow','/missing'])]},200,{'If-Match':'"r'+site.revision+'"'});
 const add=async(path,core=false)=> (await call('/pages','POST',{name:path,environmentId:env.id,siteId:site.id,url:path,core,expectedTitle:core?'安装指南':'',expectedText:core?'系统要求':''},201)).data;
 const decision=async(p,status='APPROVED')=> (await call('/pages/'+p.id+'/approve','POST',{status,reason:'测试审批'},200,{'If-Match':'"r'+p.revision+'"'})).data;
 let page=await add('/guide',true);
 await call('/page-probes','POST',{environmentId:env.id},422,{'Idempotency-Key':randomUUID()});
 page=await decision(page); await call('/pages/'+page.id+'/approve','POST',{status:'APPROVED',reason:'旧版本'},412,{'If-Match':'"r1"'});
 const paths=['/missing','/a2-soft','/a2-empty','/a2-head','/a2-redirect'];
 for(const p of paths) await decision(await add(p));
 const key=randomUUID();const start=()=>call('/page-probes','POST',{environmentId:env.id},202,{'Idempotency-Key':key});
 const job=(await start()).data;assert.equal((await start()).data.id,job.id);assert.equal(job.inventoryCount,6);
 await decision(await add('/a2-discover'));
 const until=async(p)=>{for(let i=0;i<350;i++){const v=(await call(p)).data;if(v.finishedAt)return v;await sleep(100);}assert.fail('probe timeout');};
 const result=await until('/page-probes/'+job.id);assert.equal(result.items.length,6);
 const byPath=p=>result.items.find(i=>i.snapshot.url.endsWith(p));
 assert.equal(byPath('/guide').result.status,'AVAILABLE');assert.ok(byPath('/guide').result.browser);
 assert.equal(byPath('/missing').result.reason,'HTTP_404');assert.equal(byPath('/a2-soft').result.reason,'SOFT_ERROR_PAGE');
 assert.equal(byPath('/a2-empty').result.reason,'EMPTY_CONTENT');assert.equal(byPath('/a2-head').result.method,'GET');
 assert.equal(byPath('/a2-redirect').result.status,'AVAILABLE');assert.equal(byPath('/a2-redirect').result.redirectChain.length,1);
 const cov=(await call('/pages/coverage?environmentId='+env.id)).data;assert.equal(cov.approved,7);assert.equal(cov.covered,6);assert.equal(cov.failed,3);
 const seed=(await call('/pages?environmentId='+env.id)).data.find(p=>p.url.endsWith('/a2-discover'));
 const d=(await call('/pages/discover','POST',{pageId:seed.id,mode:'LINK'},202,{'Idempotency-Key':randomUUID()})).data;
 const discovery=await until('/page-probes/'+d.id);
 let inventory=(await call('/pages?environmentId='+env.id)).data;
 assert.ok(!inventory.some(p=>p.url.endsWith('/a2-new')),'discovery must not auto-enrol');
 const candidate=discovery.items[0].result.candidates.find(p=>p.url.endsWith('/a2-new'));assert.ok(candidate);assert.ok(!candidate.name.startsWith('http'));
 const direct=discovery.items[0].result.candidates.find(p=>p.url.endsWith('/a2-direct'));assert.ok(direct.pathAuthorized);
 const directImported=(await call('/pages/discover/import','POST',{jobId:d.id,approve:true,pages:[{url:direct.url,name:direct.name}]})).data;
 assert.equal(directImported.pages[0].status,'APPROVED');await decision(directImported.pages[0],'EXCLUDED');
 const importBody={jobId:d.id,approve:false,pages:[{url:candidate.url,name:'发现的新导航'}]};
 await call('/pages/discover/import','POST',{...importBody,pages:[{url:new URL('/invented',site.origin).href,name:'伪造候选'}]},422);
 await call('/pages/discover/import','POST',{...importBody,approve:true},422);
 assert.equal((await call('/pages/discover/import','POST',importBody)).data.added,1);
 assert.equal((await call('/pages/discover/import','POST',importBody)).data.added,0,'replay must not duplicate');
 inventory=(await call('/pages?environmentId='+env.id)).data;
 const discovered=inventory.find(p=>p.url.endsWith('/a2-new'));assert.equal(discovered.status,'PENDING');assert.equal(discovered.name,'发现的新导航');
 await call('/pages/'+discovered.id+'/approve','POST',{status:'APPROVED',reason:'未授权'},422,{'If-Match':'"r'+discovered.revision+'"'});
 assert.ok(!inventory.some(p=>p.url.endsWith('/a2-export.zip')),'downloads must not pollute inventory');
 const excluded=(await call('/pages/'+discovered.id+'/approve','POST',{status:'EXCLUDED'},200,{'If-Match':'"r'+discovered.revision+'"'})).data;assert.ok(excluded.reason);
 const sitemap=await decision(await add('/a2-sitemap.xml'));
 const sm=(await call('/pages/discover','POST',{pageId:sitemap.id,mode:'SITEMAP'},202,{'Idempotency-Key':randomUUID()})).data;const smResult=await until('/page-probes/'+sm.id);
 const map=smResult.items[0].result.candidates.find(p=>p.url.endsWith('/a2-map-page'));assert.ok(map);
 await call('/pages/discover/import','POST',{jobId:sm.id,approve:false,pages:[{url:map.url,name:'站点地图导航'}]});
 const imported=(await call('/pages?environmentId='+env.id)).data.find(p=>p.url===map.url);assert.equal(imported.status,'PENDING');
 const rootMap=(await call('/pages/discover','POST',{pageId:page.id,mode:'SITEMAP'},202,{'Idempotency-Key':randomUUID()})).data;
 const rootResult=(await until('/page-probes/'+rootMap.id)).items[0].result;
 assert.equal(rootResult.reason,'DISCOVERY_REVIEW_REQUIRED');assert.equal(rootResult.discoveryScanned,1);assert.deepEqual(rootResult.candidates,[],'existing paths are not new candidates');
 assert.ok(rootResult.sitemapSources.some(s=>s.outcome==='INDEX'));assert.ok(rootResult.sitemapSources.some(s=>s.outcome==='URLSET'));
 assert.ok(rootResult.sitemapSources.every(s=>new URL(s.url).origin===site.origin),'never fetch external index URLs');
 await call('/pages/decide','POST',{status:'APPROVED',pages:[{id:imported.id,revision:imported.revision}]},422);
 const batch=await call('/pages/decide','POST',{status:'EXCLUDED',pages:[{id:imported.id,revision:imported.revision}]});assert.equal(batch.data.pages[0].status,'EXCLUDED');
 await call('/pages/decide','POST',{status:'EXCLUDED',pages:[{id:imported.id,revision:imported.revision}]},412);
 const updatedSite=(await call('/sites/'+site.id)).data;
 await call('/sites/'+site.id,'PATCH',{allowedReadPaths:[...updatedSite.allowedReadPaths,'/a2-bulk-a','/a2-bulk-b']},200,{'If-Match':'"r'+updatedSite.revision+'"'});
 const bulkA=await add('/a2-bulk-a'),bulkB=await add('/a2-bulk-b');
 const select=p=>({id:p.id,revision:p.revision});
 await call('/pages/decide','POST',{status:'APPROVED',pages:[select(bulkA),select(excluded)]},422);
 assert.equal((await call('/pages?environmentId='+env.id)).data.find(p=>p.id===bulkA.id).status,'PENDING','any denied item rolls the whole batch back');
 const approved=(await call('/pages/decide','POST',{status:'APPROVED',pages:[select(bulkA),select(bulkB)]})).data.pages;assert.ok(approved.every(p=>p.status==='APPROVED'&&p.reason));
 await call('/pages/decide','POST',{status:'EXCLUDED',pages:approved.map(select)});
 await call('/pages/discover/import','POST',{jobId:job.id,approve:false,pages:[{url:map.url,name:'无效的来源任务'}]},422);
 const mapSite=(await call('/sites/'+site.id)).data;
 await call('/sites/'+site.id,'PATCH',{allowedReadPaths:[...mapSite.allowedReadPaths,'/a2-map-page']},200,{'If-Match':'"r'+mapSite.revision+'"'});
 // Revoking a seed invalidates even previously captured candidate snapshots.
 const oldSeed=await call('/pages/'+seed.id,'PATCH',{name:'重命名发现源',core:false,expectedTitle:'',expectedText:''},200,{'If-Match':'"r'+seed.revision+'"'});
 await call('/pages/discover/import','POST',importBody,409);
 await decision(oldSeed.data);
 await call('/page-probe-schedule','PUT',{environmentId:env.id,enabled:false,intervalMinutes:30});
 const slow=await decision(await add('/a2-slow'));
 const cb=(await call('/page-probes','POST',{environmentId:env.id},202,{'Idempotency-Key':randomUUID()})).data;
 await call('/page-probes/'+cb.id+'/cancel','POST',{},200);const cancelled=await until('/page-probes/'+cb.id);assert.equal(cancelled.status,'CANCELLED');
 assert.ok(cancelled.items.some(i=>i.status==='CANCELLED'));
 const db=new Pool({connectionString:process.env.W78_TEST_DATABASE_URL});try{
  const alias=(await db.query(`INSERT INTO sites(slug,name,facility_kind,owner,origin,enabled,health_path,allowed_read_paths,sla_ms,rate_limit_per_sec,max_concurrent)
   SELECT 'a2-shared-alias','共享来源别名',facility_kind,owner,origin,true,health_path,allowed_read_paths,sla_ms,rate_limit_per_sec,max_concurrent FROM sites WHERE id=$1 RETURNING id`,[site.id])).rows[0];
  try{
   await db.query(`UPDATE environment_revisions SET site_origins=site_origins||jsonb_build_object($2::text,$3::text) WHERE id=(SELECT current_revision_id FROM environments WHERE id=$1)`,[env.id,alias.id,site.origin]);
   await call('/pages','POST',{name:'重复页面',environmentId:env.id,siteId:alias.id,url:'/guide',core:false,expectedTitle:'',expectedText:''},409);
   const excludedDuplicate=(await db.query(`INSERT INTO page_inventory(environment_id,site_id,url,name,core,expected_title,expected_text,status,source)
    VALUES($1,$2,$3,'旧页面',false,'','','EXCLUDED','LINK') RETURNING id,revision`,[env.id,alias.id,new URL('/guide',site.origin).href])).rows[0];
   const renamed=await call('/pages/'+excludedDuplicate.id,'PATCH',{name:'已排除的重复指南',core:false,expectedTitle:'',expectedText:''},200,{'If-Match':'"r'+excludedDuplicate.revision+'"'});
   assert.equal(renamed.data.status,'EXCLUDED','renaming a duplicate must not re-enrol it');
   await call('/pages/'+excludedDuplicate.id+'/approve','POST',{status:'APPROVED',reason:'不能批准重复资产'},409,{'If-Match':'"r'+renamed.data.revision+'"'});
   await db.query('DELETE FROM page_inventory WHERE id=$1',[excludedDuplicate.id]);
  }finally{
   await db.query('UPDATE environment_revisions SET site_origins=site_origins-$2::text WHERE id=(SELECT current_revision_id FROM environments WHERE id=$1)',[env.id,alias.id]);
   await db.query('DELETE FROM sites WHERE id=$1',[alias.id]);
  }
  await call('/page-probe-schedule','PUT',{environmentId:env.id,enabled:true,intervalMinutes:30});
  await db.query('UPDATE page_probe_schedules SET next_run_at=now() WHERE environment_id=$1',[env.id]);
  let found;for(let i=0;i<100;i++){found=(await call('/page-probes?environmentId='+env.id)).data.find(j=>j.trigger==='SCHEDULE');if(found)break;await sleep(100);}assert.ok(found);
  await call('/page-probes/'+found.id+'/cancel','POST',{},200);await until('/page-probes/'+found.id);
  await call('/page-probe-schedule','PUT',{environmentId:env.id,enabled:false,intervalMinutes:30});
  // Keep one page approved per fault scenario: these are fixture-only SQL changes, not production configuration.
  await db.query("UPDATE page_inventory SET status='EXCLUDED',revision=revision+1 WHERE environment_id=$1",[env.id]);
  const latestSite=(await call('/sites/'+site.id)).data;
  const guards=['page','site','environment','cancel'].map(s=>'/a2-guard-'+s);
  await call('/sites/'+site.id,'PATCH',{allowedReadPaths:[...latestSite.allowedReadPaths,...guards,'/a2-recover']},200,{'If-Match':'"r'+latestSite.revision+'"'});
  for(const mode of ['page','site','environment','cancel']){
   const path='/a2-guard-'+mode,p=await decision(await add(path));
   const before=(await (await fetch(site.origin+'/a2-counts')).json())['HEAD '+path]??0;
   const job=(await call('/pages/discover','POST',{pageId:p.id,mode:'LINK'},202,{'Idempotency-Key':randomUUID()})).data;
   let sent=false;for(let i=0;i<150;i++){const counts=await (await fetch(site.origin+'/a2-counts')).json();if((counts['HEAD '+path]??0)>before){sent=true;break;}await sleep(100);}assert.ok(sent,'HEAD started '+mode);
   if(mode==='page')await decision(p,'EXCLUDED');
   if(mode==='site')await db.query('UPDATE sites SET enabled=false WHERE id=$1',[site.id]);
   if(mode==='environment')await db.query('UPDATE environments SET enabled=false WHERE id=$1',[env.id]);
   if(mode==='cancel')await call('/page-probes/'+job.id+'/cancel','POST',{});
   const result=await until('/page-probes/'+job.id);assert.equal(result.items[0].result.status,'SKIPPED',mode);
   const counts=await (await fetch(site.origin+'/a2-counts')).json();assert.equal(counts['GET '+path]??0,0,'no GET after '+mode);
   await db.query('UPDATE sites SET enabled=true WHERE id=$1',[site.id]);await db.query('UPDATE environments SET enabled=true WHERE id=$1',[env.id]);
   await db.query("UPDATE page_inventory SET status='EXCLUDED',revision=revision+1 WHERE id=$1",[p.id]);
  }
  const timeout=await decision((await call('/pages?environmentId='+env.id)).data.find(p=>p.url.endsWith('/a2-slow')));
  const timed=(await call('/page-probes','POST',{environmentId:env.id},202,{'Idempotency-Key':randomUUID()})).data;
  assert.equal((await until('/page-probes/'+timed.id)).items[0].result.reason,'PROBE_TIMEOUT');
  // Re-probe the same approved entry after the fixture recovers: historical failure remains intact.
  await db.query("UPDATE page_inventory SET status='EXCLUDED',revision=revision+1 WHERE id=$1",[timeout.id]);
  await decision(await add('/a2-recover'));
  const failure=(await call('/page-probes','POST',{environmentId:env.id},202,{'Idempotency-Key':randomUUID()})).data;
  assert.equal((await until('/page-probes/'+failure.id)).items[0].result.reason,'HTTP_503');
  const recovery=(await call('/page-probes','POST',{environmentId:env.id},202,{'Idempotency-Key':randomUUID()})).data;
  assert.equal((await until('/page-probes/'+recovery.id)).items[0].result.status,'AVAILABLE');
  assert.equal((await call('/pages/coverage?environmentId='+env.id)).data.available,1);
  assert.equal((await call('/page-probes/'+failure.id)).data.items[0].result.reason,'HTTP_503');
  await db.query("UPDATE page_inventory SET status='EXCLUDED',revision=revision+1 WHERE environment_id=$1",[env.id]);
  await call('/page-probe-schedule','PUT',{environmentId:env.id,enabled:true,intervalMinutes:30});
  await db.query('UPDATE page_probe_schedules SET next_run_at=now() WHERE environment_id=$1',[env.id]);
  let paused;for(let i=0;i<50;i++){paused=(await call('/page-probe-schedule?environmentId='+env.id)).data;if(!paused.enabled)break;await sleep(100);}assert.equal(paused.lastError,'NO_APPROVED_PAGES');assert.equal(paused.enabled,false);
  const lostId=randomUUID(),actor=(await call('/me')).data.id;
  await db.query("INSERT INTO page_probe_jobs(id,environment_id,actor_id,request_key,kind,trigger,inventory_count,status) VALUES($1,$2,$3,$4,'PROBE','MANUAL',1,'RUNNING')",[lostId,env.id,actor,randomUUID()]);
  await db.query("INSERT INTO page_probe_items(job_id,page_id,snapshot,status,lease_token,lease_until) VALUES($1,$2,$3,'RUNNING',$4,now()-interval '1 second')",[lostId,timeout.id,timeout,randomUUID()]);
  const lost=await until('/page-probes/'+lostId);assert.equal(lost.items[0].result.reason,'WORKER_LOST');assert.equal(lost.items[0].status,'FAILED');
 }finally{await db.end();}
});
