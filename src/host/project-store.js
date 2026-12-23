// Local, deterministic Markdown workbench. No model, Git, shell, or network access.
import * as fs from 'node:fs/promises';
import { constants } from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { DEFAULT_STAGE_MODEL, validStageModel } from '../shared/stage-settings.js';
import { acquireLock, releaseLock } from './lock.js';

const DSH_DIR = '.dsh', META_NAME = 'work-follow';
const META = DSH_DIR + '/' + META_NAME, META_PARTS = [DSH_DIR, META_NAME];
const CONFIG = 'workfollow.json';
const FILES = [CONFIG, ...Array.from({length:4}, (_, i) => `stage-${i+1}.md`)];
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
async function exclusive(file,data){await dirOK(path.dirname(file));const h=await fs.open(file,'wx',0o600);try{await h.writeFile(data,'utf8');await h.sync()}catch(e){await h.close();await fs.unlink(file);throw e}await h.close()}
const lockPath=meta=>path.join(meta,'.workbench-lock');
const locked=()=>fail('项目配置被锁定。若没有其他操作，确认进程已退出后可移除 .workbench-lock 空目录。');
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
