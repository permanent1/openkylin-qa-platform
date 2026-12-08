import assert from 'node:assert/strict';
import test from 'node:test';
const policy = await import('../../../packages/contracts/dist/pages.js').catch(() => ({}));
test('normalizes public pages without authorizing credentials, queries, downloads or write paths', () => {
  assert.equal(typeof policy.normalizePageUrl, 'function');
  assert.equal(policy.normalizePageUrl('/guide#part', 'https://docs.openkylin.top/'), 'https://docs.openkylin.top/guide');
  assert.equal(policy.normalizePageUrl('/guide?utm_source=x', 'https://docs.openkylin.top/'), 'https://docs.openkylin.top/guide');
  for (const s of ['https://u:p@docs.openkylin.top/a', '/a?page=2', '/delete', '/login', '/a.iso', 'javascript:alert(1)', '//outside.test/a', '/a%2fb'])
    assert.equal(policy.normalizePageUrl(s, 'https://docs.openkylin.top/'), null, s);
});
test('shared-origin ownership requires a unique approved path and preserves explicit ownership', () => {
  assert.equal(typeof policy.pageOwner, 'function');
  const sites = [{ id: 'home', origin: 'https://a.test', paths: ['/','/common'] }, { id: 'sig', origin: 'https://a.test', paths: ['/sig','/common'] }];
  assert.equal(policy.pageOwner('https://a.test/sig', sites)?.id, 'sig');
  assert.equal(policy.pageOwner('https://a.test/common', sites), null);
  assert.equal(policy.pageOwner('https://a.test/common', sites, 'home')?.id, 'home');
  assert.equal(policy.pageOwner('https://a.test/no', sites), null);
});

test('discovery previews named navigation, filters discussions and operations, deduplicates and caps candidates',()=>{
 const sites=[{id:'forum',origin:'https://bbs.openkylin.top',paths:['/','/categories','/c/61-category/61'],name:'社区论坛'}];
 const {candidates,skipped}=policy.pageDiscoveryCandidates([
  {href:'/t/topic/123',text:'具体帖子'},{href:'/users/example',text:'用户'},{href:'/login',text:'登录'},
  {href:'/export.zip',text:'下载'},{href:'https://outside.test/',text:'外站'},
  {href:'/categories#top',text:'论坛版块'},{href:'/categories?utm_source=home',text:'重复'},
  {href:'/c/61-category/61',text:' 新手入门\n '},{href:'/support',text:'访问平台'},{href:'/'}
 ],sites[0].origin,sites,'forum',[sites[0].origin+'/']);
 assert.equal(skipped,5);assert.equal(candidates.length,3);assert.equal(candidates[0].name,'论坛版块');assert.equal(candidates[1].name,'新手入门');
 assert.equal(candidates[2].pathAuthorized,false);assert.ok(!candidates[2].name.startsWith('https:'));assert.equal(candidates[0].pathAuthorized,true);
 assert.equal(policy.pageDiscoveryCandidates(Array.from({length:70},(_,i)=>({href:'/nav/'+i,text:'入口 '+i})),sites[0].origin,sites,'forum').candidates.length,40);
 assert.equal(policy.pageDiscoveryCandidates([{href:'/categories'}],sites[0].origin,sites,'forum',[sites[0].origin+'/categories']).candidates.length,0,'excluded and existing paths remain excluded');
 assert.equal(policy.pageDiscoveryCandidates([{href:'https://u:p@bbs.openkylin.top/categories'}],sites[0].origin,sites).candidates.length,0);
});

test('approval cannot borrow another asset path on a shared origin', async () => {
  const {validatePage}=await import('../dist/pages/service.js');
  const db={query:async sql=>({rows:sql.includes('FROM environments')?[{id:'env',slug:'staging',enabled:true,kind:'TEST',siteOrigins:{home:'http://127.0.0.1:4175',sig:'http://127.0.0.1:4175'}}]:[
    {id:'home',slug:'home',paths:['/'],sla:5000},{id:'sig',slug:'sig',paths:['/sig'],sla:5000},
  ]})};
  await assert.rejects(validatePage(db,{environmentId:'env',siteId:'home',url:'/sig',core:false},['http://127.0.0.1:4175'],true),e=>e.code==='PAGE_PATH_NOT_APPROVED');
});
