import assert from 'node:assert/strict';import test from 'node:test';import {Pool} from 'pg';import {randomUUID} from 'node:crypto';
import {buildApp} from '../dist/app.js';
test('contribution ledger keeps manual claims separate, invalidates edited evidence and exports traceable history',{timeout:30000},async()=>{
 const base=(process.env.W78_TEST_API_URL??'http://127.0.0.1:4300')+'/api/v1',h={};
 async function call(p,method='GET',data,status=200,extra={}){const r=await fetch(base+p,{method,headers:{...h,...extra,...(data&&{'Content-Type':'application/json'})},body:data&&JSON.stringify(data)});const b=r.status===204?{}:await r.json();assert.equal(r.status,status,JSON.stringify(b));return {data:b.data,r};}
 const login=await call('/auth/login','POST',{username:'admin',password:process.env.DEV_ADMIN_PASSWORD},204);h.Cookie=login.r.headers.get('set-cookie').split(';')[0];h['X-CSRF-Token']=(await call('/me')).data.csrfToken;
 await call('/contribution-repositories');
 await call('/contribution-repositories','POST',{name:'错误地址',url:'https://gitee.com/a/b?access_token=invalid',confirmed:false,confirmationNote:''},422);
 await call('/contribution-repositories','POST',{name:'缺少确认依据',url:'https://gitee.com/a/b',confirmed:true,confirmationNote:''},422);
 const repo=(await call('/contribution-repositories','POST',{name:'测试贡献仓库',url:'https://gitee.com/a3-tests/'+randomUUID(),confirmed:false,confirmationNote:''},201)).data;
 const input={repositoryId:repo.id,title:'可追溯测试改进',kind:'TEST',author:'tester',branch:'feat/a3',stage:'PLANNED',commitSha:'',prUrl:'',issueUrl:'',reviewUrl:'',ciUrl:'',ciStatus:'UNKNOWN',submittedAt:'',reviewedAt:'',mergedAt:'',documents:['docs/OPERATIONS.md']};
 let row=(await call('/contributions','POST',input,201)).data;
 await call('/contributions','POST',input,403,{'X-CSRF-Token':'invalid'});
 await call('/contributions','POST',{...input,prUrl:'https://gitee.com/other/repo/pulls/1'},422);
 await call('/contributions/'+row.id,'PATCH',{...input,title:'旧版本'},428);
 await call('/contributions/'+row.id+'/verify','POST',{},422,{'If-Match':'"r1"'});
 await call('/contributions','POST',{...input,stage:'MERGED'},422);
 assert.equal((await call('/contributions')).data.summary.merged,0);
 const confirmed=(await call('/contribution-repositories/'+repo.id,'PATCH',{name:repo.name,url:repo.url,confirmed:true,confirmationNote:'测试管理员确认'},200,{'If-Match':'"r1"'})).data;
 const sha='a'.repeat(40),updated={...input,stage:'MERGED',commitSha:sha,prUrl:repo.url+'/pulls/1'};
 row=(await call('/contributions/'+row.id,'PATCH',updated,200,{'If-Match':'"r1"'})).data;
 const db=new Pool({connectionString:process.env.W78_TEST_DATABASE_URL});let bulk=[];
 const app=await buildApp({probes:{postgres:async()=>{},redis:async()=>{},minio:async()=>{}},catalog:{database:db,localAuth:true},
  contributionVerifier:async()=>({status:'VERIFIED',reason:'PUBLIC_API_MATCH',stage:'MERGED',mergedAt:'2026-12-01T00:00:00Z'})});
 try{
  const verified=await app.inject({method:'POST',url:'/api/v1/contributions/'+row.id+'/verify',headers:{...h,'If-Match':'"r2"','Content-Type':'application/json'},payload:{}});assert.equal(verified.statusCode,200,verified.body);
  assert.equal((await app.inject({method:'POST',url:'/api/v1/contributions/'+row.id+'/verify',headers:{...h,'If-Match':'"r2"','Content-Type':'application/json'},payload:{}})).statusCode,429);
  assert.equal((await call('/contributions')).data.summary.merged,1);
  await call('/contributions/'+row.id,'PATCH',{...updated,title:'编辑使核验失效'},200,{'If-Match':'"r2"'});
  assert.equal((await call('/contributions')).data.summary.merged,0);
  const history=(await call('/contributions/'+row.id+'/verifications')).data;assert.equal(history.length,1);assert.equal(history[0].recordRevision,2);
  const exported=(await call('/contributions/export')).data;assert.equal(exported.schemaVersion,'1.0.0');assert.ok(exported.records.some(v=>v.id===row.id));
  const viewer=await fetch(base+'/auth/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({username:'viewer',password:process.env.DEV_VIEWER_PASSWORD})});const cookie=viewer.headers.get('set-cookie').split(';')[0];
  assert.equal((await fetch(base+'/contributions',{headers:{Cookie:cookie}})).status,200);
  await call('/contributions','POST',input,403,{Cookie:cookie});
  assert.ok(confirmed.revision>repo.revision);
  assert.ok((await call('/audit-events?limit=100')).data.some(a=>a.resourceType==='contribution_verification'));
  await db.query('UPDATE contributions SET verify_requested_at=NULL WHERE id=$1',[row.id]);
  const racing=await buildApp({probes:{postgres:async()=>{},redis:async()=>{},minio:async()=>{}},catalog:{database:db,localAuth:true},contributionVerifier:async()=>{
   await db.query('UPDATE contribution_repositories SET revision=revision+1 WHERE id=$1',[repo.id]);return {status:'VERIFIED',reason:'PUBLIC_API_MATCH',stage:'MERGED'};
  }});
  try{const stale=await racing.inject({method:'POST',url:'/api/v1/contributions/'+row.id+'/verify',headers:{...h,'If-Match':'"r3"','Content-Type':'application/json'},payload:{}});assert.equal(stale.statusCode,412);
   const v=(await call('/contributions/'+row.id+'/verifications')).data;assert.equal(v.length,2,'stale attempt retained');assert.equal(v[0].reason,'CONFIG_CHANGED');
  }finally{await racing.close();}
  bulk=(await db.query(`INSERT INTO contributions(repository_id,data) SELECT $1,$2::jsonb||jsonb_build_object('title','batch '||n) FROM generate_series(1,1001) n RETURNING id`,[repo.id,input])).rows.map(r=>r.id);
  assert.equal((await call('/contributions')).data.summary.registered,1002,'summary does not silently truncate');
  assert.equal((await call('/contributions/export')).data.records.length,1002,'export includes older records');
 }finally{if(bulk.length)await db.query('DELETE FROM contributions WHERE id=ANY($1::uuid[])',[bulk]);await app.close();await db.end();}
});
