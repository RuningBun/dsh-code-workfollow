// Local, deterministic Markdown workbench. No model, Git, shell, or network access.
import * as fs from 'node:fs/promises';
import { constants } from 'node:fs';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { DEFAULT_STAGE_MODEL, validStageModel } from '../shared/stage-settings.js';
import { acquireLock, releaseLock } from './lock.js';

const DSH_DIR = '.dsh', META_NAME = 'work-follow';
const META = DSH_DIR + '/' + META_NAME, META_PARTS = [DSH_DIR, META_NAME];
const CONFIG = 'workfollow.json', DOC = 'document-rules.md';
const NAMES = ['方案分析','代码实现','代码验收','代码提交'];
const RULES = NAMES.map((_,i) => `stage-${i+1}.md`);
const FILES = [CONFIG,...RULES];
const DEFAULT_MODELS = Array(4).fill('local:template');
const BUNDLED_RULES = ['stage-1-plan-design.md','stage-2-plan-execution.md','stage-3-plan-acceptance.md','stage-4-git-commit.md'].map(name=>new URL('../../docs/stages/'+name,import.meta.url));
async function bundledRules(){return Promise.all(BUNDLED_RULES.map(async url=>{const data=await fs.readFile(url);if(data.length>MAX_RULE+3)fail('工作台阶段规则文件过大。');let rule;try{rule=new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(data)}catch{fail('工作台阶段规则必须为 UTF-8。')}return text(strip(rule),MAX_RULE,'阶段规则')}))}
const MAX_RULE=64*1024;
const pending = new Map();
function fail(msg){throw new Error(msg)}
function text(v,max,tag,empty=true){if(typeof v!=='string'||Buffer.byteLength(v)>max||v.includes('\0')||(!empty&&!v.trim()))fail(`${tag}为空、包含空字符或超过大小限制。`);return v}
function plain(v){return v!==null&&typeof v==='object'&&!Array.isArray(v)}
function segments(v){text(v,420,'输出目录',false);if(/^[\\/]|[:\x00-\x1f<>"|?*]/.test(v))fail('输出目录必须是项目内的相对路径。');const s=v.split(/[\\/]/);if(s.length>16||s.some((x,n)=>!x||x.startsWith('.')&&!(n===0&&s[0].toLowerCase()===DSH_DIR)||/[. ]$/.test(x)||x.length>100||/^(con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³])(?:\.|$)/i.test(x)))fail('输出目录包含不安全的路径片段。');const head=s[0].toLowerCase()===DSH_DIR;if(head&&(s.length===1||s[1].toLowerCase()!==META_NAME.toLowerCase()))fail('输出目录包含不安全的路径片段。');if(head&&(s.length===2||FILES.some(f=>f.toLowerCase()===s[2].toLowerCase())))fail('输出目录不能占用工作流配置路径。');return s}
/** Validate a dynamic stage's project-relative artifact directory without creating it. */
export function validateDynamicArtifactDirectory(value){return value===null?null:segments(value).join('/')}
const STAGE_DEFAULT_KEYS=['model','artifactDir'];
/** Validate and normalize project-level stage defaults. Empty/built-in values are omitted. */
export function normalizeStageDefaults(value){
 if(value===undefined)return {};
 if(!plain(value))fail('阶段默认配置必须为对象。');
 const list=Object.entries(value);if(list.length>100)fail('阶段默认配置阶段过多。');
 const out={};
 for(const [stageId,item] of list){
  if(!/^[a-z][a-z0-9-]{0,63}$/.test(stageId))fail('阶段默认配置包含无效阶段标识。');
  if(!plain(item)||Object.keys(item).some(k=>!STAGE_DEFAULT_KEYS.includes(k)))fail('阶段默认配置无效：'+stageId);
  const next={};
  if(Object.hasOwn(item,'model')){if(!validStageModel(item.model))fail('阶段默认模型无效：'+stageId);if(item.model!==DEFAULT_STAGE_MODEL)next.model=item.model}
  if(Object.hasOwn(item,'artifactDir')){if(item.artifactDir!==null)next.artifactDir=validateDynamicArtifactDirectory(item.artifactDir)}
  if(Object.keys(next).length)out[stageId]=next;
 }
 return out;
}
/** Parse a version 3 project marker with optional stage defaults. Pure, does not write. */
export function parseDynamicProjectConfig(raw){
 let config;try{config=JSON.parse(strip(raw))}catch{fail('项目配置不是合法 JSON，原文件未修改。')}
 if(!plain(config)||config.version!==3||Object.keys(config).some(k=>!['version','stageDefaults'].includes(k)))fail('旧版或不支持的项目配置；原文件未修改。');
 return {version:3,stageDefaults:normalizeStageDefaults(config.stageDefaults)};
}
const same=(a,b)=>path.relative(a,b)==='';
async function stat(p){try{return await fs.lstat(p)}catch(e){if(e.code==='ENOENT')return null;throw e}}
async function dirOK(p){const st=await stat(p);if(!st||!st.isDirectory()||st.isSymbolicLink()||!same(await fs.realpath(p),p))fail('项目或子目录不存在、不是普通目录，或经过了链接：'+p);return p}
async function rootOf(d){text(d,2048,'项目目录',false);if(!path.isAbsolute(d)||d.split(/[\\/]/).includes('..')||(/^\\\\/.test(d))||(process.platform==='win32'&&!/^[a-z]:[\\/]/i.test(d)))fail('请选择本地项目绝对路径。');const root=path.resolve(d),volume=path.parse(root).root;if(root===volume)fail('不能选择磁盘根目录。');let p=volume;for(const part of path.relative(volume,root).split(path.sep)){p=path.join(p,part);await dirOK(p)}return root}
async function tree(root,parts,create){let p=root;await dirOK(root);for(const x of parts){p=path.join(p,x);if(!await stat(p)){if(!create)return null;try{await fs.mkdir(p,{mode:0o700})}catch(e){if(e.code!=='EEXIST')throw e}}await dirOK(p)}return p}
async function readOne(p,limit){await dirOK(path.dirname(p));const initial=await stat(p);if(!initial||!initial.isFile()||initial.isSymbolicLink()||initial.nlink!==1||initial.size>limit)fail('配置文件缺失、过大或不是独占普通文件：'+path.basename(p));const f=await fs.open(p,constants.O_RDONLY|(constants.O_NOFOLLOW||0));try{const actual=await f.stat();if(!actual.isFile()||actual.nlink!==1||actual.dev!==initial.dev||actual.ino!==initial.ino||actual.size>limit)fail('读取时文件发生变化。');const buf=Buffer.alloc(limit+1);let off=0;while(off<buf.length){const {bytesRead}=await f.read(buf,off,buf.length-off,off);if(!bytesRead)break;off+=bytesRead}const after=await f.stat(),current=await stat(p);if(off>limit||off!==actual.size||after.size!==actual.size||after.mtimeMs!==actual.mtimeMs||after.ctimeMs!==actual.ctimeMs||!current||current.isSymbolicLink()||current.nlink!==1||current.dev!==actual.dev||current.ino!==actual.ino)fail('读取时文件发生变化。');try{return new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(buf.subarray(0,off))}catch{fail('配置文件必须为 UTF-8：'+path.basename(p))}}finally{await f.close()}}
const strip=s=>s.replace(/^\uFEFF/,'');
const DEFAULT_ARTIFACT_DIR=META+'/output', STAGE_KEYS=RULES.map((_,i)=>'stage-'+(i+1));
const DESCRIPTIONS=['澄清需求并整理为可审阅的实施方案和验收标准。','对照已批准的方案整理实施任务，并提炼后续开发参考文档。','验收方案落实情况及第二阶段的开发参考文档。','核对待提交范围，拟写提交标题和说明，不执行 Git 提交。'];
function config(stages){const json=JSON.stringify({version:2,stages},null,2)+'\n';return text(json,8192,'项目配置',false)}
function normalizeStages(stages){
 if(!plain(stages)||Object.keys(stages).length!==4)fail('必须提供四阶段配置。');
 return Object.fromEntries(STAGE_KEYS.map((key,i)=>{const stage=stages[key];if(!plain(stage)||(stage.rulesFile!==undefined&&stage.rulesFile!==RULES[i])||Object.keys(stage).some(k=>!['description','model','rulesFile','artifactDir'].includes(k)))fail('阶段配置无效：'+key);const description=stage.description===undefined?DESCRIPTIONS[i]:text(stage.description,512,key+' 描述',false).trim();return [key,{description,model:text(stage.model,256,'模型',false),artifactDir:stage.artifactDir===null?null:segments(stage.artifactDir).join('/')}]}));
}
function legacyStages(c){
 if(c.documentRulesFile!==DOC||JSON.stringify(c.stageRuleFiles)!==JSON.stringify(RULES)||!Array.isArray(c.models)||c.models.length!==4||Object.keys(c).some(k=>!['version','models','outputDir','stageRuleFiles','documentRulesFile','stageOutputDirs'].includes(k)))fail('旧版工作流配置结构不受支持。');
 const dirs=c.stageOutputDirs;if(dirs!==undefined&&(!Array.isArray(dirs)||dirs.length!==4))fail('旧版阶段目录配置无效。');
 return Object.fromEntries(STAGE_KEYS.map((key,i)=>[key,{model:c.models[i],rulesFile:RULES[i],artifactDir:dirs?.[i]??c.outputDir}]));
}
function values(v){if(!plain(v)||!Array.isArray(v.rules)||v.rules.length!==4)fail('必须提供四阶段的规则。');const rules=v.rules.map(x=>text(x,MAX_RULE,'阶段规则'));return {stages:normalizeStages(v.stages),rules}}
async function validateDirs(root,v){for(const dir of new Set(Object.values(v.stages).map(stage=>stage.artifactDir)))if(dir!==null)await tree(root,segments(dir),false)}
async function readAll(root,meta){const raw=[await readOne(path.join(meta,CONFIG),8192)],rules=await bundledRules();let c;try{c=JSON.parse(strip(raw[0]))}catch{fail('workfollow.json 不是合法 JSON；已保留原文件。')}if(!plain(c)||![1,2].includes(c.version)||(c.version===2&&Object.keys(c).some(k=>!['version','stages'].includes(k))))fail('workfollow.json 结构或版本不受支持；不会覆盖。');const v=values({stages:c.version===1?legacyStages(c):c.stages,rules});await validateDirs(root,v);const revision=createHash('sha256').update(JSON.stringify([raw[0],...rules])).digest('hex');return {raw,snapshot:{dir:root,...v,revision}}}
async function exclusive(file,data){await dirOK(path.dirname(file));const h=await fs.open(file,'wx',0o600);try{await h.writeFile(data,'utf8');await h.sync()}catch(e){await h.close();await fs.unlink(file);throw e}await h.close()}
function records(v){return [config(v.stages)]}
async function defaults(){return {stages:Object.fromEntries(STAGE_KEYS.map((key,i)=>[key,{description:DESCRIPTIONS[i],model:DEFAULT_MODELS[i],artifactDir:DEFAULT_ARTIFACT_DIR}])),rules:await bundledRules()}}
function checkRules(input,current){if(JSON.stringify(input.rules)!==JSON.stringify(current))fail('阶段规则由工作台提供，不能在项目配置中修改；请重新加载。')}
const lockPath=meta=>path.join(meta,'.workbench-lock');
const locked=()=>fail('项目配置被锁定。若没有其他操作，确认进程已退出后可移除 .workbench-lock 空目录。');
async function readExisting(root,meta){
 if(await stat(lockPath(meta)))locked();
 const {snapshot}=await readAll(root,meta);
 if(await stat(lockPath(meta)))locked();
 return {...snapshot,initialized:true};
}
async function initialize(root,input){
 const meta=path.join(root,META);
 const exists=()=>fail('工作流配置路径已存在，未覆盖。请重新选择项目以加载已有配置。');
 if(await stat(meta))exists();
 if(input.dir!==undefined&&(typeof input.dir!=='string'||!same(root,input.dir)))fail('配置草稿不属于当前项目。');
 const v=values(input);
 checkRules(v,await bundledRules());
 await validateDirs(root,v);
 const raw=records(v);
 await dirOK(root);
 let madeDsh=false;
 try{await fs.mkdir(path.join(root,DSH_DIR),{mode:0o700});madeDsh=true}catch(e){if(e.code!=='EEXIST')throw e}
 await dirOK(path.join(root,DSH_DIR));
 try{await fs.mkdir(meta,{mode:0o700})}catch(e){if(madeDsh)await fs.rmdir(path.join(root,DSH_DIR)).catch(()=>{});if(e.code==='EEXIST')exists();throw e}
 const created=[];
 try{
  await fs.mkdir(lockPath(meta),{mode:0o700});created.push(lockPath(meta));
  for(const i of [0]){const file=path.join(meta,FILES[i]);await exclusive(file,raw[i]);created.push(file)}
  const {snapshot}=await readAll(root,meta);
  await fs.rmdir(lockPath(meta));
  return {...snapshot,initialized:true};
 }catch(e){
  await dirOK(meta);
  for(const file of created.reverse())if(path.dirname(file)===meta){if(file===lockPath(meta))await fs.rmdir(file);else await fs.unlink(file)}
  await fs.rmdir(meta);
  if(madeDsh)await fs.rmdir(path.join(root,DSH_DIR)).catch(()=>{});
  throw e;
 }
}
/** Initialize a new project without creating fixed stage configuration. */
export async function initializeDynamicProject(dir){
 const root=await rootOf(dir),dsh=path.join(root,DSH_DIR),meta=path.join(root,META);
 if(await stat(meta))fail('工作流配置路径已存在，未覆盖。');
 let madeDsh=false,madeMeta=false,createdConfig=false;
 try{
  try{await fs.mkdir(dsh,{mode:0o700});madeDsh=true}catch(e){if(e.code!=='EEXIST')throw e}
  await dirOK(dsh);
  await fs.mkdir(meta,{mode:0o700});madeMeta=true;
  await dirOK(meta);
  await exclusive(path.join(meta,CONFIG),JSON.stringify({version:3},null,2)+'\n');createdConfig=true;
  return {dir:root,initialized:true,version:3,stageDefaults:{}};
 }catch(error){
  // Never remove a published config after a later failure: another observer may
  // already have opened it. Only remove a newly created empty directory.
  if(madeMeta&&!createdConfig)await fs.rmdir(meta).catch(()=>{});
  if(madeDsh)await fs.rmdir(dsh).catch(()=>{});
  throw error;
 }
}
/** Inspect a dynamic project without modifying either new or legacy files. */
export async function inspectDynamicProject(dir){
 const root=await rootOf(dir),meta=await tree(root,META_PARTS,false);
 if(!meta)return {dir:root,initialized:false,version:3,stageDefaults:{}};
 const raw=await readOne(path.join(meta,CONFIG),8192);
 const config=parseDynamicProjectConfig(raw);
 return {dir:root,initialized:true,version:3,stageDefaults:config.stageDefaults};
}
/** Replace one stage's project-level default settings in workfollow.json. */
export async function saveDynamicStageDefaults(dir,input={}){
 const root=await rootOf(dir),meta=await tree(root,META_PARTS,false);
 if(!meta)fail("项目尚未初始化，请先保存工作流配置。");
 if(!plain(input))fail("阶段默认配置无效。");
 const {stageId,settings}=input;
 if(typeof stageId!=="string"||!/^[a-z][a-z0-9-]{0,63}$/.test(stageId))fail("阶段标识无效。");
 const normalized=normalizeStageDefaults({[stageId]:settings});
 const lock=path.join(meta,".workflows.lock");await acquireLock(lock);
 try{
  await dirOK(meta);
  const file=path.join(meta,CONFIG),raw=await readOne(file,8192),config=parseDynamicProjectConfig(raw);
  const nextDefaults={...config.stageDefaults};
  if(normalized[stageId])nextDefaults[stageId]=normalized[stageId];else delete nextDefaults[stageId];
  const next={version:3};if(Object.keys(nextDefaults).length)next.stageDefaults=nextDefaults;
  const encoded=JSON.stringify(next,null,2)+"\n";
  if(encoded!==raw){
   const tmp=path.join(meta,".workfollow-"+randomUUID()+".tmp");
   try{await exclusive(tmp,encoded);if(await readOne(file,8192)!==raw)fail("项目配置已更改，请重新保存。");await fs.rename(tmp,file)}
   finally{await fs.unlink(tmp).catch(e=>{if(e.code!=="ENOENT")throw e})}
  }
  return {dir:root,initialized:true,version:3,stageDefaults:nextDefaults};
 }finally{await releaseLock(lock)}
}
// Stage replacements before publishing them. Reject stale snapshots and recheck each target;
// an ordinary write failure restores published values without overwriting later external edits.
async function save(root,meta,input,old){if(input.revision!==old.snapshot.revision)fail('项目配置已更改，请重新加载后再保存。');if(input.dir!==undefined&&!same(root,input.dir))fail('快照不属于当前项目。');const v=values(input);checkRules(v,old.snapshot.rules);await validateDirs(root,v);const next=records(v),changes=[],published=[];try{for(const i of [0]){if(old.raw[i]===next[i])continue;const tmp=path.join(meta,'.new-'+randomUUID());await exclusive(tmp,next[i]);changes.push({i,tmp,p:path.join(meta,FILES[i])})}if((await readAll(root,meta)).snapshot.revision!==old.snapshot.revision)fail('保存时检测到外部修改，请重新加载。');for(const c of changes){if(await readOne(c.p,c.i?MAX_RULE+3:8192)!==old.raw[c.i])fail('目标文件已变动，请重新加载。');await fs.rename(c.tmp,c.p);published.push(c)}return (await readAll(root,meta)).snapshot}catch(e){for(const c of published.reverse()){if(await readOne(c.p,c.i?MAX_RULE+3:8192)===next[c.i]){await exclusive(c.tmp,old.raw[c.i]);await fs.rename(c.tmp,c.p)}}throw e}finally{for(const c of changes)await fs.unlink(c.tmp).catch(e=>{if(e.code!=='ENOENT')throw e})}}
// Legacy four-stage local mode keeps its historical artifact naming.
function artifactName(title,date){let base=title.normalize('NFC').replace(/[\x00-\x1f\x7f<>:"/\\|?*]/g,' ').replace(/\s+/g,' ').replace(/^[. ]+|[. ]+$/g,'');base=Array.from(base).slice(0,60).join('').replace(/[. ]+$/g,'');if(!base||/^(con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³])(?:\.|$)/i.test(base))base='工作台产物';return `${base}-${date.slice(0,10)}-${randomUUID()}.md`}
/** Extract the first level-one Markdown heading outside fenced code blocks. */
export function extractMarkdownTitle(content){
 if(typeof content!=='string')return '';
 const lines=content.replace(/^\uFEFF/,'').split(/\r?\n/);
 let fenceChar='',fenceLength=0;
 for(const line of lines){
  const fence=/^ {0,3}(`{3,}|~{3,})/.exec(line);
  if(fence){
   const ch=fence[1][0],length=fence[1].length;
   if(!fenceChar){fenceChar=ch;fenceLength=length}
   else if(ch===fenceChar&&length>=fenceLength){fenceChar='';fenceLength=0}
   continue;
  }
  if(fenceChar)continue;
  const heading=/^ {0,3}#[ \t]+(.+?)[ \t]*$/.exec(line);
  if(!heading)continue;
  let title=heading[1].replace(/[ \t]+#+[ \t]*$/,'')
   .replace(/!\[([^\]]*)\]\([^)]*\)/g,'$1')
   .replace(/\[([^\]]+)\]\([^)]*\)/g,'$1')
   .replace(/<[^>]+>/g,'')
   .replace(/[`*~]/g,'').replace(/\s+/g,' ').trim();
  if(title)return title;
 }
 return '';
}
function artifactBase(title){
 let base=title.normalize('NFC').replace(/[\x00-\x1f\x7f<>:"/\\|?*]/g,' ').replace(/\s+/g,' ').replace(/^[. ]+|[. ]+$/g,'');
 base=base.replace(/\.md$/i,'').replace(/[. ]+$/g,'');
 base=Array.from(base).slice(0,80).join('').replace(/[. ]+$/g,'');
 if(!base||/^(con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³])(?:\.|$)/i.test(base))base='工作台产物';
 return base;
}
async function createArtifactByTitle(out,title,content){
 const base=artifactBase(extractMarkdownTitle(content)||title);
 for(let n=1;n<=10000;n++){
  const file=path.join(out,base+(n===1?'':'-'+n)+'.md');
  try{await exclusive(file,content);return file}catch(e){if(e.code!=='EEXIST')throw e}
 }
 fail('同名产物文件过多，无法创建新文件。');
}
/** Create a new uniquely named artifact in a validated project directory using its Markdown title. */
export async function createDynamicArtifact(dir,artifactDir,title,content){
 const root=await rootOf(dir),rendered=text(content,Infinity,'正文',false);
 text(title,512,'标题',false);
 if(!rendered.trim())fail('产物内容为空。');
 const snapshot=await inspectDynamicProject(root);
 if(!snapshot.initialized)fail('项目尚未初始化，请先保存工作流配置。');
 if(artifactDir===null)return {path:null};
 const meta=await tree(root,META_PARTS,false);
 const lock=lockPath(meta);
 try{await fs.mkdir(lock,{mode:0o700})}catch(e){if(e.code==='EEXIST')locked();throw e}
 try{
  // Recheck the project marker after acquiring the project write lock.
  const current=await inspectDynamicProject(root);
  if(!current.initialized)fail('项目尚未初始化。');
  const out=await tree(root,segments(artifactDir),true);
  const file=await createArtifactByTitle(out,title,rendered);
  return {path:file};
 }finally{await dirOK(meta);await fs.rmdir(lock)}
}
async function createStageArtifact(out,title,stage,content){
 const raw=title.normalize('NFC').replace(/[\x00-\x1f\x7f<>:"/\\|?*]/g,' ').replace(/\s+/g,' ').replace(/^[. ]+|[. ]+$/g,'');
 const suffix=stage===0?'方案':stage===2?'验收结果':'';
 let base=Array.from(raw).slice(0,60).join('').replace(/[. ]+$/g,'');
 if(!base||/^(con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³])(?:\.|$)/i.test(base))base='工作台产物';
 if(suffix&&!base.includes(suffix))base+=suffix;
 for(let n=1;n<=10000;n++){const file=path.join(out,base+(n===1?'':'-'+n)+'.md');try{await exclusive(file,content);return file}catch(e){if(e.code!=='EEXIST')throw e}}
 fail('同名产物文件过多，无法创建新文件。');
}
async function perform(root,op,input,control={}){if(op==='initialize')return initialize(root,input);const meta=await tree(root,META_PARTS,false);if(!meta){if(op==='inspect')return {dir:root,initialized:false,...await defaults(),revision:null};fail('项目尚未初始化，请先保存工作流配置。')}if(op==='inspect'||op==='open')return readExisting(root,meta);let committedResult;const lock=lockPath(meta);try{await fs.mkdir(lock,{mode:0o700})}catch(e){if(e.code==='EEXIST')locked();throw e}try{const old=await readAll(root,meta),snap=old.snapshot;control.signal?.throwIfAborted();if(op==='save')return await save(root,meta,input,old);if(op==='artifact'){const i=input.stage;if(!Number.isInteger(i)||i<0||i>3)fail('阶段必须为 0 到 3。');const rendered=text(input.content,Infinity,'正文',false);if(!rendered.trim())fail('产物内容为空。');const artifactDir=snap.stages[STAGE_KEYS[i]].artifactDir;if(artifactDir===null)return committedResult={path:null};const out=await tree(root,segments(artifactDir),true);let file;if(typeof input.path==='string'&&input.path){const rel=path.relative(out,input.path);if(!rel||rel.startsWith('..')||path.isAbsolute(rel))fail('产物路径不在本阶段产物目录内。');file=input.path;await dirOK(path.dirname(file));const st=await stat(file);if(st&&(!st.isFile()||st.isSymbolicLink()||st.nlink!==1))fail('产物文件不是独占普通文件。');await fs.writeFile(file,rendered,'utf8')}else{text(input.title,512,'标题',false);file=i===0||i===2?await createStageArtifact(out,input.title,i,rendered):path.join(out,artifactName(input.title,new Date().toISOString()));if(i!==0&&i!==2)await exclusive(file,rendered)}return committedResult={path:file}}if(input.revision!==undefined&&input.revision!==snap.revision)fail('生成期间项目配置已更改，请重新加载后再运行。');const i=input.stage;if(!Number.isInteger(i)||i<0||i>3)fail('阶段必须为 0 到 3。');text(input.title,512,'标题',false);const rendered=text(input.content,Infinity,'正文',false),date=new Date().toISOString(),stageRules=snap.rules[i],model=snap.stages[STAGE_KEYS[i]].model;const artifactDir=snap.stages[STAGE_KEYS[i]].artifactDir;if(artifactDir===null){control.signal?.throwIfAborted();control.beginCommit?.();return committedResult={...snap,path:null,rendered,stageRules,model,draft:input.draft===true}}const out=await tree(root,segments(i===2&&input.draft===true?DEFAULT_ARTIFACT_DIR:artifactDir),true),file=i===0||i===2?null:path.join(out,artifactName(input.title,date));control.signal?.throwIfAborted();control.beginCommit?.();const savedFile=file??await createStageArtifact(out,input.title,i,rendered);if(file)await exclusive(file,rendered);return committedResult={...snap,path:savedFile,rendered,stageRules,model,draft:input.draft===true}}finally{try{await dirOK(meta);await fs.rmdir(lock)}catch(e){if(committedResult)committedResult.cleanupWarning='任务结果已生成，但配置锁清理失败：'+(e.message||'未知错误')+'；请检查锁目录。';else throw e}}}
export async function projectOp(dir,op,input={},control={}){if(!['inspect','initialize','open','save','run','artifact'].includes(op)||!plain(input))fail('无效的工作台操作或参数。');const root=await rootOf(dir),key=process.platform==='win32'?root.toLowerCase():root;const task=(pending.get(key)||Promise.resolve()).catch(()=>{}).then(()=>perform(root,op,input,control));pending.set(key,task);try{return await task}finally{if(pending.get(key)===task)pending.delete(key)}}
