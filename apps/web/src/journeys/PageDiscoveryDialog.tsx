import {useState} from 'react';
import type {Me,PageProbe,PageCandidate} from '@openkylin/contracts';
import {PreviewDialog} from '../preview/PreviewAdministration';
import {errorMessage,writeResource} from '../catalog/client';
import {notify} from '../catalog/notifications';
import {PageControls} from './JourneyPagination';
import {InspectionEmpty,inspectionAction,inspectionHead,inspectionTable} from './InspectionUI';
import {primary,secondary} from '../catalog/Editors';

export default function PageDiscoveryDialog({detail,identity,close,saved}:{detail:PageProbe;identity:Me;close:()=>void;saved:()=>void}){
 const candidates=detail.items?.flatMap(i=>i.result?.candidates??[])??[];
 const [selected,setSelected]=useState<string[]>([]),[names,setNames]=useState<Record<string,string>>({}),[page,setPage]=useState(1),[error,setError]=useState(''),[busy,setBusy]=useState(false);
 const writable=identity.permissions.includes('site:write'),ready=detail.status==='FINISHED';
 const results=detail.items?.flatMap(i=>i.result?[i.result]:[])??[],failed=results.find(r=>r.status==='FAILED'||r.status==='SKIPPED');
 const missing=results.some(r=>r.reason==='SITEMAP_NOT_FOUND'),legacy=ready&&!failed&&!missing&&results.some(r=>!('candidates' in r));
 const sources=results.flatMap(r=>r.sitemapSources??[]),scanned=results.reduce((sum,r)=>sum+(r.discoveryScanned??0),0);
 const partial=results.some(r=>r.reason==='SITEMAP_PARTIAL');
 const failures:Record<string,string>={SITEMAP_READ_FAILED:'Sitemap 读取失败，请稍后重试。',SITEMAP_INVALID:'站点返回的内容不是有效的 Sitemap XML。',PROBE_TIMEOUT:'读取超时，请稍后重试。',NETWORK_OR_TLS_ERROR:'网络或证书连接失败，请稍后重试。',CANCELLED:'发现任务已取消。',PAGE_APPROVAL_CHANGED:'源页面审批已变更，请重新批准后发现。',ACTOR_FORBIDDEN:'当前账号没有发现权限。',REDIRECT_NOT_APPROVED:'地图跳转超出本站允许范围。'};
 const message=!ready?(['QUEUED','RUNNING'].includes(detail.status)?'正在发现，请稍候…':'发现未完成，请稍后重试。'):failed?(failures[failed.reason]??(/INVALID_SITEMAP/.test(failed.reason)?'旧任务把网页作为地图解析失败，请重新读取 Sitemap。':`发现失败：${failed.reason.split('\n')[0]}`)):missing?'站点未提供可读取的 Sitemap，可使用“发现链接”。':legacy?'旧版记录没有候选预览，请重新发现。':`找到 ${candidates.length} 个新导航候选`;
 const sourceLabels:Record<string,string>={ROBOTS_READ:'已读取地图声明',NOT_FOUND:'未提供',HTTP_ERROR:'HTTP 异常',REQUEST_FAILED:'请求失败',REQUEST_TIMEOUT:'请求超时',DOCUMENT_TOO_LARGE:'超过文件大小上限',NOT_SITEMAP:'不是地图 XML',INDEX:'地图索引',URLSET:'已读取页面地址'};
 const count=Math.max(1,Math.ceil(candidates.length/6)),current=Math.min(page,count),start=(current-1)*6,end=Math.min(start+6,candidates.length);
 const chosen=candidates.filter(c=>selected.includes(c.url));
 async function save(approve:boolean){setBusy(true);setError('');try{
  const result=await writeResource<{added:number;skipped:number}>('/pages/discover/import',{method:'POST',csrf:identity.csrfToken,body:{jobId:detail.id,approve,pages:chosen.map(c=>({url:c.url,name:names[c.url]??c.name}))}});
  notify(`已添加 ${result.added} 个页面${approve?'并批准':''}${result.skipped?`，${result.skipped} 个已存在`:''}`);saved();
 }catch(e){setError(errorMessage(e));}finally{setBusy(false);}}
 function row(c:PageCandidate){return <tr key={c.url} className="[&>td]:px-3 [&>td]:py-2.5">
  <td><input type="checkbox" aria-label={'选择候选 '+c.name} disabled={!writable||busy} checked={selected.includes(c.url)} onChange={e=>setSelected(s=>e.target.checked?[...s,c.url]:s.filter(u=>u!==c.url))}/></td>
  <td><input aria-label={'候选名称 '+c.url} maxLength={100} value={names[c.url]??c.name} onChange={e=>setNames(n=>({...n,[c.url]:e.target.value}))} disabled={!writable||busy} className="w-full rounded-sm border border-[#DCDCDC] px-2 py-1.5 outline-none focus:border-[#0052D9]"/><p className="mt-1 truncate font-mono text-[11px] text-[#5E6D82]" title={c.url}>{c.url}</p></td>
  <td className={c.pathAuthorized?'text-[#007A53]':'text-[#A55012]'}>{c.pathAuthorized?'只读路径已授权':'需先配置只读路径'}</td>
 </tr>;}
 return <PreviewDialog title="发现页面候选" wide onClose={()=>{if(!busy)close();}}><div className="space-y-3 text-xs">
  <div className="px-4 pt-3"><p role={failed?'alert':undefined} className={failed?'text-[#B42335]':''}>{message}</p><p className="mt-1 text-[#5E6D82]">仅勾选的页面会加入清单。自动过滤讨论正文、下载和操作路径，已有页面不重复添加。</p>
   {partial&&<p className="mt-1 text-[#A55012]">部分子地图未完成读取，请展开查看原因；可用“发现链接”补充导航页面。</p>}
   {ready&&!failed&&!missing&&!legacy&&<p className="mt-1 text-[#5E6D82]">已读取 {scanned} 条地址{results.some(r=>r.discoveryTruncated)?'（达到本轮采样上限）':''}，仅保留尚未纳管的新导航页面。</p>}
   {!!sources.length&&<details className="mt-2 text-[#5E6D82]"><summary className="w-fit cursor-pointer text-[#0052D9]">查看 Sitemap 读取结果（{sources.length}）</summary><div className="mt-2 max-h-32 space-y-1 overflow-auto">{sources.map((s,i)=><p key={i} className="flex gap-2"><span className="min-w-0 flex-1 truncate font-mono" title={s.url}>{s.url}</span><span>{s.httpStatus??'—'} · {sourceLabels[s.outcome]??s.outcome}</span></p>)}</div></details>}
  </div>
  {!!candidates.length&&<div className="flex items-center gap-3 border-y border-[#E7E7E7] bg-[#F7F8FA] px-4 py-2"><button className={inspectionAction} disabled={!writable||busy} onClick={()=>setSelected(candidates.map(c=>c.url))}>全选候选</button><button className={inspectionAction} disabled={busy||!selected.length} onClick={()=>setSelected([])}>清空选择</button><span>已选 {selected.length} 项</span></div>}
  <div className="max-h-[min(45dvh,360px)] overflow-auto"><table aria-label="发现页面候选" className={inspectionTable+' min-w-[40rem]'}><colgroup><col className="w-[8%]"/><col className="w-[67%]"/><col className="w-[25%]"/></colgroup><thead className={inspectionHead+' sticky top-0'}><tr><th className="whitespace-nowrap">选择</th><th>页面名称／路径</th><th>路径授权</th></tr></thead><tbody className="divide-y divide-[#EDEEF0]">{candidates.slice(start,end).map(row)}</tbody></table>{ready&&!candidates.length&&<InspectionEmpty>{failed?'未获得候选，请查看读取结果。':missing?'未找到站点地图。':legacy?'此记录不包含候选预览。':'没有需要新增的导航页面。'}</InspectionEmpty>}</div>
  {!!candidates.length&&<PageControls label="发现候选分页" pagination={{start,end,total:candidates.length,page:current,pageCount:count,previous:()=>setPage(Math.max(1,current-1)),next:()=>setPage(Math.min(count,current+1))}}/>}
  {error&&<p role="alert" className="px-4 text-[#B42335]">{error}</p>}
  <footer className="flex flex-wrap justify-end gap-2 border-t border-[#E7E7E7] px-4 py-3"><button className={secondary} disabled={busy} onClick={close}>关闭</button>
   <button className={secondary} disabled={!ready||!writable||busy||!chosen.length||chosen.some(c=>!(names[c.url]??c.name).trim())} onClick={()=>void save(false)}>添加到待审批</button>
   <button className={primary} title={chosen.some(c=>!c.pathAuthorized)?'请先在站点资产配置只读路径':undefined} disabled={!ready||!writable||busy||!chosen.length||chosen.some(c=>!c.pathAuthorized||!(names[c.url]??c.name).trim())} onClick={()=>void save(true)}>添加并批准已选</button></footer>
 </div></PreviewDialog>;
}
