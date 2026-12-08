import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';
import test from 'node:test';
import { chromium } from 'playwright';
import { ReadonlyAssets, staticAssetUrl } from '../dist/readonly-assets.js';
import { readonlyDocumentQuery } from '../dist/readonly-graphql.js';

test('document requests allow only parsed navigation and translation queries', () => {
  for (const query of ['query { pages { tree { id title } __typename } }', 'query { localization { translations { key value } __typename } }'])
    assert.equal(readonlyDocumentQuery(JSON.stringify([{ query }])), true);
  for (const query of ['mutation { pages { tree { id } } }', 'query { users { list { id } } }',
    'query { pages { delete(id:1) } }', 'query { pages { tree { id } } } mutation { deleteUser }', 'invalid'])
    assert.equal(readonlyDocumentQuery(JSON.stringify({ query })), false);
  assert.equal(readonlyDocumentQuery(null), false);
  assert.equal(readonlyDocumentQuery('[]'), false);
});

test('static assets accept only approved origins, passive file types and cache query parameters', () => {
  const origins = ['https://www.openkylin.top'];
  assert.ok(staticAssetUrl(origins[0] + '/ssr/_nuxt/app.js', 'script', origins, true));
  assert.ok(staticAssetUrl(origins[0] + '/ssr/api/activities/schedules?year=2026&month=12', 'fetch', origins, true));
  assert.equal(staticAssetUrl(origins[0] + '/account/delete', 'fetch', origins, true), null);
  assert.equal(staticAssetUrl('https://hm.baidu.com/hm.js', 'script', origins, true), null);
  for (const [path, kind] of [['/public/a.css?1678414827', 'stylesheet'], ['/a.png?v=4', 'image'], ['/a.woff2', 'font']]) {
    assert.ok(staticAssetUrl(origins[0] + path, kind, origins));
  }
  for (const [url, kind] of [['https://elsewhere.test/a.css', 'stylesheet'], ['https://u:p@www.openkylin.top/a.css', 'stylesheet'],
    [origins[0] + '/a.css?token=secret', 'stylesheet'], [origins[0] + '/a.png#secret', 'image'],
    [origins[0] + '/a.js', 'script'], [origins[0] + '/api/data', 'fetch'], [origins[0] + '/a%2f.png', 'image'],
    [origins[0] + '/a.iso', 'image'], [origins[0] + '/a.css?v=' + 'x'.repeat(81), 'stylesheet'], ['bad url', 'font']]) {
    assert.equal(staticAssetUrl(url, kind, origins), null);
  }
});

test('forum static version parameters are scoped and inline CSS is not a download',async()=>{
 const origin='https://bbs.openkylin.top';
 assert.ok(staticAssetUrl(origin+'/stylesheets/desktop.css?__ws=bbs.openkylin.top','stylesheet',[origin],true));
 assert.equal(staticAssetUrl(origin+'/stylesheets/desktop.css?__ws=evil.test','stylesheet',[origin],true),null);
 let fulfilled=false;
 const assets=new ReadonlyAssets({interactive:true,origins:[origin],remaining:()=>5000,signal:new AbortController().signal,reserve:async()=>0,log:()=>{}});
 await assets.serve({request:()=>({url:()=>origin+'/stylesheets/a.css',resourceType:()=> 'stylesheet',method:()=> 'GET',headers:()=>({})}),
  fetch:async()=>({status:()=>200,ok:()=>true,headers:()=>({'content-type':'text/css','content-disposition':'inline; filename="a.css"'}),body:async()=>Buffer.from('body{color:red}'),dispose:async()=>{}}),
  fulfill:async()=>{fulfilled=true},abort:async()=>{}});
 assert.equal(fulfilled,true);
});

