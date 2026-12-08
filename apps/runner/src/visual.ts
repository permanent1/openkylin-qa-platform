import pixelmatch from 'pixelmatch';
import { PNG } from 'pngjs';
import type { Page } from 'playwright';

export type VisualRegion = { x: number; y: number; width: number; height: number };
export function isForumFeed(url: string) {
  const target = new URL(url);
  return target.origin === 'https://bbs.openkylin.top' && !target.search &&
    (target.pathname === '/' || /^\/c\/[^/]+\/\d+\/?$/.test(target.pathname));
}

// Ignore changing article rows only. The real screenshots remain untouched.
// Missing/empty tables never earn an exclusion, so loading/error pages still differ.
export async function forumFeedRegions(page: Page, url: string): Promise<VisualRegion[]> {
  if (!isForumFeed(url)) return [];
  return page.evaluate(() => {
    const table = document.querySelector('.topic-list');
    const head = table?.querySelector('thead')?.getBoundingClientRect();
    const body = table?.querySelector('tbody');
    const rect = body?.getBoundingClientRect();
    if (!head || head.height < 5 || !body?.querySelector('tr') || !rect || rect.width < 200 || rect.height < 30) return [];
    const x = Math.max(0, Math.floor(rect.left)), y = Math.max(0, Math.floor(rect.top));
    const width = Math.min(innerWidth, Math.ceil(rect.right)) - x;
    const height = Math.min(innerHeight, Math.ceil(rect.bottom)) - y;
    if (width < 1 || height < 1 || width * height > innerWidth * innerHeight * .8) return [];
    return [{ x, y, width, height }];
  }).catch(() => []);
}

