import assert from 'node:assert/strict';import test from 'node:test';import {mkdtemp,mkdir,writeFile,readFile,rm,symlink} from 'node:fs/promises';import {tmpdir} from 'node:os';import {join,resolve} from 'node:path';import {spawnSync} from 'node:child_process';import {createHash} from 'node:crypto';
const module=await import('../../../scripts/prepare-delivery.mjs').catch(()=>({}));
test('delivery preparation excludes runtime and personal data, hashes sources, refuses overwrite and escapes',{timeout:15000},async()=>{
 assert.equal(typeof module.prepareDelivery,'function');const root=await mkdtemp(join(tmpdir(),'openkylin-delivery-'));
 try{
  await mkdir(join(root,'apps/web/src'),{recursive:true});await mkdir(join(root,'docs'));await mkdir(join(root,'test-results'),{recursive:true});
  await writeFile(join(root,'README.md'),'project [申请书](docs/Person-123456-application.pdf)');await writeFile(join(root,'apps/web/src/main.ts'),'export const ok=true;');await writeFile(join(root,'.env'),'TOKEN=private');await writeFile(join(root,'docs/Person-123456-application.pdf'),'private application');await writeFile(join(root,'test-results/run.json'),'runtime');
  const dry=await module.prepareDelivery({root});assert.ok(dry.files.some(f=>f.path==='apps/web/src/main.ts'));assert.ok(!dry.files.some(f=>f.path==='.env'||f.path.endsWith('.pdf')||f.path.startsWith('test-results/')));assert.match(dry.files[0].sha256,/^[a-f0-9]{64}$/);assert.equal(dry.git,null);
  const out=join(root,'test-results/delivery/review');await module.prepareDelivery({root,out});assert.ok((await readFile(join(out,'README.md'),'utf8')).startsWith('project'));const manifest=await readFile(join(out,'DELIVERY_MANIFEST.json'),'utf8');assert.ok(JSON.parse(manifest).files.length);
  assert.ok(!manifest.includes('Person-123456'),'excluded personal filename is not published in metadata');assert.ok(!(await readFile(join(out,'README.md'),'utf8')).includes('Person-123456'),'private reference is removed');
  for(const f of JSON.parse(manifest).files)assert.equal(createHash('sha256').update(await readFile(join(out,f.path))).digest('hex'),f.sha256);
  await assert.rejects(module.prepareDelivery({root,out}),/already exists/);await assert.rejects(module.prepareDelivery({root,out:resolve(root,'../escape')}),/test-results/);
  await mkdir(join(root,'outside'));await symlink(join(root,'outside'),join(root,'test-results/delivery/linked'),'junction');await assert.rejects(module.prepareDelivery({root,out:join(root,'test-results/delivery/linked/review')}),/Unsafe output parent/);
  await writeFile(join(root,'apps/web/src/key.ts'),'const value="ghp_'+'x'.repeat(36)+'";');await assert.rejects(module.prepareDelivery({root}),e=>e.message.includes('CREDENTIAL_PATTERN')&&!e.message.includes('x'.repeat(36)));
 }finally{assert.ok(resolve(root).startsWith(resolve(tmpdir()))&&root.includes('openkylin-delivery-'));await rm(root,{recursive:true,force:true});}
});
test('delivery CLI checks by default and reports usage or pre-existing output as errors',async()=>{
 const root=await mkdtemp(join(tmpdir(),'openkylin-delivery-cli-')),script=resolve('scripts/prepare-delivery.mjs');
 try{await writeFile(join(root,'README.md'),'CLI fixture');const run=args=>spawnSync(process.execPath,[script,...args],{cwd:root,encoding:'utf8',windowsHide:true});
  const dry=run([]);assert.equal(dry.status,0);assert.equal(JSON.parse(dry.stdout).output,'CHECK_ONLY');assert.equal(run(['--unexpected']).status,1);
  const args=['--out','test-results/delivery/cli-review'];assert.equal(run(args).status,0);assert.equal(run(args).status,1);
 }finally{assert.ok(root.includes('openkylin-delivery-cli-'));await rm(root,{recursive:true,force:true});}
});