test('page probes recheck authorization after reserving an asset and never fetch after revocation', async()=>{
  let authorized=true,fetches=0,aborts=0,checks=0;
  const assets=new ReadonlyAssets({origins:['https://docs.openkylin.top'],remaining:()=>1000,signal:new AbortController().signal,
    beforeRequest:async()=>{checks++;if(!authorized)throw Error('PAGE_APPROVAL_CHANGED');},
    reserve:async()=>{authorized=false;return 0;},log:()=>{}});
  const route={request:()=>({resourceType:()=> 'stylesheet',url:()=> 'https://docs.openkylin.top/a.css',method:()=> 'GET'}),
    abort:async()=>{aborts++;},fetch:async()=>{fetches++;}};
  await assets.serve(route);assert.equal(checks,2);assert.equal(fetches,0);assert.equal(aborts,1);
});

test('transient asset transport failures retry once with quota and retain response validation',async()=>{
 for(const fail of [true,false]){
  let fetches=0,reservations=0,fulfilled=false,aborted=false;
  const assets=new ReadonlyAssets({origins:['https://www.openkylin.top'],interactive:true,remaining:()=>10000,
   signal:new AbortController().signal,reserve:async()=>{reservations++;return 0},log:()=>{}});
  await assets.serve({request:()=>({url:()=> 'https://www.openkylin.top/banner.png',resourceType:()=> 'image',method:()=> 'GET',headers:()=>({})}),
   fetch:async()=>{fetches++;if(fail&&fetches===1)throw Error('ETIMEDOUT');return {status:()=>fail?200:403,ok:()=>fail,headers:()=>({'content-type':'image/png'}),body:async()=>Buffer.from('image'),dispose:async()=>{}}},
   fulfill:async()=>{fulfilled=true},abort:async()=>{aborted=true}});
  assert.equal(fetches,fail?2:1);assert.equal(reservations,fail?2:1);assert.equal(fulfilled,fail);assert.equal(aborted,!fail);
 }
});

test('passive rendering loads CSS and images, caches responses and rejects redirects and active requests', { timeout: 20000 }, async () => {
  const hits = [];
  const server = createServer((req, res) => {
    hits.push(req.url);
    if (req.url === '/a.css') res.writeHead(200, { 'Content-Type': 'text/css' }).end('body{background:rgb(1,2,3)}');
    else if (req.url === '/a.svg') res.writeHead(200, { 'Content-Type': 'image/svg+xml' }).end('<svg xmlns="http://www.w3.org/2000/svg" width="12" height="12"><rect width="12" height="12" fill="red"/></svg>');
    else if (req.url === '/redirect.css') res.writeHead(302, { Location: '/a.css' }).end();
    else res.writeHead(200, { 'Content-Type': 'text/html' }).end('denied');
  }).listen(0, '127.0.0.1');
  await once(server, 'listening');
  const origin = 'http://127.0.0.1:' + server.address().port;
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    page.setDefaultTimeout(5000);
    const events = [];
    const assets = new ReadonlyAssets({ origins: [origin], remaining: () => 10000, signal: new AbortController().signal,
      reserve: async () => 0, log: (...event) => events.push(event) });
    await page.route('**/*', async route => {
      if (route.request().isNavigationRequest()) return route.fulfill({ contentType: 'text/html',
        body: '<link rel="stylesheet" href="/a.css"><img src="/a.svg"><script src="/active.js"></script>' });
      return assets.serve(route);
    });
    await page.goto(origin, { timeout: 5000 });
    assert.equal(await page.evaluate(() => getComputedStyle(document.body).backgroundColor), 'rgb(1, 2, 3)');
    assert.equal(await page.locator('img').evaluate(img => img.naturalWidth), 12);
    await page.reload({ timeout: 5000 });
    assert.equal(hits.filter(url => url === '/a.css').length, 1);
    assert.ok(!hits.includes('/active.js'));
    await page.evaluate(() => { const link = document.createElement('link'); link.rel = 'stylesheet'; link.href = '/redirect.css'; document.head.append(link); });
    for (let i = 0; i < 30 && !events.some(event => event[2] === 302); i++) await new Promise(resolve => setTimeout(resolve, 30));
    assert.ok(events.some(event => event[2] === 302 && event[3] === 'STATIC_ASSET_UNAVAILABLE'));
    assert.equal(hits.filter(url => url === '/a.css').length, 1);
  } finally { await browser.close(); server.closeAllConnections(); server.close(); await once(server, 'close'); }
});
