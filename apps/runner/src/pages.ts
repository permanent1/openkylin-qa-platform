import {randomUUID} from 'node:crypto';
import {performance} from 'node:perf_hooks';
import {setTimeout as sleep} from 'node:timers/promises';
import type {Pool} from 'pg';
import {chromium} from 'playwright';
import {normalizePageUrl,pageOwner,pageDiscoveryCandidates,isPublicCommunityEnvironment,publicCommunityPaths,type PageRecord,type PageSite,type PageProbeResult} from '@openkylin/contracts';
import {RunStore} from './store.js';
import {ReadonlyAssets} from './readonly-assets.js';
import {retryAfterMs} from './retry.js';
import {discoverSitemap,sitemapMetadataUrl,readSitemapBody} from './pages/sitemap.js';

type Scope=PageSite&{sla:number;slug:string};
async function scopes(pool:Pool,envId:string,fixtures:readonly string[]){
 const {rows:[env]}=await pool.query(`SELECT e.slug,e.kind,e.enabled,r.site_origins AS origins,r.variables,r.credential_refs AS credentials
 FROM environments e JOIN environment_revisions r ON r.id=e.current_revision_id WHERE e.id=$1`,[envId]);
 if(!env?.enabled||env.kind==='PRODUCTION'||(isPublicCommunityEnvironment(env.slug)&&(process.env.COMMUNITY_PUBLIC_ENABLED!=='1'||Object.keys(env.variables).length||Object.keys(env.credentials).length)))return [];
 const {rows:sites}=await pool.query('SELECT id,slug,name,allowed_read_paths AS paths,sla_ms AS sla FROM sites WHERE enabled');
 return sites.flatMap(s=>{const origin=env.origins[s.id];if(!origin)return [];const paths=isPublicCommunityEnvironment(env.slug)?publicCommunityPaths(s.slug,origin,s.paths):fixtures.includes(origin)?s.paths:[];
  return paths.length?[{...s,origin,paths} as Scope]:[];});
}
type Item={id:string;jobId:string;envId:string;actorId:string;kind:string;snapshot:PageRecord;token:string};
export async function executePageProbe(pool:Pool,fixtures:readonly string[]){
 const client=await pool.connect();let item:Item|undefined;
 try{
  await client.query('BEGIN');await client.query('SELECT pg_advisory_xact_lock(78107289)');
  await client.query(`UPDATE page_probe_items SET status='FAILED',result='{"status":"FAILED","reason":"WORKER_LOST"}',lease_token=NULL,lease_until=NULL WHERE status='RUNNING' AND lease_until<now()`);
  await client.query(`UPDATE page_probe_items i SET status='CANCELLED',result='{"status":"SKIPPED","reason":"CANCELLED"}' FROM page_probe_jobs j
   WHERE j.id=i.job_id AND j.cancel_requested_at IS NOT NULL AND i.status='PENDING'`);
  await client.query(`UPDATE page_probe_jobs j SET status=CASE WHEN cancel_requested_at IS NOT NULL THEN 'CANCELLED' ELSE 'FINISHED' END,finished_at=now()
   WHERE status IN ('QUEUED','RUNNING') AND NOT EXISTS(SELECT 1 FROM page_probe_items i WHERE i.job_id=j.id AND i.status IN ('PENDING','RUNNING'))`);
  if((await client.query("SELECT id FROM page_probe_items WHERE status='RUNNING' AND lease_until>now() LIMIT 1")).rowCount){await client.query('COMMIT');return false;}
  const {rows:[row]}=await client.query<Item>(`SELECT i.id,i.job_id AS "jobId",j.environment_id AS "envId",j.actor_id AS "actorId",j.kind,i.snapshot
   FROM page_probe_items i JOIN page_probe_jobs j ON j.id=i.job_id WHERE i.status='PENDING' AND j.status IN ('QUEUED','RUNNING') AND j.cancel_requested_at IS NULL
   AND NOT EXISTS(SELECT 1 FROM run_variants v WHERE v.status='RUNNING' AND v.lease_expires_at>now())
   AND NOT EXISTS(SELECT 1 FROM run_variants v WHERE v.status IN ('PENDING','QUEUED') AND v.queue_deadline_at>now())
   ORDER BY j.created_at,i.snapshot->>'url',i.id LIMIT 1 FOR UPDATE OF i SKIP LOCKED`);
  if(row){item={...row,token:randomUUID()};await client.query("UPDATE page_probe_items SET status='RUNNING',lease_token=$2,lease_until=now()+interval '50 seconds' WHERE id=$1",[row.id,item.token]);await client.query("UPDATE page_probe_jobs SET status='RUNNING' WHERE id=$1",[row.jobId]);}
  await client.query('COMMIT');
 }catch(e){await client.query('ROLLBACK');throw e;}finally{client.release();}
 if(!item)return false;
 const claimed=item;const stop=new AbortController();const deadline=setTimeout(()=>stop.abort(Error('PROBE_TIMEOUT')),30000);
 let polling=false;const cancel=setInterval(()=>{if(polling)return;polling=true;void pool.query('SELECT cancel_requested_at FROM page_probe_jobs WHERE id=$1',[claimed.jobId]).then(r=>{if(r.rows[0]?.cancel_requested_at)stop.abort(Error('CANCELLED'));}).finally(()=>{polling=false;}).catch(()=>{});},200);
 const store=new RunStore(pool);let result:PageProbeResult;
 const start=performance.now();let allowed:Scope[]=[];
 const authorized=(url:string)=>{const scope=pageOwner(url,allowed,claimed.snapshot.siteId);return scope&&normalizePageUrl(url,scope.origin)===url?scope as Scope:null;};
 // Run after capacity waits, immediately before every outbound request. A snapshot is not an authorization grant.
 const assertCurrent=async(assetOrigin?:string)=>{
  try{
  stop.signal.throwIfAborted();
  const {rows:[live]}=await pool.query(`SELECT j.cancel_requested_at,i.lease_token FROM page_probe_jobs j JOIN page_probe_items i ON i.job_id=j.id WHERE i.id=$1`,[claimed.id]);
  if(!live||live.cancel_requested_at||live.lease_token!==claimed.token)throw Error('CANCELLED');
  const actor=await pool.query(`SELECT 1 FROM users u JOIN user_roles ur ON ur.user_id=u.id JOIN role_permissions rp ON rp.role_id=ur.role_id
    WHERE u.id=$1 AND u.enabled AND rp.permission=$2`,[claimed.actorId,claimed.kind==='PROBE'?'run:trigger':'site:write']);
  if(!actor.rowCount)throw Error('ACTOR_FORBIDDEN');
  const {rows:[current]}=await pool.query('SELECT status,revision FROM page_inventory WHERE id=$1',[claimed.snapshot.id]);
  if(current?.status!=='APPROVED'||current.revision!==claimed.snapshot.revision)throw Error('PAGE_APPROVAL_CHANGED');
  allowed=await scopes(pool,claimed.envId,fixtures);
  if(authorized(claimed.snapshot.url)?.id!==claimed.snapshot.siteId||assetOrigin&&!allowed.some(s=>s.origin===assetOrigin))throw Error('PAGE_PATH_NOT_APPROVED');
  stop.signal.throwIfAborted();
  }catch(e){stop.abort(e);throw e;}
 };
 try{
  await assertCurrent();
  let responseLatency=0;
  const requestAllowed=(url:string)=>!!authorized(url)||(claimed.kind==='SITEMAP'&&!!sitemapMetadataUrl(url,claimed.snapshot.url));
  const network=async(url:string,method:string)=>{
   await assertCurrent();
   if(!requestAllowed(url))throw Error('REDIRECT_NOT_APPROVED');
   const slot=await store.reserveRequest(new URL(url).origin,1,3000);if(slot===null)throw Error('RATE_DEFERRED');if(slot>0)await sleep(slot,undefined,{signal:stop.signal});
   await assertCurrent();if(!requestAllowed(url))throw Error('REDIRECT_NOT_APPROVED');
   const sentAt=performance.now();
   const response=await fetch(url,{method,redirect:'manual',signal:AbortSignal.any([stop.signal,AbortSignal.timeout(5000)]),headers:{Accept:'text/html,application/xml;q=0.9', 'User-Agent':'openKylin-quality-readonly/1.0'}});
   responseLatency=Math.round(performance.now()-sentAt);
   if(response.status===429)await store.deferOrigin(new URL(url).origin,retryAfterMs(response.headers.get('retry-after')??undefined));
   return response;
  };
  if(claimed.kind==='SITEMAP'){
   const browser=await chromium.launch({timeout:5000});const close=()=>void browser.close().catch(()=>{});stop.signal.addEventListener('abort',close,{once:true});
   try{
    const page=await browser.newPage({javaScriptEnabled:false});await page.route('**/*',route=>route.abort());
    const map=await discoverSitemap({seed:claimed.snapshot.url,signal:stop.signal,request:async url=>{
     for(let n=0;;n++){
      const response=await network(url,'GET');if(response.status>=300&&response.status<400){const location=response.headers.get('location');await response.body?.cancel();const next=location&&sitemapMetadataUrl(location,url);
       if(!next||n>=3)throw Error('REDIRECT_NOT_APPROVED');url=next;continue;}
      if(response.status!==200){await response.body?.cancel();return {status:response.status,body:''};}
      return {status:response.status,body:await readSitemapBody(response)};
     }
    },parse:xml=>page.evaluate(xml=>{
     if(/<!DOCTYPE|<!ENTITY/i.test(xml))return {kind:'invalid' as const,locations:[]};
     const doc=new DOMParser().parseFromString(xml,'application/xml'),root=doc.documentElement;
     if(doc.querySelector('parsererror')||!['urlset','sitemapindex'].includes(root.localName))return {kind:'invalid' as const,locations:[]};
     const kind=root.localName as 'urlset'|'sitemapindex';
     return {kind,locations:Array.from(root.children).filter(e=>e.localName===(kind==='urlset'?'url':'sitemap')).flatMap(e=>Array.from(e.children).filter(c=>c.localName==='loc').map(c=>c.textContent?.trim()??'')).slice(0,501)};
    },xml)});
    await assertCurrent();const existing=await pool.query<{url:string}>('SELECT url FROM page_inventory WHERE environment_id=$1',[claimed.envId]);
    const discovery=pageDiscoveryCandidates(map.links,claimed.snapshot.url,allowed,claimed.snapshot.siteId,existing.rows.map(p=>p.url));
    result={status:map.reason==='SITEMAP_READ_FAILED'||map.reason==='SITEMAP_INVALID'?'FAILED':'AVAILABLE',reason:map.reason,method:'GET',durationMs:Math.round(performance.now()-start),checkedAt:new Date().toISOString(),
     discovered:discovery.candidates.length,candidates:discovery.candidates,discoverySkipped:discovery.skipped,discoveryScanned:map.links.length,sitemapSources:map.sources,discoveryTruncated:map.truncated};
   }finally{stop.signal.removeEventListener('abort',close);await browser.close();}
  }else{
  let address=claimed.snapshot.url;const redirects:string[]=[];
  // HEAD tests transport, GET validates HTML rather than accepting a soft 404.
  let head=await network(address,'HEAD');let method='HEAD+GET';if([405,501].includes(head.status))method='GET';await head.body?.cancel();
  let response:Response;
  for(let n=0;;n++){
   response=await network(address,'GET');
   if(response.status>=300&&response.status<400){const location=response.headers.get('location');await response.body?.cancel();if(!location||n>=3)throw Error('REDIRECT_LIMIT');
    const next=URL.parse(location,address);if(!next||!authorized(next.href))throw Error('REDIRECT_NOT_APPROVED');redirects.push(next.href);address=next.href;continue;}
   break;
  }
  await assertCurrent();const durationMs=responseLatency;const scope=authorized(address)!;
  const common={method,httpStatus:response.status,durationMs,redirectChain:redirects,tls:new URL(address).protocol==='https:'?'TLS_VALIDATED':'LOOPBACK_HTTP',checkedAt:new Date().toISOString()};
  if(!response.ok){await response.body?.cancel();result={...common,status:'FAILED',reason:'HTTP_'+response.status};}
  else{
   if(response.headers.get('content-disposition')||!/^(text\/html|application\/(?:xml|xhtml\+xml)|text\/xml)/i.test(response.headers.get('content-type')??'')){await response.body?.cancel();throw Error('NON_DOCUMENT');}
   if(Number(response.headers.get('content-length')??0)>1024*1024){await response.body?.cancel();throw Error('DOCUMENT_TOO_LARGE');}
   const reader=response.body?.getReader();const chunks:Uint8Array[]=[];let bytes=0;
   if(reader)try{for(;;){const r=await reader.read();if(r.done)break;bytes+=r.value.length;if(bytes>1024*1024)throw Error('DOCUMENT_TOO_LARGE');chunks.push(r.value);}}finally{await reader.cancel().catch(()=>{});}
   const html=Buffer.concat(chunks).toString('utf8');
   const browser=await chromium.launch({timeout:5000});let context=await browser.newContext({javaScriptEnabled:false,serviceWorkers:'block',viewport:{width:1440,height:900}});
   const close=()=>void browser.close().catch(()=>{});stop.signal.addEventListener('abort',close,{once:true});
   try{
    const page=await context.newPage();await page.route('**/*',route=>route.abort());await page.setContent(html,{waitUntil:'domcontentloaded',timeout:3000});
    const extracted=await page.evaluate(()=>({title:document.title.trim(),text:(document.body?.innerText??'').trim(),links:Array.from(document.querySelectorAll('a[href]')).map(e=>({href:e.getAttribute('href')??'',text:e.textContent?.trim()||e.getAttribute('aria-label')||e.getAttribute('title')||e.querySelector('img')?.getAttribute('alt')||''}))}));
    if(claimed.kind!=='PROBE'){
     const links=extracted.links;
     await assertCurrent();
     const existing=await pool.query<{url:string}>('SELECT url FROM page_inventory WHERE environment_id=$1',[claimed.envId]);
     const discovery=pageDiscoveryCandidates(links,address,allowed,claimed.snapshot.siteId,existing.rows.map(p=>p.url));
     result={...common,status:'AVAILABLE',reason:'DISCOVERY_REVIEW_REQUIRED',bytes,discovered:discovery.candidates.length,candidates:discovery.candidates,discoverySkipped:discovery.skipped,discoveryScanned:links.length};
    }else{
     let title=extracted.title,text=extracted.text;let rendered;
     if(claimed.snapshot.core){
      await context.close();context=await browser.newContext({serviceWorkers:'block',viewport:{width:1440,height:900}});const corePage=await context.newPage();
      const assets=new ReadonlyAssets({interactive:true,origins:[scope.origin],remaining:()=>Math.max(0,25000-(performance.now()-start)),signal:stop.signal,
       reserve:(origin,budget)=>store.reserveRequest(origin,16,budget),beforeRequest:assertCurrent,log:()=>{}});
      await context.routeWebSocket('**/*',socket=>void socket.close());
      await corePage.route('**/*',async route=>{
       try{await assertCurrent();}catch{return route.abort();}
       if(route.request().isNavigationRequest()){if(route.request().url()!==address)return route.abort();return route.fulfill({body:html,contentType:'text/html',headers:{'content-security-policy':`default-src 'none'; script-src 'unsafe-inline' 'unsafe-eval' ${scope.origin}; style-src 'unsafe-inline' ${scope.origin}; img-src data: ${scope.origin}; font-src data: ${scope.origin}; connect-src ${scope.origin}; form-action 'none'`}});}
       return assets.serve(route);
      });
      await corePage.goto(address,{waitUntil:'load',timeout:8000});await corePage.waitForTimeout(300);title=await corePage.title();text=await corePage.locator('body').innerText({timeout:2000});rendered={title,textLength:text.trim().length};
     }
     const soft=/^(404|not found|页面不存在|页面未找到|访问出错|服务不可用)/i.test(title)||/^(404|page not found|页面不存在)/i.test(text.trim());
     const bad=soft?'SOFT_ERROR_PAGE':!text.trim()?'EMPTY_CONTENT':claimed.snapshot.core&&(!title.includes(claimed.snapshot.expectedTitle)||!text.includes(claimed.snapshot.expectedText))?'CONTENT_ASSERTION':null;
     result={...common,title,bytes,browser:rendered,status:bad?'FAILED':durationMs>scope.sla?'DEGRADED':'AVAILABLE',reason:bad??(durationMs>scope.sla?'SLA_EXCEEDED':'OK')};
    }
   }finally{stop.signal.removeEventListener('abort',close);await browser.close();}
  }
  }
  await assertCurrent();
 }catch(e){const cause=stop.signal.aborted?stop.signal.reason:e;const reason=cause instanceof Error?cause.message:'PROBE_ERROR';
  const known=['CANCELLED','ACTOR_FORBIDDEN','PAGE_APPROVAL_CHANGED','PAGE_PATH_NOT_APPROVED','RATE_DEFERRED'];result={status:known.includes(reason)?'SKIPPED':'FAILED',reason:reason.includes('timeout')||reason.includes('Timeout')?'PROBE_TIMEOUT':reason==='fetch failed'?'NETWORK_OR_TLS_ERROR':reason,durationMs:Math.round(performance.now()-start)};
 }finally{clearTimeout(deadline);clearInterval(cancel);}
 const {rows:[job]}=await pool.query('SELECT cancel_requested_at FROM page_probe_jobs WHERE id=$1',[claimed.jobId]);
 if(job.cancel_requested_at)result={status:'SKIPPED',reason:'CANCELLED'};
 const saved=await pool.query(`UPDATE page_probe_items SET status=$3,result=$4,lease_token=NULL,lease_until=NULL WHERE id=$1 AND lease_token=$2`,[claimed.id,claimed.token,job.cancel_requested_at?'CANCELLED':'FINISHED',result]);
 if(saved.rowCount&&claimed.kind==='PROBE'&&!job.cancel_requested_at&&result.status!=='SKIPPED')await pool.query(`UPDATE page_inventory SET last_status=$2,last_probed_at=now() WHERE id=$1 AND revision=$3 AND status='APPROVED'`,[claimed.snapshot.id,result.status,claimed.snapshot.revision]);
 return true;
}
