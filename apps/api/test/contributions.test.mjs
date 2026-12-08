import assert from 'node:assert/strict';import test from 'node:test';
const policy=await import('../../../packages/contracts/dist/contributions.js').catch(()=>({}));
test('Gitee contribution links stay within the configured public repository',()=>{
 assert.equal(typeof policy.parseContributionRepository,'function');
 assert.equal(policy.parseContributionRepository('https://gitee.com/openkylin/community-platform.git/'),null);
 assert.equal(policy.parseContributionRepository('https://gitee.com/openkylin/community-platform.git')?.url,'https://gitee.com/openkylin/community-platform');
 assert.equal(policy.parseContributionRepository('https://gitee.com/OpenKylin/Community-Platform')?.url,'https://gitee.com/openkylin/community-platform');
 for(const url of ['http://gitee.com/a/b','https://gitee.com.evil/a/b','https://u:p@gitee.com/a/b','https://gitee.com/a/b?access_token=x','https://gitee.com/a/b/pulls'])assert.equal(policy.parseContributionRepository(url),null);
 const repo='https://gitee.com/openkylin/community-platform';
 assert.equal(policy.contributionLink(repo+'/pulls/12',repo,'pulls'),12);
 assert.equal(policy.contributionLink(repo+'/pulls/12#note_3',repo,'pulls'),12);
 assert.equal(policy.contributionLink('https://gitee.com/elsewhere/repo/pulls/12',repo,'pulls'),null);
 assert.equal(policy.contributionLink(repo+'/issues/IA123',repo,'issues'),'IA123');assert.equal(policy.contributionLink(repo+'/pulls/0',repo,'pulls'),null);
});
test('claims require evidence and only current verified records contribute to confirmed counts',()=>{
 assert.equal(typeof policy.validateContribution,'function');
 const repo={url:'https://gitee.com/a/b',revision:2,confirmed:true};
 const base={stage:'PLANNED',commitSha:'',prUrl:'',issueUrl:'',reviewUrl:'',ciUrl:'',ciStatus:'UNKNOWN',submittedAt:'',reviewedAt:'',mergedAt:'',documents:[]};
 assert.equal(policy.validateContribution(base,repo),null);
 assert.ok(policy.validateContribution({...base,stage:'MERGED'},repo));
 assert.ok(policy.validateContribution({...base,documents:['../.env']},repo));
 const row={revision:3,repositoryId:'r',stage:'MERGED',commitSha:'a'.repeat(40),prUrl:repo.url+'/pulls/1',latestVerification:{status:'VERIFIED',stage:'MERGED',recordRevision:3,repositoryRevision:2}};
 assert.equal(policy.contributionSummary([row],[{...repo,id:'r'}]).merged,1);
 assert.equal(policy.contributionSummary([{...row,revision:4}],[{...repo,id:'r'}]).merged,0);
 assert.equal(policy.contributionSummary([row],[{...repo,id:'r',confirmed:false}]).merged,0);
 assert.equal(policy.contributionSummary([row,{...row,commitSha:'b'.repeat(40)}],[{...repo,id:'r'}]).merged,1,'same PR counted once');
 for(const patch of [{prUrl:'https://gitee.com/other/repo/pulls/1'},{reviewUrl:repo.url+'/pulls/1'},
 {ciStatus:'PASSED'},{ciUrl:'https://gitee.com/a/b?token=x'},{submittedAt:'not-a-date'},{reviewedAt:'2026-12-01T00:00:00Z'},
 {mergedAt:'2026-12-01T00:00:00Z'},{branch:'../main'}])assert.ok(policy.validateContribution({...base,...patch},repo),JSON.stringify(patch));
 assert.equal(policy.validateContribution({...base,ciStatus:'PASSED',ciUrl:'https://gitee.com/a/b/pipelines',prUrl:repo.url+'/pulls/1',reviewUrl:repo.url+'/pulls/1#note_1',reviewedAt:'2026-12-01T00:00:00Z',branch:'feat/a3'},repo),null);
});
