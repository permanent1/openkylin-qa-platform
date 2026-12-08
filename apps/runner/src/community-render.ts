import type { Page } from 'playwright';

const homeOrigin = 'https://www.openkylin.top';

// Clicks used for page preparation (or instant scrolling under the pointer) can
// leave a card hovered. Normalize the pointer without masking page content.
export async function settleCapturePointer(page: Page, remaining: () => number) {
  if (remaining() < 150) return;
  await page.mouse.move(0, 0);
  const budget = Math.max(1, Math.min(400, remaining() - 100));
  await Promise.all(page.frames().map(frame => frame.evaluate(async ms => {
    const transitions = document.getAnimations().filter(animation =>
      typeof CSSTransition !== 'undefined' && animation instanceof CSSTransition);
    if (transitions.length) await Promise.race([
      Promise.allSettled(transitions.map(animation => animation.finished)),
      new Promise(resolve => setTimeout(resolve, ms)),
    ]);
  }, budget).catch(() => {})));
}

// An embedded rendering dependency is never a general journey navigation grant.
export function internalRenderDocument(raw: string, parent: string): boolean {
  const url = URL.parse(raw), owner = URL.parse(parent);
  return Boolean(url && owner && url.origin === homeOrigin && owner.origin === homeOrigin
    && !url.username && !url.password && !url.search && !url.hash
    && url.pathname === '/ssr/home-page' && ['/', '/index-cn.html'].includes(owner.pathname));
}

export function renderingCsp(origins: readonly string[], interactive: boolean) {
  const assets = origins.join(' ');
  const home = interactive && origins.includes(homeOrigin);
  const forum = interactive && origins.includes('https://bbs.openkylin.top');
  return `default-src 'none'; ${interactive ? "script-src 'unsafe-inline' 'unsafe-eval' " + assets + '; connect-src ' + assets + (home ? ' https://id.openkylin.top' : '') + ';' : ''} style-src 'unsafe-inline' ${assets}; img-src data: ${assets}${home ? ' https://id.openkylin.top' : ''}${forum ? ' https://www.openkylin.top' : ''}; font-src data: ${assets}; frame-src ${home ? homeOrigin : "'none'"}; base-uri 'self'; form-action 'none'`;
}

export async function prepareCommunityPage(page: Page, remaining: () => number): Promise<string[]> {
  const changes: string[] = [];
  const address = URL.parse(page.url());
  if (address?.origin === 'https://bbs.openkylin.top') {
    await page.waitForFunction(() => {
      const content = document.querySelector('#main-outlet');
      return Boolean(content && (content.textContent?.trim().length ?? 0) > 150
        && !document.querySelector('#main-outlet .spinner'));
    }, undefined, { timeout: Math.max(1, Math.min(10000, remaining() - 300)) });
    // The forum outlet becomes ready before its lazy carousel images. Decode
    // both slides so a transition does not turn an otherwise ready page blank.
    await page.locator('#cus_banner img').evaluateAll(images => {
      images.forEach(image => { (image as HTMLImageElement).loading = 'eager'; });
    });
    await page.waitForFunction(() => [...document.querySelectorAll<HTMLImageElement>('#cus_banner img')]
      .every(image => image.complete && image.naturalWidth > 0), undefined,
    { timeout: Math.max(1, Math.min(2500, remaining() - 300)) }).catch(() => changes.push('FORUM_BANNER_NOT_READY'));
    return changes;
  }
  if (address?.origin !== homeOrigin) return changes;
  // Critical readiness uses the real step deadline. A lazy iframe may still be
  // about:blank after the outer load wait; inspecting frames once races its load.
  const readyBudget = () => Math.max(1, remaining() - 200);
  // Use the site's own close handler; do not remove content or paint a replacement page.
  const close = page.locator('#ok-home-guide.is-open [data-ok-hg="close"]');
  if (await close.isVisible().catch(() => false)) {
    await close.click({ timeout: Math.min(1500, readyBudget()) });
    changes.push('HOME_GUIDE_DISMISSED');
  }
  const reject = page.locator('#cookie-notice').getByText('全部拒绝', { exact: true });
  if (await reject.isVisible().catch(() => false)) {
    await reject.click({ timeout: Math.min(700, readyBudget()) }).catch(() => {});
  }
  let frame = page.frames().find(f => internalRenderDocument(f.url(), page.url()));
  if (await page.locator('#ssr-iframe').count()) {
    await page.locator('#ssr-iframe').evaluate(element => { (element as HTMLIFrameElement).loading = 'eager'; });
    const handle = await page.locator('#ssr-iframe').elementHandle();
    const pendingFrame = await handle?.contentFrame();
    if (!pendingFrame) throw new Error('HOME_FRAME_NOT_LOADED');
    await pendingFrame.waitForURL(url => internalRenderDocument(url.href, page.url()), { waitUntil: 'domcontentloaded', timeout: readyBudget() });
    frame = pendingFrame;
    await frame.waitForFunction(() => (document.body?.innerText.trim().length ?? 0) > 20, undefined, { timeout: readyBudget() });
    await frame.waitForFunction(() => {
      const content = document.querySelector('.home-stage > .quick-nav-bar-wrap') ?? document.querySelector('main');
      return !content || Number(getComputedStyle(content).opacity) >= 0.99;
    }, undefined, { timeout: readyBudget() });
  }
  const started = Date.now();
  const budget = () => Math.max(1, Math.min(7000 - (Date.now() - started), remaining() - 200));
  // Explicit instant scrolling is essential: the site's CSS scroll-behavior:smooth
  // otherwise cancels each unfinished scroll, leaving offscreen sections invisible.
  for (const surface of [page.mainFrame(), ...(frame ? [frame] : [])]) {
    if (budget() < 200) break;
    await surface.evaluate(async (ms) => {
      const until = Date.now() + ms;
      for (let y = 0; y < Math.min(document.documentElement.scrollHeight, 20000) && Date.now() < until; y += Math.max(250, innerHeight * 0.7)) {
        scrollTo({ top: y, behavior: 'instant' });
        await new Promise(resolve => setTimeout(resolve, 100));
      }
      scrollTo({ top: 0, behavior: 'instant' });
    }, Math.max(1, budget() - 400));
  }
  if (budget() > 300) await page.waitForTimeout(Math.min(350, budget()));
  // CSS hero backgrounds do not participate in document.images or the page
  // load event. Wait for the visible assets without replacing the site's HTML.
  for (const surface of [page.mainFrame(), ...(frame ? [frame] : [])]) {
   if (budget() < 300) break;
   await surface.evaluate(async ms => {
    const visible = (element: Element) => {
      const rect = element.getBoundingClientRect();
      return rect.width > 0 && rect.height > 0 && rect.bottom > 0 && rect.top < innerHeight;
    };
    const images = [...document.images].filter(visible);
    images.forEach(image => { image.loading = 'eager'; });
    const backgrounds = new Set<string>();
    for (const element of [...document.querySelectorAll('body *')].slice(0, 1500).filter(visible)) {
      for (const match of getComputedStyle(element).backgroundImage.matchAll(/url\(["']?([^"')]+)["']?\)/g)) backgrounds.add(match[1]);
    }
    const pending = [...images.map(image => image.decode().catch(() => {})), ...[...backgrounds].slice(0, 16).map(url => {
      const image = new Image(); image.src = url; return image.decode().catch(() => {});
    })];
    await Promise.race([Promise.all(pending), new Promise(resolve => setTimeout(resolve, ms))]);
   }, Math.min(2500, budget()));
  }
  return changes;
}
