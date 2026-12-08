import test from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {once} from 'node:events';
import {request} from 'playwright';
import {probeReadonlyLink} from '../../runner/dist/link-probe.js';

test('link probe confirms unsupported HEAD and transient timeout with GET, preserves real 404',async()=>{
 const hits=[];
 const server=createServer((req,res)=>{hits.push([req.method,req.url]);
  if(req.url==='/slow'&&req.method==='HEAD')setTimeout(()=>res.writeHead(200).end(),350);
  else res.writeHead(req.url==='/missing'?404:req.url==='/head-denied'&&req.method==='HEAD'?405:200).end('public content');
 }).listen(0,'127.0.0.1');await once(server,'listening');const context=await request.newContext();
 try{
  const origin='http://127.0.0.1:'+server.address().port;
  for(const [path,status,attempts] of [['/ok',200,1],['/slow',200,2],['/head-denied',200,2],['/missing',404,2]]){
   const events=[],result=await probeReadonlyLink(context,origin+path,{remaining:()=>3000,timeoutMs:180,signal:new AbortController().signal,reserve:async()=>0,log:(...args)=>events.push(args)});
   assert.equal(result.status,status,path);assert.equal(result.attempts,attempts);assert.equal(result.incomplete,false);
   assert.equal(events.length,attempts);
  }
  const skipped=await probeReadonlyLink(context,origin+'/no-quota',{remaining:()=>3000,signal:new AbortController().signal,reserve:async()=>null,log:()=>{}});
  assert.equal(skipped.incomplete,true);assert.ok(!hits.some(([,url])=>url==='/no-quota'));
 }finally{await context.dispose();server.closeAllConnections();server.close();await once(server,'close');}
});
