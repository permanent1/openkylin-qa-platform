import assert from 'node:assert/strict';
import test from 'node:test';
import { chromium } from 'playwright';
import { internalRenderDocument, renderingCsp, prepareCommunityPage, settleCapturePointer } from '../../runner/dist/community-render.js';
import { accessibilityResult } from '../../runner/dist/accessibility.js';
import { staticAssetUrl, renderAssetKind, publicReleaseDataUrl, publicScheduleDataUrl } from '../../runner/dist/readonly-assets.js';
import { redactConsole, consoleCategory } from '../../runner/dist/console.js';
import { ExecutionEvidence } from '../../runner/dist/evidence.js';

test('capture resets hovered cards and settles transitions without masking stable content',async()=>{
 const browser=await chromium.launch();try{
  const page=await browser.newPage({viewport:{width:1440,height:900}});
  await page.setContent('<style>article{position:absolute;left:730px;top:685px;width:600px;height:200px;background:blue;transition:transform .15s}article:hover{transform:translateY(-4px)}</style><article>成为项目捐赠人</article>');
  const before=await page.locator('article').boundingBox();
  await page.mouse.move(1000,800);await page.waitForTimeout(200);
  assert.equal((await page.locator('article').boundingBox()).y,before.y-4);
  await settleCapturePointer(page,()=>3000);
  assert.equal((await page.locator('article').boundingBox()).y,before.y);
  assert.equal(await page.locator('article').innerText(),'成为项目捐赠人');
 }finally{await browser.close();}
});

test('homepage internal document permission is separate from journey navigation', () => {
 const home='https://www.openkylin.top/index-cn.html';
 assert.ok(internalRenderDocument('https://www.openkylin.top/ssr/home-page',home));
 for(const [url,parent] of [['https://elsewhere.test/ssr/home-page',home],['https://www.openkylin.top/ssr/home-page?x=1',home],['https://www.openkylin.top/account/delete',home],['https://www.openkylin.top/ssr/home-page','https://elsewhere.test/index-cn.html']]) assert.equal(internalRenderDocument(url,parent),false);
 assert.match(renderingCsp(['https://www.openkylin.top'],true),/frame-src https:\/\/www.openkylin.top/);
 assert.ok(staticAssetUrl('https://id.openkylin.top/upload/2026/11/16/logo.png','image',['https://www.openkylin.top'],true));
 assert.equal(staticAssetUrl('https://id.openkylin.top/api/delete','fetch',['https://www.openkylin.top'],true),null);
 assert.equal(staticAssetUrl('https://id.openkylin.top/upload/active.js','script',['https://www.openkylin.top'],true),null);
 assert.equal(renderAssetKind('https://www.openkylin.top/ssr/_nuxt/a.css','other',true),'stylesheet');
 assert.equal(renderAssetKind('https://www.openkylin.top/ssr/_nuxt/a.js','fetch',true),'script');
 assert.equal(renderAssetKind('https://elsewhere.test/ssr/_nuxt/a.js','fetch',true),'fetch');
 assert.equal(renderAssetKind('https://www.openkylin.top/api/data','other',true),'other');
});

test('public release rendering dependency permits only the fixed anonymous read query', () => {
 const url='https://id.openkylin.top/prod-api/ok_releases/list?currentPage=1&pageSize=5&sort=-publishTime';
 const origins=['https://www.openkylin.top'];
 assert.ok(publicReleaseDataUrl(url,'fetch',origins,true));
 for(const target of [url+'&token=x',url.replace('list','delete'),url.replace('pageSize=5','pageSize=500'),url.replace('id.openkylin.top','elsewhere.test'),url+'#x']) assert.equal(publicReleaseDataUrl(target,'fetch',origins,true),null);
 assert.equal(publicReleaseDataUrl(url,'fetch',origins,false),null);
 assert.equal(publicReleaseDataUrl(url,'script',origins,true),null);
});

test('forum locale bootstrap is a public script dependency, not an arbitrary dynamic endpoint',()=>{
 assert.equal(renderAssetKind('https://bbs.openkylin.top/extra-locales/overrides?v=abc123','script',true),'forum-locale');
 assert.equal(renderAssetKind('https://bbs.openkylin.top/admin/users?v=abc123','script',true),'script');
});

test('community schedule permits only the bounded anonymous calendar query',()=>{
 const url='https://id.openkylin.top/prod-api/activities_schedule/list?currentPage=1&pageSize=999&sort=startDate&startDate=2026';
 const origins=['https://www.openkylin.top'];
 assert.ok(publicScheduleDataUrl(url,'xhr',origins,true));
 for(const target of [url+'&token=x',url.replace('list','delete'),url.replace('999','9999'),url.replace('2026','tomorrow'),url.replace('id.openkylin.top','evil.test'),url+'#x']) assert.equal(publicScheduleDataUrl(target,'xhr',origins,true),null);
 assert.equal(publicScheduleDataUrl(url,'xhr',origins,false),null);
 assert.equal(publicScheduleDataUrl(url,'xhr',['https://bbs.openkylin.top'],true),null);
});

