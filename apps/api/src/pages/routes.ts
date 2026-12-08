import { Type, type Static } from '@sinclair/typebox';
import type { FastifyInstance } from 'fastify';
import { API_V1_PREFIX, ApiErrorSchema, dataResponse, idSchema, pageInput,pageEdit,pageDecision,pageProbeInput,pageDiscoverInput,pageScheduleInput,pageDiscoveryImport,pageBulkDecision,normalizePageUrl,isInventoryNavigation } from '@openkylin/contracts';
import type {PageProbe,PageInput} from '@openkylin/contracts';
import type { CatalogOptions } from '../catalog/routes.js';
import { expectedRevision, requireJson, versioned } from '../catalog/routes.js';
import { LocalAuth } from '../catalog/auth.js';
import { auditChange, checkRevision, HttpError,transaction } from '../catalog/database.js';
import {addPage,decidePage,readPage,validatePage,pageFields,pageScopes,pageCoverage,queuePageJob,readJob,jobFields} from './service.js';
const params=Type.Object({id:idSchema});const query=Type.Object({environmentId:idSchema},{additionalProperties:false});
export function registerPageRoutes(app:FastifyInstance,{database,localAuth,appOrigin}:CatalogOptions,origins:readonly string[]){
 const auth=new LocalAuth(database,localAuth,appOrigin);const b=API_V1_PREFIX;
 const opts=(extra={})=>({schema:{tags:['Page inventory'],response:{200:dataResponse(Type.Unknown()),201:dataResponse(Type.Unknown()),202:dataResponse(Type.Unknown()),400:ApiErrorSchema,401:ApiErrorSchema,403:ApiErrorSchema,404:ApiErrorSchema,409:ApiErrorSchema,412:ApiErrorSchema,422:ApiErrorSchema},...extra}});
 const writer=async(request:Parameters<LocalAuth['require']>[0],permission:'site:write'|'schedule:write'|'run:trigger')=>auth.require(request,permission,true);
 const key=(r:{headers:Record<string,unknown>})=>{const k=r.headers['idempotency-key'];if(typeof k!=='string'||!/^[\w-]{8,100}$/.test(k))throw new HttpError(400,'PAGE_KEY_REQUIRED','需要幂等请求键');return k;};
 app.get<{Querystring:{environmentId:string}}>(b+'/pages',opts({querystring:query}),async r=>{await auth.require(r,'catalog:read');return {data:(await database.query(`SELECT ${pageFields} FROM page_inventory p WHERE p.environment_id=$1 ORDER BY p.url,p.id LIMIT 1000`,[r.query.environmentId])).rows};});
 app.get<{Querystring:{environmentId:string}}>(b+'/pages/coverage',opts({querystring:query}),async r=>{await auth.require(r,'run:read');return {data:await pageCoverage(database,r.query.environmentId)};});
 app.post<{Body:Static<typeof pageInput>}>(b+'/pages',{...opts({body:pageInput}),preValidation:async r=>requireJson(r)},async(r,reply)=>{
  const actor=await writer(r,'site:write');const p=await transaction(database,async db=>{const p=await addPage(db,r.body,origins);await auditChange(db,{actorId:actor.id,requestId:r.id,permission:'site:write',resourceType:'page',resourceId:p.id,action:'CREATE',fields:r.body,before:null,after:p.revision});return p;});reply.code(201);return versioned(reply,p);
 });
 app.patch<{Params:{id:string};Body:Static<typeof pageEdit>}>(b+'/pages/:id',opts({params,body:pageEdit}),async(r,reply)=>{
  const actor=await writer(r,'site:write');const rev=expectedRevision(r);
  const p=await transaction(database,async db=>{const p=await readPage(db,r.params.id,true);checkRevision(rev,p.revision);
   await db.query(`UPDATE page_inventory SET name=$2,core=$3,expected_title=$4,expected_text=$5,
    status=CASE WHEN status='EXCLUDED' THEN 'EXCLUDED' ELSE 'PENDING' END,
    reason=CASE WHEN status='EXCLUDED' THEN reason ELSE '编辑后需要重新审批' END,
    revision=revision+1,last_status=NULL,last_probed_at=NULL WHERE id=$1`,[p.id,r.body.name,r.body.core,r.body.expectedTitle,r.body.expectedText]);
   await auditChange(db,{actorId:actor.id,requestId:r.id,permission:'site:write',resourceType:'page',resourceId:p.id,action:'UPDATE',fields:r.body,before:rev,after:rev+1});return readPage(db,p.id);});return versioned(reply,p);
 });
 app.post<{Params:{id:string};Body:Static<typeof pageDecision>}>(b+'/pages/:id/approve',opts({params,body:pageDecision}),async(r,reply)=>{
  const actor=await writer(r,'site:write');const rev=expectedRevision(r);const reason=r.body.reason?.trim()||(r.body.status==='APPROVED'?'管理员确认纳入只读页面巡检':'管理员确认不纳入页面巡检');
  const p=await transaction(database,async db=>{const p=await decidePage(db,r.params.id,rev,r.body.status,reason,origins);
   await auditChange(db,{actorId:actor.id,requestId:r.id,permission:'site:write',resourceType:'page',resourceId:p.id,action:'UPDATE',fields:{...r.body,reason},before:rev,after:p.revision});return p;});return versioned(reply,p);
 });
 app.post<{Body:Static<typeof pageBulkDecision>}>(b+'/pages/decide',opts({body:pageBulkDecision}),async r=>{
  const actor=await writer(r,'site:write');const reason=r.body.reason?.trim()||(r.body.status==='APPROVED'?'管理员批量确认纳入只读页面巡检':'管理员批量确认不纳入页面巡检');
  if(new Set(r.body.pages.map(p=>p.id)).size!==r.body.pages.length)throw new HttpError(422,'DUPLICATE_PAGE','不能重复选择页面');
  const pages=await transaction(database,async db=>{const pages=[];for(const input of [...r.body.pages].sort((a,b)=>a.id.localeCompare(b.id))){const p=await decidePage(db,input.id,input.revision,r.body.status,reason,origins);await auditChange(db,{actorId:actor.id,requestId:r.id,permission:'site:write',resourceType:'page',resourceId:p.id,action:'UPDATE',fields:{status:r.body.status,reason},before:input.revision,after:p.revision});pages.push(p);}return pages;});return {data:{pages}};
 });
 app.post<{Body:Static<typeof pageDiscoveryImport>}>(b+'/pages/discover/import',opts({body:pageDiscoveryImport}),async r=>{
  const actor=await writer(r,'site:write');
  return {data:await transaction(database,async db=>{
   const job=await readJob(db,r.body.jobId) as PageProbe;
   if(!['LINK','SITEMAP'].includes(job.kind)||job.status!=='FINISHED'||job.cancelRequestedAt)throw new HttpError(422,'DISCOVERY_NOT_READY','请等待有效的发现任务完成');
   // A stale discovery is never a grant: recheck the seed, environment and target paths.
   const seed=job.items?.[0];if(!seed)throw new HttpError(422,'DISCOVERY_EMPTY','没有可导入的候选');
   const current=await readPage(db,seed.pageId,true);
   if(current.status!=='APPROVED'||current.revision!==seed.snapshot.revision)throw new HttpError(409,'DISCOVERY_SEED_CHANGED','源页面已变更，请重新发现');
   await validatePage(db,current,origins,true);
   const candidates=seed.result?.candidates??[];
   if(new Set(r.body.pages.map(p=>p.url)).size!==r.body.pages.length)throw new HttpError(422,'DUPLICATE_PAGE','不能重复选择页面');
   const pages=[];
   for(const selected of [...r.body.pages].sort((a,b)=>a.url.localeCompare(b.url))){
    const candidate=candidates.find(c=>c.url===selected.url);
    if(!candidate||!isInventoryNavigation(selected.url))throw new HttpError(422,'DISCOVERY_SELECTION_DENIED','只能添加本轮发现的导航候选');
    const input:PageInput={environmentId:job.environmentId,siteId:candidate.siteId,url:candidate.url,name:selected.name.trim(),core:false,expectedTitle:'',expectedText:''};
    if(!input.name)throw new HttpError(422,'PAGE_NAME_REQUIRED','请填写页面名称');
    const url=await validatePage(db,input,origins,r.body.approve);
    if(normalizePageUrl(url,new URL(url).origin)!==url)throw new HttpError(422,'PAGE_URL_DENIED','页面路径无效');
    const status=r.body.approve?'APPROVED':'PENDING';const reason=r.body.approve?'管理员勾选并批准发现的只读导航页面':'管理员勾选添加，等待审批';
    const inserted=await db.query<{id:string}>('INSERT INTO page_inventory(environment_id,site_id,url,name,core,source,status,reason) VALUES($1,$2,$3,$4,false,$5,$6,$7) ON CONFLICT DO NOTHING RETURNING id',[job.environmentId,candidate.siteId,url,input.name,job.kind,status,reason]);
    if(!inserted.rows[0])continue;
    const page=await readPage(db,inserted.rows[0].id);pages.push(page);
    await auditChange(db,{actorId:actor.id,requestId:r.id,permission:'site:write',resourceType:'page',resourceId:page.id,action:'CREATE',fields:{...input,source:job.kind,status,reason,discoveryJobId:job.id},before:null,after:page.revision});
   }
   return {pages,added:pages.length,skipped:r.body.pages.length-pages.length};
  })};
 });
 app.post<{Body:Static<typeof pageProbeInput>}>(b+'/page-probes',opts({body:pageProbeInput}),async(r,reply)=>{
  const actor=await writer(r,'run:trigger');const job=await transaction(database,db=>queuePageJob(db,actor.id,key(r),r.body.environmentId,origins));reply.code(202);return {data:job};
 });
 app.post<{Body:Static<typeof pageDiscoverInput>}>(b+'/pages/discover',opts({body:pageDiscoverInput}),async(r,reply)=>{
  const actor=await writer(r,'site:write');const job=await transaction(database,async db=>{const p=await readPage(db,r.body.pageId);if(p.status!=='APPROVED')throw new HttpError(422,'PAGE_SEED_NOT_APPROVED','发现源页面必须已批准');
   await validatePage(db,p,origins,true);return queuePageJob(db,actor.id,key(r),p.environmentId,origins,r.body.mode,p.id);});reply.code(202);return {data:job};
 });
 app.get<{Querystring:{environmentId:string}}>(b+'/page-probes',opts({querystring:query}),async r=>{await auth.require(r,'run:read');return {data:(await database.query(`SELECT ${jobFields} FROM page_probe_jobs WHERE environment_id=$1 ORDER BY created_at DESC,id DESC LIMIT 50`,[r.query.environmentId])).rows};});
 app.get<{Params:{id:string}}>(b+'/page-probes/:id',opts({params}),async r=>{await auth.require(r,'run:read');return {data:await readJob(database,r.params.id)};});
 app.post<{Params:{id:string}}>(b+'/page-probes/:id/cancel',opts({params}),async r=>{await auth.require(r,'run:cancel',true);await readJob(database,r.params.id);await database.query(`UPDATE page_probe_jobs SET cancel_requested_at=COALESCE(cancel_requested_at,now()) WHERE id=$1 AND status IN ('QUEUED','RUNNING')`,[r.params.id]);return {data:await readJob(database,r.params.id)};});
 app.get<{Querystring:{environmentId:string}}>(b+'/page-probe-schedule',opts({querystring:query}),async r=>{await auth.require(r,'run:read');return {data:(await database.query(`SELECT environment_id AS "environmentId",enabled,interval_minutes AS "intervalMinutes",next_run_at AS "nextRunAt",last_error AS "lastError",revision FROM page_probe_schedules WHERE environment_id=$1`,[r.query.environmentId])).rows[0]??null};});
 app.put<{Body:Static<typeof pageScheduleInput>}>(b+'/page-probe-schedule',opts({body:pageScheduleInput}),async r=>{
  const actor=await writer(r,'schedule:write');if(!actor.permissions.includes('run:trigger'))throw new HttpError(403,'FORBIDDEN','需要运行权限');
  await pageScopes(database,r.body.environmentId,origins);
  await transaction(database,async db=>{await db.query(`INSERT INTO page_probe_schedules(environment_id,actor_id,enabled,interval_minutes,next_run_at)
   VALUES($1,$2,$3,$4,CASE WHEN $3 THEN now()+$4::int*interval '1 minute' END) ON CONFLICT(environment_id) DO UPDATE SET actor_id=$2,enabled=$3,interval_minutes=$4,
   next_run_at=CASE WHEN $3 THEN now()+$4::int*interval '1 minute' END,last_error=NULL,revision=page_probe_schedules.revision+1`,[r.body.environmentId,actor.id,r.body.enabled,r.body.intervalMinutes]);
   await auditChange(db,{actorId:actor.id,requestId:r.id,permission:'schedule:write',resourceType:'page_schedule',resourceId:r.body.environmentId,action:'UPDATE',fields:r.body,before:null,after:1});});return {data:(await database.query(`SELECT environment_id AS "environmentId",enabled,interval_minutes AS "intervalMinutes",next_run_at AS "nextRunAt",last_error AS "lastError",revision FROM page_probe_schedules WHERE environment_id=$1`,[r.body.environmentId])).rows[0]};
 });
}
