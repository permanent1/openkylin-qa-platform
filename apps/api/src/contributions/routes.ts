import {Type} from '@sinclair/typebox';import type {FastifyInstance} from 'fastify';
import {API_V1_PREFIX,idSchema,ApiErrorSchema,dataResponse,contributionInput,contributionRepositoryInput,type ContributionInput,type ContributionRepositoryInput} from '@openkylin/contracts';
import type {CatalogOptions} from '../catalog/routes.js';import {expectedRevision,versioned} from '../catalog/routes.js';import {LocalAuth} from '../catalog/auth.js';
import {auditChange,checkRevision,HttpError,transaction} from '../catalog/database.js';
import {createGiteeVerifier,type ContributionVerifier} from './provider.js';
import {repoFields,readRepository,repositoryValue,readContribution,listContributions,saveContribution} from './service.js';
export function registerContributionRoutes(app:FastifyInstance,{database,localAuth,appOrigin}:CatalogOptions,verify:ContributionVerifier=createGiteeVerifier()){
 const auth=new LocalAuth(database,localAuth,appOrigin),base=API_V1_PREFIX;
 const schema=(extra={})=>({schema:{tags:['Contributions'],response:{200:dataResponse(Type.Unknown()),201:dataResponse(Type.Unknown()),400:ApiErrorSchema,401:ApiErrorSchema,403:ApiErrorSchema,409:ApiErrorSchema,412:ApiErrorSchema,422:ApiErrorSchema,429:ApiErrorSchema},...extra},onRequest:async(_r:unknown,reply:{header:(k:string,v:string)=>unknown})=>{reply.header('Cache-Control','no-store');}});
 app.get(base+'/contribution-repositories',schema(),async r=>{await auth.require(r,'catalog:read');return {data:(await database.query(`SELECT ${repoFields} FROM contribution_repositories ORDER BY name,id`)).rows};});
 for(const edit of [false,true])app.route<{Params:{id:string};Body:ContributionRepositoryInput}>({method:edit?'PATCH':'POST',url:base+'/contribution-repositories'+(edit?'/:id':''),...schema({body:contributionRepositoryInput,...(edit&&{params:Type.Object({id:idSchema})})}),handler:async(r,reply)=>{
  const actor=await auth.require(r,'rbac:write',true),rev=edit?expectedRevision(r):undefined,value=repositoryValue(r.body);
  const saved=await transaction(database,async db=>{let id=r.params?.id;if(edit){const current=await readRepository(db,id,true);checkRevision(rev!,current.revision);await db.query('UPDATE contribution_repositories SET name=$2,url=$3,confirmed=$4,confirmation_note=$5,revision=revision+1 WHERE id=$1',[id,value.name,value.url,value.confirmed,value.confirmationNote]);}
   else{id=(await db.query<{id:string}>('INSERT INTO contribution_repositories(name,url,confirmed,confirmation_note) VALUES($1,$2,$3,$4) RETURNING id',[value.name,value.url,value.confirmed,value.confirmationNote])).rows[0].id;}
   const saved=await readRepository(db,id);await auditChange(db,{actorId:actor.id,requestId:r.id,permission:'rbac:write',resourceType:'contribution_repository',resourceId:id,action:edit?'UPDATE':'CREATE',fields:value,before:rev??null,after:saved.revision});return saved;});
  if(!edit)reply.code(201);return versioned(reply,saved);
 }});
 app.get(base+'/contributions',schema(),async r=>{await auth.require(r,'catalog:read');return {data:await listContributions(database)};});
 app.get(base+'/contributions/export',schema(),async(r,reply)=>{await auth.require(r,'catalog:read');reply.header('Content-Disposition','attachment; filename="contributions.json"');return {data:{schemaVersion:'1.0.0',generatedAt:new Date().toISOString(),...await listContributions(database)}};});
 for(const edit of [false,true])app.route<{Params:{id:string};Body:ContributionInput}>({method:edit?'PATCH':'POST',url:base+'/contributions'+(edit?'/:id':''),...schema({body:contributionInput,...(edit&&{params:Type.Object({id:idSchema})})}),handler:async(r,reply)=>{
  const actor=await auth.require(r,'rbac:write',true),rev=edit?expectedRevision(r):undefined;
  const saved=await transaction(database,async db=>{const v=await saveContribution(db,r.body,edit?r.params.id:undefined,rev);await auditChange(db,{actorId:actor.id,requestId:r.id,permission:'rbac:write',resourceType:'contribution',resourceId:v.id,action:edit?'UPDATE':'CREATE',fields:r.body,before:rev??null,after:v.revision});return v;});
  if(!edit)reply.code(201);return versioned(reply,saved);
 }});
 app.get<{Params:{id:string}}>(base+'/contributions/:id/verifications',schema({params:Type.Object({id:idSchema})}),async r=>{await auth.require(r,'catalog:read');await readContribution(database,r.params.id);
  return {data:(await database.query(`SELECT result||jsonb_build_object('id',id,'recordRevision',record_revision,'repositoryRevision',repository_revision,'checkedAt',created_at) AS value FROM contribution_verifications WHERE contribution_id=$1 ORDER BY created_at DESC,id DESC LIMIT 100`,[r.params.id])).rows.map(r=>r.value)};});
 app.post<{Params:{id:string}}>(base+'/contributions/:id/verify',schema({params:Type.Object({id:idSchema}),body:Type.Object({},{additionalProperties:false})}),async r=>{
  const actor=await auth.require(r,'rbac:write',true),revision=expectedRevision(r);
  const snapshot=await transaction(database,async db=>{const record=await readContribution(db,r.params.id,true);checkRevision(revision,record.revision);const repo=await readRepository(db,record.repositoryId);
   if(!repo.confirmed||!record.commitSha)throw new HttpError(422,'CONTRIBUTION_NOT_READY','先确认仓库并登记完整Commit SHA');
   const claimed=await db.query("UPDATE contributions SET verify_requested_at=now() WHERE id=$1 AND (verify_requested_at IS NULL OR verify_requested_at<now()-interval '30 seconds')",[record.id]);
   if(!claimed.rowCount)throw new HttpError(429,'CONTRIBUTION_VERIFY_BUSY','核验间隔至少30秒，请稍后重试');return {record,repo};});
  const result=await verify(snapshot.repo,snapshot.record);
  let stale=false;
  await transaction(database,async db=>{await auth.require(r,'rbac:write',true,db);const current=await readContribution(db,snapshot.record.id,true),repo=await readRepository(db,snapshot.repo.id,true);
   stale=snapshot.record.revision!==current.revision||snapshot.repo.revision!==repo.revision;
   const saved=stale?{status:'UNAVAILABLE',reason:'CONFIG_CHANGED',stage:null}:result;
   await db.query('INSERT INTO contribution_verifications(contribution_id,actor_id,record_revision,repository_revision,result,record_snapshot,repository_snapshot) VALUES($1,$2,$3,$4,$5,$6,$7)',[current.id,actor.id,snapshot.record.revision,snapshot.repo.revision,saved,snapshot.record,snapshot.repo]);
   await auditChange(db,{actorId:actor.id,requestId:r.id,permission:'rbac:write',resourceType:'contribution_verification',resourceId:current.id,action:'CREATE',fields:{verification:true},before:current.revision,after:current.revision});});
  if(stale)throw new HttpError(412,'STALE_VERIFICATION','核验期间配置已改变，结果已保留为失效历史，请重试');
  return {data:await readContribution(database,snapshot.record.id)};
 });
}
