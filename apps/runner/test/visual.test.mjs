import assert from 'node:assert/strict';
import test from 'node:test';
import { PNG } from 'pngjs';
import { chromium } from 'playwright';
import { compareScreenshots, forumFeedRegions, homeCarouselRegions, isForumFeed } from '../dist/visual.js';

function png(width, height, color) {
  const image = new PNG({ width, height });
  for (let index = 0; index < image.data.length; index += 4) image.data.set(color, index);
  return PNG.sync.write(image);
}

test('visual comparison produces a highlight for a real pixel change and rejects mismatched viewports', () => {
  const black = png(8, 8, [0, 0, 0, 255]);
  const white = png(8, 8, [255, 255, 255, 255]);
  assert.equal(compareScreenshots(black, black, 100).status, 'MATCH');
  const changed = compareScreenshots(black, white, 100);
  assert.equal(changed.status, 'DIFFERENT');
  assert.equal(changed.differenceBps, 10000);
  assert.ok(PNG.sync.read(changed.highlight).data.length);
  assert.equal(compareScreenshots(black, png(3, 4, [0, 0, 0, 255]), 100), null);
});

test('changing forum rows are ignored without changing original evidence or hiding a shell regression', () => {
  const baseline = png(100, 100, [255,255,255,255]);
  const image = PNG.sync.read(baseline);
  for (let y=40;y<100;y++) for(let x=0;x<100;x++) image.data.set([0,0,0,255],(y*100+x)*4);
  const current = PNG.sync.write(image), copy = Buffer.from(current), regions=[{x:0,y:40,width:100,height:60}];
  assert.equal(compareScreenshots(baseline,current,100).status,'DIFFERENT');
  assert.equal(compareScreenshots(baseline,current,100,regions).status,'MATCH');
  assert.deepEqual(current,copy);
  for(let y=0;y<10;y++)for(let x=0;x<100;x++)image.data.set([0,0,0,255],(y*100+x)*4);
  const shell=compareScreenshots(baseline,PNG.sync.write(image),100,regions);
  assert.equal(shell.status,'DIFFERENT');assert.equal(shell.differenceBps,2500);
  assert.equal(compareScreenshots(baseline,current,100,[{x:0,y:0,width:100,height:100}]).status,'DIFFERENT');
  assert.equal(compareScreenshots(baseline,current,100,[{x:NaN,y:0,width:100,height:60}]).status,'DIFFERENT');
});

test('forum exclusions apply only to rendered public feed tables', async () => {
  for(const url of ['https://bbs.openkylin.top/','https://bbs.openkylin.top/c/61-category/61'])assert.equal(isForumFeed(url),true);
  for(const url of ['https://bbs.openkylin.top/t/topic/170980','https://bbs.openkylin.top/?q=1','https://example.com/c/x/1'])assert.equal(isForumFeed(url),false);
  assert.deepEqual(await forumFeedRegions({evaluate:()=>Promise.resolve([{x:1,y:2,width:3,height:4}])},'https://bbs.openkylin.top/'),[{x:1,y:2,width:3,height:4}]);
  assert.deepEqual(await forumFeedRegions({evaluate:()=>Promise.reject(Error('navigated'))},'https://bbs.openkylin.top/'),[]);
  assert.deepEqual(await forumFeedRegions({},'https://example.com/'),[]);
});

test('feed regions exclude visible article rows but never a missing or oversized table', async () => {
  const browser=await chromium.launch();try {
    const page=await browser.newPage({viewport:{width:800,height:600}});
    await page.setContent('<main>正在加载</main>');assert.deepEqual(await forumFeedRegions(page,'https://bbs.openkylin.top/'),[]);
    await page.setContent('<table class="topic-list" style="width:600px"><thead><tr style="height:40px"><th>主题</th></tr></thead><tbody><tr style="height:160px"><td>用户发布的文章</td></tr></tbody></table>');
    const regions=await forumFeedRegions(page,'https://bbs.openkylin.top/');assert.equal(regions.length,1);assert.ok(regions[0].y>40);assert.ok(regions[0].width>=590);
    await page.locator('thead').evaluate(element=>element.remove());assert.deepEqual(await forumFeedRegions(page,'https://bbs.openkylin.top/'),[]);
    await page.setContent('<style>body{margin:0}table{width:800px;border-spacing:0}</style><table class="topic-list"><thead><tr style="height:6px"><th>主题</th></tr></thead><tbody><tr style="height:590px"><td>内容</td></tr></tbody></table>');
    assert.deepEqual(await forumFeedRegions(page,'https://bbs.openkylin.top/'),[]);
  } finally {await browser.close();}
});

