import {safeJourneyPath} from '@openkylin/contracts';
import {gunzipSync} from 'node:zlib';

export type SitemapSource={url:string;httpStatus?:number;outcome:string};
type ParsedMap={kind:'urlset'|'sitemapindex'|'invalid';locations:string[]};
type Document={status:number;body:string};
// Metadata permission is limited to same-origin robots.txt and sitemap XML files.
// It does not authorize visiting or approving the page URLs listed inside them.
export function sitemapMetadataUrl(raw:string,seed:string){
 const u=URL.parse(raw,seed),base=URL.parse(seed);
 if(!u||!base||u.origin!==base.origin||u.username||u.password||u.search||u.hash||!safeJourneyPath(u.pathname))return null;
 return u.pathname==='/robots.txt'||/(?:^|\/)[a-z0-9_-]*sitemap(?:[-_a-z0-9]*\.xml(?:\.gz)?|s?\/[a-z0-9_./-]+\.xml(?:\.gz)?)$/i.test(u.pathname)?u.href:null;
}

export async function readSitemapBody(response:Response){
 if(response.headers.get('content-disposition')||Number(response.headers.get('content-length')??0)>1024*1024){await response.body?.cancel();throw Error('DOCUMENT_TOO_LARGE');}
 const chunks:Uint8Array[]=[];let bytes=0;const reader=response.body?.getReader();
 if(reader)try{for(;;){const r=await reader.read();if(r.done)break;bytes+=r.value.length;if(bytes>1024*1024)throw Error('DOCUMENT_TOO_LARGE');chunks.push(r.value);}}finally{await reader.cancel().catch(()=>{});}
 const data=Buffer.concat(chunks);return (data[0]===0x1f&&data[1]===0x8b?gunzipSync(data,{maxOutputLength:1024*1024}):data).toString('utf8');
}

export async function discoverSitemap({seed,request,parse,signal}:{seed:string;request:(url:string)=>Promise<Document>;parse:(xml:string)=>Promise<ParsedMap>;signal:AbortSignal}){
 const sources:SitemapSource[]=[],links:{href:string;text:string}[]=[],seen=new Set<string>();let maps=0,failed=false,invalid=false,truncated=false;
 const origin=new URL(seed).origin,queue:{url:string;depth:number;fallback:boolean}[]=[];
 const enqueue=(raw:string,depth:number,fallback=false)=>{const url=sitemapMetadataUrl(raw,seed);if(!url||new URL(url).pathname==='/robots.txt')return;if(!seen.has(url)&&!queue.some(x=>x.url===url))queue.push({url,depth,fallback});};
 const read=async(url:string)=>{signal.throwIfAborted();try{return await request(url);}catch(e){signal.throwIfAborted();
  if(e instanceof Error&&/^(CANCELLED|ACTOR_FORBIDDEN|PAGE_APPROVAL_CHANGED|PAGE_PATH_NOT_APPROVED|REDIRECT_NOT_APPROVED|RATE_DEFERRED)$/.test(e.message))throw e;
  failed=true;const message=e instanceof Error?e.message:'';
  sources.push({url,outcome:/DOCUMENT_TOO_LARGE|larger than|buffer.*length/i.test(message)?'DOCUMENT_TOO_LARGE':/timeout/i.test(message)?'REQUEST_TIMEOUT':'REQUEST_FAILED'});return null;}};
 if(/\.xml(?:\.gz)?$/i.test(new URL(seed).pathname))enqueue(seed,0);
 else{
  const robotsUrl=origin+'/robots.txt',robots=await read(robotsUrl);
  if(robots){sources.push({url:robotsUrl,httpStatus:robots.status,outcome:robots.status===200?'ROBOTS_READ':'NOT_FOUND'});
   if(robots.status===200)for(const line of robots.body.split(/\r?\n/).slice(0,500)){const m=/^\s*Sitemap:\s*(\S+)/i.exec(line);if(m)enqueue(m[1],0);}}
  enqueue(origin+'/sitemap.xml',0,true);enqueue(origin+'/sitemap_index.xml',0,true);
 }
 while(queue.length&&seen.size<5){
  signal.throwIfAborted();const item=queue.shift()!;
  // Once a real map is found, skip speculative alternate roots, but follow its index.
  if(maps&&item.fallback)continue;
  seen.add(item.url);const doc=await read(item.url);if(!doc)continue;
  if(doc.status!==200){sources.push({url:item.url,httpStatus:doc.status,outcome:[404,410].includes(doc.status)?'NOT_FOUND':'HTTP_ERROR'});if(![404,410].includes(doc.status))failed=true;continue;}
  const parsed=await parse(doc.body);
  if(parsed.kind==='invalid'){invalid=true;sources.push({url:item.url,httpStatus:200,outcome:'NOT_SITEMAP'});continue;}
  maps++;sources.push({url:item.url,httpStatus:200,outcome:parsed.kind==='urlset'?'URLSET':'INDEX'});
  if(parsed.kind==='sitemapindex'){
   if(item.depth>=2){truncated=true;continue;}
   for(const href of parsed.locations)enqueue(href,item.depth+1);
  }else for(const href of parsed.locations){if(links.length<500)links.push({href,text:''});else truncated=true;}
 }
 if(queue.length)truncated=true;
 return {links,sources,truncated,reason:maps?(failed||invalid?'SITEMAP_PARTIAL':'DISCOVERY_REVIEW_REQUIRED'):failed?'SITEMAP_READ_FAILED':invalid?'SITEMAP_INVALID':'SITEMAP_NOT_FOUND'};
}
