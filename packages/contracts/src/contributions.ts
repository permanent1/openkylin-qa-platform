import {Type,type Static} from '@sinclair/typebox';
import {idSchema} from './catalog.js';
export const contributionStages=['PLANNED','LOCAL_COMMIT','PUSHED','PR_OPEN','PR_CLOSED','MERGED'] as const;
export type ContributionStage=typeof contributionStages[number];
const text=(max:number)=>Type.String({maxLength:max});
export const contributionRepositoryInput=Type.Object({name:Type.String({minLength:1,maxLength:100}),url:Type.String({minLength:1,maxLength:200}),confirmed:Type.Boolean(),confirmationNote:text(300)},{additionalProperties:false});
export type ContributionRepositoryInput=Static<typeof contributionRepositoryInput>;
export type ContributionRepository=ContributionRepositoryInput&{id:string;revision:number};
export const contributionInput=Type.Object({repositoryId:idSchema,title:Type.String({minLength:1,maxLength:160}),
 kind:Type.Union(['CODE','DOCS','TEST','OTHER'].map(v=>Type.Literal(v))),author:Type.String({pattern:'^[A-Za-z0-9_.-]{1,80}$'}),branch:text(100),
 stage:Type.Union(contributionStages.map(v=>Type.Literal(v))),commitSha:Type.String({pattern:'^(?:|[a-fA-F0-9]{40})$'}),
 issueUrl:text(300),prUrl:text(300),reviewUrl:text(300),ciUrl:text(300),ciStatus:Type.Union(['UNKNOWN','PENDING','PASSED','FAILED'].map(v=>Type.Literal(v))),
 submittedAt:text(40),reviewedAt:text(40),mergedAt:text(40),documents:Type.Array(text(200),{maxItems:20}),
},{additionalProperties:false});
export type ContributionInput=Static<typeof contributionInput>;
export type ContributionVerification={id?:string;status:'VERIFIED'|'UNAVAILABLE'|'MISMATCH';reason:string;stage:ContributionStage|null;
 recordRevision:number;repositoryRevision:number;checkedAt:string;submittedAt?:string;mergedAt?:string;author?:string};
export type Contribution=ContributionInput&{id:string;revision:number;createdAt:string;updatedAt:string;latestVerification:ContributionVerification|null};
export function parseContributionRepository(raw:string){
 const u=URL.parse(raw);if(!u||u.origin!=='https://gitee.com'||u.username||u.password||u.search||u.hash)return null;
 const m=/^\/([A-Za-z0-9_-]+)\/([A-Za-z0-9_.-]+?)(?:\.git)?$/.exec(u.pathname);
 if(!m||['.','..'].includes(m[2]))return null;const owner=m[1].toLowerCase(),repo=m[2].toLowerCase();return {owner,repo,url:`https://gitee.com/${owner}/${repo}`};
}
export function contributionLink(raw:string,repository:string,kind:'pulls'|'issues'){
 const base=parseContributionRepository(repository),u=URL.parse(raw);if(!base||!u||u.origin!=='https://gitee.com'||u.username||u.password||u.search)return null;
 const prefix=`/${base.owner}/${base.repo}/${kind}/`;if(!u.pathname.toLowerCase().startsWith(prefix))return null;
 const id=u.pathname.slice(prefix.length);return kind==='pulls'&&/^[1-9]\d{0,8}$/.test(id)?Number(id):kind==='issues'&&/^[A-Za-z0-9]{1,20}$/.test(id)?id:null;
}
export function validateContribution(v:ContributionInput,repo:Pick<ContributionRepository,'url'>){
 if(v.stage!=='PLANNED'&&!/^[a-fA-F0-9]{40}$/.test(v.commitSha))return '提交阶段需要完整40位Commit SHA';
 if(['PR_OPEN','PR_CLOSED','MERGED'].includes(v.stage)&&!v.prUrl)return 'PR阶段需要PR链接';
 for(const [raw,kind] of [[v.prUrl,'pulls'],[v.reviewUrl,'pulls'],[v.issueUrl,'issues']] as const)if(raw&&!contributionLink(raw,repo.url,kind))return 'Issue、PR和评审链接须属于所选仓库';
 if(v.reviewUrl&&contributionLink(v.reviewUrl,repo.url,'pulls')!==contributionLink(v.prUrl,repo.url,'pulls'))return '评审链接必须对应当前PR';
 if(v.ciUrl){const u=URL.parse(v.ciUrl);if(!u||u.protocol!=='https:'||u.username||u.password||u.search||!['gitee.com','github.com'].includes(u.hostname))return 'CI证据仅接受无凭据的Gitee或GitHub HTTPS链接';}
 if(v.ciStatus!=='UNKNOWN'&&!v.ciUrl)return '登记CI状态需提供CI证据链接';
 for(const t of [v.submittedAt,v.reviewedAt,v.mergedAt])if(t&&(!/^\d{4}-\d\d-\d\dT/.test(t)||!Number.isFinite(Date.parse(t))))return '时间须为ISO日期时间';
 if(v.reviewedAt&&!v.reviewUrl||v.mergedAt&&v.stage!=='MERGED')return '评审／合并时间缺少对应阶段或证据';
 if(v.documents.some(p=>!/^docs\/[A-Za-z0-9_\u4e00-\u9fff./-]+\.md$/.test(p)||p.split('/').some(x=>x==='..'||x==='')))return '关联文档须为docs内Markdown相对路径';
 if(v.branch&&(!/^[A-Za-z0-9_.\/-]+$/.test(v.branch)||v.branch.includes('..')))return '分支名称无效';
 return null;
}
export function contributionSummary(rows:Pick<Contribution,'revision'|'repositoryId'|'commitSha'|'prUrl'|'latestVerification'>[],repos:ContributionRepository[]){
 const current=rows.filter(r=>{const p=repos.find(p=>p.id===r.repositoryId),v=r.latestVerification;return p?.confirmed&&v?.status==='VERIFIED'&&v.recordRevision===r.revision&&v.repositoryRevision===p.revision;});
 const key=(r:typeof current[number])=>r.repositoryId+':'+contributionLink(r.prUrl,repos.find(p=>p.id===r.repositoryId)!.url,'pulls');
 return {registered:rows.length,verified:current.length,pushed:new Set(current.map(r=>r.repositoryId+':'+r.commitSha.toLowerCase())).size,
  pullRequests:new Set(current.filter(r=>r.prUrl&&r.latestVerification?.stage!=='PUSHED').map(key)).size,
  merged:new Set(current.filter(r=>r.latestVerification?.stage==='MERGED').map(key)).size};
}