test('feed region guards clamp to the viewport and reject unrendered content', async () => {
  const original={document:globalThis.document,innerWidth:globalThis.innerWidth,innerHeight:globalThis.innerHeight};
  let rect={left:-10,top:100,right:650,bottom:700,width:660,height:600},hasRows=true,headerHeight=40;
  globalThis.innerWidth=800;globalThis.innerHeight=600;
  const body={getBoundingClientRect:()=>rect,querySelector:()=>hasRows?{}:null};
  globalThis.document={querySelector:()=>({querySelector:selector=>selector==='thead'?{getBoundingClientRect:()=>({height:headerHeight})}:body})};
  const page={evaluate:async fn=>fn()},url='https://bbs.openkylin.top/';
  try{
    assert.deepEqual(await forumFeedRegions(page,url),[{x:0,y:100,width:650,height:500}]);
    hasRows=false;assert.deepEqual(await forumFeedRegions(page,url),[]);hasRows=true;
    headerHeight=0;assert.deepEqual(await forumFeedRegions(page,url),[]);headerHeight=40;
    rect={...rect,left:1000,right:1200};assert.deepEqual(await forumFeedRegions(page,url),[]);
    rect={left:0,top:0,right:800,bottom:600,width:800,height:600};assert.deepEqual(await forumFeedRegions(page,url),[]);
  }finally{for(const [key,value]of Object.entries(original)){if(value===undefined)delete globalThis[key];else globalThis[key]=value;}}
});

test('homepage carousel image changes match while header and overlaid controls still detect regressions', async () => {
 const browser=await chromium.launch();try {
  const page=await browser.newPage({viewport:{width:800,height:600}});
  const image='data:image/png;base64,'+png(20,20,[10,60,180,255]).toString('base64');
  await page.setContent(`<style>body{margin:0}.banner-root{position:relative;width:800px;height:200px}.slide-bg{position:absolute;inset:0;background-image:url("${image}")}a{position:absolute;left:50px;top:80px;background:white;padding:10px}</style><header style="height:80px">官网导航</header><div class="banner-root"><div class="slide-bg"></div><a href="/">系统下载</a></div><main>社区完整正文</main>`);
  const regions=await homeCarouselRegions(page,'https://www.openkylin.top/index-cn.html');assert.ok(regions.length>1);
  const before=await page.screenshot();
  const replacement='data:image/png;base64,'+png(20,20,[220,30,20,255]).toString('base64');
  await page.locator('.slide-bg').evaluate((el,src)=>el.style.backgroundImage=`url("${src}")`,replacement);
  const current=await page.screenshot();assert.equal(compareScreenshots(before,current,100,regions).status,'MATCH');
  await page.locator('a').evaluate(el=>el.style.background='black');
  assert.equal(compareScreenshots(before,await page.screenshot(),0,regions).status,'DIFFERENT');
  await page.locator('header').evaluate(el=>el.style.background='black');
  assert.equal(compareScreenshots(before,await page.screenshot(),100,regions).status,'DIFFERENT');
  await page.locator('.banner-root').evaluate(el=>el.style.opacity='0');
  assert.deepEqual(await homeCarouselRegions(page,'https://www.openkylin.top/index-cn.html'),[]);
  assert.deepEqual(await homeCarouselRegions(page,'https://www.openkylin.top/downloads/index-cn.html'),[]);
 } finally {await browser.close();}
});

test('homepage exclusions translate iframe coordinates and reject a broken active slide over a loaded fallback', async () => {
 const browser=await chromium.launch();try {
  const page=await browser.newPage({viewport:{width:800,height:600}});
  const image='data:image/png;base64,'+png(20,20,[10,60,180,255]).toString('base64');
  await page.route('https://www.openkylin.top/ssr/home-page',route=>route.fulfill({contentType:'text/html',body:`<style>body{margin:0}.banner-root{position:relative;width:800px;height:200px}.slide-bg{position:absolute;inset:0;background-image:url("${image}")}</style><div class="banner-root"><div class="banner-fallback"><div class="slide-bg"></div></div><swiper-container class="is-ready"><div class="swiper-slide-active"><div class="slide-bg"></div></div></swiper-container></div>`}));
  await page.setContent('<style>body{margin:0}iframe{border:0;width:800px;height:450px}</style><header style="height:80px">Navigation</header><iframe id="ssr-iframe" src="https://www.openkylin.top/ssr/home-page"></iframe>');
  const frame=page.frames().find(f=>f.url().includes('/ssr/home-page'));assert.ok(frame);
  await frame.locator('swiper-container').evaluate(el=>{el.swiper={activeIndex:1,animating:true,autoplay:{stop:()=>el.dataset.stopped='yes'},slideTo:(index,speed)=>{el.dataset.settled=index+':'+speed;}};});
  assert.deepEqual(await homeCarouselRegions(page,'https://www.openkylin.top/index-cn.html'),[{x:0,y:80,width:800,height:200}]);
  assert.equal(await frame.locator('swiper-container').getAttribute('data-stopped'),'yes');
  assert.equal(await frame.locator('swiper-container').getAttribute('data-settled'),'1:0');
  await frame.locator('.swiper-slide-active .slide-bg').evaluate(el=>el.style.backgroundImage='url("data:image/png;base64,broken")');
  assert.deepEqual(await homeCarouselRegions(page,'https://www.openkylin.top/index-cn.html'),[]);
 }finally{await browser.close();}
});