// Exclude only the homepage's decoded promotional image. Keep original evidence,
// header, surrounding layout and interactive overlays in the comparison.
export async function homeCarouselRegions(page: Page, url: string): Promise<VisualRegion[]> {
  const target = URL.parse(url);
  if (target?.origin !== 'https://www.openkylin.top' || target.search || !['/', '/index-cn.html'].includes(target.pathname)) return [];
  try {
    const embedded = page.frames().find(frame => frame.url() === 'https://www.openkylin.top/ssr/home-page');
    const offset = embedded ? await page.locator('#ssr-iframe').boundingBox() : { x: 0, y: 0 };
    if (!offset) return [];
    const surface = embedded ?? page.mainFrame();
    const regions = await surface.evaluate(async () => {
      const root = document.querySelector('.banner-root');
      if (!root) return [];
      // Swiper's JavaScript autoplay is not stopped by screenshot animations:
      // 'disabled'. Finish the active transition through its own presentation
      // API so the exclusion rectangle and screenshot describe the same slide.
      const slider = root.querySelector('swiper-container.is-ready') as (Element & {
        swiper?: { activeIndex: number; animating?: boolean; autoplay?: { stop(): void }; slideTo(index: number, speed: number, callbacks: boolean): void };
      }) | null;
      slider?.swiper?.autoplay?.stop();
      if (slider?.swiper?.animating) slider.swiper.slideTo(slider.swiper.activeIndex, 0, false);
      const visible = (el: Element) => { const r = el.getBoundingClientRect();
        for (let p: Element | null = el; p && root.contains(p); p = p.parentElement) {
          const s = getComputedStyle(p); if (s.display === 'none' || s.visibility === 'hidden' || Number(s.opacity) <= 0) return false;
        }
        return r.width > 0 && r.height > 0 && r.right > 0 && r.left < innerWidth && r.bottom > 0 && r.top < innerHeight; };
      // The hydrated slider keeps its fallback beneath the active slide. Test
      // the active bitmap first so a loaded fallback cannot mask a broken slide.
      const active = root.querySelector('swiper-container.is-ready .swiper-slide-active');
      const backgrounds = [...(active ?? root).querySelectorAll('.slide-bg')].filter(visible);
      const image = backgrounds.find(el => getComputedStyle(el).backgroundImage !== 'none');
      if (!image) return [];
      const src = /url\(["']?([^"')]+)["']?\)/.exec(getComputedStyle(image).backgroundImage)?.[1];
      if (!src) return [];
      const bitmap = new Image(); bitmap.src = src;
      const loaded = await Promise.race([bitmap.decode().then(() => bitmap.naturalWidth > 0, () => false), new Promise<boolean>(resolve => setTimeout(() => resolve(false), 1000))]);
      if (!loaded) return [];
      const rect = image.getBoundingClientRect(), banner = root.getBoundingClientRect();
      if (rect.width < 200 || rect.height < 80 || rect.width > banner.width + 2 || rect.height > banner.height + 2) return [];
      let pieces = [{ x: Math.floor(rect.left), y: Math.floor(rect.top), width: Math.ceil(rect.width), height: Math.ceil(rect.height) }];
      for (const control of root.querySelectorAll('a,button,input,select,textarea,[role="button"]')) {
        if (!visible(control)) continue;
        const r = control.getBoundingClientRect();
        const hole = { left: r.left - 3, top: r.top - 3, right: r.right + 3, bottom: r.bottom + 3 };
        pieces = pieces.flatMap(p => {
          const l = Math.max(p.x, Math.floor(hole.left)), t = Math.max(p.y, Math.floor(hole.top));
          const right = Math.min(p.x + p.width, Math.ceil(hole.right)), bottom = Math.min(p.y + p.height, Math.ceil(hole.bottom));
          if (l >= right || t >= bottom) return [p];
          return [{ x:p.x,y:p.y,width:p.width,height:t-p.y },{ x:p.x,y:bottom,width:p.width,height:p.y+p.height-bottom },
            { x:p.x,y:t,width:l-p.x,height:bottom-t },{ x:right,y:t,width:p.x+p.width-right,height:bottom-t }].filter(r => r.width > 0 && r.height > 0);
        });
      }
      return pieces.slice(0, 80);
    });
    const viewport = page.viewportSize();
    if (!viewport) return [];
    const clipped = regions.map(r => { const x=Math.max(0,r.x+offset.x),y=Math.max(0,r.y+offset.y);
      return {x,y,width:Math.min(viewport.width,r.x+offset.x+r.width)-x,height:Math.min(viewport.height,r.y+offset.y+r.height)-y};
    }).filter(r => r.width > 0 && r.height > 0);
    return clipped.reduce((area,r) => area+r.width*r.height,0) <= viewport.width*viewport.height*.6 ? clipped : [];
  } catch { return []; }
}

export function compareScreenshots(baseline: Buffer, screenshot: Buffer, thresholdBps: number, ignored: VisualRegion[] = []) {
  const previous = PNG.sync.read(baseline);
  const current = PNG.sync.read(screenshot);
  if (previous.width !== current.width || previous.height !== current.height) return null;

  const excluded = new Set<number>();
  for (const rect of ignored) {
    if (![rect.x, rect.y, rect.width, rect.height].every(Number.isFinite) || rect.width <= 0 || rect.height <= 0) continue;
    for (let y = Math.max(0, Math.floor(rect.y)); y < Math.min(current.height, Math.ceil(rect.y + rect.height)); y++) {
      for (let x = Math.max(0, Math.floor(rect.x)); x < Math.min(current.width, Math.ceil(rect.x + rect.width)); x++) excluded.add(y * current.width + x);
    }
  }
  // Refuse a policy that would conceal most of the page.
  if (excluded.size <= current.width * current.height * .8) for (const pixel of excluded) {
    previous.data.fill(255, pixel * 4, pixel * 4 + 4);
    current.data.fill(255, pixel * 4, pixel * 4 + 4);
  } else excluded.clear();
  const highlight = new PNG({ width: current.width, height: current.height });
  const changed = pixelmatch(previous.data, current.data, highlight.data, current.width, current.height, { threshold: 0.1 });
  const differenceBps = Math.round(changed * 10000 / (current.width * current.height - excluded.size));
  return { status: differenceBps > thresholdBps ? 'DIFFERENT' as const : 'MATCH' as const,
    differenceBps, highlight: PNG.sync.write(highlight) };
}
