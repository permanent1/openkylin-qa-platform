import { randomUUID } from 'node:crypto';
import { writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright';

const launch = chromium.launch.bind(chromium);
chromium.launch = async (...args) => {
  const browser = await launch(...args);
  const newPage = browser.newPage.bind(browser);
  const close = browser.close.bind(browser);
  const pages = new Set();
  browser.newPage = async (...options) => {
    const page = await newPage(...options);
    await page.coverage.startJSCoverage({ resetOnNavigation: false });
    pages.add(page);
    const closePage = page.close.bind(page);
    page.close = async (...closeOptions) => {
      await collect(page);
      return closePage(...closeOptions);
    };
    return page;
  };
  browser.close = async (...options) => {
    try {
      await Promise.all([...pages].map(collect));
    } finally {
      await close(...options);
    }
  };
  async function collect(page) {
    pages.delete(page);
    if (page.isClosed()) return;
    const entries = (await page.coverage.stopJSCoverage()).flatMap((entry) => {
      const url = new URL(entry.url);
      if (url.host !== new URL(process.env.W1112_TEST_WEB_URL).host) return [];
      const path = decodeURIComponent(url.pathname);
      if (!path.startsWith('/src/')) return [];
      return [{ ...entry, url: pathToFileURL(resolve('apps/web', '.' + path)).href }];
    });
    await writeFile(join(process.env.W1316_BROWSER_COVERAGE, randomUUID() + '.json'), JSON.stringify(entries));
  }
  return browser;
};
