import type {Database} from '../catalog/database.js';
import {one,HttpError,checkRevision} from '../catalog/database.js';
import {parseContributionRepository,validateContribution,contributionSummary,type Contribution,type ContributionInput,type ContributionRepositoryInput,type ContributionRepository} from '@openkylin/contracts';
export const repoFields='id,name,url,confirmed,confirmation_note AS "confirmationNote",revision';
export const readRepository=(db:Database,id:string,lock=false)=>one<ContributionRepository>(db,`SELECT ${repoFields} FROM contribution_repositories WHERE id=$1${lock?' FOR UPDATE':''}`,[id]);
export function repositoryValue(input:ContributionRepositoryInput){const p=parseContributionRepository(input.url);if(!p)throw new HttpError(422,'CONTRIBUTION_REPOSITORY_INVALID','仅支持无凭据和查询参数的Gitee HTTPS仓库地址');
 if(input.confirmed&&!input.confirmationNote.trim())throw new HttpError(422,'CONTRIBUTION_CONFIRMATION_REQUIRED','确认仓库需要填写依据');return {...input,url:p.url};}
export const recordSelect=`SELECT c.data||jsonb_build_object('id',c.id,'revision',c.revision,'createdAt',c.created_at,'updatedAt',c.updated_at,
 'latestVerification',(SELECT v.result||jsonb_build_object('id',v.id,'recordRevision',v.record_revision,'repositoryRevision',v.repository_revision,'checkedAt',v.created_at)
 FROM contribution_verifications v WHERE v.contribution_id=c.id ORDER BY v.created_at DESC,v.id DESC LIMIT 1)) AS value FROM contributions c`;
export async function readContribution(db:Database,id:string,lock=false){return (await one<{value:Contribution}>(db,recordSelect+` WHERE c.id=$1${lock?' FOR UPDATE OF c':''}`,[id])).value;}
export async function listContributions(db:Database){const records=(await db.query<{value:Contribution}>(recordSelect+' ORDER BY c.created_at DESC,c.id DESC')).rows.map(r=>r.value);
 const repositories=(await db.query<ContributionRepository>(`SELECT ${repoFields} FROM contribution_repositories ORDER BY name,id`)).rows;return {records,repositories,summary:contributionSummary(records,repositories)};}
export async function saveContribution(db:Database,input:ContributionInput,id?:string,revision?:number){
 const repo=await readRepository(db,input.repositoryId);const reason=validateContribution(input,repo);if(reason)throw new HttpError(422,'CONTRIBUTION_EVIDENCE_INVALID',reason);
 const value={...input,commitSha:input.commitSha.toLowerCase()};
 if(id){const current=await readContribution(db,id,true);checkRevision(revision!,current.revision);await db.query('UPDATE contributions SET repository_id=$2,data=$3,revision=revision+1,updated_at=now() WHERE id=$1',[id,input.repositoryId,value]);}
 else{id=(await one<{id:string}>(db,'INSERT INTO contributions(repository_id,data) VALUES($1,$2) RETURNING id',[input.repositoryId,value])).id;}
 return readContribution(db,id);
}
