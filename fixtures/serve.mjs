import { createServer } from 'node:http';
import { communityPages } from './community-pages.mjs';

function fixtureOrigin(name, port) {
  const origin = new URL(process.env[name] ?? `http://127.0.0.1:${port}`);
  if (!['http:', 'https:'].includes(origin.protocol)) throw new Error(`${name} must be an HTTP origin`);
  return origin.origin;
}

const host = process.env.FIXTURE_HOST || '127.0.0.1';
const homeOrigin = fixtureOrigin('FIXTURE_HOME_ORIGIN', 4175);
const docsOrigin = fixtureOrigin('FIXTURE_DOCS_ORIGIN', 4176);

function renderPage(title, heading, content) {
  return `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${title}</title>
</head>
<body>
  <nav aria-label="受控站点">
    <a href="${homeOrigin}/">受控官网</a>
    <a href="${docsOrigin}/">受控文档</a>
  </nav>
  <main id="main-content">
    <h1>${heading}</h1>
    ${content}
  </main>
</body>
</html>`;
}

const community = communityPages(homeOrigin, docsOrigin, renderPage);
const sites = {
  home: {
    port: 4175,
    pages: new Map([
      ['/', renderPage('受控官网', '受控官网', `
        <p>用于验证官网与文档之间的公开只读导航。</p>
        <p><a id="open-docs" href="${docsOrigin}/guide">阅读安装指南</a></p>`)],
      ...community.home,
    ]),
  },
  docs: {
    port: 4176,
    pages: new Map([
      ['/', renderPage('受控文档', '受控文档', '<p><a href="/guide">安装指南</a></p>')],
      ['/guide', renderPage('安装指南 · 受控文档', '安装指南', `
        <article><h2>系统要求</h2><p id="system-requirements">本地文档的固定断言样例。</p></article>
        <p><a id="return-home" href="${homeOrigin}/">返回受控官网</a></p>
        <p><a id="broken-link" href="/missing">失效链接样例</a></p>`)],
      ...community.docs,
    ]),
  },
};

function startSite(name, { port, pages }) {
  const attempts = new Map();
  const server = createServer((request, response) => {
    const method = request.method;
    const pathname = request.url?.split('?')[0];
    response.setHeader('Cache-Control', 'no-store');
    if (method !== 'GET' && method !== 'HEAD') {
      response.writeHead(405, { Allow: 'GET, HEAD' }).end();
      return;
    }
    if (pathname === '/healthz') {
      response.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' }).end(method === 'HEAD' ? undefined : 'ok\n');
      return;
    }
    if(name==='docs'&&pathname==='/robots.txt'){response.writeHead(200,{'Content-Type':'text/plain'}).end('Sitemap: '+docsOrigin+'/sitemap.xml');return;}
    if(name==='docs'&&pathname==='/sitemap.xml'){response.writeHead(200,{'Content-Type':'application/xml'}).end('<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"><sitemap><loc>'+docsOrigin+'/a2-sitemap.xml</loc></sitemap><sitemap><loc>https://outside.invalid/sitemap.xml</loc></sitemap></sitemapindex>');return;}
    if(name==='docs'&&pathname?.startsWith('/a2-')){
      if(pathname==='/a2-counts'){response.writeHead(200,{'Content-Type':'application/json'}).end(JSON.stringify(Object.fromEntries(attempts)));return;}
      attempts.set(method+' '+pathname,(attempts.get(method+' '+pathname)??0)+1);
      if(pathname==='/a2-recover'&&method==='GET'&&attempts.get('GET '+pathname)%2===1){response.writeHead(503,{'Content-Type':'text/html'}).end('<h1>Temporarily unavailable</h1>');return;}
      if(pathname==='/a2-redirect'){response.writeHead(302,{Location:'/guide'}).end();return;}
      if(pathname==='/a2-head'&&method==='HEAD'){response.writeHead(405).end();return;}
      if(pathname==='/a2-sitemap.xml'){response.writeHead(200,{'Content-Type':'application/xml'}).end('<urlset><url><loc>'+docsOrigin+'/a2-map-page</loc></url></urlset>');return;}
      const html=pathname==='/a2-discover'?renderPage('发现','发现',`<a href="/a2-new">新页面</a><a href="/a2-direct">直接批准导航</a><a href="/guide#section">已有页面</a><a href="/a2-export.zip">下载</a><a href="https://outside.invalid/a">外部</a>`)
        :pathname==='/a2-soft'?renderPage('404 Not Found','页面不存在',''):pathname==='/a2-empty'?'<html><head><title>empty</title></head><body></body></html>':pages.get('/guide');
      const respond=()=>response.writeHead(200,{'Content-Type':'text/html; charset=utf-8'}).end(method==='HEAD'?undefined:html);
      if(pathname==='/a2-slow'||pathname.startsWith('/a2-guard-')&&method==='HEAD'){const t=setTimeout(respond,pathname==='/a2-slow'?10000:1500);response.once('close',()=>clearTimeout(t));return;}respond();return;
    }
    const fault = /^\/(retry-once|retry-timeout|retry-always|retry-sequence|rate-limited)\/([a-z0-9-]{1,64})$/.exec(pathname ?? '');
    if (fault && name === 'docs') {
      const count = (attempts.get(pathname) ?? 0) + (method === 'GET' ? 1 : 0);
      if (method === 'GET') { if (attempts.size > 200) attempts.clear(); attempts.set(pathname, count); }
      if (fault[1] === 'rate-limited') { response.writeHead(429, { 'Content-Type': 'text/html', 'Retry-After': '120' }).end('<h1>限流</h1>'); return; }
      if (fault[1] === 'retry-always' || (fault[1] === 'retry-once' && count === 1) || (fault[1] === 'retry-sequence' && count <= 3)) {
        response.writeHead(503, { 'Content-Type': 'text/html' }).end('<h1>临时故障</h1>'); return;
      }
      if (fault[1] === 'retry-timeout' && count === 1) {
        const timer = setTimeout(() => response.writeHead(200, { 'Content-Type': 'text/html' }).end(pages.get('/guide')), 1800);
        response.once('close', () => clearTimeout(timer)); return;
      }
      response.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }).end(pages.get('/guide')); return;
    }
    if (name === 'docs' && pathname === '/out-of-scope') {
      response.writeHead(302, { Location: 'https://outside.example.invalid/' }).end();
      return;
    }
    if (name === 'docs' && pathname === '/slow-guide') {
      const delayed = setTimeout(() => response.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' })
        .end(method === 'HEAD' ? undefined : pages.get('/guide')), 1500);
      response.once('close', () => clearTimeout(delayed));
      return;
    }
    const page = pages.get(pathname);
    response.writeHead(page ? 200 : 404, { 'Content-Type': 'text/html; charset=utf-8' })
      .end(method === 'HEAD' ? undefined : page ?? renderPage('未找到', '页面不存在', ''));
  });
  server.listen(port, host, () => console.log(`Fixture ${name}: http://${host}:${port}`));
  return server;
}

const target = process.argv[2];
if (target && !Object.hasOwn(sites, target)) throw new Error('Fixture must be home or docs');
const selected = target ? [[target, sites[target]]] : Object.entries(sites);
const servers = selected.map(([name, site]) => startSite(name, site));
const stop = () => servers.forEach((server) => server.close());
process.once('SIGINT', stop);
process.once('SIGTERM', stop);
