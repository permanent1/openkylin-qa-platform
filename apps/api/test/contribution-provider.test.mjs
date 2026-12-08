import assert from 'node:assert/strict';import test from 'node:test';
const provider=await import('../dist/contributions/provider.js').catch(()=>({}));
const sha='a'.repeat(40),repo={url:'https://gitee.com/a/b',confirmed:true};
test('public verification derives merged state from matching remote commit and PR evidence',async()=>{
 assert.equal(typeof provider.createGiteeVerifier,'function');const calls=[];
 const verify=provider.createGiteeVerifier(async(url,options)=>{calls.push(String(url));assert.equal(options.method,'GET');assert.equal(options.redirect,'error');return Response.json(String(url).includes('/pulls/')?{base:{repo:{full_name:'a/b'}},head:{sha},state:'merged',merged_at:'2026-12-01T01:00:00Z',created_at:'2026-11-30T01:00:00Z'}:{sha,author:{login:'tester'}});},0);
 const result=await verify(repo,{commitSha:sha,author:'tester',prUrl:'https://gitee.com/a/b/pulls/1'});
 assert.equal(result.status,'VERIFIED');assert.equal(result.stage,'MERGED');assert.equal(calls.length,2);assert.ok(calls.every(u=>u.startsWith('https://gitee.com/api/v5/repos/a/b/')));
});
test('failed, mismatched, redirected and oversized responses cannot verify a contribution',async()=>{
 assert.equal(typeof provider.createGiteeVerifier,'function');
 for(const [response,reason] of [[new Response('',{status:429}),'REMOTE_RATE_LIMIT'],[new Response('',{status:404}),'REMOTE_NOT_FOUND'],[new Response('',{status:302}),'REMOTE_UNAVAILABLE'],[new Response('x',{headers:{'content-length':'2000000'}}),'REMOTE_TOO_LARGE'],[Response.json({sha:'b'.repeat(40),author:{login:'tester'}}),'COMMIT_MISMATCH']]){
  const r=await provider.createGiteeVerifier(async()=>response,0)(repo,{commitSha:sha,author:'tester',prUrl:''});assert.notEqual(r.status,'VERIFIED');assert.equal(r.reason,reason);
 }
});
test('PR verification rejects incomplete state and follows the listed commits when head differs',async()=>{
 const verify=async(pr,commits=[{sha}])=>{let calls=0;return provider.createGiteeVerifier(async()=>Response.json(++calls===1?{sha,author:{login:'tester'}}:calls===2?pr:commits),0)(repo,{commitSha:sha,author:'tester',prUrl:'https://gitee.com/a/b/pulls/1'});};
 const base={base:{repo:{full_name:'a/b'}},head:{sha:'b'.repeat(40)}};
 assert.notEqual((await verify({...base,state:'unknown'})).status,'VERIFIED');
 assert.equal((await verify({...base,state:'open'})).stage,'PR_OPEN');
 assert.equal((await verify({...base,state:'closed'})).stage,'PR_CLOSED');
 assert.equal((await verify({...base,state:'open'},[])).reason,'PR_COMMIT_NOT_CONFIRMED');
 assert.equal((await verify({...base,state:'open'},Array.from({length:100},()=>({sha:'c'.repeat(40)})))).status,'UNAVAILABLE');
 assert.equal((await provider.createGiteeVerifier(async()=>Response.json({sha,author:{login:'other'}}),0)(repo,{commitSha:sha,author:'tester',prUrl:''})).reason,'AUTHOR_MISMATCH');
 assert.equal((await provider.createGiteeVerifier(async()=>Response.json({sha}),0)(repo,{commitSha:sha,author:'tester',prUrl:''})).reason,'AUTHOR_UNKNOWN');
 assert.equal((await provider.createGiteeVerifier(async()=>{throw new DOMException('timed out','TimeoutError');},0)(repo,{commitSha:sha,author:'tester',prUrl:''})).reason,'REMOTE_TIMEOUT');
});
