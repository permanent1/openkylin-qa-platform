import type { Database } from '../catalog/database.js';
import { HttpError, one, checkRevision } from '../catalog/database.js';
import { normalizePageUrl, pageOwner, isPublicCommunityEnvironment, publicCommunityPaths, type PageInput, type PageRecord } from '@openkylin/contracts';
import { readEnvironment } from '../catalog/assets.js';
export const pageFields = `p.id,p.environment_id AS "environmentId",p.site_id AS "siteId",p.url,p.name,p.core,p.expected_title AS "expectedTitle",
 p.expected_text AS "expectedText",p.status,p.reason,p.source,p.revision,p.last_status AS "lastStatus",p.last_probed_at AS "lastProbedAt"`;
export const readPage = (db: Database,id:string,lock=false)=>one<PageRecord>(db,`SELECT ${pageFields} FROM page_inventory p WHERE p.id=$1${lock?' FOR UPDATE':''}`,[id]);
export async function pageScopes(db:Database,environmentId:string,fixtures:readonly string[]) {
 const env=await readEnvironment(db,environmentId);
 if(!env.enabled||env.kind==='PRODUCTION')throw new HttpError(422,'PAGE_ENV_DENIED','页面巡检仅支持已启用的公开只读或隔离环境');
 const pub=isPublicCommunityEnvironment(env.slug);
 if(pub&&(process.env.COMMUNITY_PUBLIC_ENABLED!=='1'||Object.keys(env.variables).length||Object.keys(env.credentialRefs).length))throw new HttpError(422,'PAGE_ENV_DENIED','公开巡检未启用或包含凭据配置');
 const {rows:sites}=await db.query<{id:string;slug:string;paths:string[];sla:number}>('SELECT id,slug,allowed_read_paths AS paths,sla_ms AS sla FROM sites WHERE enabled');
 return sites.flatMap(s=>{const origin=env.siteOrigins[s.id];if(!origin)return [];
  const paths=pub?publicCommunityPaths(s.slug,origin,s.paths):fixtures.includes(origin)?s.paths:[];
  return paths.length?[{...s,origin,paths}]:[];
 });
}
export async function validatePage(db:Database,input:PageInput,fixtures:readonly string[],approval=false){
 const scopes=await pageScopes(db,input.environmentId,fixtures);const scope=scopes.find(s=>s.id===input.siteId);
 if(!scope)throw new HttpError(422,'PAGE_SITE_DENIED','站点未在当前环境获得只读授权');
 const url=normalizePageUrl(input.url,scope.origin);
 if(!url)throw new HttpError(422,'PAGE_URL_DENIED','仅支持当前站点的普通只读页面，查询、登录、写入和下载路径不支持');
 if(approval&&pageOwner(url,scopes,input.siteId)?.id!==input.siteId)throw new HttpError(422,'PAGE_PATH_NOT_APPROVED','请先在所属站点资产中批准该路径，再批准页面');
 if(input.core&&(!input.expectedTitle.trim()||!input.expectedText.trim()))throw new HttpError(422,'PAGE_ASSERTIONS_REQUIRED','核心页需配置预期标题和正文内容');
 return url;
}
export async function addPage(db:Database,input:PageInput,fixtures:readonly string[]){
 const url=await validatePage(db,input,fixtures);
 const row=await one<{id:string}>(db,`INSERT INTO page_inventory(environment_id,site_id,url,name,core,expected_title,expected_text,source)
 VALUES($1,$2,$3,$4,$5,$6,$7,'MANUAL') RETURNING id`,[input.environmentId,input.siteId,url,input.name,input.core,input.expectedTitle,input.expectedText]);return readPage(db,row.id);
}
export async function decidePage(db:Database,id:string,revision:number,status:string,reason:string,fixtures:readonly string[]){
 const p=await readPage(db,id,true);checkRevision(revision,p.revision);if(status==='APPROVED')await validatePage(db,p,fixtures,true);
 await db.query('UPDATE page_inventory SET status=$2,reason=$3,revision=revision+1,last_probed_at=NULL,last_status=NULL WHERE id=$1',[id,status,reason]);return readPage(db,id);
}
export async function queuePageJob(db:Database,actorId:string,key:string,environmentId:string,fixtures:readonly string[],kind='PROBE',seed?:string,trigger='MANUAL'){
 await db.query("SELECT pg_advisory_xact_lock(hashtextextended('page-jobs:'||$1,0))",[environmentId]);
 const {rows:[existing]}=await db.query('SELECT id,environment_id,kind FROM page_probe_jobs WHERE actor_id=$1 AND request_key=$2',[actorId,key]);
 if(existing){const job=await readJob(db,existing.id);if(existing.environment_id!==environmentId||existing.kind!==kind||(seed&&job.items[0]?.pageId!==seed))throw new HttpError(409,'PAGE_KEY_CONFLICT','幂等键已被其他巡检使用');return job;}
 await pageScopes(db,environmentId,fixtures);
 if((await db.query("SELECT id FROM page_probe_jobs WHERE environment_id=$1 AND status IN ('QUEUED','RUNNING')",[environmentId])).rowCount)throw new HttpError(409,'PAGE_PROBE_BUSY','本环境已有页面探测或发现任务');
 const {rows:pages}=await db.query<PageRecord>(`SELECT ${pageFields} FROM page_inventory p WHERE p.environment_id=$1 AND p.status='APPROVED' AND ($2::uuid IS NULL OR p.id=$2) ORDER BY p.url,p.id LIMIT 101`,[environmentId,seed??null]);
 if(!pages.length)throw new HttpError(422,'NO_APPROVED_PAGES','请先批准至少一个页面');
 if(pages.length>100)throw new HttpError(422,'PAGE_BATCH_LIMIT','每环境最多批准100个页面，请分环境或缩小范围');
 const job=await one<{id:string}>(db,`INSERT INTO page_probe_jobs(environment_id,actor_id,request_key,kind,trigger,inventory_count) VALUES($1,$2,$3,$4,$5,$6) RETURNING id`,[environmentId,actorId,key,kind,trigger,pages.length]);
 for(const p of pages)await db.query('INSERT INTO page_probe_items(job_id,page_id,snapshot) VALUES($1,$2,$3)',[job.id,p.id,p]);
 return readJob(db,job.id);
}
export const jobFields=`id,environment_id AS "environmentId",kind,status,trigger,created_at AS "createdAt",finished_at AS "finishedAt",cancel_requested_at AS "cancelRequestedAt",inventory_count AS "inventoryCount"`;
export async function readJob(db:Database,id:string){
 const job=await one(db,`SELECT ${jobFields} FROM page_probe_jobs WHERE id=$1`,[id]);
 const {rows:items}=await db.query(`SELECT id,page_id AS "pageId",snapshot,status,result FROM page_probe_items WHERE job_id=$1 ORDER BY snapshot->>'url',id`,[id]);return {...job,items};
}
export async function pageCoverage(db:Database,env:string){
 const {rows:[v]}=await db.query(`SELECT count(*) FILTER(WHERE status='APPROVED')::int AS approved,count(*) FILTER(WHERE status='PENDING')::int AS pending,
 count(*) FILTER(WHERE status='EXCLUDED')::int AS excluded,count(*) FILTER(WHERE status='APPROVED' AND last_probed_at>now()-interval '24 hours')::int AS covered,
 count(*) FILTER(WHERE status='APPROVED' AND last_probed_at>now()-interval '24 hours' AND last_status IN ('AVAILABLE','DEGRADED'))::int AS available,
 count(*) FILTER(WHERE status='APPROVED' AND last_probed_at>now()-interval '24 hours' AND last_status='FAILED')::int AS failed
 FROM page_inventory WHERE environment_id=$1`,[env]);return {...v,ratio:v.approved?v.covered/v.approved:null,windowHours:24};
}
