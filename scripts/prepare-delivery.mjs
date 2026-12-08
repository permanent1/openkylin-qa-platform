import {readdir,lstat,readFile,mkdir,writeFile,realpath} from 'node:fs/promises';
import {createHash} from 'node:crypto';import {spawnSync} from 'node:child_process';
import {resolve,relative,join,dirname,extname,isAbsolute,basename} from 'node:path';import {pathToFileURL} from 'node:url';
const roots=new Set(['apps','packages','fixtures','scripts','docs','.github','ui-reference']);
const rootFiles=new Set(['README.md','CONTRIBUTING.md','CHANGELOG.md','LICENSE','LICENSE.md','LICENSE_STATUS.md','AGENTS.md','package.json','package-lock.json','compose.yaml','tsconfig.node.json','.gitignore','.env.example']);
const ignored=new Set(['node_modules','dist','coverage','.git','.worktrees','.superpowers','test-results','playwright-report']);
const formats=new Set(['.ts','.tsx','.js','.jsx','.mjs','.json','.md','.sql','.yaml','.yml','.css','.html','.svg','.txt']);
const credentialPatterns=[['PRIVATE_KEY',/-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/],['GIT_TOKEN',/(?:ghp_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{40,})/],['ACCESS_TOKEN',/(?:access_token|_authToken)\s*[=:]\s*["']?[A-Za-z0-9_-]{24,}/]];
const inside=(base,path)=>{const rel=relative(base,path);return !rel.startsWith('..')&&!isAbsolute(rel);};
export async function prepareDelivery({root=process.cwd(),out}={}){
 root=await realpath(resolve(root));const files=[],excluded=[],findings=[];
 async function walk(folder,rel=''){
  for(const entry of (await readdir(folder,{withFileTypes:true})).sort((a,b)=>a.name.localeCompare(b.name))){
   const path=join(folder,entry.name),name=(rel?rel+'/':'')+entry.name,stat=await lstat(path);
   if(stat.isSymbolicLink()){excluded.push({path:name,reason:'SYMLINK'});continue;}
   if(stat.isDirectory()){if(ignored.has(entry.name)||entry.name.startsWith('.')&&entry.name!=='.github'||!rel&&!roots.has(entry.name)){excluded.push({path:name+'/',reason:'RUNTIME_OR_UNSELECTED'});continue;}await walk(path,name);continue;}
   if(!stat.isFile()||(!rel&&!rootFiles.has(entry.name))||(rel&&!formats.has(extname(entry.name)))||entry.name.startsWith('.env')&&name!=='.env.example'||/\.(?:local|tsbuildinfo|log|bak|dump)$/i.test(name)||stat.size>1024*1024){excluded.push({path:name,reason:'UNSELECTED_TYPE_OR_SIZE'});continue;}
   const body=await readFile(path);for(const [rule,pattern] of credentialPatterns)if(pattern.test(body.toString('utf8')))findings.push({path:name,rule});
   files.push({path:name,sha256:createHash('sha256').update(body).digest('hex'),bytes:body.length});
  }
 }
 await walk(root);if(findings.length)throw Error('CREDENTIAL_PATTERN: '+findings.map(f=>f.path+' ['+f.rule+']').join(', '));
 const privateNames=excluded.filter(e=>/\.(?:pdf|docx?)$/i.test(e.path)).map(e=>basename(e.path));
 const sanitize=(body,path)=>{
  if(extname(path)!=='.md')return body;let text=body.toString('utf8');
  text=text.replace(/\[([^\]]+)\]\(([^)]+)\)/g,(match,label,target)=>privateNames.some(n=>target.includes(n))?label+'（本地参考材料，不随交付目录提供）':match);
  for(const name of privateNames)text=text.split(name).join('[已省略的个人文档]');return Buffer.from(text);
 };
 for(const file of files){file.sourceSha256=file.sha256;const body=sanitize(await readFile(join(root,file.path)),file.path);file.sha256=createHash('sha256').update(body).digest('hex');file.bytes=body.length;}
 const exclusionCounts=new Map();for(const e of excluded)exclusionCounts.set(e.reason,(exclusionCounts.get(e.reason)??0)+1);
 const commit=spawnSync('git',['-C',root,'rev-parse','--verify','HEAD'],{encoding:'utf8',windowsHide:true});
 const git=commit.status===0&&/^[a-f0-9]{40}\s*$/.test(commit.stdout)?{commit:commit.stdout.trim(),dirty:spawnSync('git',['-C',root,'status','--porcelain'],{encoding:'utf8',windowsHide:true}).stdout.trim().length>0}:null;
 const manifest={schemaVersion:'1.0.0',generatedAt:new Date().toISOString(),git,files,excluded:[...exclusionCounts].map(([reason,count])=>({reason,count})),warnings:[...(!git?['NO_GIT_HISTORY']:[]),...(!files.some(f=>/^LICENSE(?:\.md)?$/.test(f.path))?['LICENSE_REQUIRES_COMMUNITY_CONFIRMATION']:[])]};
 if(out){
  const target=resolve(root,out),deliveryRoot=join(root,'test-results','delivery');if(!inside(deliveryRoot,target)||target===deliveryRoot)throw Error('Output must be a new directory inside test-results/delivery');
  let component=root;for(const part of relative(root,dirname(target)).split(/[\\/]/)){component=join(component,part);try{const s=await lstat(component);if(s.isSymbolicLink()||!s.isDirectory())throw Error('Unsafe output parent');}catch(e){if(e.code!=='ENOENT')throw e;}}
  try{await lstat(target);throw Error('Output already exists');}catch(e){if(e.code!=='ENOENT')throw e;}
  await mkdir(dirname(target),{recursive:true});await mkdir(target);
  for(const file of files){const source=join(root,file.path);if((await lstat(source)).isSymbolicLink()||!inside(root,await realpath(source)))throw Error('Source changed during preparation');const body=await readFile(source);
   if(createHash('sha256').update(body).digest('hex')!==file.sourceSha256)throw Error('Source changed during preparation');const dest=join(target,file.path);await mkdir(dirname(dest),{recursive:true});await writeFile(dest,sanitize(body,file.path),{flag:'wx'});}
  await writeFile(join(target,'DELIVERY_MANIFEST.json'),JSON.stringify(manifest,null,2)+'\n',{flag:'wx'});
 }
 return manifest;
}
if(process.argv[1]&&pathToFileURL(resolve(process.argv[1])).href===import.meta.url){
 const args=process.argv.slice(2);try{if(args.length&&!(args.length===2&&args[0]==='--out'))throw Error('Usage: node scripts/prepare-delivery.mjs [--out test-results/delivery/name]');
  const m=await prepareDelivery({out:args[1]});console.log(JSON.stringify({files:m.files.length,excluded:m.excluded.reduce((n,v)=>n+v.count,0),git:m.git,warnings:m.warnings,output:args[1]??'CHECK_ONLY'},null,2));
 }catch(e){console.error(e.message);process.exitCode=1;}
}