test('forum screenshot preparation waits for the rendered topic list instead of accepting a loading placeholder',async()=>{
 const browser=await chromium.launch();try{
  const page=await browser.newPage();
  await page.route('**/*',r=>r.fulfill({contentType:'text/html',body:'<title>论坛</title><main id="main-outlet"><span class="spinner">正在加载</span></main><script>setTimeout(()=>{document.querySelector("main").innerHTML="<h1>社区论坛</h1><p>"+"公开讨论主题与使用经验。".repeat(30)+"</p>"},300)</script>'}));
  await page.goto('https://bbs.openkylin.top/');
  await prepareCommunityPage(page,()=>3000);
  assert.equal(await page.locator('.spinner').count(),0);
  assert.ok((await page.locator('main').innerText()).length>150);
 }finally{await browser.close();}
});

test('forum readiness also waits for its lazy carousel image to decode',async()=>{
 const browser=await chromium.launch();try{
  const page=await browser.newPage();let imageRequested=false;
  await page.route('**/banner.png',async route=>{imageRequested=true;await new Promise(r=>setTimeout(r,200));await route.fulfill({contentType:'image/png',body:Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a3ioAAAAASUVORK5CYII=','base64')});});
  await page.route('https://bbs.openkylin.top/',route=>route.fulfill({contentType:'text/html',body:'<main id="main-outlet">'+'公开论坛内容。'.repeat(40)+'</main><div id="cus_banner" style="margin-top:3000px"><img loading="lazy" src="/banner.png"></div>'}));
  await page.goto('https://bbs.openkylin.top/',{waitUntil:'domcontentloaded'});const changes=await prepareCommunityPage(page,()=>4000);
  assert.equal(imageRequested,true);assert.deepEqual(changes,[]);assert.equal(await page.locator('img').evaluate(img=>img.complete&&img.naturalWidth>0),true);
 }finally{await browser.close();}
});

test('console preserves diagnostics while redacting secrets, personal email and URL query values', () => {
 const text=redactConsole('JQMIGRATE 1.4.1 password="very secret" token=xyz Bearer ab.cd.ef https://u:p@example.com/app?access_token=secret#x me@example.com\nCookie: session=secret; other=also-secret');
 assert.match(text,/JQMIGRATE 1.4.1/);
 for(const value of ['very secret','xyz','ab.cd.ef','access_token=secret','u:p@','me@example.com','also-secret']) assert.ok(!text.includes(value),value);
 assert.match(text,/https:\/\/example.com\/app/);
 assert.equal(redactConsole('x'.repeat(15000)).length,3000);
 assert.equal(consoleCategory('Connecting violates the following Content Security Policy'),'policy');
 assert.equal(consoleCategory('[Violation] Permissions policy violation: unload'),'browser');
 assert.equal(consoleCategory('Uncaught TypeError: broken'),'website');
});

test('smooth scrolling pages reveal offscreen content before full screenshot without rewriting content', async()=>{
 const browser=await chromium.launch();try{
  const page=await browser.newPage({viewport:{width:900,height:600}});
  await page.route('**/*',route=>route.fulfill({contentType:'text/html',body:`<style>html{scroll-behavior:smooth}.block{height:600px}.reveal{opacity:0}.visible{opacity:1}</style><title>Downloads</title><main>${Array.from({length:6},(_,i)=>`<section class="block reveal">Original section ${i}</section>`).join('')}</main><script>const o=new IntersectionObserver(es=>es.forEach(e=>{if(e.isIntersecting)e.target.classList.add('visible')}));document.querySelectorAll('.reveal').forEach(e=>o.observe(e));</script>`}));
  await page.goto('https://www.openkylin.top/downloads/index-cn.html');
  await prepareCommunityPage(page,()=>10000);
  assert.equal(await page.locator('.reveal:not(.visible)').count(),0);
  assert.equal(await page.evaluate(()=>scrollY),0);
  assert.equal(await page.locator('section').count(),6);
  assert.match(await page.locator('main').innerText(),/Original section 5/);
 } finally{await browser.close();}
});

test('community readiness waits for visible CSS hero images',async()=>{
 const browser=await chromium.launch();try{
  const page=await browser.newPage();
  await page.route('**/hero.png',async route=>{await new Promise(r=>setTimeout(r,900));await route.fulfill({contentType:'image/png',body:Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a3ioAAAAASUVORK5CYII=','base64')});});
  await page.route('https://www.openkylin.top/index-cn.html',r=>r.fulfill({contentType:'text/html',body:'<main style="height:200px;background-image:url(/hero.png)">Public content</main>'}));
  await page.goto('https://www.openkylin.top/index-cn.html',{waitUntil:'domcontentloaded'});
  await prepareCommunityPage(page,()=>5000);
  assert.ok(await page.evaluate(()=>performance.getEntriesByType('resource').some(e=>e.name.endsWith('/hero.png')&&e.responseEnd>0)));
 }finally{await browser.close();}
});

test('collector records actual console levels, source locations and page errors', async()=>{
 const browser=await chromium.launch();try{
  const context=await browser.newContext(), page=await context.newPage();
  const evidence=new ExecutionEvidence({}, {}, {}, context, {}, 'test');
  await evidence.attach(page);evidence.beginAttempt();
  await page.evaluate(()=>{console.info('JQMIGRATE: Migrate is installed, version 1.4.1');console.warn('IS_SAFARI false');console.error('password="do-not-store"');setTimeout(()=>{throw new Error('public script failed')},0)});
  await page.waitForTimeout(100);
  assert.ok(evidence.console.some(e=>e.level==='info'&&e.message.includes('JQMIGRATE')&&e.source==='browser'));
  assert.ok(evidence.console.some(e=>e.level==='warning'&&e.message==='IS_SAFARI false'));
  assert.ok(evidence.console.some(e=>e.source==='pageerror'&&e.message.includes('public script failed')));
  assert.ok(!JSON.stringify(evidence.console).includes('do-not-store'));
  assert.ok(!JSON.stringify(evidence.console).includes('浏览器报告控制台错误'));
 }finally{await browser.close();}
});

test('readability policy retains advisory findings and warns for critical unnamed controls', () => {
 const findings=[{code:'image-alt',message:'missing alt',level:'critical'},{code:'color-contrast',message:'contrast',level:'serious'}];
 const relaxed=accessibilityResult(findings);
 assert.equal(relaxed.status,'PASS');assert.deepEqual(relaxed.findings,findings);
 assert.equal(accessibilityResult([...findings,{code:'button-name',level:'critical',message:'unnamed button'}]).status,'WARN');
 assert.equal(accessibilityResult([{code:'aria-progressbar-name',level:'serious',message:'spinner'}]).status,'PASS');
 assert.equal(accessibilityResult([]).status,'PASS');
});

test('homepage preparation loads framed content and dismisses the guide through its close control',async()=>{
 const browser=await chromium.launch();try{
  const page=await browser.newPage();
  await page.route('**/*',route=>route.fulfill({contentType:'text/html; charset=utf-8',body:route.request().url().includes('/ssr/home-page')?'<title>首页内容</title><main><h1>系统与社区</h1><p>完整正文：下载系统、社区活动、文档学习以及开发资源</p></main>':'<title>openKylin</title><div id="ok-home-guide" class="is-open"><button data-ok-hg="close" onclick="this.parentElement.remove()">关闭</button></div><iframe id="ssr-iframe" src="/ssr/home-page" title="openKylin 首页内容"></iframe>'}));
  await page.goto('https://www.openkylin.top/index-cn.html');
  const changes=await prepareCommunityPage(page,()=>10000);
  assert.equal(await page.locator('#ok-home-guide').count(),0);
  assert.equal(await page.frameLocator('#ssr-iframe').getByRole('heading').innerText(),'系统与社区');
  assert.ok(changes.includes('HOME_GUIDE_DISMISSED'));
 } finally{await browser.close();}
});

test('homepage readiness waits for a delayed lazy iframe within the actual step deadline', async () => {
 const browser=await chromium.launch();try {
  const page=await browser.newPage();
  await page.route('**/*',route=>route.fulfill({contentType:'text/html; charset=utf-8',body:route.request().url().includes('/ssr/home-page')
   ? '<main><h1>首页核心内容</h1><p>系统下载、社区参与、文档中心和开发支持完整展示</p></main>'
   : '<main>官网导航</main><iframe id="ssr-iframe" loading="lazy"></iframe><script>setTimeout(()=>document.querySelector("iframe").src="/ssr/home-page",250)</script>'}));
  await page.goto('https://www.openkylin.top/index-cn.html',{waitUntil:'domcontentloaded'});
  const deadline=Date.now()+3000;await prepareCommunityPage(page,()=>deadline-Date.now());
  assert.equal(await page.locator('#ssr-iframe').getAttribute('loading'),'eager');
  assert.equal(await page.frameLocator('#ssr-iframe').getByRole('heading').innerText(),'首页核心内容');
 } finally {await browser.close();}
});

