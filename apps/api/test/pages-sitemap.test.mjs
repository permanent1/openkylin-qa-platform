import assert from 'node:assert/strict';
import test from 'node:test';
import {gzipSync} from 'node:zlib';
import {sitemapMetadataUrl,discoverSitemap,readSitemapBody} from '../../runner/dist/pages/sitemap.js';
const seed='https://a.test/guide',signal=()=>new AbortController().signal;
const map=(kind,locations)=>JSON.stringify({kind,locations});
const parse=async text=>{try{return JSON.parse(text);}catch{return {kind:'invalid',locations:[]};}};
function run(docs,extra={}){const calls=[];return {calls,promise:discoverSitemap({seed,signal:signal(),parse,request:async url=>{calls.push(url);const d=docs[new URL(url).pathname];if(d instanceof Error)throw d;return typeof d==='string'?{status:200,body:d}:d??{status:404,body:''};},...extra})};}

test('sitemap requests are same-origin bounded metadata rather than ordinary pages',()=>{
 for(const p of ['/robots.txt','/sitemap.xml','/sitemap_index.xml','/sitemap_1.xml.gz','/sitemaps/posts.xml'])assert.equal(sitemapMetadataUrl(p,seed),'https://a.test'+p);
 for(const p of ['https://other.test/sitemap.xml','https://u:p@a.test/sitemap.xml','/admin/snapshot.xml','/sitemap.xml?x=1','/sitemap.xml#x','/a%2fb/sitemap.xml','javascript:alert(1)'])assert.equal(sitemapMetadataUrl(p,seed),null);
});
test('robots declaration and namespaced sitemap index lead to children, without fetching page URLs',async()=>{
 const r=run({'/robots.txt':'Sitemap: https://a.test/sitemap_custom.xml\nSitemap: https://evil.test/sitemap.xml',
 '/sitemap_custom.xml':map('sitemapindex',['/sitemap_1.xml','/sitemap_1.xml','https://evil.test/sitemap.xml']),
 '/sitemap_1.xml':map('urlset',['https://a.test/help'])});
 const v=await r.promise;assert.equal(v.reason,'DISCOVERY_REVIEW_REQUIRED');assert.equal(v.links[0].href,'https://a.test/help');assert.equal(v.sources.length,3);assert.deepEqual(r.calls,['https://a.test/robots.txt','https://a.test/sitemap_custom.xml','https://a.test/sitemap_1.xml']);
});
test('direct maps, alternate-root fallback and empty maps report distinctly',async()=>{
 let r=run({'/sitemap.xml':map('urlset',[])},{seed:'https://a.test/sitemap.xml'});assert.equal((await r.promise).reason,'DISCOVERY_REVIEW_REQUIRED');assert.equal(r.calls.length,1);
 r=run({'/sitemap.xml':'<html>Not a map</html>','/sitemap_index.xml':map('urlset',['/help'])});assert.equal((await r.promise).links.length,1);
 assert.equal((await run({}).promise).reason,'SITEMAP_NOT_FOUND');
 assert.equal((await run({'/sitemap.xml':'html','/sitemap_index.xml':'html'}).promise).reason,'SITEMAP_INVALID');
 assert.equal((await run({'/sitemap.xml':new Error('fetch failed')}).promise).reason,'SITEMAP_READ_FAILED');
 assert.equal((await run({'/sitemap.xml':{status:503,body:''}}).promise).reason,'SITEMAP_READ_FAILED');
 const partial=await run({'/sitemap.xml':map('sitemapindex',['/sitemap_1.xml','/sitemap_2.xml']),'/sitemap_1.xml':map('urlset',['/help']),'/sitemap_2.xml':Error('DOCUMENT_TOO_LARGE')}).promise;
 assert.equal(partial.reason,'SITEMAP_PARTIAL');assert.equal(partial.sources.at(-1).outcome,'DOCUMENT_TOO_LARGE');assert.equal(partial.links.length,1);
 assert.equal((await run({'/sitemap.xml':Error('request timeout')}).promise).sources[1].outcome,'REQUEST_TIMEOUT');
});
test('index depth, cycles, file and page limits prevent unbounded discovery',async()=>{
 const docs={'/sitemap.xml':map('sitemapindex',Array.from({length:10},(_,i)=>'/sitemap_'+i+'.xml'))};
 for(let i=0;i<10;i++)docs['/sitemap_'+i+'.xml']=map('urlset',Array.from({length:200},(_,j)=>'/nav/'+i+'/'+j));
 const r=run(docs),v=await r.promise;assert.equal(v.links.length,500);assert.ok(v.truncated);assert.equal(r.calls.length,6);
 const deep=await run({'/sitemap.xml':map('sitemapindex',['/sitemap_1.xml']),'/sitemap_1.xml':map('sitemapindex',['/sitemap.xml','/sitemap_2.xml']),'/sitemap_2.xml':map('sitemapindex',['/sitemap_3.xml'])}).promise;assert.ok(deep.truncated);assert.equal(deep.sources.length,4);
});
test('authorization loss and cancellation stop discovery rather than falling back',async()=>{
 await assert.rejects(run({'/robots.txt':new Error('ACTOR_FORBIDDEN')}).promise,/ACTOR_FORBIDDEN/);
 const controller=new AbortController();controller.abort(Error('CANCELLED'));await assert.rejects(run({},{signal:controller.signal}).promise,/CANCELLED/);
});
test('sitemap document reader bounds plain text, streamed data and compressed output',async()=>{
 assert.equal(await readSitemapBody(new Response('hello')),'hello');assert.equal(await readSitemapBody(new Response(gzipSync('xml'))),'xml');
 assert.equal(await readSitemapBody(new Response(null)),'');
 await assert.rejects(readSitemapBody(new Response('x',{headers:{'content-length':'2000000'}})),/DOCUMENT_TOO_LARGE/);
 await assert.rejects(readSitemapBody(new Response('x',{headers:{'content-disposition':'attachment'}})),/DOCUMENT_TOO_LARGE/);
 await assert.rejects(readSitemapBody(new Response('x'.repeat(1048577))),/DOCUMENT_TOO_LARGE/);
 await assert.rejects(readSitemapBody(new Response(gzipSync('x'.repeat(1048577)))));
});
