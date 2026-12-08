import {setTimeout as sleep} from 'node:timers/promises';
import {contributionLink,parseContributionRepository,type ContributionInput,type ContributionRepository,type ContributionVerification} from '@openkylin/contracts';
export type VerifiedEvidence=Pick<ContributionVerification,'status'|'stage'|'reason'|'submittedAt'|'mergedAt'|'author'>;
export type ContributionVerifier=(repo:ContributionRepository,input:ContributionInput)=>Promise<VerifiedEvidence>;
type Remote=Record<string,any>;
const date=(v:unknown)=>typeof v==='string'&&Number.isFinite(Date.parse(v))?v:undefined;
export function createGiteeVerifier(transport:typeof fetch=fetch,spacingMs=1000):ContributionVerifier{
 let nextAt=0;
 return async(repo,input)=>{
  const result=(status:VerifiedEvidence['status'],reason:string):VerifiedEvidence=>({status,reason,stage:null});
  const parsed=parseContributionRepository(repo.url);
  if(!repo.confirmed||!parsed||!/^[a-fA-F0-9]{40}$/.test(input.commitSha))return result('UNAVAILABLE','REPOSITORY_OR_COMMIT_REQUIRED');
  const total=AbortSignal.timeout(20000);
  async function get(path:string):Promise<any>{
   const slot=Math.max(Date.now(),nextAt);nextAt=slot+spacingMs;if(slot>Date.now())await sleep(slot-Date.now(),undefined,{signal:total});
   const r=await transport(`https://gitee.com/api/v5/repos/${parsed!.owner}/${parsed!.repo}/${path}`,{method:'GET',redirect:'error',credentials:'omit',signal:AbortSignal.any([total,AbortSignal.timeout(5000)]),headers:{Accept:'application/json','User-Agent':'openKylin-contribution-readonly/1.0'}});
   if(!r.ok){await r.body?.cancel();throw Error(r.status===429?'REMOTE_RATE_LIMIT':r.status===404?'REMOTE_NOT_FOUND':'REMOTE_UNAVAILABLE');}
   if(Number(r.headers.get('content-length')??0)>1024*1024){await r.body?.cancel();throw Error('REMOTE_TOO_LARGE');}
   const reader=r.body?.getReader();const parts:Uint8Array[]=[];let size=0;
   if(reader)try{for(;;){const {value,done}=await reader.read();if(done)break;size+=value.length;if(size>1024*1024)throw Error('REMOTE_TOO_LARGE');parts.push(value);}}finally{await reader.cancel().catch(()=>{});}
   try{return JSON.parse(Buffer.concat(parts).toString('utf8'));}catch{throw Error('REMOTE_INVALID_RESPONSE');}
  }
  try{
   const commit:Remote=await get('commits/'+input.commitSha.toLowerCase());
   if(commit?.sha?.toLowerCase()!==input.commitSha.toLowerCase())return result('MISMATCH','COMMIT_MISMATCH');
   if(typeof commit.author?.login!=='string')return result('UNAVAILABLE','AUTHOR_UNKNOWN');
   if(commit.author.login.toLowerCase()!==input.author.toLowerCase())return result('MISMATCH','AUTHOR_MISMATCH');
   if(!input.prUrl)return {status:'VERIFIED',reason:'PUBLIC_API_MATCH',stage:'PUSHED',author:commit.author.login};
   const id=contributionLink(input.prUrl,repo.url,'pulls');if(!id)return result('MISMATCH','PR_REPOSITORY_MISMATCH');
   const pr:Remote=await get('pulls/'+id);
   if(pr?.base?.repo?.full_name?.toLowerCase()!==`${parsed.owner}/${parsed.repo}`.toLowerCase())return result('MISMATCH','PR_REPOSITORY_MISMATCH');
   if(!['open','closed','merged'].includes(pr.state)||((pr.merged===true||pr.state==='merged')&&!date(pr.merged_at)))return result('UNAVAILABLE','REMOTE_INVALID_RESPONSE');
   if(pr.head?.sha?.toLowerCase()!==input.commitSha.toLowerCase()){
    const commits=await get('pulls/'+id+'/commits?per_page=100&page=1');
    if(!Array.isArray(commits))return result('UNAVAILABLE','REMOTE_INVALID_RESPONSE');
    if(!commits.some(c=>typeof c?.sha==='string'&&c.sha.toLowerCase()===input.commitSha.toLowerCase()))return result(commits.length>=100?'UNAVAILABLE':'MISMATCH','PR_COMMIT_NOT_CONFIRMED');
   }
   const merged=(pr.merged===true||pr.state==='merged')&&date(pr.merged_at);
   return {status:'VERIFIED',reason:'PUBLIC_API_MATCH',stage:merged?'MERGED':pr.state==='closed'?'PR_CLOSED':'PR_OPEN',author:commit.author.login,
    submittedAt:date(pr.created_at),mergedAt:merged||undefined};
  }catch(e){const known=['REMOTE_RATE_LIMIT','REMOTE_NOT_FOUND','REMOTE_UNAVAILABLE','REMOTE_TOO_LARGE','REMOTE_INVALID_RESPONSE'];const code=e instanceof Error?e.message:'';
   return result('UNAVAILABLE',known.includes(code)?code:total.aborted||e instanceof Error&&e.name==='TimeoutError'?'REMOTE_TIMEOUT':'REMOTE_NETWORK_ERROR');}
 };
}
